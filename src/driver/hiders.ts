// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Who hid each app's title bars last: Tessellate (hideTitleBars) or the
// user (the window menu, a rule), by app id, kept across logouts in
// Tessellate's state file (the controller reads and writes it, as it does
// held.ts's roots). KWin saves a hidden title bar in session data
// (KWIN-NOTES.md 195), so a window can come back without one; the driver
// takes such a window of an app Tessellate hid last as one it hid itself,
// and gives it back as it would its own (Driver.adopt). Pure: no KWin.

/** Who hid an app's title bars last. */
export type Hider = "tessellate" | "user";

/** The format's version; a document of another is read as nothing kept. */
export const HIDERS_VERSION = 1;

/**
 * How many apps are kept, the most recently noted: a title bar Tessellate
 * hid on an app noted longer ago is left as it comes back. Never dropped
 * sooner: a window closed hidden keeps its title bar hidden in session data
 * however many of its app's windows get theirs back since.
 */
export const HIDERS_KEPT = 64;

/** The record, oldest first: noting an app moves it to the end. */
export class Hiders {
    private readonly apps = new Map<string, Hider>();

    constructor(entries: [string, Hider][] = []) {
        for (const [app, by] of entries) this.note(app, by);
    }

    /** Who hid app's title bars last, if it is kept. */
    of(app: string): Hider | undefined {
        return this.apps.get(app);
    }

    /** by hid a title bar of app just now. */
    note(app: string, by: Hider): void {
        this.apps.delete(app);
        this.apps.set(app, by);
        while (this.apps.size > HIDERS_KEPT) {
            const oldest = this.apps.keys().next();
            if (oldest.done) break;
            this.apps.delete(oldest.value);
        }
    }

    /** The document the controller saves; "" (nothing) while no app is kept. */
    serialise(): string {
        if (this.apps.size === 0) return "";
        const apps: [string, Hider][] = [];
        this.apps.forEach((by, app) => apps.push([app, by]));
        return JSON.stringify({ version: HIDERS_VERSION, apps });
    }
}

/**
 * What Hiders.serialise wrote. Reading never throws: anything but a
 * document of this version is nothing kept, with the reason in problem;
 * within one, an entry that isn't well formed is dropped on its own.
 */
export function parseHiders(raw: string): { hiders: Hiders; problem: string | null } {
    if (raw === "") return { hiders: new Hiders(), problem: null };
    let doc: unknown;
    try {
        doc = JSON.parse(raw);
    } catch {
        return { hiders: new Hiders(), problem: "not JSON" };
    }
    if (typeof doc !== "object" || doc === null || (doc as { version?: unknown }).version !== HIDERS_VERSION || !Array.isArray((doc as { apps?: unknown }).apps)) {
        return { hiders: new Hiders(), problem: `not a version ${HIDERS_VERSION} document` };
    }
    const list = (doc as { apps: unknown[] }).apps;
    const entries = list.filter((e): e is [string, Hider] => Array.isArray(e) && e.length === 2 && typeof e[0] === "string" && e[0] !== "" && (e[1] === "tessellate" || e[1] === "user"));
    return { hiders: new Hiders(entries), problem: entries.length === list.length ? null : "some apps dropped" };
}
