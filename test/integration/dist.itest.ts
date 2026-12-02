// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The release tarball (`make dist`, tools/dist.py) and the install step the
// distro recipes in packaging/ run from it: the tarball is the same bytes
// each time, unpacked it installs the script, its effect and the panel
// applet under a fake /usr/share with no Node, and a KWin with that folder
// on XDG_DATA_DIRS runs them as system-wide packages: the script starts at
// login when enabled in kwinrc, and finds and loads its effect
// (KWIN-NOTES.md 147); Plasma's package loader finds the applet there.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { gvString, KWinSession, REPO_ROOT } from "../harness/index.js";
import { messagesFromPackage, packageIfStale, run, scripting, STARTED, until, withPackageLock } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const LOADED = "Tessellate loaded its animation effect";

describeWithKWin("the release tarball and the distro packages' install step", () => {
    const work = path.join(REPO_ROOT, "test-artifacts/.build/dist");
    const version = (JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as { version: string }).version;
    const top = `tessellate-${version}`;
    const tarball = (run: string) => path.join(work, run, `${top}.tar.gz`);
    /** The fake prefix's /usr/share. */
    const datadir = path.join(work, "root/usr/share");
    let session: KWinSession;

    beforeAll(async () => {
        rmSync(work, { recursive: true, force: true });
        await withPackageLock(async () => {
            await packageIfStale();
            // Uncommitted changes are fine here: the test checks the tool, not a release.
            for (const out of ["a", "b"]) {
                await run("python3", ["tools/dist.py", "tarball", "--allow-dirty", "--out", path.join(work, out)], { TESSELLATE_PACKAGE_LOCK: "" });
            }
        });
        mkdirSync(path.join(work, "unpacked"));
        await run("tar", ["-xzf", tarball("a"), "-C", path.join(work, "unpacked")]);
        // As the recipes do: the unpacked tarball's own tool, which needs neither git nor Node.
        await run("python3", [path.join(work, "unpacked", top, "tools/dist.py"), "install", "--destdir", path.join(work, "root")]);
        session = await KWinSession.start({
            name: "dist", outputs: 1, animations: 1,
            // Enabled, as System Settings saves it: KWin starts it with the session.
            kwinrc: ["[Plugins]", "tessellateEnabled=true"],
            extraEnv: { XDG_DATA_DIRS: `${datadir}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}` },
        });
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("is reproducible: two runs give the same bytes", () => {
        expect(createHash("sha256").update(readFileSync(tarball("a"))).digest("hex"))
            .toBe(createHash("sha256").update(readFileSync(tarball("b"))).digest("hex"));
    });

    it("holds the sources and the built packages, owned by root, under one folder", async () => {
        const listing = (await run("tar", ["--numeric-owner", "-tvzf", tarball("a")])).trim().split("\n");
        const names = listing.map((l) => l.split(/\s+/).at(-1)!);
        expect(names.every((n) => n === `${top}/` || n.startsWith(`${top}/`))).toBe(true);
        expect(listing.every((l) => l.split(/\s+/)[1] === "0/0")).toBe(true);
        for (const file of ["README.md", "src/main.ts", "package/metadata.json", "LICENSES/GPL-2.0-or-later.txt", "packaging/arch/PKGBUILD",
            "packaging/rpm/kwin-tessellate.spec", "tools/dist.py", "build/tessellate/contents/code/main.mjs",
            "build/tessellate/metadata.json", "build/tessellate-anim/contents/code/main.js",
            "build/tessellate-toggle/contents/code/applet.mjs", "build/tessellate-toggle/contents/ui/main.qml"]) {
            expect(names).toContain(`${top}/${file}`);
        }
        expect(names.filter((n) => n.includes("/.") || n.includes("node_modules") || n.endsWith(".kwinscript") || n.endsWith(".plasmoid"))).toEqual([]);
    });

    it("writes the recipes with the version and the tarball's checksum", () => {
        const sum = createHash("sha256").update(readFileSync(tarball("a"))).digest("hex");
        const pkgbuild = readFileSync(path.join(work, "a/PKGBUILD"), "utf8");
        expect(pkgbuild).toContain(`\n_version=${version}\n`);
        expect(pkgbuild).toContain(`\npkgver=${version.replace(/-/g, "")}\n`);
        expect(pkgbuild).toContain(`\nsha256sums=('${sum}')\n`);
        const spec = readFileSync(path.join(work, "a/kwin-tessellate.spec"), "utf8");
        expect(spec).toMatch(new RegExp(`\\nVersion: +${version.replace(/-/g, "~")}\\n`));
        expect(spec).toContain(`\n%global upstream_version ${version}\n`);
    });

    it("installs the packages where KWin and Plasma find system-wide ones", async () => {
        for (const file of ["kwin/scripts/tessellate/metadata.json", "kwin/scripts/tessellate/contents/ui/main.qml",
            "kwin/scripts/tessellate/contents/code/main.mjs", "kwin/effects/tessellate-anim/metadata.json",
            "kwin/effects/tessellate-anim/contents/code/main.js", "plasma/plasmoids/org.tessellate.toggle/metadata.json",
            "plasma/plasmoids/org.tessellate.toggle/contents/code/applet.mjs"]) {
            expect(existsSync(path.join(datadir, file)), file).toBe(true);
        }
        // Nothing in the session's own data folder: KWin can only run the system-wide copy.
        expect(existsSync(path.join(session.dirs.data, "kwin"))).toBe(false);
        // KPackage, which plasmashell finds applets with, lists it among the system-wide ones.
        const applets = await run("kpackagetool6", ["--type=Plasma/Applet", "--list", "--global"], { XDG_DATA_DIRS: datadir, XDG_DATA_HOME: session.dirs.data });
        expect(applets).toContain("org.tessellate.toggle");
    });

    it("starts with KWin when enabled, and loads its effect from the system-wide package", async () => {
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        expect(await scripting(session, "isScriptLoaded", "tessellate")).toBe(true);
        await until(session, LOADED, () => session.lines.some((l) => l.endsWith(LOADED)));
        const [loaded] = await session.bus.call("org.kde.KWin", "/Effects", "org.kde.kwin.Effects.isEffectLoaded", [gvString("tessellate-anim")]);
        expect(loaded).toBe(true);
        expect(messagesFromPackage(session)).toEqual([]);
        expect(session.lines.filter((l) => l.includes("contents/code/main.js"))).toEqual([]);
    });
});
