// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Phase 0 spike S7: what a screen reader can see of the tab bar. KWin's Qt
// platform plugin provides Qt's AT-SPI bridge, so KWin's own QML windows
// (internal windows: the tab bar too) are exposed on the accessibility bus
// like any Qt app's, when accessibility is on (Orca turns it on; here
// QT_LINUX_ACCESSIBILITY_ALWAYS_ON). The test walks the AT-SPI tree as Orca
// would see it. Findings: KWIN-NOTES.md, entry 64.

import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, OVERLAY_PREFIX, Probe, SessionBus, sleep, type GValue } from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** AT-SPI state bit (ATSPI_STATE_SELECTED in atspi-constants.h). */
const SELECTED = 1 << 23;

interface Node { role: string; name: string; states: number; children: Node[] }

describeWithKWin("spike S7: the tab bar on the accessibility bus", () => {
    let session: KWinSession;
    let probe: Probe;

    beforeAll(async () => {
        session = await KWinSession.start({ name: "spike-s7-a11y", outputs: 1, width: 1280, height: 800, extraEnv: { QT_LINUX_ACCESSIBILITY_ALWAYS_ON: "1" } });
        probe = await Probe.load(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    /** The accessible tree under (dest, path), as roles, names and the first word of states. */
    async function tree(bus: SessionBus, dest: string, path: string, depth = 0): Promise<Node> {
        const iface = "org.a11y.atspi.Accessible";
        const [role] = await bus.call(dest, path, `${iface}.GetRoleName`);
        const name = await bus.property(dest, path, iface, "Name");
        const [states] = await bus.call(dest, path, `${iface}.GetState`);
        const [kids] = await bus.call(dest, path, `${iface}.GetChildren`);
        const children = depth > 4 ? [] : await Promise.all((kids as GValue[][]).map(([d, p]) => tree(bus, String(d), String(p), depth + 1)));
        return { role: String(role), name: String(name), states: (states as number[])[0] ?? 0, children };
    }

    it("internal windows are on the AT-SPI bus under the application kwin; Accessible roles and names come through", async () => {
        // D-Bus activation starts at-spi-bus-launcher on the session bus.
        const [address] = await session.bus.call("org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus.GetAddress");
        const bus = new SessionBus(String(address));
        await probe.invoke("createOverlay", {
            id: "bar", rect: { x: 100, y: 60, width: 400, height: 32 }, flags: ["FramelessWindowHint", "BypassWindowManagerHint"],
            normalLayer: true, tabs: ["Firefox", "Terminal"],
        });
        await probe.waitFor((s) => !!s.overlays.bar?.kwin, { description: "bar mapped" });
        let kwin: Node | undefined;
        for (const deadline = Date.now() + 10_000; !kwin?.children.length && Date.now() < deadline; await sleep(100)) {
            const desktop = await tree(bus, "org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root");
            kwin = desktop.children.find((app) => app.role === "application" && app.name === "kwin");
        }
        const frame = kwin?.children.find((w) => w.name === `${OVERLAY_PREFIX}bar`);
        expect(frame?.role).toBe("frame");
        const list = frame!.children.find((c) => c.role === "page tab list")!;
        expect(list.name).toBe(`${OVERLAY_PREFIX}bar`);
        expect(list.children.map((t) => [t.role, t.name, (t.states & SELECTED) !== 0])).toEqual([
            ["page tab", "Firefox", true],
            ["page tab", "Terminal", false],
        ]);
    });
});
