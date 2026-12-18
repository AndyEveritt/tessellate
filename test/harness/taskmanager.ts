// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Plasma's view of the virtual desktops: libtaskmanager's
// VirtualDesktopInfo, which Plasma's pager, task manager and the panel
// applet read the desktops from, in a client of its own (the qml runtime).
// It reports the desktops' ids and names in the order it has them each
// time they change, so a test can compare that order with KWin's
// (KWIN-NOTES.md 209).

import { writeFileSync } from "node:fs";
import path from "node:path";
import { resolveQmlRuntime } from "./clients.js";
import { until } from "./package.js";
import type { KWinSession } from "./session.js";

const OBSERVER = `import QtQuick
import org.kde.taskmanager as TaskManager

Window {
    id: root
    visible: false
    function report() {
        console.log("DESKTOP_ORDER " + JSON.stringify({ ids: info.desktopIds.map(String), names: info.desktopNames.map(String) }));
    }
    TaskManager.VirtualDesktopInfo {
        id: info
        onDesktopIdsChanged: root.report()
        onDesktopNamesChanged: root.report()
        onDesktopPositionsChanged: root.report()
        onNumberOfDesktopsChanged: root.report()
    }
    Component.onCompleted: report()
}
`;

/** libtaskmanager's desktops, in its order. */
export interface TaskManagerDesktops {
    ids: string[];
    names: string[];
}

export class DesktopOrder {
    /** Every report, the last the latest. */
    readonly reports: TaskManagerDesktops[] = [];

    private constructor(private readonly session: KWinSession) {}

    /** Starts the client; resolves once it has reported. */
    static async start(session: KWinSession): Promise<DesktopOrder> {
        const order = new DesktopOrder(session);
        const file = path.join(session.artifactsDir, "desktop-order.qml");
        writeFileSync(file, OBSERVER);
        session.spawnClient(resolveQmlRuntime(), [file], {}, {
            log: (line) => {
                const at = line.indexOf("DESKTOP_ORDER ");
                if (at >= 0) order.reports.push(JSON.parse(line.slice(at + "DESKTOP_ORDER ".length)) as TaskManagerDesktops);
                return true;
            },
        });
        await until(session, "libtaskmanager's first report", () => order.reports.length > 0, 30_000);
        return order;
    }

    latest(): TaskManagerDesktops | undefined {
        return this.reports[this.reports.length - 1];
    }

    /**
     * Waits until the client knows `count` desktops and the name of each:
     * it has then bound every desktop and had its position, which KWin sends
     * before its name's done (plasmavirtualdesktop.cpp bind_resource), so
     * its order is all it will be until KWin's next done. Returns it.
     */
    async settled(count: number): Promise<TaskManagerDesktops> {
        await until(this.session, `libtaskmanager to know ${count} named desktops`, () => {
            const d = this.latest();
            return !!d && d.ids.length === count && d.names.every((n) => n !== "");
        }, 30_000);
        return this.latest()!;
    }
}
