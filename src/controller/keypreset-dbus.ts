// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Applying the COSMIC key preset and restoring Plasma's shortcuts
// (keypreset.ts) through KGlobalAccel's D-Bus interface, as System Settings
// saves a shortcut (KWIN-NOTES.md 135), with the record of the originals
// kept in Tessellate's own state file (KWIN-NOTES.md 136). KeyPreset.qml
// gives it both, and calls it only when the user asks: the consent dialog's
// Apply, or the Restore action.
//
// Apply writes the record (marked incomplete) and reads it back before it
// changes anything, then makes the changes one by one, checks that
// KGlobalAccel has them, and marks the record complete; interrupted at any
// point, Restore still puts back what the user had. Restore removes the
// record only once every change is made and checked.

import {
    mergeRecord, planApply, planRestore, PRESET, recordFromText, recordKeys, recordToText, sameKeys, sequencesFrom, steps, TESSELLATE_COMPONENT,
    type ActionId, type ApplyPlan, type Binding, type Change, type PresetKey, type RestorePlan, type Sequence,
} from "./keypreset.js";

/**
 * KGlobalAccel (org.kde.kglobalaccel /kglobalaccel org.kde.KGlobalAccel)
 * as KeyPreset.qml calls it with DBusCall. Replies come on a later turn of
 * KWin's event loop; null or false: the call failed.
 */
export interface GlobalAccel {
    /** getGlobalShortcutsByKey(key): every action with exactly that key, as KGlobalShortcutInfo structs. */
    actionsWithKey(key: number, reply: (infos: unknown[] | null) => void): void;
    /** shortcutKeys([component, action, "", ""]): its key sequences, each four codes. */
    keys(component: string, action: string, reply: (sequences: unknown[] | null) => void): void;
    /** setForeignShortcut([component, action, componentName, actionName], keys): sets and saves its keys. */
    setKeys(id: ActionId, keys: number[], reply: (ok: boolean) => void): void;
}

/** Tessellate's state file (StateFile.qml): string values, read afresh each time. */
export interface StateStore {
    read(key: string): string;
    /** Writes the value to disk; true once it reads back the same. */
    write(key: string, value: string): boolean;
    remove(key: string): boolean;
}

/**
 * The preset's own shortcut actions (KeyPreset.qml), with no key: the
 * settings page and the applet trigger them with invokeShortcut. Names are
 * KGlobalAccel action ids, so they never change.
 */
export const KEY_PRESET_ACTIONS = {
    /** Opens the consent dialog; nothing changes until its Apply. */
    apply: { name: "Tessellate Apply Key Preset", text: "Tessellate: Apply COSMIC Keys…" },
    /** Puts back what the preset changed, at once. */
    restore: { name: "Tessellate Restore Plasma Shortcuts", text: "Tessellate: Restore Plasma Shortcuts" },
} as const;

/** The state file's key for the record, and for the consent dialog's answer. */
export const RECORD_KEY = "record";
export const ANSWERED_KEY = "answered";

export type PresetResult =
    | { readonly kind: "applied"; readonly changed: number; readonly plan: ApplyPlan }
    | { readonly kind: "restored"; readonly changed: number; readonly plan: RestorePlan }
    /** Restore with no record: nothing to put back. */
    | { readonly kind: "nothing" }
    | { readonly kind: "busy" }
    | { readonly kind: "failed"; readonly reason: string };

const MODIFIER_NAMES: [number, string][] = [[0x10000000, "Meta"], [0x04000000, "Ctrl"], [0x08000000, "Alt"], [0x02000000, "Shift"]];
const KEY_NAMES: { [code: number]: string } = { 0x01000012: "Left", 0x01000013: "Up", 0x01000014: "Right", 0x01000015: "Down" };

/** A key sequence as Qt's portable text, for the log. */
export function sequenceText(s: Sequence): string {
    return s.map((code) => {
        const key = code & 0x01ffffff;
        const name = KEY_NAMES[key] ?? (key >= 0x20 && key < 0x7f ? String.fromCharCode(key) : `0x${key.toString(16)}`);
        return [...MODIFIER_NAMES.filter(([bit]) => code & bit).map(([, n]) => n), name].join("+");
    }).join(", ");
}

const keysText = (keys: readonly Sequence[]) => (keys.length ? keys.map(sequenceText).join(" / ") : "none");

/** One KGlobalShortcutInfo (action, actionName, component, componentName, context, contextName, keys, defaultKeys) as an id and context. */
function infoFrom(info: unknown): { id: ActionId; context: string } | null {
    if (!Array.isArray(info) || info.length < 6 || !info.slice(0, 6).every((x) => typeof x === "string")) return null;
    const [action, actionName, component, componentName, context] = info as string[];
    return { id: { component: component!, action: action!, componentName: componentName!, actionName: actionName! }, context: context! };
}

/** Runs f(item, next) for each item in turn, then done; `stop(reason)` ends early instead. */
function each<T>(items: readonly T[], f: (item: T, next: () => void, stop: (reason: string) => void) => void, done: () => void, stop: (reason: string) => void): void {
    let i = 0;
    const next = (): void => {
        if (i >= items.length) {
            done();
            return;
        }
        const item = items[i]!;
        i++;
        f(item, next, stop);
    };
    next();
}

export class KeyPreset {
    private running = false;

    constructor(
        private readonly accel: GlobalAccel,
        private readonly store: StateStore,
        private readonly log: (message: string) => void,
        private readonly preset: readonly PresetKey[] = PRESET,
    ) {}

    /** Whether an apply or restore is under way. */
    get busy(): boolean {
        return this.running;
    }

    /** Whether there is a record: the preset was applied (or an apply was interrupted) and not restored. */
    get applied(): boolean {
        return this.store.read(RECORD_KEY) !== "";
    }

    /** Whether the consent dialog was answered (Apply, or Don't Ask Again). */
    get answered(): boolean {
        return this.store.read(ANSWERED_KEY) === "true";
    }

    answer(): void {
        if (!this.store.write(ANSWERED_KEY, "true")) this.log("Tessellate: could not save the key preset dialog's answer");
    }

    /** What apply would change now: for the consent dialog. null: KGlobalAccel didn't answer. */
    preview(done: (plan: ApplyPlan | null) => void): void {
        this.bindings(this.preset.map((p) => [p.key]), this.ownIds(), (bindings) => done(bindings ? planApply(bindings, this.preset) : null));
    }

    apply(done: (result: PresetResult) => void): void {
        this.start(done, (finish) => {
            const text = this.store.read(RECORD_KEY);
            const old = text === "" ? null : recordFromText(text);
            if (text !== "" && !old) return finish({ kind: "failed", reason: "the record of the original shortcuts can't be read; nothing changed" });
            this.bindings(this.preset.map((p) => [p.key]), this.ownIds(), (bindings) => {
                if (!bindings) return finish({ kind: "failed", reason: "KGlobalAccel didn't answer; nothing changed" });
                const plan = planApply(bindings, this.preset);
                for (const t of plan.takings) if (t.blocked) this.log(`Tessellate: key preset leaves ${t.key.keyText} where it is (${t.blocked})`);
                if (plan.changes.length === 0) {
                    // Nothing to change: no record to start, and an interrupted one is now complete.
                    if (old && !old.complete && !this.store.write(RECORD_KEY, recordToText(mergeRecord(old, [], true)))) this.log("Tessellate: could not mark the key preset's record complete");
                    return finish({ kind: "applied", changed: 0, plan });
                }
                const record = mergeRecord(old, plan.changes, false);
                if (!this.store.write(RECORD_KEY, recordToText(record))) return finish({ kind: "failed", reason: "the record of the original shortcuts couldn't be saved; nothing changed" });
                this.change(plan.changes, finish, () => {
                    if (!this.store.write(RECORD_KEY, recordToText(mergeRecord(record, [], true)))) this.log("Tessellate: could not mark the key preset's record complete");
                    finish({ kind: "applied", changed: plan.changes.length, plan });
                });
            });
        });
    }

    restore(done: (result: PresetResult) => void): void {
        this.start(done, (finish) => {
            const text = this.store.read(RECORD_KEY);
            if (text === "") return finish({ kind: "nothing" });
            const record = recordFromText(text);
            if (!record) return finish({ kind: "failed", reason: "the record of the original shortcuts can't be read; nothing changed" });
            this.bindings(recordKeys(record).filter((k) => k.length === 1), record.changes.map((c) => c.id), (bindings) => {
                if (!bindings) return finish({ kind: "failed", reason: "KGlobalAccel didn't answer; nothing changed" });
                const plan = planRestore(record, bindings);
                for (const s of plan.skipped) this.log(`Tessellate: Restore leaves ${s.id.component}/${s.id.action}${s.key ? ` without ${sequenceText(s.key)}` : ""} (${s.reason})`);
                this.change(plan.changes, finish, () => {
                    if (!this.store.remove(RECORD_KEY)) this.log("Tessellate: could not remove the key preset's record");
                    finish({ kind: "restored", changed: plan.changes.length, plan });
                });
            });
        });
    }

    /** Runs f unless busy; finish ends it, once, and anything f or a reply throws ends it as failed. */
    private start(done: (result: PresetResult) => void, f: (finish: (result: PresetResult) => void) => void): void {
        if (this.running) {
            done({ kind: "busy" });
            return;
        }
        this.running = true;
        let finished = false;
        const finish = (result: PresetResult): void => {
            if (finished) return;
            finished = true;
            this.running = false;
            if (result.kind === "failed") this.log(`Tessellate: key preset: ${result.reason}`);
            done(result);
        };
        try {
            f((r) => finish(r));
        } catch (err) {
            finish({ kind: "failed", reason: String(err) });
        }
    }

    private ownIds(): ActionId[] {
        return this.preset.map((p) => ({ component: TESSELLATE_COMPONENT, action: p.action, componentName: "", actionName: "" }));
    }

    /** The bindings of `ids` and of every action with one of `keys` (single keys); null if a call failed. */
    private bindings(keys: readonly Sequence[], ids: readonly ActionId[], done: (bindings: Binding[] | null) => void): void {
        const found: { id: ActionId; context: string }[] = ids.map((id) => ({ id, context: "default" }));
        const add = (x: { id: ActionId; context: string }) => {
            const i = found.findIndex((f) => f.id.component === x.id.component && f.id.action === x.id.action);
            if (i < 0) found.push(x);
            else if (found[i]!.id.componentName === "") found[i] = x;
        };
        const out: Binding[] = [];
        const failed = () => done(null);
        each(keys, (k, next, stop) => this.accel.actionsWithKey(k[0]!, (infos) => {
            if (!infos) return stop("");
            for (const info of infos) {
                const x = infoFrom(info);
                if (x) add(x);
            }
            next();
        }), () => each(found, (f, next, stop) => this.accel.keys(f.id.component, f.id.action, (reply) => {
            const keys = sequencesFrom(reply);
            if (!keys) return stop("");
            out.push({ id: f.id, keys, context: f.context });
            next();
        }), () => done(out), failed), failed);
    }

    /** Makes the changes in steps() order, then checks KGlobalAccel has each; finish(failed) if not. */
    private change(changes: readonly Change[], finish: (result: PresetResult) => void, then: () => void): void {
        const fail = (reason: string) => finish({ kind: "failed", reason });
        each(steps(changes), (s, next, stop) => {
            this.log(`Tessellate: key preset sets ${s.id.component}/${s.id.action} to ${keysText(s.keys)}`);
            this.accel.setKeys(s.id, s.keys.map((k) => k[0]!), (ok) => (ok ? next() : stop(`KGlobalAccel refused ${s.id.component}/${s.id.action}; Restore puts back what changed`)));
        }, () => each(changes, (c, next, stop) => this.accel.keys(c.id.component, c.id.action, (reply) => {
            const keys = sequencesFrom(reply);
            if (keys && sameKeys(keys, c.after)) next();
            else stop(`KGlobalAccel has ${c.id.component}/${c.id.action} on ${keys ? keysText(keys) : "?"}, not ${keysText(c.after)}; Restore puts back what changed`);
        }), then, fail), fail);
    }
}
