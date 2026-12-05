// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { unsupported } from "./support.js";

const kwin67 = { currentDesktopForScreen: () => null };

describe("unsupported", () => {
    it("lets Tessellate start in KWin 6.7 and later on Wayland", () => {
        expect(unsupported(kwin67, "wayland-org.kde.kwin.qpa")).toBeUndefined();
    });
    it("refuses KWin before 6.7, which has no currentDesktopForScreen", () => {
        expect(unsupported({}, "wayland-org.kde.kwin.qpa")).toBe("Tessellate needs Plasma 6.7 or later");
    });
    it("refuses KWin's X11 session, whatever its version", () => {
        expect(unsupported(kwin67, "xcb")).toBe("Tessellate needs a Plasma Wayland session");
        expect(unsupported({}, "xcb")).toBe("Tessellate needs a Plasma Wayland session");
    });
});
