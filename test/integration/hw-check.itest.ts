// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// test/hw-check (the real-hardware checklist) against a headless KWin: its
// Python probe driver.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, REPO_ROOT } from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

describeWithKWin("hw-check: the real-hardware checklist", () => {
    let session: KWinSession;

    beforeAll(async () => {
        session = await KWinSession.start({ name: "hw-check-itest", outputs: 2, width: 1280, height: 800 });
    });

    afterAll(async () => {
        await session?.stop();
    });

    const busCall = (...args: string[]) => promisify(execFile)("gdbus", ["call", "--session", ...args], { env: session.clientEnv });
    const probeLoaded = async () => (await busCall("--dest", "org.kde.KWin", "--object-path", "/Scripting",
        "--method", "org.kde.kwin.Scripting.isScriptLoaded", "tessellate-probe")).stdout.trim() === "(true,)";

    it("probe.py loads the probe, passes any text, reports errors and unloads it", async () => {
        const script = [
            "import json, sys", "sys.path.insert(0, 'test/hw-check')", "from probe import Probe, ProbeError",
            "p = Probe()", "p.load()", "print(json.dumps(p.invoke('tree'))[:20])",
            "try:", "    p.invoke('activate', {'caption': 'no \"such\", \\\\window; x=1 [\u00e9]'})",
            "except ProbeError as e:", "    print(e)",
            "p.unload()", "p.remove_files()",
        ].join("\n");
        const { stdout } = await promisify(execFile)("python3", ["-c", script], { env: session.clientEnv, cwd: REPO_ROOT });
        expect(stdout.split("\n")[0]).toMatch(/^\{"dir": "[hvf]", "rel"/);
        expect(stdout).toContain('failed: Error: no window no "such", \\window; x=1 [\u00e9]\n');
        expect(await probeLoaded()).toBe(false);
    });
});
