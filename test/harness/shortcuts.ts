// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Global shortcuts as KGlobalAccel (kglobalacceld, inside KWin) reports them,
// and the Plasma processes that register them at runtime. Used by spike S5
// (docs/plasma-shortcuts.md) to check Tessellate's bindings against Plasma's.

import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { gvString, type GValue, type SessionBus } from "./dbus.js";
import type { KWinSession } from "./session.js";

/** One action of one component. Keys are Qt portable text, e.g. "Meta+Shift+Left". */
export interface GlobalShortcut {
    component: string;
    componentName: string;
    action: string;
    actionName: string;
    /** Active keys (after any runtime changes; config is fresh in tests). */
    keys: string[];
    /** The component's declared defaults. */
    defaultKeys: string[];
}

const MODIFIERS: [number, string][] = [
    [0x10000000, "Meta"], [0x04000000, "Ctrl"], [0x08000000, "Alt"], [0x02000000, "Shift"], [0x20000000, "Num"],
];
const MODIFIER_MASK = 0x3e000000;
const QT_RENAMES: Record<string, string> = { PageUp: "PgUp", PageDown: "PgDown", Escape: "Esc", Delete: "Del", Insert: "Ins" };

let keyNames: Map<number, string> | undefined;

/** Qt::Key names, read from Qt's own header (qt6-base), first name wins. */
function namedKeys(): Map<number, string> {
    if (keyNames) return keyNames;
    keyNames = new Map();
    for (const header of ["/usr/include/qt6/QtCore/qnamespace.h", "/usr/include/qt/QtCore/qnamespace.h"]) {
        if (!existsSync(header)) continue;
        for (const m of readFileSync(header, "utf8").matchAll(/\bKey_(\w+)\s*=\s*(0x[0-9a-fA-F]+)/g)) {
            const code = parseInt(m[2]!, 16);
            if (code >= 0x01000000 && !keyNames.has(code)) keyNames.set(code, QT_RENAMES[m[1]!] ?? m[1]!);
        }
        break;
    }
    return keyNames;
}

/** A combined Qt key code (modifiers | key) as Qt's portable text. */
export function keyToString(code: number): string {
    const key = code & ~MODIFIER_MASK & 0x7fffffff;
    let name: string;
    if (key === 0x20) name = "Space";
    else if (key < 0x01000000) name = String.fromCodePoint(key).toUpperCase();
    else name = namedKeys().get(key) ?? `0x${key.toString(16)}`;
    return [...MODIFIERS.filter(([bit]) => code & bit).map(([, n]) => n), name].join("+");
}

/** Inverse of keyToString, e.g. "Meta+Shift+/" -> code. */
export function keyFromString(text: string): number {
    const parts = text === "+" ? ["+"] : text.split(/\+(?!$)/);
    const name = parts.pop()!;
    let code = 0;
    for (const p of parts) {
        const bit = MODIFIERS.find(([, n]) => n === p)?.[0];
        if (bit === undefined) throw new Error(`Unknown modifier ${p} in ${text}`);
        code |= bit;
    }
    if (name === "Space") return code | 0x20;
    if ([...name].length === 1) return code | name.toUpperCase().codePointAt(0)!;
    for (const [k, n] of namedKeys()) if (n === name) return code | k;
    throw new Error(`Unknown key ${name} in ${text}`);
}

function keyList(v: GValue | undefined): string[] {
    return Array.isArray(v) ? v.filter((k): k is number => typeof k === "number" && k !== 0).map(keyToString) : [];
}

/** Every action of every component registered with KGlobalAccel right now. */
export async function globalShortcuts(bus: SessionBus): Promise<GlobalShortcut[]> {
    const [paths] = await bus.call("org.kde.kglobalaccel", "/kglobalaccel", "org.kde.KGlobalAccel.allComponents");
    const out: GlobalShortcut[] = [];
    for (const p of Array.isArray(paths) ? paths : []) {
        let infos: unknown;
        try {
            [infos] = await bus.call("org.kde.kglobalaccel", String(p), "org.kde.kglobalaccel.Component.allShortcutInfos");
        } catch (err) {
            // A component is listed a moment before its object is exported
            // (and after it goes away); it has no shortcuts to report yet.
            if (String(err).includes("UnknownObject")) continue;
            throw err;
        }
        // KGlobalShortcutInfo: (action, actionName, component, componentName, context, contextName, keys, defaultKeys)
        for (const info of Array.isArray(infos) ? infos : []) {
            if (!Array.isArray(info)) continue;
            const [action, actionName, component, componentName] = info.map(String);
            out.push({
                component: component!, componentName: componentName!, action: action!, actionName: actionName!,
                keys: keyList(info[6]), defaultKeys: keyList(info[7]),
            });
        }
    }
    return out;
}

/**
 * Processes of a Plasma session that register global shortcuts at runtime,
 * each with actions ("component/action", or "component/" for any) that show
 * it has finished: plasmashell registers its applets' shortcuts one by one.
 * Components from .desktop files (X-KDE-Shortcuts: Spectacle, KRunner,
 * Konsole, ...) need no process: kglobalacceld reads them at startup. KWin
 * registers "kwin", the keyboard layout switcher and, with
 * `lockscreen: true`, Lock Session ("ksmserver"). kactivitymanagerd
 * ("ActivityManager", no keys) is started first, as in a real session:
 * without it plasmashell's activity switcher never registers Meta+A.
 */
export const PLASMA_SHORTCUT_CLIENTS: { command: string; registers: string[] }[] = [
    // kded modules: plasma_session_shortcuts, audioshortcutsservice (plasma-pa), mprisservice.
    { command: "kded6", registers: ["ksmserver/Log Out", "kmix/mute", "mediacontrol/playpausemedia"] },
    { command: "/usr/lib/org_kde_powerdevil", registers: ["org_kde_powerdevil/powerProfile"] },
    // Shell, activities, and the default panel's launcher, task manager and clipboard (Klipper).
    {
        command: "plasmashell",
        registers: [
            "plasmashell/manage activities", "plasmashell/activate application launcher",
            "plasmashell/activate task manager entry 1", "plasmashell/show-on-mouse-pos",
            // Activity switcher (plasma-desktop imports/activitymanager): sets Meta+A without declaring a default.
            "plasmashell/next activity",
        ],
    },
];

/** D-Bus object path of a component, e.g. "KDE Keyboard Layout Switcher". */
export function componentPath(component: string): string {
    return `/component/${component.replace(/[^A-Za-z0-9_]/g, "_")}`;
}

/**
 * Start kactivitymanagerd, then PLASMA_SHORTCUT_CLIENTS in order, each once
 * the previous has registered its shortcuts. plasmashell registers the
 * activity switcher's from its desktop view's QML (Desktop.qml): within
 * 2 s on a quiet machine, 8-26 s while a full suite starts its sessions
 * alongside on a loaded host. Started in that burst it sometimes never
 * does, though its desktop and panel are loaded and every other shortcut
 * of it is registered; started again, it does. So a client that hasn't
 * registered all its shortcuts within `timeoutMs` is started again, up to
 * `starts` times in all.
 */
export async function startPlasmaShortcutClients(session: KWinSession, timeoutMs = 45_000, starts = 3): Promise<void> {
    await session.startActivityManager();
    for (const c of PLASMA_SHORTCUT_CLIENTS) {
        for (let start = 1; ; start++) {
            const child = session.spawnClient(c.command, []);
            const missing = await waitForShortcuts(session, c.registers, timeoutMs);
            if (missing.length === 0) break;
            const what = `${c.command} registered no ${missing.join(", ")} in ${timeoutMs} ms`;
            if (start === starts) throw new Error(`${what}, ${starts} times\n${session.tail()}`);
            console.warn(`${what}; starting it again`);
            await stopped(child);
        }
    }
}

/** The shortcuts of `wanted` still missing once all are registered (none) or `timeoutMs` has passed. */
async function waitForShortcuts(session: KWinSession, wanted: string[], timeoutMs: number): Promise<string[]> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const have = (await globalShortcuts(session.bus)).map((s) => `${s.component}/${s.action}`);
        const missing = wanted.filter((w) => !have.some((h) => (w.endsWith("/") ? h.startsWith(w) : h === w)));
        if (missing.length === 0 || Date.now() > deadline) return missing;
        await new Promise((r) => setTimeout(r, 250));
    }
}

/** Terminates a client and resolves once it has exited (killed after 5 s). */
function stopped(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise((resolve) => {
        const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
        child.once("exit", () => {
            clearTimeout(timer);
            resolve();
        });
        child.kill("SIGTERM");
    });
}

/** Rebind an action of any component, as System Settings does. */
export async function setShortcutKeys(bus: SessionBus, component: string, action: string, keys: string[]): Promise<void> {
    await bus.call("org.kde.kglobalaccel", "/kglobalaccel", "org.kde.KGlobalAccel.setForeignShortcut", [
        `[${[component, action, "", ""].map(gvString).join(", ")}]`,
        `[${keys.map(keyFromString).join(", ")}]`,
    ]);
}
