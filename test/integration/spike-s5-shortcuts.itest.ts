// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Spike S5: every Tessellate binding in PLAN.md against the shortcuts a
// fresh Plasma session registers (KWin, plasmashell, kded, powerdevil,
// KRunner, Spectacle, ...). If a Plasma update takes a key PLAN.md calls
// free, or frees one it calls taken, this fails. Full map:
// docs/plasma-shortcuts.md (`make shortcuts-doc`).

import { afterAll, beforeAll, expect, it } from "vitest";
import {
    globalShortcuts, inputFor, parseProbeLine, Probe, PROBE_SHORTCUTS, setShortcutKeys,
    type GlobalShortcut, type InputClient, type KWinSession,
} from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";
import { owners, PLAN_BINDINGS, plasmaSession } from "../spike/plasma-shortcuts.js";

const SLASH = 53; // evdev KEY_SLASH; Shift+/ is "?" on the US layout

describeWithKWin("spike S5: Plasma's default shortcuts vs PLAN.md", () => {
    let session: KWinSession;
    let shortcuts: GlobalShortcut[];

    beforeAll(async () => {
        session = await plasmaSession("spike-s5-shortcuts");
        shortcuts = await globalShortcuts(session.bus);
    }, 120_000);

    afterAll(async () => {
        await session?.stop();
    });

    it("sees the components of a full Plasma session", () => {
        const components = new Set(shortcuts.map((s) => s.component));
        for (const c of ["kwin", "ksmserver", "plasmashell", "org.kde.krunner.desktop", "org.kde.spectacle.desktop", "org_kde_powerdevil", "kmix"]) {
            expect(components, c).toContain(c);
        }
    });

    for (const b of PLAN_BINDINGS) {
        it(`${b.key} (${b.action}): ${b.plasma.length ? b.plasma.join(", ") : "free"}`, () => {
            expect(owners(shortcuts, b.key)).toEqual(b.plasma);
        });
    }

    // KWin drops Shift from a key's modifiers when Shift produced the symbol
    // (Xkb::modifiersRelevantForGlobalShortcuts), so Meta+Shift+/ arrives as
    // Meta+?. Checked with the probe's key-check action and real key presses.
    it("matches Meta+Shift+/ to Meta+?, never to Meta+Shift+/", async () => {
        const probe = await Probe.load(session);
        const input: InputClient = await inputFor(session);
        let fired = 0;
        session.onLine((line) => { if (parseProbeLine(line)?.reason === "keyCheck") fired++; });

        await setShortcutKeys(session.bus, "kwin", PROBE_SHORTCUTS.keyCheck, ["Meta+Shift+/"]);
        await input.keyPress(SLASH, ["Meta", "Shift"]);
        // Shortcut signals reach the probe in order, so once this dump is
        // reported a key-check report would have arrived too.
        await probe.dump();
        expect(fired).toBe(0);

        await setShortcutKeys(session.bus, "kwin", PROBE_SHORTCUTS.keyCheck, ["Meta+?"]);
        const before = probe.latest().seq;
        await input.keyPress(SLASH, ["Meta", "Shift"]);
        await probe.waitFor((s) => s.reason === "keyCheck" && s.seq > before, { description: "Meta+? from Meta+Shift+/" });
    });
});
