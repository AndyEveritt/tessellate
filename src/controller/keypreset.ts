// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The opt-in COSMIC key preset (PLAN.md, Keyboard shortcuts: Applying the
// preset): what applying it and restoring Plasma's shortcuts change, worked
// out from KGlobalAccel's bindings, and the record of the originals that
// makes Restore possible. No KWin and no D-Bus here: keypreset-dbus.ts reads
// the bindings, keeps the record and makes the changes.
//
// Apply gives each preset key (Shortcut.preset) to its Tessellate action and
// takes it from every other action that has it, and only those: each loses
// that key and keeps any others. Restore gives those keys back and takes
// them from Tessellate's actions again, keeping any change the user made
// since, unless another action has a key now, which it then leaves alone.
// KGlobalAccel calls a script can make set single keys only (KWIN-NOTES.md
// 135), so an action with a multi-key sequence (Meta+K, Meta+L, say) is
// never changed: the preset key it has is left with it.

import { SHORTCUTS } from "./shortcuts.js";

/** A key sequence: its keys' combined Qt key codes (modifiers | key), one to four. */
export type Sequence = readonly number[];

/** A KGlobalAccel action: its component's and its own unique and friendly names. */
export interface ActionId {
    readonly component: string;
    readonly action: string;
    readonly componentName: string;
    readonly actionName: string;
}

/** An action and its keys now (KGlobalAccel's shortcutKeys). `context`: KGlobalAccel's, "default" for nearly all. */
export interface Binding {
    readonly id: ActionId;
    readonly keys: readonly Sequence[];
    readonly context: string;
}

/** One key of the preset. */
export interface PresetKey {
    /** The Tessellate action that gets it (a ShortcutHandler's name, in KWin's component). */
    readonly action: string;
    /** That action's text in System Settings. */
    readonly text: string;
    readonly key: number;
    /** The key as Qt's portable text, e.g. "Meta+Shift+Left". */
    readonly keyText: string;
}

/** KGlobalAccel's component for a script's shortcuts (KWIN-NOTES.md 83). */
export const TESSELLATE_COMPONENT = "kwin";

const MODIFIERS: { [name: string]: number } = { Meta: 0x10000000, Ctrl: 0x04000000, Alt: 0x08000000, Shift: 0x02000000 };
const NAMED_KEYS: { [name: string]: number } = { Left: 0x01000012, Up: 0x01000013, Right: 0x01000014, Down: 0x01000015 };

/** A key's Qt code from its portable text ("Meta+Shift+Left"): modifiers, then an arrow, a letter or a digit. */
export function keyCode(text: string): number {
    const parts = text.split("+");
    const name = parts.pop() ?? "";
    let code = /^[A-Z0-9]$/.test(name) ? name.charCodeAt(0) : NAMED_KEYS[name];
    if (code === undefined) throw new Error(`No key code for ${text}`);
    for (const p of parts) {
        const bit = MODIFIERS[p];
        if (bit === undefined) throw new Error(`No modifier ${p} in ${text}`);
        code |= bit;
    }
    return code;
}

/** The preset: every action of SHORTCUTS with a preset key. */
export const PRESET: readonly PresetKey[] = SHORTCUTS.filter((s) => s.preset).map((s) => ({ action: s.name, text: s.text, key: keyCode(s.preset ?? ""), keyText: s.preset ?? "" }));

/** One action's keys before and after a change. */
export interface Change {
    readonly id: ActionId;
    readonly before: readonly Sequence[];
    readonly after: readonly Sequence[];
}

/** Why a preset key is left where it is. */
export type Blocked =
    | "unregistered" // Tessellate's action isn't registered with KGlobalAccel (it isn't running)
    | "sequence" // an action involved has a multi-key sequence, which would be lost
    | "context"; // an action that has it is in a KGlobalAccel context other than "default"

/** One preset key: who has it now, and whether it can be taken. */
export interface Taking {
    readonly key: PresetKey;
    /** The actions other than Tessellate's that have it now. */
    readonly from: readonly ActionId[];
    /** Tessellate's action has it already. */
    readonly has: boolean;
    readonly blocked: Blocked | null;
}

export interface ApplyPlan {
    readonly takings: readonly Taking[];
    /** Every action whose keys change, in no particular order (steps() orders them). */
    readonly changes: readonly Change[];
}

const idKey = (id: ActionId) => `${id.component}\u0000${id.action}`;
const sameSequence = (a: Sequence, b: Sequence) => a.length === b.length && a.every((k, i) => k === b[i]);
const hasSequence = (keys: readonly Sequence[], s: Sequence) => keys.some((k) => sameSequence(k, s));
const without = (keys: readonly Sequence[], s: Sequence) => keys.filter((k) => !sameSequence(k, s));
const minus = (a: readonly Sequence[], b: readonly Sequence[]) => a.filter((k) => !hasSequence(b, k));
/** Whether a and b are the same keys, in any order. */
export const sameKeys = (a: readonly Sequence[], b: readonly Sequence[]): boolean => minus(a, b).length === 0 && minus(b, a).length === 0;
/** Whether every key is a single key, so the D-Bus calls a script can make can write them back. */
const singleKeys = (b: Binding) => b.keys.every((s) => s.length === 1);

/**
 * Key sequences as Sequences: as DBusCall gives KGlobalAccel's QKeySequences
 * (each a struct of four codes, [[k0, k1, k2, k3]], 0 for none), or as the
 * record has them ([k0, ...]); null if not that shape.
 */
export function sequencesFrom(value: unknown): Sequence[] | null {
    if (!Array.isArray(value)) return null;
    const out: Sequence[] = [];
    for (const item of value) {
        const s: unknown = Array.isArray(item) && item.length === 1 && Array.isArray(item[0]) ? item[0] : item;
        if (!Array.isArray(s) || !s.every((k) => typeof k === "number" && Number.isInteger(k))) return null;
        const codes = (s as number[]).filter((k) => k !== 0);
        if (codes.length > 0 && !hasSequence(out, codes)) out.push(codes);
    }
    return out;
}

/**
 * What applying the preset changes, given the bindings of Tessellate's
 * preset actions and of every action that has a preset key.
 */
export function planApply(bindings: readonly Binding[], preset: readonly PresetKey[] = PRESET): ApplyPlan {
    const byId = new Map(bindings.map((b) => [idKey(b.id), b]));
    const after = new Map<string, Sequence[]>();
    const keysOf = (b: Binding) => after.get(idKey(b.id)) ?? b.keys.slice();
    const takings: Taking[] = [];
    for (const key of preset) {
        const seq = [key.key];
        const own = byId.get(idKey({ component: TESSELLATE_COMPONENT, action: key.action, componentName: "", actionName: "" }));
        const holders = bindings.filter((b) => b !== own && hasSequence(b.keys, seq));
        let blocked: Blocked | null = null;
        if (!own) blocked = "unregistered";
        else if (![own, ...holders].every(singleKeys)) blocked = "sequence";
        else if (holders.some((h) => h.context !== "default")) blocked = "context";
        const has = !!own && hasSequence(own.keys, seq);
        takings.push({ key, from: holders.map((h) => h.id), has, blocked });
        if (blocked || !own) continue;
        for (const h of holders) after.set(idKey(h.id), without(keysOf(h), seq));
        if (!hasSequence(keysOf(own), seq)) after.set(idKey(own.id), [...keysOf(own), seq]);
    }
    const changes: Change[] = [];
    for (const b of bindings) {
        const keys = after.get(idKey(b.id));
        if (keys && !sameKeys(keys, b.keys)) changes.push({ id: b.id, before: b.keys, after: keys });
    }
    return { takings, changes };
}

/**
 * The calls that make `changes`, in order, as System Settings makes them:
 * first every key that goes is taken away, then every action gets its new
 * keys, so no key is ever on two actions on the way.
 */
export function steps(changes: readonly Change[]): { id: ActionId; keys: Sequence[] }[] {
    const kept = (c: Change) => c.before.filter((k) => hasSequence(c.after, k));
    const first = changes.filter((c) => kept(c).length < c.before.length).map((c) => ({ id: c.id, keys: kept(c) }));
    const then = changes.filter((c) => !sameKeys(kept(c), c.after)).map((c) => ({ id: c.id, keys: c.after.slice() }));
    return [...first, ...then];
}

/**
 * The originals: every action the preset changed, with its keys before
 * Tessellate first changed it and after it last did. Written before any
 * change is made, with `complete` false, and set complete once all are
 * made, so an interrupted apply can still be restored.
 */
export interface PresetRecord {
    readonly version: 1;
    readonly complete: boolean;
    readonly changes: readonly Change[];
}

/** The record with `changes` added: an action already in it keeps its first `before`, the user's original. */
export function mergeRecord(old: PresetRecord | null, changes: readonly Change[], complete: boolean): PresetRecord {
    const merged = new Map((old?.changes ?? []).map((c) => [idKey(c.id), c]));
    for (const c of changes) {
        const was = merged.get(idKey(c.id));
        merged.set(idKey(c.id), { id: c.id, before: was ? was.before : c.before, after: c.after });
    }
    return { version: 1, complete, changes: Array.from(merged.values()) };
}

export function recordToText(record: PresetRecord): string {
    return JSON.stringify(record);
}

function actionIdFrom(value: unknown): ActionId | null {
    if (typeof value !== "object" || value === null) return null;
    const v = value as { [k: string]: unknown };
    const names = [v.component, v.action, v.componentName, v.actionName];
    if (!names.every((n) => typeof n === "string") || v.component === "" || v.action === "") return null;
    return { component: String(v.component), action: String(v.action), componentName: String(v.componentName), actionName: String(v.actionName) };
}

/** The record in `text`; null if it isn't one, which is never acted on. */
export function recordFromText(text: string): PresetRecord | null {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return null;
    }
    if (typeof value !== "object" || value === null) return null;
    const v = value as { [k: string]: unknown };
    if (v.version !== 1 || typeof v.complete !== "boolean" || !Array.isArray(v.changes)) return null;
    const changes: Change[] = [];
    for (const c of v.changes as unknown[]) {
        const cv = (typeof c === "object" && c !== null ? c : {}) as { [k: string]: unknown };
        const id = actionIdFrom(cv.id);
        const before = sequencesFrom(cv.before);
        const after = sequencesFrom(cv.after);
        if (!id || !before || !after) return null;
        changes.push({ id, before, after });
    }
    return { version: 1, complete: v.complete, changes };
}

/** Every key that `record` took from or gave to an action: whose holders restore must know. */
export function recordKeys(record: PresetRecord): Sequence[] {
    const out: Sequence[] = [];
    for (const c of record.changes) for (const k of [...minus(c.before, c.after), ...minus(c.after, c.before)]) if (!hasSequence(out, k)) out.push(k);
    return out;
}

export interface RestorePlan {
    readonly changes: readonly Change[];
    /** Keys not given back: another action has each now, or the action can't be written (a multi-key sequence) or is gone. */
    readonly skipped: readonly { readonly id: ActionId; readonly key: Sequence | null; readonly reason: "taken" | "sequence" | "unregistered" }[];
}

/**
 * What restoring Plasma's shortcuts changes, given the record and the
 * bindings of its actions and of every action with one of recordKeys().
 * Each action loses the keys the preset gave it and gets back those it
 * took, unless another action has one now (the user rebound it since).
 */
export function planRestore(record: PresetRecord, bindings: readonly Binding[]): RestorePlan {
    const byId = new Map(bindings.map((b) => [idKey(b.id), b]));
    const losing = new Map(record.changes.map((c) => [idKey(c.id), minus(c.after, c.before)]));
    const changes: Change[] = [];
    const skipped: RestorePlan["skipped"][number][] = [];
    for (const c of record.changes) {
        const now = byId.get(idKey(c.id));
        if (!now) {
            skipped.push({ id: c.id, key: null, reason: "unregistered" });
            continue;
        }
        if (!singleKeys(now)) {
            skipped.push({ id: c.id, key: null, reason: "sequence" });
            continue;
        }
        let keys = minus(now.keys, minus(c.after, c.before));
        for (const k of minus(c.before, c.after)) {
            if (hasSequence(keys, k)) continue;
            const taken = bindings.some((b) => b !== now && hasSequence(b.keys, k) && !hasSequence(losing.get(idKey(b.id)) ?? [], k));
            if (taken) skipped.push({ id: c.id, key: k, reason: "taken" });
            else keys = [...keys, k];
        }
        if (!sameKeys(keys, now.keys)) changes.push({ id: c.id, before: now.keys, after: keys });
    }
    return { changes, skipped };
}
