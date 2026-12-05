// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { testWindowArgs } from "../harness/clients.js";
import { cvtMode, kwinArgs, kwinAtLeast, layoutModeArgs, outputConfig, rendersWithOpenGL, sessionEnv, xwaylandScale, type KWinVersion, type SessionDirs } from "../harness/session.js";

const KWIN_6_8: KWinVersion = [6, 8, 3];
const KWIN_6_7: KWinVersion = [6, 7, 5];

const dirs: SessionDirs = {
    root: "/t", runtime: "/t/runtime", home: "/t/home", config: "/t/home/.config",
    data: "/t/home/.local/share", cache: "/t/home/.cache", state: "/t/home/.local/state",
};

describe("kwinArgs", () => {
    it("defaults to one 1920x1080 virtual output without Xwayland", () => {
        expect(kwinArgs({}, "sock")).toEqual([
            "--virtual", "--no-lockscreen", "--socket", "sock",
            "--output-count", "1", "--width", "1920", "--height", "1080", "--scale", "1",
        ]);
    });

    it("passes outputs, size, scale and Xwayland through", () => {
        const args = kwinArgs({ outputs: 2, width: 1280, height: 800, scale: 1.5, xwayland: true }, "s");
        expect(args).toEqual(expect.arrayContaining(["--output-count", "2", "--width", "1280", "--height", "800", "--scale", "1.5", "--xwayland"]));
    });

    it("keeps the screen locker only when asked", () => {
        expect(kwinArgs({ lockscreen: true }, "s")).not.toContain("--no-lockscreen");
    });
});

describe("xwaylandScale", () => {
    it("is the largest output scale, as KWin writes it to kwinrc", () => {
        expect(xwaylandScale({})).toBe("1");
        expect(xwaylandScale({ scale: 1.25 })).toBe("1.25");
        expect(xwaylandScale({ layout: [{ x: 0, y: 0, width: 800, height: 600, scale: 2 }, { x: 800, y: 0, width: 800, height: 600 }] })).toBe("2");
    });
});

describe("sessionEnv", () => {
    it("isolates the session from the developer's desktop", () => {
        const env = sessionEnv(dirs, "unix:path=/t/bus", "sock", {});
        expect(env).toMatchObject({
            HOME: "/t/home",
            XDG_RUNTIME_DIR: "/t/runtime",
            XDG_CONFIG_HOME: "/t/home/.config",
            DBUS_SESSION_BUS_ADDRESS: "unix:path=/t/bus",
            WAYLAND_DISPLAY: "sock",
            QT_FORCE_STDERR_LOGGING: "1",
        });
        expect(env).not.toHaveProperty("DISPLAY");
        expect(env).not.toHaveProperty("QT_QPA_PLATFORM"); // KWin picks its own; clients get "wayland"
    });

    it("applies compose and extra env", () => {
        const env = sessionEnv(dirs, "a", "s", { compose: "Q", extraEnv: { FOO: "1" } });
        expect(env.KWIN_COMPOSE).toBe("Q");
        expect(env.FOO).toBe("1");
    });
});

describe("older KWins", () => {
    it("compares versions by major and minor", () => {
        expect(kwinAtLeast(KWIN_6_8, 6, 8)).toBe(true);
        expect(kwinAtLeast(KWIN_6_7, 6, 8)).toBe(false);
        expect(kwinAtLeast([7, 0, 0], 6, 8)).toBe(true);
        expect(kwinAtLeast([6, 7, 4], 6, 7, 5)).toBe(false);
        expect(kwinAtLeast([6, 7, 5], 6, 7, 5)).toBe(true);
    });

    it("renders with OpenGL headless from 6.8 only", () => {
        expect(rendersWithOpenGL(KWIN_6_8)).toBe(true);
        expect(rendersWithOpenGL(KWIN_6_7)).toBe(false);
    });

    it("writes a layout's custom modes in the format of the KWin that reads them", () => {
        const layout = { layout: [{ x: 0, y: 0, width: 800, height: 600, scale: 2 }] };
        const modeOf = (config: unknown) => (config as { data: { mode: unknown }[] }[])[0]?.data[0]?.mode;
        expect(modeOf(outputConfig(layout, KWIN_6_8))).toEqual({ basic: { width: 1600, height: 1200, refreshRate: 60000 }, flags: 10 });
        // cvt 1600 1200 60: 161.00 MHz, htotal 2160, vtotal 1245.
        expect(modeOf(outputConfig(layout, KWIN_6_7))).toEqual({ width: 1600, height: 1200, refreshRate: 59869, flags: 10 });
        expect(modeOf(outputConfig(layout, [6, 6, 5]))).toEqual({ width: 1600, height: 1200, refreshRate: 60000, flags: 10 });
        expect(() => outputConfig(layout, [6, 5, 5])).toThrow(/no custom modes/);
    });

    it("switches a 6.6 session to its layout's modes once KWin has made them", () => {
        const layout = { layout: [{ x: 0, y: 0, width: 800, height: 600, scale: 2 }, { x: 800, y: 0, width: 896, height: 1600 }] };
        expect(layoutModeArgs(layout, [6, 6, 5])).toEqual([
            "output.Virtual-0.mode.1600x1200@60", "output.Virtual-0.position.0,0",
            "output.Virtual-1.mode.896x1600@60", "output.Virtual-1.position.800,0",
        ]);
        expect(layoutModeArgs(layout, KWIN_6_7)).toEqual([]);
        expect(layoutModeArgs({ outputs: 2 }, [6, 6, 5])).toEqual([]);
    });
});

describe("cvtMode", () => {
    it("is libxcvt's mode, its refresh rate rounded as KWin 6.7's OutputModeline::custom does", () => {
        const modeline = 'Modeline "3440x1440_60.00"  419.50  3440 3696 4064 4688  1440 1443 1453 1493 -hsync +vsync\n';
        expect(cvtMode(3440, 1440, modeline)).toEqual({ width: 3440, height: 1440, refreshRate: 59936 });
        // cvt 1360 768 60: libxcvt's one exception to whole multiples of 8.
        const laptop = 'Modeline "1360x768_60.00"   84.75  1366 1431 1567 1776  768 771 781 798 -hsync +vsync\n';
        expect(cvtMode(1366, 768, laptop)).toEqual({ width: 1366, height: 768, refreshRate: 59799 });
    });

    it("rounds the width down as libxcvt does, which a 6.7 layout refuses", () => {
        expect(cvtMode(900, 1600)).toMatchObject({ width: 896, height: 1600 });
        expect(cvtMode(1366, 768)).toMatchObject({ width: 1366, height: 768 });
        expect(() => outputConfig({ layout: [{ x: 0, y: 0, width: 900, height: 1600 }] }, KWIN_6_7)).toThrow(/multiple of 8/);
    });
});

describe("testWindowArgs", () => {
    it("encodes every option as --tw- flags", () => {
        expect(testWindowArgs({ title: "a b", width: 800, height: 600, minWidth: 300, minHeight: 200, fixed: true, dialog: true, color: "red" }))
            .toEqual([
                "--tw-title=a b", "--tw-width=800", "--tw-height=600", "--tw-min-width=300",
                "--tw-min-height=200", "--tw-fixed", "--tw-dialog", "--tw-color=red",
            ]);
    });
});
