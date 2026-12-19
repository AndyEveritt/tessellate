// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Spike S5: the global-shortcut map of a fresh Plasma session, checked
// against Tessellate's bindings from PLAN.md ("Keyboard shortcuts").
// `make shortcuts-doc` runs this file to regenerate docs/plasma-shortcuts.md;
// test/integration/spike-s5-shortcuts.itest.ts asserts PLAN_BINDINGS.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gvString } from "../harness/dbus.js";
import { KWinSession, type SessionOptions } from "../harness/session.js";
import {
    globalShortcuts, PLASMA_SHORTCUT_CLIENTS, startPlasmaShortcutClients, type GlobalShortcut,
} from "../harness/shortcuts.js";

export interface PlanBinding {
    key: string;
    action: string;
    /** "component/action" of every Plasma shortcut on this key, as PLAN.md claims. */
    plasma: string[];
}

const ARROWS = ["Left", "Right", "Up", "Down"] as const;
type Arrow = (typeof ARROWS)[number];

function arrows(mods: string, action: string, plasma: Partial<Record<Arrow, string>> = {}): PlanBinding[] {
    return ARROWS.map((a) => ({ key: `${mods}+${a}`, action, plasma: plasma[a] ? [plasma[a]] : [] }));
}

function free(key: string, action: string): PlanBinding {
    return { key, action, plasma: [] };
}

/** Every key in PLAN.md's table, in Qt's portable text (modifiers ordered Meta+Ctrl+Alt+Shift). */
export const PLAN_BINDINGS: PlanBinding[] = [
    free("Meta+Y", "Toggle tiling on this desktop"),
    ...arrows("Meta", "Focus", {
        Left: "kwin/Window Quick Tile Left", Right: "kwin/Window Quick Tile Right",
        Up: "kwin/Window Quick Tile Top", Down: "kwin/Window Quick Tile Bottom",
    }),
    ...arrows("Meta+Shift", "Move window or selection", {
        Left: "kwin/Window to Previous Screen", Right: "kwin/Window to Next Screen",
    }),
    ...arrows("Meta+Ctrl+Alt", "Move to the screen in that direction"),
    ...arrows("Meta+Ctrl+Shift", "Move to adjacent desktop", {
        Left: "kwin/Window One Desktop to the Left", Right: "kwin/Window One Desktop to the Right",
        Up: "kwin/Window One Desktop Up", Down: "kwin/Window One Desktop Down",
    }),
    ...arrows("Meta+Ctrl", "Switch to adjacent desktop", {
        Left: "kwin/Switch One Desktop to the Left", Right: "kwin/Switch One Desktop to the Right",
        Up: "kwin/Switch One Desktop Up", Down: "kwin/Switch One Desktop Down",
    }),
    ...arrows("Meta+Alt+Shift", "Resize window or selection"),
    free("Meta+U", "Grow selection"),
    free("Meta+Shift+U", "Shrink selection"),
    free("Meta+M", "Monocle on/off"),
    free("Meta+/", "Next (stack tab or monocle window)"),
    // Shift+/ is "?" on US layouts; KWin then reports Meta+? (KWIN-NOTES.md, entry 37).
    free("Meta+?", "Previous (pressed as Meta+Shift+/ on US layouts)"),
    free("Meta+F", "Float / tile"),
    free("Meta+S", "Toggle stack"),
    free("Meta+O", "Rotate group clockwise"),
    // Only the Minimize All script's Minimize All Other Windows, off by default.
    free("Meta+Shift+O", "Rotate group counterclockwise"),
    ...arrows("Meta+Ctrl+Alt+Shift", "Swap with the window in that direction"),
    // The keypad's arrow keys (KWIN-NOTES.md 220).
    ...arrows("Meta+Ctrl+Shift+Num", "Swap the desktop with the desktop in that direction"),
];

/** "component/action" of every shortcut whose active keys include `key`. */
export function owners(shortcuts: GlobalShortcut[], key: string): string[] {
    return shortcuts.filter((s) => s.keys.includes(key)).map((s) => `${s.component}/${s.action}`).sort();
}

export interface ShortcutMap {
    /** Fresh session, Plasma clients running. */
    shortcuts: GlobalShortcut[];
    /** Shortcuts that appear only when an off-by-default KWin effect or script is loaded, by plugin. */
    optional: { plugin: string; shortcut: GlobalShortcut }[];
    versions: string[];
}

/** A fresh session with Plasma's shortcut clients running and Lock Session registered; `opts` adds to the session's. */
export async function plasmaSession(name: string, opts: SessionOptions = {}): Promise<KWinSession> {
    const session = await KWinSession.start({ ...opts, name, lockscreen: true });
    try {
        await startPlasmaShortcutClients(session);
    } catch (err) {
        await session.stop();
        throw err;
    }
    return session;
}

async function kwinShortcuts(session: KWinSession): Promise<GlobalShortcut[]> {
    return (await globalShortcuts(session.bus)).filter((s) => s.component === "kwin");
}

/** Load each off-by-default KWin effect and script in turn, and record what it registers. */
async function optionalKWinShortcuts(session: KWinSession): Promise<ShortcutMap["optional"]> {
    const effectsProp = (name: string) => session.bus.property("org.kde.KWin", "/Effects", "org.kde.kwin.Effects", name);
    const loaded = new Set((await effectsProp("loadedEffects")) as string[]);
    const plugins: { name: string; load: () => Promise<unknown> }[] = ((await effectsProp("listOfEffects")) as string[])
        .filter((e) => !loaded.has(e))
        .map((e) => ({ name: `${e} effect`, load: () => session.bus.call("org.kde.KWin", "/Effects", "org.kde.kwin.Effects.loadEffect", [gvString(e)]) }));
    const scriptsDir = "/usr/share/kwin/scripts";
    for (const dir of existsSync(scriptsDir) ? readdirSync(scriptsDir) : []) {
        const meta = JSON.parse(readFileSync(path.join(scriptsDir, dir, "metadata.json"), "utf8")) as { KPlugin?: { EnabledByDefault?: boolean }; "X-Plasma-API"?: string };
        if (meta.KPlugin?.EnabledByDefault) continue;
        const qml = meta["X-Plasma-API"] === "declarativescript";
        const main = path.join(scriptsDir, dir, "contents", qml ? "ui/main.qml" : "code/main.js");
        plugins.push({
            name: `${dir} script`,
            load: async () => {
                const method = qml ? "loadDeclarativeScript" : "loadScript";
                const [id] = await session.bus.call("org.kde.KWin", "/Scripting", `org.kde.kwin.Scripting.${method}`, [gvString(main), gvString(dir)]);
                await session.bus.call("org.kde.KWin", `/Scripting/Script${String(id)}`, "org.kde.kwin.Script.run");
            },
        });
    }
    const out: ShortcutMap["optional"] = [];
    const seen = new Set((await kwinShortcuts(session)).map((s) => s.action));
    for (const plugin of plugins) {
        await plugin.load();
        // Registration is asynchronous; poll until it settles (two equal reads).
        let prev = -1;
        let now: GlobalShortcut[] = [];
        for (let i = 0; i < 20; i++) {
            now = await kwinShortcuts(session);
            if (now.length === prev) break;
            prev = now.length;
            await new Promise((r) => setTimeout(r, 200));
        }
        for (const s of now.filter((s) => !seen.has(s.action))) {
            seen.add(s.action);
            out.push({ plugin: plugin.name, shortcut: s });
        }
    }
    return out;
}

function version(cmd: string): string {
    try {
        return execFileSync(cmd, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
        return `${cmd} (version unknown)`;
    }
}

export async function collectShortcutMap(): Promise<ShortcutMap> {
    const session = await plasmaSession("plasma-shortcuts-doc");
    try {
        const shortcuts = await globalShortcuts(session.bus);
        const optional = await optionalKWinShortcuts(session);
        return { shortcuts, optional, versions: ["kwin_wayland", "plasmashell", "spectacle"].map(version) };
    } finally {
        await session.stop();
    }
}

// --- docs/plasma-shortcuts.md -------------------------------------------------

const cell = (s: string) => s.replace(/\|/g, "\\|");
const code = (s: string) => (s.includes("`") ? "`` " + s + " ``" : "`" + s + "`");

const label = (s: GlobalShortcut) => (s.actionName ? `${s.actionName} (${code(s.action)})` : code(s.action));

interface Row { key: string; component: string; action: string; isDefault: string; }

function rows(map: ShortcutMap): Row[] {
    const out: Row[] = [];
    for (const s of map.shortcuts) {
        for (const key of new Set([...s.keys, ...s.defaultKeys])) {
            const isDefault = s.keys.includes(key) ? (s.defaultKeys.includes(key) ? "yes" : "no: set at runtime, not declared default") : "default, but not active";
            out.push({ key, component: s.component, action: label(s), isDefault });
        }
    }
    for (const { plugin, shortcut: s } of map.optional) {
        for (const key of new Set([...s.keys, ...s.defaultKeys])) {
            out.push({ key, component: s.component, action: label(s), isDefault: `only with the ${plugin} enabled (off by default)` });
        }
    }
    return out.sort((a, b) => a.key.localeCompare(b.key) || a.component.localeCompare(b.component) || a.action.localeCompare(b.action));
}

export function renderDoc(map: ShortcutMap): string {
    const all = rows(map);
    const byKey = (key: string) => all.filter((r) => r.key === key);
    const lines = [
        // REUSE-IgnoreStart (the generated file's header, not this file's)
        "<!--",
        "SPDX-FileCopyrightText: 2026 Tessellate contributors",
        "SPDX-License-Identifier: GPL-2.0-or-later",
        "-->",
        // REUSE-IgnoreEnd
        "",
        "# Plasma's default global shortcuts (spike S5)",
        "",
        "Generated by `make shortcuts-doc` (`test/spike/plasma-shortcuts.ts`); do not edit by hand. "
            + "`test/integration/spike-s5-shortcuts.itest.ts` fails if a Plasma update changes what PLAN.md claims.",
        "",
        `Versions: ${map.versions.join("; ")}.`,
        "",
        "## How it was gathered",
        "",
        "A headless session (`kwin_wayland --virtual`, fresh config, screen locker on) with these Plasma "
            + "processes running, each waited for until it had registered its shortcuts:",
        "",
        "- `/usr/lib/kactivitymanagerd`: `ActivityManager` (first: plasmashell's activity switcher needs it)",
        ...PLASMA_SHORTCUT_CLIENTS.map((c) => `- ${code(c.command)}: ${[...new Set(c.registers.map((r) => r.split("/")[0]!))].map(code).join(", ")}`),
        "",
        "KWin itself registers `kwin`, `KDE Keyboard Layout Switcher` and, through its screen locker, "
            + "`ksmserver`'s Lock Session. kglobalacceld (inside KWin) reads the other components from "
            + "`.desktop` files with `X-KDE-Shortcuts`, in `share/kglobalaccel/` and `share/applications/`. "
            + "KGlobalAccel is then read over D-Bus: `org.kde.kglobalaccel /kglobalaccel "
            + "org.kde.KGlobalAccel.allComponents`, and per component "
            + "`org.kde.kglobalaccel.Component.allShortcutInfos`. Last, every KWin effect and script that is off "
            + "by default is loaded in turn, to list the shortcuts it adds once a user enables it.",
        "",
        "\"Default?\" is **yes** when the key is both active and among the action's declared defaults. "
            + "Some actions set their key at runtime without declaring it default (for example plasmashell's "
            + "activity switching and the Cube effect); a fresh session still has them bound.",
        "",
        "## Tessellate's bindings (PLAN.md) against Plasma",
        "",
        "| Key | Tessellate action | Plasma shortcut on that key | Default? |",
        "| --- | --- | --- | --- |",
        ...PLAN_BINDINGS.map((b) => {
            const hits = byKey(b.key);
            return `| ${code(b.key)} | ${cell(b.action)} | ${hits.length ? hits.map((h) => cell(`${h.component}: ${h.action}`)).join("<br>") : "free"} | ${hits.map((h) => h.isDefault).join("<br>") || "—"} |`;
        }),
        "",
        "## Every binding that involves Meta",
        "",
        "| Key | Component | Action | Default? |",
        "| --- | --- | --- | --- |",
        ...all.filter((r) => /(^|\+)Meta(\+|$)/.test(r.key)).map((r) => `| ${code(r.key)} | ${cell(r.component)} | ${cell(r.action)} | ${r.isDefault} |`),
        "",
    ];
    return lines.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
    const out = process.argv[2] ?? "docs/plasma-shortcuts.md";
    writeFileSync(out, renderDoc(await collectShortcutMap()));
    console.log(`Wrote ${out}`);
}
