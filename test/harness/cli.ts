// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Start a headless KWin session by hand, for spikes and debugging:
//   npm run session -- --outputs 2 --scale 1.5 --probe
//   npm run session -- --layout "0,0,3440x1440 1392,1440,2048x1280@1.25" --probe
//   npm run session -- --probe --animations 1   (KWin's effects run, at normal speed)
// Prints the environment to attach clients, gdbus and kpackagetool6 to it,
// and writes it to session.json in the artifacts folder for `make dev`
// (tools/kwinscript.py), then keeps running until Ctrl+C. Probe reports are
// echoed live.

import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { Probe } from "./probe.js";
import { KWinSession, type OutputLayout } from "./session.js";

const { values } = parseArgs({
    options: {
        outputs: { type: "string", default: "1" },
        width: { type: "string", default: "1920" },
        height: { type: "string", default: "1080" },
        scale: { type: "string", default: "1" },
        /** Each output as x,y,WxH[@scale] in logical px, space-separated; replaces the four above. */
        layout: { type: "string" },
        xwayland: { type: "boolean", default: false },
        probe: { type: "boolean", default: false },
        name: { type: "string", default: "manual" },
        compose: { type: "string" },
        /** Animation speed factor (1 normal, larger slower); default none. */
        animations: { type: "string" },
    },
});

/** "x,y,WxH[@scale] ..." as OutputLayouts. */
function parseLayout(text: string): OutputLayout[] {
    return text.trim().split(/\s+/).map((o) => {
        const m = /^(-?\d+),(-?\d+),(\d+)x(\d+)(?:@([\d.]+))?$/.exec(o);
        if (!m) throw new Error(`--layout: "${o}" is not x,y,WxH[@scale]`);
        return { x: Number(m[1]), y: Number(m[2]), width: Number(m[3]), height: Number(m[4]), scale: m[5] === undefined ? 1 : Number(m[5]) };
    });
}

const session = await KWinSession.start({
    layout: values.layout === undefined ? undefined : parseLayout(values.layout),
    outputs: Number(values.outputs),
    width: Number(values.width),
    height: Number(values.height),
    scale: Number(values.scale),
    xwayland: values.xwayland,
    name: values.name,
    compose: values.compose,
    animations: values.animations === undefined ? undefined : Number(values.animations),
});

if (values.probe) {
    await Probe.load(session);
    session.onLine((line) => {
        if (line.includes("TESSELLATE_PROBE ")) console.log(line);
    });
}

const env = Object.fromEntries(
    ["WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "QT_QPA_PLATFORM", "XDG_CONFIG_HOME", "XDG_DATA_HOME"]
        .map((k) => [k, session.clientEnv[k] ?? ""]),
);
const exports = Object.entries(env).map(([k, v]) => `export ${k}='${v}'`).join("\n");
const sessionFile = path.join(session.artifactsDir, "session.json");
writeFileSync(sessionFile, JSON.stringify({ env, log: path.join(session.artifactsDir, "kwin.log") }, null, 2) + "\n");

console.log(`
Headless KWin is running (socket ${session.socket}). In another shell:

${exports}

Then, for example:
  qml6 test/fixtures/test-window.qml -- --tw-title=hello
  gdbus call --session --dest org.kde.kglobalaccel --object-path /component/kwin \\
       --method org.kde.kglobalaccel.Component.invokeShortcut "'TessellateProbe Dump'"
  spectacle -b -n -f -o /tmp/shot.png
  make dev    # (re)load Tessellate from this checkout

KWin log: ${session.artifactsDir}/kwin.log
Ctrl+C to stop.
`);

const shutdown = async (): Promise<void> => {
    rmSync(sessionFile, { force: true });
    await session.stop();
    process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
