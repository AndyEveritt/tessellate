// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { testWindowArgs } from "../harness/clients.js";
import { kwinArgs, sessionEnv, xwaylandScale, type SessionDirs } from "../harness/session.js";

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

describe("testWindowArgs", () => {
    it("encodes every option as --tw- flags", () => {
        expect(testWindowArgs({ title: "a b", width: 800, height: 600, minWidth: 300, minHeight: 200, fixed: true, dialog: true, color: "red" }))
            .toEqual([
                "--tw-title=a b", "--tw-width=800", "--tw-height=600", "--tw-min-width=300",
                "--tw-min-height=200", "--tw-fixed", "--tw-dialog", "--tw-color=red",
            ]);
    });
});
