// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's state file in the session (package/contents/ui/StateFile.qml:
// $XDG_CONFIG_HOME/tessellaterc, written with QtCore's Settings), read and
// written through the probe with the same Settings, so the test sees it
// exactly as Tessellate does.

import type { Probe } from "./probe.js";
import { sleep } from "./session.js";

const settings = (group: string, body: string) =>
    `import QtQuick\nimport QtCore\nQtObject { property Settings s: Settings { location: StandardPaths.writableLocation(StandardPaths.GenericConfigLocation) + "/tessellaterc"; category: ${JSON.stringify(group)} }\n property var value: ${body} }`;

/** The value of `key` in `group` ("" if none). */
export async function tessellateState(probe: Probe, group: string, key: string): Promise<string> {
    return String(await probe.invoke("evalQml", { qml: settings(group, `(s.sync(), String(s.value(${JSON.stringify(key)}, "")))`) }));
}

/** Writes `value` to `key` in `group`, synced to disk. */
export async function setTessellateState(probe: Probe, group: string, key: string, value: string): Promise<void> {
    await probe.invoke("evalQml", { qml: settings(group, `(s.setValue(${JSON.stringify(key)}, ${JSON.stringify(value)}), s.sync(), "")`) });
}

/** Polls `check` until it holds; on timeout the error says what was awaited. */
export async function eventually(description: string, check: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
    for (const deadline = Date.now() + timeoutMs; !(await check()); await sleep(100)) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${description}`);
    }
}
