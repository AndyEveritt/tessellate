// SPDX-FileCopyrightText: 2022 Marco Martin <mart@kde.org>
// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test double (not shipped): KWin's custom-tile tree with KWin 6.8.3's real
// semantics, for the driver's unit tests. Tiles implement kwin-api's
// RootTile (plus kwin.ts); windows, outputs, desktops and the workspace are
// kwin-api objects whose unmodelled members throw when used. The tile code
// is a port of src/tiles/customtile.cpp and tile.cpp at v6.8.3, so quirks
// come along: see KWIN-NOTES.md 1-6 and 21-26. conformance.testing.ts holds
// the scenarios that check it against a real KWin.
//
// Not modelled (they throw): floating layouts, quick tiles, half-maximised
// windows. For the controller's tests it also has the workspace's and
// windows' signals, window types, outputs, activities, desktop switches
// (which change no tile: tilemanager.cpp only re-emits rootTileChanged),
// and interactive moves by the pointer as spike S2 saw them (KWIN-NOTES.md
// 30-35): the signals, the cursor, KWin's outline and Escape, though not
// where the window goes under the pointer.

import { Edge, LayoutDirection, type Output, type RootTile, type Tile, type VirtualDesktop, type Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { QPoint, QRect, QSize, Signal } from "kwin-api/qt";
import type {} from "./kwin.js";

/** KWin's RectF: edges, not position and size, so setting one edge keeps the others (core/rect.h). */
class RectF {
    constructor(public left = 0, public top = 0, public right = 0, public bottom = 0) {}

    static of(r: QRect): RectF {
        return new RectF(r.x, r.y, r.x + r.width, r.y + r.height);
    }

    get width(): number { return this.right - this.left; }
    get height(): number { return this.bottom - this.top; }
    setWidth(w: number): void { this.right = this.left + w; }
    setHeight(h: number): void { this.bottom = this.top + h; }
    moveLeft(x: number): void { this.right += x - this.left; this.left = x; }
    moveTop(y: number): void { this.bottom += y - this.top; this.top = y; }
    centerX(): number { return this.left + this.width / 2; }
    centerY(): number { return this.top + this.height / 2; }
    copy(): RectF { return new RectF(this.left, this.top, this.right, this.bottom); }
    isEmpty(): boolean { return this.left >= this.right || this.top >= this.bottom; }
    contains(x: number, y: number): boolean { return this.left <= x && x < this.right && this.top <= y && y < this.bottom; }
    equals(o: RectF): boolean { return this.left === o.left && this.top === o.top && this.right === o.right && this.bottom === o.bottom; }
    toQRect(): QRect { return { x: this.left, y: this.top, width: this.width, height: this.height }; }

    intersected(o: RectF): RectF {
        if (this.isEmpty() || o.isEmpty()) return new RectF();
        const r = new RectF(Math.max(this.left, o.left), Math.max(this.top, o.top), Math.min(this.right, o.right), Math.min(this.bottom, o.bottom));
        return r.left >= r.right || r.top >= r.bottom ? new RectF() : r;
    }
}

/** ClientAreaOption values the fake answers (kwin-api enums.ts). */
const MAXIMIZE_AREA = 2;
const FULL_SCREEN_AREA = 4;

/** std::round: halves away from zero. */
const round = (x: number): number => Math.sign(x) * Math.round(Math.abs(x));

type Handler = (...args: never[]) => void;

/** A Qt signal: handlers run synchronously, in connection order. */
class FakeSignal<T extends Handler> implements Signal<T> {
    private handlers: T[] = [];
    connect(handler: T): void { this.handlers.push(handler); }
    disconnect(handler: T): void { this.handlers = this.handlers.filter((h) => h !== handler); }
    emit(...args: Parameters<T>): void {
        for (const h of this.handlers.slice()) (h as (...a: Parameters<T>) => void)(...args);
    }
    get connections(): number { return this.handlers.length; }
}

/** Handlers connected to the FakeSignals that are properties of o. */
function connectionsOf(o: object): number {
    return Object.values(o).reduce<number>((n, v) => n + (v instanceof FakeSignal ? v.connections : 0), 0);
}

// Names test libraries look up on any object they print or compare.
const INSPECTED = ["then", "toJSON", "asymmetricMatch", "nodeType", "tagName", "constructor"];

/**
 * Property reads and writes (method calls included) on the fake's windows,
 * outputs and workspace: in a real KWin each is a call into C++ through
 * the QML engine, the main cost of a tick there. Tiles and desktops aren't
 * counted, and the workspace's own methods add a few reads of their own.
 */
export const kwinAccesses = { count: 0 };

/** `impl` as a T: using a member `impl` lacks throws, so a test fails when code relies on something the fake doesn't model. */
function guarded<T>(impl: object, what: string): T {
    // The fake reads its own desktops through their proxies too.
    const counted = !what.startsWith("VirtualDesktop");
    const known = (target: object, key: string | symbol) =>
        typeof key === "symbol" || key in target || INSPECTED.indexOf(key) >= 0 || /^[$@_]/.test(key);
    return new Proxy(impl, {
        get(target, key) {
            if (counted) kwinAccesses.count++;
            if (known(target, key)) return Reflect.get(target, key) as unknown;
            throw new Error(`FakeKWin: ${what}.${String(key)} is not modelled`);
        },
        set(target, key, value) {
            if (counted) kwinAccesses.count++;
            if (known(target, key)) return Reflect.set(target, key, value);
            throw new Error(`FakeKWin: ${what}.${String(key)} is not modelled`);
        },
    }) as T;
}

/**
 * A QList property as a script reads it: a view that reads the list again
 * on every access, so a loop over it that changes the list skips items,
 * as Array.prototype.forEach over Tile.windows does when it unmanages
 * (KWIN-NOTES.md 153). slice() gives a plain copy.
 */
function liveList<T>(read: () => T[]): T[] {
    return new Proxy<T[]>([], {
        get: (_target, key) => Reflect.get(read(), key) as unknown,
        has: (_target, key) => Reflect.has(read(), key),
        ownKeys: () => Reflect.ownKeys(read()),
        getOwnPropertyDescriptor: (_target, key) => Reflect.getOwnPropertyDescriptor(read(), key),
    });
}

const notModelled = (what: string): Error => new Error(`FakeKWin: ${what} is not modelled`);

/** What KWin reports about a window's type and size hints: a normal, resizable Wayland toplevel unless overridden. */
export interface FakeWindowType {
    managed: boolean;
    deleted: boolean;
    outline: boolean;
    desktopWindow: boolean;
    dock: boolean;
    normalWindow: boolean;
    dialog: boolean;
    transient: boolean;
    specialWindow: boolean;
    popupWindow: boolean;
    minSize: QSize;
    maxSize: QSize;
    pid: number;
    resourceClass: string;
    resourceName: string;
    moveable: boolean;
    moveableAcrossScreens: boolean;
    resizeable: boolean;
    inputMethod: boolean;
    /** Kept out of the taskbar and the window switcher: both for Plasma's panel settings (KWIN-NOTES.md 208). */
    skipTaskbar: boolean;
    skipSwitcher: boolean;
}

const NORMAL_WINDOW: FakeWindowType = {
    managed: true, deleted: false, outline: false, desktopWindow: false, dock: false, normalWindow: true, dialog: false,
    transient: false, specialWindow: false, popupWindow: false, minSize: { width: 150, height: 150 },
    maxSize: { width: 2147483647, height: 2147483647 }, pid: 1000, resourceClass: "fake", resourceName: "fake",
    moveable: true, moveableAcrossScreens: true, resizeable: true, inputMethod: false,
    skipTaskbar: false, skipSwitcher: false,
};

/** The lock screen's greeter: a client KWin started itself, on every desktop, placed by KWin (KWIN-NOTES.md 164). */
const GREETER: Partial<FakeWindowType> = { pid: 77, resourceClass: "kwin_wayland", resourceName: "kwin_wayland", moveable: false, moveableAcrossScreens: false, resizeable: false };

/** A window: KWin's side (the requested tile and geometry) and the client's (the frame it has acked). */
class FakeWindow {
    readonly api: Window;
    readonly internalId: object;
    readonly tileChanged = new FakeSignal<(tile: Tile | null) => void>();
    readonly frameGeometryChanged = new FakeSignal<(oldGeometry: QRect) => void>();
    readonly minimizedChanged = new FakeSignal<() => void>();
    readonly desktopsChanged = new FakeSignal<() => void>();
    readonly outputChanged = new FakeSignal<() => void>();
    readonly activitiesChanged = new FakeSignal<() => void>();
    readonly closed = new FakeSignal<() => void>();
    readonly interactiveMoveResizeStarted = new FakeSignal<() => void>();
    readonly interactiveMoveResizeStepped = new FakeSignal<(oldGeometry: QRect) => void>();
    readonly interactiveMoveResizeFinished = new FakeSignal<() => void>();
    readonly maximizedAboutToChange = new FakeSignal<(mode: number) => void>();
    readonly maximizedChanged = new FakeSignal<() => void>();
    readonly fullScreenChanged = new FakeSignal<() => void>();
    readonly captionChanged = new FakeSignal<() => void>();
    readonly keepAboveChanged = new FakeSignal<(keepAbove: boolean) => void>();
    readonly keepBelowChanged = new FakeSignal<(keepBelow: boolean) => void>();
    readonly transientChanged = new FakeSignal<() => void>();
    readonly opacityChanged = new FakeSignal<(window: Window, oldOpacity: number) => void>();
    readonly decorationPolicyChanged = new FakeSignal<() => void>();
    readonly skipTaskbarChanged = new FakeSignal<() => void>();
    readonly skipSwitcherChanged = new FakeSignal<() => void>();
    /** The height of the title bar KWin draws for it (FakeWindowOptions.titleBar); 0: none (it draws its own, or none). */
    titleBar = 0;
    /** The client size the client takes for one asked for (FakeWindowOptions.keeps); null: the one asked for. */
    keeps: ((asked: QSize) => QSize) | null = null;
    /** Decoration policy None (Window.noBorder), and whether the decoration the client last acked has a title bar. */
    private noBorderValue = false;
    private decorated = false;
    /** The window it is a transient of (FakeWindowOptions.transientFor). */
    transientFor: Window | null = null;
    private keepAboveValue = false;
    private keepBelowValue = false;
    private opacityValue = 1;
    private skipTaskbarValue = false;
    private skipSwitcherValue = false;
    /** During an interactive move or resize (KWIN-NOTES.md 30). */
    move = false;
    resize = false;
    /** The tile a move started in, which Escape puts the window back in (KWIN-NOTES.md 35). */
    moveStart: FakeTile | null = null;
    /** Window::moveResizeGeometry: what KWin asked for. */
    pending: RectF;
    frame: RectF;
    requested: FakeTile | null = null;
    /** Window::m_tile: the tile of the last acked configure. */
    committed: FakeTile | null = null;
    restore: RectF | null = null;
    /** A configure KWin will send at the end of the turn (XdgSurfaceWindow::scheduleConfigure). */
    configuring = false;
    /** The last configure sent that the client hasn't acked yet: what its ack gives the window (KWIN-NOTES.md 113). */
    sent: RectF | null = null;
    /** The size each configure sent asked for, in order (as a traced client logs them). */
    readonly configures: { width: number; height: number }[] = [];
    private minimizedValue = false;
    /** Requested (KWin's side) and acked maximize modes and fullscreen states. */
    private requestedMaximize = 0;
    private maximizeValue = 0;
    private requestedFullScreen = false;
    private fullScreenValue = false;
    private fullScreenRestore: RectF | null = null;
    private desktopsValue: VirtualDesktop[];

    constructor(readonly kwin: FakeKWin, public caption: string, frame: QRect, desktops: VirtualDesktop[], id: number,
        public outputValue: Output, private activitiesValue: string[], private readonly type: FakeWindowType) {
        Object.assign(this, type);
        this.pending = RectF.of(frame);
        this.frame = this.pending.copy();
        this.desktopsValue = desktops;
        this.internalId = { toString: () => `{fake-window-${id}}` };
        this.api = guarded<Window>(this, `Window "${caption}"`);
    }

    get output(): Output { return this.outputValue; }

    /** Window::closeWindow: the client closes at once. */
    closeWindow(): void { this.kwin.closeWindow(this.api); }

    /** Empty: on all activities. */
    get activities(): string[] { return this.activitiesValue.slice(); }
    set activities(a: string[]) {
        this.activitiesValue = a.slice();
        this.activitiesChanged.emit();
    }

    /** Window.tile is the requested tile; tileChanged comes with the client's ack (KWIN-NOTES.md 26, 33). */
    get tile(): Tile | null { return this.requested; }
    set tile(_: Tile | null) { throw notModelled("writing Window.tile (deprecated: use Tile.manage)"); }

    /** The window menu's Keep Above and Keep Below: each turns the other off (Window::setKeepAbove). */
    get keepAbove(): boolean { return this.keepAboveValue; }
    set keepAbove(b: boolean) {
        if (b === this.keepAboveValue) return;
        if (b) this.keepBelow = false;
        this.keepAboveValue = b;
        this.keepAboveChanged.emit(b);
    }
    get keepBelow(): boolean { return this.keepBelowValue; }
    set keepBelow(b: boolean) {
        if (b === this.keepBelowValue) return;
        if (b) this.keepAbove = false;
        this.keepBelowValue = b;
        this.keepBelowChanged.emit(b);
    }

    /** Window::setOpacity: clamped to 0-1, opacityChanged on a change (an X11 client's _NET_WM_WINDOW_OPACITY, KWIN-NOTES.md 171). */
    get opacity(): number { return this.opacityValue; }
    set opacity(o: number) {
        const old = this.opacityValue;
        this.opacityValue = Math.min(Math.max(o, 0), 1);
        if (this.opacityValue !== old) this.opacityChanged.emit(this.api, old);
    }

    /** Window::setSkipTaskbar and setSkipSwitcher: the client's hint or the user's choice, with a signal on a change. */
    get skipTaskbar(): boolean { return this.skipTaskbarValue; }
    set skipTaskbar(b: boolean) {
        if (b === this.skipTaskbarValue) return;
        this.skipTaskbarValue = b;
        this.skipTaskbarChanged.emit();
    }
    get skipSwitcher(): boolean { return this.skipSwitcherValue; }
    set skipSwitcher(b: boolean) {
        if (b === this.skipSwitcherValue) return;
        this.skipSwitcherValue = b;
        this.skipSwitcherChanged.emit();
    }

    get frameGeometry(): QRect { return this.frame.toQRect(); }

    /** The frame less the title bar, while KWin decorates it (fullscreen: never, XdgToplevelWindow::preferredDecorationMode). */
    get clientGeometry(): QRect {
        const f = this.frame.toQRect();
        const top = this.decorated && !this.fullScreenValue ? this.titleBar : 0;
        return { x: f.x, y: f.y + top, width: f.width, height: f.height - top };
    }

    /**
     * Window::setNoBorder: the policy changes at once, the decoration with
     * the configure it schedules (XdgToplevelWindow::configureDecoration),
     * when the client acks it; the frame stays and the client area takes
     * the title bar's room (sendRoleConfigure).
     */
    /** KWin decorates it with a title bar this high from the start, its first configure (FakeWindowOptions.titleBar). */
    decorate(titleBar: number): void {
        this.titleBar = titleBar;
        this.decorated = titleBar > 0 && !this.noBorderValue;
    }

    /** Its policy is None from the start, before it is announced: no signal, no configure (XdgToplevelWindow::initialize). */
    startBorderless(): void {
        this.noBorderValue = true;
        this.decorated = false;
    }

    get noBorder(): boolean { return this.noBorderValue; }
    set noBorder(b: boolean) {
        if (b === this.noBorderValue) return;
        this.noBorderValue = b;
        this.configuring = true;
        this.decorationPolicyChanged.emit();
    }
    /** Applied once acked, until the tile's next layout (KWIN-NOTES.md 44). */
    set frameGeometry(r: QRect) { this.moveResize(RectF.of(r)); }

    get minimized(): boolean { return this.minimizedValue; }
    set minimized(m: boolean) {
        if (m === this.minimizedValue) return;
        this.minimizedValue = m;
        this.minimizedChanged.emit();
    }

    /** Empty: on all desktops. */
    get desktops(): VirtualDesktop[] { return this.desktopsValue.slice(); }
    set desktops(d: VirtualDesktop[]) {
        this.desktopsValue = d.slice();
        this.desktopsChanged.emit();
    }

    get onAllDesktops(): boolean { return this.desktopsValue.length === 0; }

    /** XdgToplevelWindow::isResizable: not while fullscreen, nor with minimum size = maximum size. */
    get resizable(): boolean {
        const { minSize: min, maxSize: max } = this.type;
        return !this.requestedFullScreen && (min.width < max.width || min.height < max.height);
    }

    get maximizeMode(): number { return this.maximizeValue; }

    /**
     * XdgToplevelWindow::maximize, full or none only: maximizedAboutToChange
     * at once, then every tile forgets the window (exitQuickTileMode, no
     * move) and it fills the work area; maximizedChanged comes with the ack.
     * Unmaximised, it goes back to its pre-tile frame (geometryRestore).
     */
    setMaximize(vertical: boolean, horizontal: boolean): void {
        if (vertical !== horizontal) throw notModelled("half-maximising");
        const mode = vertical ? 3 : 0;
        if (!this.resizable || mode === this.requestedMaximize) return;
        this.maximizedAboutToChange.emit(mode);
        this.requestedMaximize = mode;
        if (mode === 0) {
            this.moveResize(this.restore ?? this.pending);
            return;
        }
        if (!this.requested) this.restore = this.pending.copy();
        // Called through the api proxy: `this` is the proxy, not the FakeWindow tiles hold.
        this.kwin.forgetWindow(this.kwin.impl(this.api));
        this.moveResize(RectF.of(this.kwin.clientArea(MAXIMIZE_AREA, this.outputValue)));
    }

    get fullScreen(): boolean { return this.fullScreenValue; }
    /** XdgToplevelWindow::setFullScreen: it keeps its tile; fullScreenChanged comes with the ack (KWIN-NOTES.md 80). */
    set fullScreen(f: boolean) {
        if (f === this.requestedFullScreen) return;
        this.requestedFullScreen = f;
        if (f) this.fullScreenRestore = this.pending.copy();
        this.moveResize(f ? RectF.of(this.kwin.clientArea(FULL_SCREEN_AREA, this.outputValue)) : (this.fullScreenRestore ?? this.pending));
    }

    isOnDesktop(d: VirtualDesktop): boolean {
        return this.desktopsValue.length === 0 || this.desktopsValue.indexOf(d) >= 0;
    }

    /**
     * Window::moveResize. The size the client has is applied at once,
     * without the client, even while a configure for another size is on its
     * way, which then gives the window that size when the client acks it
     * (xdgshellwindow.cpp moveResizeInternal; KWIN-NOTES.md 113). A
     * minimised window gets its configures too (ack).
     */
    moveResize(geometry: RectF): void {
        this.pending = geometry.copy();
        if (geometry.width === this.frame.width && geometry.height === this.frame.height) {
            if (!this.frame.equals(geometry)) this.commitFrame(geometry);
        } else this.configuring = true;
    }

    /** KWin sends the configure it scheduled, with what it asks for now (XdgSurfaceWindow::sendConfigure). */
    send(): void {
        if (!this.configuring) return;
        this.configuring = false;
        this.sent = this.pending.copy();
        this.configures.push({ width: this.sent.width, height: this.sent.height });
    }

    /** The frame becomes r, and the output follows its centre (WaylandWindow::updateGeometry; KWIN-NOTES.md 93). */
    private commitFrame(r: RectF): void {
        const old = this.frame.toQRect();
        this.frame = r.copy();
        this.frameGeometryChanged.emit(old);
        const output = this.kwin.outputAt(this.frame);
        if (output !== this.outputValue) {
            this.outputValue = output;
            this.outputChanged.emit();
        }
    }

    /** Window::requestTile. */
    requestTile(tile: FakeTile | null): void {
        if (this.requested === tile) return;
        if (tile && this.requestedMaximize !== 0) this.setMaximize(false, false);
        if (tile && !this.requested && !this.committed) this.restore = this.pending.copy();
        this.requested = tile;
        this.moveResize(tile ? tile.windowGeometry() : (this.restore ?? this.pending));
    }

    /**
     * The client acks the last configure KWin sent (once sent, if KWin was
     * about to). A minimised client, or any under the lock screen, acks it
     * without redrawing, so it keeps its size, which KWin puts at the
     * configure's top-left (BottomRight gravity), past its tile if the tile
     * moved right or down, and keeps once it is shown again (KWIN-NOTES.md
     * 51, 168). A client that keeps a size of its own (keeps) gets it at
     * the configure's top-left too, the title bar added (197).
     */
    ack(): void {
        this.send();
        const sent = this.sent;
        if (!sent) return;
        this.sent = null;
        const bar = this.decorated && !this.fullScreenValue ? this.titleBar : 0;
        const own = this.keeps?.({ width: sent.width, height: sent.height - bar });
        const size = this.minimizedValue || this.kwin.locked ? this.frame : own ? { width: own.width, height: own.height + bar } : sent;
        const frame = new RectF(sent.left, sent.top, sent.left + size.width, sent.top + size.height);
        if (!this.frame.equals(frame)) this.commitFrame(frame);
        if (this.committed !== this.requested) {
            this.committed = this.requested;
            this.tileChanged.emit(this.committed);
        }
        if (this.maximizeValue !== this.requestedMaximize) {
            this.maximizeValue = this.requestedMaximize;
            this.maximizedChanged.emit();
        }
        if (this.fullScreenValue !== this.requestedFullScreen) {
            this.fullScreenValue = this.requestedFullScreen;
            this.fullScreenChanged.emit();
        }
        this.decorated = this.titleBar > 0 && !this.noBorderValue;
    }
}

/** A KWin CustomTile. */
class FakeTile implements Tile {
    readonly relativeGeometryChanged = new FakeSignal<() => void>();
    readonly absoluteGeometryChanged = new FakeSignal<() => void>();
    readonly windowGeometryChanged = new FakeSignal<() => void>();
    readonly paddingChanged = new FakeSignal<(padding: number) => void>();
    readonly rowChanged = new FakeSignal<() => void>();
    readonly isLayoutChanged = new FakeSignal<(isLayout: boolean) => void>();
    readonly childTilesChanged = new FakeSignal<() => void>();
    readonly windowAdded = new FakeSignal<(window: Window) => void>();
    readonly windowRemoved = new FakeSignal<(window: Window) => void>();
    readonly windowsChanged = new FakeSignal<() => void>();
    readonly layoutDirectionChanged = new FakeSignal<() => void>();
    readonly layoutModified = new FakeSignal<() => void>();

    private rel = new RectF();
    private min: QSize = { width: 0.15, height: 0.15 };
    private pad = 4;
    private direction = LayoutDirection.Horizontal;
    /** CustomTile::m_geometryLock: true until the first geometry write ends, and while a write adjusts the neighbours. */
    private geometryLock = true;
    private children: FakeTile[] = [];
    private managed: FakeWindow[] = [];
    /** Set by remove(): the root it was in, until flush() destroys it. */
    private formerRoot: FakeTile | null = null;

    constructor(readonly kwin: FakeKWin, readonly output: FakeOutput, readonly desktop: VirtualDesktop, protected parentTile: FakeTile | null) {
        if (parentTile) {
            this.pad = parentTile.pad;
            this.min = { width: parentTile.min.width, height: parentTile.min.height };
        }
    }

    // ---- Properties ----

    get parent(): Tile | null { return this.parentTile; }
    get tiles(): Tile[] { return this.children.slice(); }
    get windows(): Window[] { return liveList(() => this.managed.map((w) => w.api)); }
    get positionInLayout(): number { return this.parentTile ? this.parentTile.children.indexOf(this) : -1; }
    get isLayout(): boolean { return this.children.length > 0 || !this.parentTile; }
    get canBeRemoved(): boolean { return !!this.parentTile; }
    get absoluteGeometry(): QRect { return this.absolute(true).toQRect(); }
    get absoluteGeometryInScreen(): QRect { return this.absolute(false).toQRect(); }

    get relativeGeometry(): QRect { return this.rel.toQRect(); }
    set relativeGeometry(r: QRect) { this.live("relativeGeometry").setRelativeGeometry(RectF.of(r)); }

    get layoutDirection(): LayoutDirection { return this.direction; }
    /** Leaves the children where they were (KWIN-NOTES.md 4). */
    set layoutDirection(d: LayoutDirection) { this.live("layoutDirection").setDirection(d); }

    get padding(): number { return this.pad; }
    set padding(p: number) { this.live("padding").setPadding(p); }

    get minimumSize(): QSize { return { width: this.min.width, height: this.min.height }; }
    set minimumSize(s: QSize) {
        const clamped = { width: Math.min(Math.max(s.width, 0), 1), height: Math.min(Math.max(s.height, 0), 1) };
        if (this.live("minimumSize").min.width === clamped.width && this.min.height === clamped.height) return;
        this.min = clamped;
        // Tile::setMinimumSize re-applies the geometry, which CustomTile ignores when it is unchanged.
        this.setRelativeGeometry(this.rel.copy());
    }

    // ---- Geometry ----

    /** Tile::absoluteGeometry: rounded pixels in the output's work area (KWIN-NOTES.md 43); `global` false for absoluteGeometryInScreen. */
    absolute(global: boolean): RectF {
        const a = this.output.workArea;
        const r = this.rel;
        const x = round((global ? a.x : 0) + r.left * a.width);
        const y = round((global ? a.y : 0) + r.top * a.height);
        return new RectF(x, y, x + round(r.width * a.width), y + round(r.height * a.height));
    }

    /** Tile::windowGeometry: full padding at the output's edges, half between tiles (KWIN-NOTES.md 6). */
    windowGeometry(): RectF {
        const r = this.rel;
        const half = this.pad / 2;
        const g = this.absolute(true).intersected(RectF.of(this.output.geometry));
        return new RectF(
            g.left + (r.left > 0 ? half : this.pad), g.top + (r.top > 0 ? half : this.pad),
            g.right - (r.right < 1 ? half : this.pad), g.bottom - (r.bottom < 1 ? half : this.pad),
        );
    }

    /** Tile::setRelativeGeometry: applies the minimum size and moves the windows, nothing else. */
    private setOwnGeometry(geom: RectF): void {
        const g = geom.copy();
        g.setWidth(Math.max(g.width, this.min.width));
        g.setHeight(Math.max(g.height, this.min.height));
        if (this.rel.equals(g)) return;
        this.rel = g;
        this.relativeGeometryChanged.emit();
        this.absoluteGeometryChanged.emit();
        this.windowGeometryChanged.emit();
        if (this.isActive()) this.managed.forEach((w) => w.moveResize(this.windowGeometry()));
    }

    /**
     * CustomTile::setRelativeGeometry: moves the edges shared with adjacent
     * tiles (nextTileAt, which may be the parent's neighbour), never
     * renormalises, and does nothing if a neighbour would go below its
     * minimum size (KWIN-NOTES.md 24). The recursion through neighbours is
     * KWin's, including where it re-enters this tile.
     */
    protected setRelativeGeometry(geom: RectF): void {
        if (this.rel.equals(geom)) return;
        const fin = geom.intersected(new RectF(0, 0, 1, 1));
        fin.setWidth(Math.max(fin.width, this.min.width));
        fin.setHeight(Math.max(fin.height, this.min.height));
        if (fin.right > 1 || fin.bottom > 1) return;
        const parent = this.parentTile;
        if (!this.geometryLock && parent) {
            const saved = this.geometryLock;
            this.geometryLock = true;
            try {
                // [edge, the neighbour's facing edge, which edge moves on the neighbour, value at the output's edge]
                const sides: [Edge, "left" | "top" | "right" | "bottom", "left" | "top" | "right" | "bottom", number][] = [
                    [Edge.LeftEdge, "left", "right", 0], [Edge.TopEdge, "top", "bottom", 0],
                    [Edge.RightEdge, "right", "left", 1], [Edge.BottomEdge, "bottom", "top", 1],
                ];
                for (const [edge, side, facing, outer] of sides) {
                    if (fin[side] === this.rel[side]) continue;
                    const tile = this.nextTileAt(edge);
                    if (!tile) {
                        fin[side] = outer;
                        continue;
                    }
                    const g = tile.rel.copy();
                    g[facing] = fin[side];
                    const horizontal = side === "left" || side === "right";
                    if ((horizontal ? g.width : g.height) <= (horizontal ? tile.min.width : tile.min.height)) return;
                    tile.setRelativeGeometry(g);
                    fin[side] = tile.rel[facing];
                }
            } finally {
                this.geometryLock = saved;
            }
        }
        const children = this.children.slice();
        for (const t of children) {
            const g = t.rel.intersected(fin);
            if (this.direction === LayoutDirection.Horizontal) {
                g.top = fin.top;
                g.bottom = fin.bottom;
            } else {
                g.left = fin.left;
                g.right = fin.right;
            }
            t.setRelativeGeometry(g);
        }
        const first = children[0];
        const last = children[children.length - 1];
        if (first) {
            const g = first.rel.copy();
            if (this.direction === LayoutDirection.Horizontal) g.left = fin.left;
            else g.top = fin.top;
            first.setRelativeGeometry(g);
        }
        if (!this.geometryLock && last) {
            const g = last.rel.copy();
            g.right = fin.right;
            g.bottom = fin.bottom;
            last.setRelativeGeometry(g);
        }
        this.setOwnGeometry(fin);
        if (parent) parent.layoutModified.emit();
        this.geometryLock = false;
    }

    /** CustomTile::nextTileAt: the sibling on that side by index (so it trusts layoutDirection), else the parent's. */
    private nextTileAt(edge: Edge): FakeTile | null {
        const parent = this.parentTile;
        if (!parent) return null;
        const index = parent.children.indexOf(this);
        const count = Math.max(1, parent.children.length);
        const columns = parent.direction === LayoutDirection.Vertical ? 1 : count;
        const rows = parent.direction === LayoutDirection.Vertical ? count : 1;
        const row = Math.floor(index / columns);
        const column = index % columns;
        let sibling: FakeTile | undefined;
        if (edge === Edge.LeftEdge && column > 0) sibling = parent.children[index - 1];
        else if (edge === Edge.TopEdge && row > 0) sibling = parent.children[columns * (row - 1) + column];
        else if (edge === Edge.RightEdge && column < columns - 1) sibling = parent.children[index + 1];
        else if (edge === Edge.BottomEdge && row < rows - 1) sibling = parent.children[columns * (row + 1) + column];
        return sibling ?? parent.nextTileAt(edge);
    }

    private setDirection(d: LayoutDirection): void {
        if (d === LayoutDirection.Floating) throw notModelled("a floating layout");
        if (this.direction === d) return;
        this.direction = d;
        this.layoutDirectionChanged.emit();
    }

    private setPadding(p: number): void {
        if (this.pad === p) return;
        this.pad = p;
        this.children.forEach((t) => t.setPadding(p));
        if (this.isActive()) this.managed.forEach((w) => w.moveResize(this.windowGeometry()));
        this.paddingChanged.emit(p);
        this.windowGeometryChanged.emit();
    }

    resizeByPixels(delta: number, edge: Edge): void {
        if (!this.live("resizeByPixels").parentTile) return;
        const out = this.output.geometry;
        const g = this.rel.copy();
        if (edge === Edge.LeftEdge) g.left += delta / out.width;
        else if (edge === Edge.TopEdge) g.top += delta / out.height;
        else if (edge === Edge.RightEdge) g.right += delta / out.width;
        else g.bottom += delta / out.height;
        this.setRelativeGeometry(g);
    }

    /** Only moves tiles in floating layouts, which the fake doesn't have. */
    moveByPixels(_delta: number): void {
        this.live("moveByPixels");
    }

    // ---- Shape ----

    /**
     * CustomTile::split. Along the parent's direction, or in a parent with
     * fewer than two children: halves this tile and inserts a sibling right
     * after it. Otherwise this tile gets two children; on a root that already
     * has some they overlap them (KWIN-NOTES.md 2).
     */
    split(d: LayoutDirection): Tile[] {
        this.live("split").setDirection(d);
        const h = d === LayoutDirection.Horizontal;
        const parent = this.parentTile;
        const half = this.rel.copy();
        if (h) half.setWidth(this.rel.width / 2);
        else half.setHeight(this.rel.height / 2);
        if (parent && (parent.children.length < 2 || parent.direction === d)) {
            // KWin before 6.7.5 leaves the parent's direction as it was (KWIN-NOTES.md 2).
            if (this.kwin.splitTurnsParent) parent.setDirection(d);
            this.setOwnGeometry(half);
            const next = half.copy();
            if (h) next.moveLeft(half.left + half.width);
            else next.moveTop(half.top + half.height);
            return [this, parent.createChildAt(next, this.direction, parent.children.indexOf(this) + 1)];
        }
        const first = this.createChildAt(half, d, this.children.length);
        const next = half.copy();
        if (h) next.moveLeft(half.left + half.width);
        else next.moveTop(half.top + half.height);
        return [first, this.createChildAt(next, d, this.children.length)];
    }

    private createChildAt(geom: RectF, d: LayoutDirection, position: number): FakeTile {
        const tile = new FakeTile(this.kwin, this.output, this.desktop, this);
        tile.layoutModified.connect(() => this.layoutModified.emit());
        tile.setRelativeGeometry(geom);
        tile.setDirection(d);
        this.insertChild(position, tile);
        return tile;
    }

    /** Tile::insertChild: a leaf's first child takes its windows, each to the tile under its centre (KWIN-NOTES.md 21). */
    private insertChild(position: number, tile: FakeTile): void {
        const wasEmpty = this.children.length === 0;
        this.children.splice(Math.min(Math.max(position, 0), this.children.length), 0, tile);
        if (wasEmpty) {
            this.isLayoutChanged.emit(true);
            for (const w of this.managed.slice()) {
                const target = this.root().pickTile(w.pending.centerX(), w.pending.centerY());
                this.unmanageWindow(w);
                if (target) target.manageWindow(w);
            }
        }
        this.childTilesChanged.emit();
    }

    private removeChild(tile: FakeTile): void {
        const index = this.children.indexOf(tile);
        this.children.splice(index, 1);
        if (this.children.length === 0) this.isLayoutChanged.emit(false);
        for (let i = index; i < this.children.length; i++) this.children[i]!.rowChanged.emit();
        this.childTilesChanged.emit();
    }

    /**
     * CustomTile::remove. Its space goes to both neighbours, split at its
     * centre; a non-root group left with one leaf collapses into it; its
     * windows go to the tile under their centre, or nowhere (KWIN-NOTES.md 23).
     * The root ignores it.
     */
    remove(): void {
        this.live("remove").detach();
    }

    private detach(): void {
        const parent = this.parentTile;
        if (!parent) return;
        const index = parent.children.indexOf(this);
        const prev = parent.children[index - 1];
        const next = parent.children[index + 1];
        parent.removeChild(this);
        this.parentTile = null;
        const h = parent.direction === LayoutDirection.Horizontal;
        const [start, end]: ["left" | "top", "right" | "bottom"] = h ? ["left", "right"] : ["top", "bottom"];
        const centre = h ? this.rel.centerX() : this.rel.centerY();
        if (prev) {
            const g = prev.rel.copy();
            g[end] = next ? centre : this.rel[end];
            prev.setRelativeGeometry(g);
        }
        if (next) {
            const g = next.rel.copy();
            g[start] = prev ? centre : this.rel[start];
            next.setRelativeGeometry(g);
        }
        const only = parent.children[0];
        if (parent.parentTile && parent.children.length === 1 && only && only.children.length === 0) only.detach();
        // Taken without signals or requestTile(null): a window no tile takes keeps its frame.
        const windows = this.managed;
        this.managed = [];
        this.formerRoot = this.root(parent);
        for (const w of windows) {
            const target = this.formerRoot.pickTile(w.pending.centerX(), w.pending.centerY());
            if (target) target.manageWindow(w);
        }
        this.visit((t) => { t.formerRoot = this.formerRoot; });
        this.kwin.removedTiles.push(this);
    }

    /**
     * Tile::~Tile, when deleteLater() runs: windows still in the removed
     * subtree (a removed group's leaves) are unmanaged, so they get their
     * pre-tile frame back, then go to the tile under their centre if any.
     * Window.tile pointers to it become null.
     */
    destroy(): void {
        this.visit((t) => {
            for (const w of t.managed.slice()) {
                const target = t.formerRoot!.pickTile(w.pending.centerX(), w.pending.centerY());
                t.unmanageWindow(w);
                if (target) target.manageWindow(w);
            }
        });
        this.visit((t) => this.kwin.forgetTile(t));
    }

    // ---- Windows ----

    manage(window: Window): boolean {
        return this.live("manage", window).manageWindow(this.kwin.impl(window));
    }

    /** @internal KWin itself tiles the window here (Window::requestTile, as Escape does): not a write from outside. */
    take(w: FakeWindow): void {
        this.manageWindow(w);
    }

    unmanage(window: Window): boolean {
        return this.live("unmanage", window).unmanageWindow(this.kwin.impl(window));
    }

    /** Tile::manage: one tile per desktop holds a window; it moves only if this desktop is current (KWIN-NOTES.md 1, 25). */
    private manageWindow(w: FakeWindow): boolean {
        if (!w.resizable) return false;
        if (this.managed.indexOf(w) >= 0) return true;
        if (!w.isOnDesktop(this.desktop)) return false;
        let evacuated = false;
        for (const root of this.kwin.rootsOf(this.desktop)) {
            root.visit((t) => { evacuated = t.drop(w) || evacuated; });
        }
        this.managed.push(w);
        this.windowAdded.emit(w.api);
        this.windowsChanged.emit();
        if (this.isActive()) w.requestTile(this);
        else if (evacuated) w.requestTile(null);
        return true;
    }

    private unmanageWindow(w: FakeWindow): boolean {
        if (!this.drop(w)) return false;
        if (w.requested === this) w.requestTile(null);
        return true;
    }

    /** Tile::remove(Window *). */
    drop(w: FakeWindow): boolean {
        const i = this.managed.indexOf(w);
        if (i < 0) return false;
        this.managed.splice(i, 1);
        this.windowRemoved.emit(w.api);
        this.windowsChanged.emit();
        return true;
    }

    /** RootTile::pick: the leaf containing the point, else the one whose centre is nearest (Manhattan). */
    protected pickTile(x: number, y: number): FakeTile | null {
        let best: FakeTile | null = null;
        let bestDistance = Infinity;
        this.visit((t) => {
            if (t === this || t.isLayout) return;
            const r = t.absolute(true);
            let d = Math.abs(r.centerX() - x) + Math.abs(r.centerY() - y);
            if (!r.contains(x, y)) d += this.output.geometry.width;
            if (d < bestDistance) {
                bestDistance = d;
                best = t;
            }
        });
        return best;
    }

    visit(f: (t: FakeTile) => void): void {
        f(this);
        this.children.forEach((t) => t.visit(f));
    }

    private root(from: FakeTile = this): FakeTile {
        let t = from;
        while (t.parentTile) t = t.parentTile;
        return t;
    }

    private isActive(): boolean {
        return this.desktop === this.kwin.currentDesktop;
    }

    /**
     * Logs a write from outside (FakeKWin.writes). Stricter than KWin, which
     * deletes a removed tile on the next event-loop turn: any write to one is
     * a driver bug.
     */
    private live(op: string, window?: Window): this {
        if (this.formerRoot) throw new Error("FakeKWin: write to a removed tile");
        this.kwin.writes.push(`${this.output.name}/${this.desktop.id} [${this.path().join(",")}] ${op}${window ? ` ${window.caption}` : ""}`);
        return this;
    }

    private path(): number[] {
        const parent = this.parentTile;
        return parent ? parent.path().concat([parent.children.indexOf(this)]) : [];
    }
}

/** A KWin RootTile: one per output and desktop. */
class FakeRootTile extends FakeTile implements RootTile {
    constructor(kwin: FakeKWin, output: FakeOutput, desktop: VirtualDesktop) {
        super(kwin, output, desktop, null);
        this.setRelativeGeometry(new RectF(0, 0, 1, 1));
    }

    override get parent(): null { return null; }

    pick(a: QPoint | number, b?: number): Tile | null {
        return typeof a === "number" ? this.pickTile(a, b ?? 0) : this.pickTile(a.x, a.y);
    }
}

interface FakeOutput {
    readonly name: string;
    readonly geometry: QRect;
    /** workspace.clientArea(MaximizeArea, ...): the geometry minus panels. */
    readonly workArea: QRect;
    readonly devicePixelRatio: number;
    readonly geometryChanged: FakeSignal<() => void>;
}

export interface FakeKWinOptions {
    /** Default: one 1600x900 output, "Virtual-0", with no panels. */
    outputs?: { name: string; geometry: QRect; workArea?: QRect; scale?: number }[];
    /** Number of virtual desktops; default 1. The first is current. */
    desktops?: number;
    /** Activity ids; default one, "activity-1". The first is current. */
    activities?: string[];
    /** Rows of Plasma's desktop grid (workspace.desktopGridHeight); default 1: every desktop in one row. */
    desktopRows?: number;
    /**
     * split() beside a parent's only child gives the parent its direction,
     * as KWin 6.7.5 and later do; false models 6.7.0 to 6.7.4, which leave
     * it as it was (KWIN-NOTES.md 2). Default true.
     */
    splitTurnsParent?: boolean;
}

export interface FakeWindowOptions {
    caption: string;
    /** Default 100,100 300x200. */
    frame?: QRect;
    /** Default: all desktops. */
    desktops?: VirtualDesktop[];
    /** Default: the first output. */
    output?: Output;
    /** Default: [] (all activities). */
    activities?: string[];
    /** Overrides of a normal, resizable toplevel's type and size hints. */
    type?: Partial<FakeWindowType>;
    /** The window it is a transient of (a dialog's parent); sets type.transient too. */
    transientFor?: Window;
    /**
     * KWin activates it as it maps it, as it does every new window with focus
     * stealing prevention at Low or below: windowActivated comes before
     * windowAdded (workspace.cpp addWaylandWindow).
     */
    active?: boolean;
    /** The height of the title bar KWin draws for it (clientGeometry, noBorder); default 0: none, as for a window that draws its own. */
    titleBar?: number;
    /** It opens with decoration policy None (noBorder), as KWin restores it from session data (KWIN-NOTES.md 195). */
    noBorder?: boolean;
    /** The client size the client takes for one KWin asks for, as a terminal keeps to its cell grid or a client to its minimum; default: the one asked for. */
    keeps?: (asked: QSize) => QSize;
    /** Default 1; 0 for a window mapped invisible (KWin reads an X11 client's opacity before windowAdded, KWIN-NOTES.md 171). */
    opacity?: number;
}

/** workspace's signals (kwin-api BaseWorkspace), emitted by the fake's own changes. */
/**
 * A VirtualDesktop. Its name is writable from a script (KWIN-NOTES.md
 * 216), and a new name makes KWin save its desktops, the grid's rows
 * included (217).
 */
class FakeDesktop {
    private desktopName: string;

    constructor(private readonly kwin: FakeKWin, readonly id: string, name: string, public x11DesktopNumber: number) {
        this.desktopName = name;
    }

    get name(): string {
        return this.desktopName;
    }

    set name(name: string) {
        if (name === this.desktopName) return;
        this.desktopName = name;
        this.kwin.savedRows = this.kwin.desktopRows;
    }
}

class WorkspaceSignals {
    readonly windowAdded = new FakeSignal<(window: Window) => void>();
    readonly windowRemoved = new FakeSignal<(window: Window) => void>();
    readonly windowActivated = new FakeSignal<(window: Window | null) => void>();
    readonly currentDesktopChanged = new FakeSignal<(previous: VirtualDesktop, current: VirtualDesktop, output: Output | null) => void>();
    readonly desktopsChanged = new FakeSignal<() => void>();
    readonly screensChanged = new FakeSignal<() => void>();
    readonly virtualScreenGeometryChanged = new FakeSignal<() => void>();
    readonly currentActivityChanged = new FakeSignal<(id: string) => void>();
    readonly activitiesChanged = new FakeSignal<(id: string) => void>();
}

/** The scripting workspace: what the fake models of it. */
class FakeWorkspace extends WorkspaceSignals {
    constructor(readonly kwin: FakeKWin) {
        super();
    }

    get screens(): Output[] { return this.kwin.outputs.slice(); }
    get desktops(): VirtualDesktop[] { return this.kwin.desktops.slice(); }
    get currentDesktop(): VirtualDesktop { return this.kwin.currentDesktop; }
    get activities(): string[] { return this.kwin.activities.slice(); }
    get currentActivity(): string { return this.kwin.activity; }
    get activeWindow(): Window | null { return this.kwin.active; }
    /** Activating the active window again changes nothing and emits nothing (KWIN-NOTES.md 89). */
    set activeWindow(w: Window | null) { if (w !== this.kwin.active) this.kwin.activate(w); }
    /** KWin's active output: the pointer's once it has moved, else the last activated window's (KWIN-NOTES.md 94). */
    get activeScreen(): Output { return this.kwin.activeOutput ?? this.kwin.active?.output ?? this.kwin.outputs[0]!; }
    /** KWin keeps the rows, at most one per desktop, and fills them row by row, as many columns as that takes (VirtualDesktopManager::updateLayout). */
    get desktopGridSize(): QSize {
        const height = Math.min(this.kwin.desktopRows, this.kwin.desktops.length);
        return { width: Math.ceil(this.kwin.desktops.length / height), height };
    }
    get desktopGridHeight(): number { return this.desktopGridSize.height; }
    /** setRows: ignored if 0, more than the desktops, or the same; KWin doesn't save it (KWIN-NOTES.md 210). */
    set desktopGridHeight(rows: number) {
        if (rows > 0 && rows <= this.kwin.desktops.length && rows !== this.kwin.desktopRows) this.kwin.desktopRows = rows;
    }
    createDesktop(position: number, name: string): void { this.kwin.createDesktop(position, name); }
    moveDesktop(desktop: VirtualDesktop, position: number): void { this.kwin.moveDesktop(desktop, position); }
    removeDesktop(desktop: VirtualDesktop): void { this.kwin.removeDesktop(desktop); }
    currentDesktopForScreen(_output: Output): VirtualDesktop { return this.kwin.currentDesktop; }
    /** Desktops are not per output: every output switches (virtualdesktops.cpp setCurrent). */
    setCurrentDesktopForScreen(desktop: VirtualDesktop, _output: Output): void { this.kwin.setCurrentDesktop(desktop); }
    sendClientToScreen(window: Window, output: Output): void { this.kwin.sendToOutput(window, output); }
    get cursorPos(): QPoint { return { ...this.kwin.cursor }; }
    /** KWin's outline: one at a time (outline.cpp). */
    showOutline(rect: QRect): void { this.kwin.outline = { x: rect.x, y: rect.y, width: rect.width, height: rect.height }; }
    hideOutline(): void { this.kwin.outline = null; }
    raiseWindow(window: Window): void {
        this.kwin.raised.push(window.caption);
        this.kwin.toTop(window);
    }
    /** Bottom to top, as the script's raises and KWin's activations left it; the fake applies no layers or constraints. */
    get stackingOrder(): Window[] { return this.kwin.stack.slice(); }
    constrain(below: Window, above: Window): void {
        const c = `${below.caption} < ${above.caption}`;
        if (this.kwin.constraints.indexOf(c) < 0) this.kwin.constraints.push(c);
    }
    unconstrain(below: Window, above: Window): void {
        const i = this.kwin.constraints.indexOf(`${below.caption} < ${above.caption}`);
        if (i >= 0) this.kwin.constraints.splice(i, 1);
    }
    clientArea(option: number, output: Output, _desktop?: VirtualDesktop): QRect { return this.kwin.clientArea(option, output); }
    rootTile(output: Output, desktop: VirtualDesktop): RootTile { return this.kwin.rootTile(output, desktop); }
    get windows(): Window[] { return this.kwin.windows; }
}

/**
 * KWin's own actions a script can call (workspace_wrapper.h slots): the fake
 * records the call, in FakeKWin.plasma, and carries out only the Window to
 * Desktop and Switch One Desktop ones.
 */
const PLASMA_ACTIONS = [
    "slotWindowQuickTileLeft", "slotWindowQuickTileRight", "slotWindowQuickTileTop", "slotWindowQuickTileBottom",
    "slotWindowToPrevScreen", "slotWindowToNextScreen",
    "slotWindowToDesktopLeft", "slotWindowToDesktopRight", "slotWindowToDesktopUp", "slotWindowToDesktopDown",
    "slotSwitchDesktopLeft", "slotSwitchDesktopRight", "slotSwitchDesktopUp", "slotSwitchDesktopDown",
    "slotSwitchToLeftScreen", "slotSwitchToRightScreen", "slotSwitchToAboveScreen", "slotSwitchToBelowScreen",
] as const;
const DESKTOP_STEPS = { slotWindowToDesktopLeft: [-1, 0], slotWindowToDesktopRight: [1, 0], slotWindowToDesktopUp: [0, -1], slotWindowToDesktopDown: [0, 1] } as const;
const SWITCH_STEPS = { slotSwitchDesktopLeft: [-1, 0], slotSwitchDesktopRight: [1, 0], slotSwitchDesktopUp: [0, -1], slotSwitchDesktopDown: [0, 1] } as const;
for (const name of PLASMA_ACTIONS) {
    Object.defineProperty(FakeWorkspace.prototype, name, {
        value(this: { kwin: FakeKWin }) {
            this.kwin.plasma.push(name);
            const step = DESKTOP_STEPS[name as keyof typeof DESKTOP_STEPS];
            if (step) this.kwin.windowToDesktop(step[0], step[1]);
            const way = SWITCH_STEPS[name as keyof typeof SWITCH_STEPS];
            if (way) this.kwin.switchDesktop(way[0], way[1]);
        },
    });
}

/**
 * KWin's tile trees for some outputs and desktops, and windows to put in
 * them. Writes act as in KWin: tile signals fire inside the write, while
 * window frames, Window.tileChanged and tile deletion wait for flush(), the
 * next turn of KWin's event loop once clients have acked (KWIN-NOTES.md 26).
 */
export class FakeKWin {
    readonly workspace: Workspace;
    readonly outputs: Output[];
    readonly desktops: VirtualDesktop[];
    readonly activities: string[];
    /** workspace's signals. */
    get signals(): WorkspaceSignals { return this.workspaceImpl; }
    /**
     * Every tile write made through the API since the fake was made, as
     * "<output>/<desktop> [path] <member> [window]"; clear it to count anew.
     * Writes KWin makes itself (a collapse, a window moved on removal) aren't
     * listed.
     */
    readonly writes: string[] = [];
    /** KWin actions the script called (workspace.slot...), oldest first; the fake doesn't carry them out. */
    readonly plasma: string[] = [];
    /** Captions of the windows the script raised (workspace.raiseWindow), oldest first. */
    readonly raised: string[] = [];
    /** @internal The screen is locked (lock()): clients aren't drawn. */
    locked = false;
    private greeters: Window[] = [];
    /** The stacking order, bottom to top: a new window, an activated or raised one goes on top. */
    readonly stack: Window[] = [];
    /** The script's stacking constraints (workspace.constrain) as "below < above" captions, in the order made; KWin drops a window's when it goes (KWIN-NOTES.md 41). */
    readonly constraints: string[] = [];
    /** workspace.cursorPos: global logical px. */
    cursor: QPoint = { x: 0, y: 0 };
    /** KWin's outline (workspace.showOutline) while it is shown, else null. */
    outline: QRect | null = null;
    /** KWin's "Navigation wraps around" (rollOverDesktops), for Switch One Desktop. */
    wrapDesktops = false;
    /** @internal VirtualDesktopManager::m_rows: the desktop grid's rows. */
    desktopRows: number;
    /** kwinrc's [Desktops] Rows as KWin last saved it: on each desktop created, moved, removed or renamed, not on a script's desktopGridHeight write (KWIN-NOTES.md 210). */
    savedRows: number;
    private nextDesktop = 1;
    /** @internal Tiles removed since the last flush. */
    readonly removedTiles: FakeTile[] = [];
    private readonly fakeOutputs: FakeOutput[];
    private readonly roots = new Map<string, FakeRootTile>();
    private readonly unplugged = new Map<Output, FakeOutput>();
    private readonly fakeWindows: FakeWindow[] = [];
    private readonly impls = new WeakMap<Window, FakeWindow>();
    /** Clients that don't ack (stall). */
    private readonly stalled = new Set<FakeWindow>();
    private nextId = 1;
    private current: VirtualDesktop;
    /** @internal */
    activity: string;
    /** @internal */
    active: Window | null = null;
    /** The windows activated, the last most recently (KWin's focus chain). */
    private focusChain: Window[] = [];
    /** @internal Workspace::m_activeOutput, once something has set it. */
    activeOutput: Output | null = null;
    private readonly workspaceImpl: FakeWorkspace;
    /** @internal FakeKWinOptions.splitTurnsParent. */
    readonly splitTurnsParent: boolean;

    constructor(opts: FakeKWinOptions = {}) {
        const specs = opts.outputs ?? [{ name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } }];
        this.fakeOutputs = specs.map((o) => ({ name: o.name, geometry: o.geometry, workArea: o.workArea ?? o.geometry, devicePixelRatio: o.scale ?? 1, geometryChanged: new FakeSignal() }));
        this.outputs = this.fakeOutputs.map((o) => guarded<Output>(o, `Output "${o.name}"`));
        this.desktops = [];
        this.desktopRows = opts.desktopRows ?? 1;
        this.savedRows = this.desktopRows;
        for (let i = 1; i <= (opts.desktops ?? 1); i++) this.addDesktop(i - 1, "");
        this.current = this.desktops[0]!;
        this.activities = (opts.activities ?? ["activity-1"]).slice();
        this.activity = this.activities[0]!;
        this.workspaceImpl = new FakeWorkspace(this);
        this.splitTurnsParent = opts.splitTurnsParent ?? true;
        this.workspace = guarded<Workspace>(this.workspaceImpl, "workspace");
    }

    get currentDesktop(): VirtualDesktop {
        return this.current;
    }

    /**
     * workspace.createDesktop: a new desktop at position (clamped to the
     * list), named KWin's default for that position when name is empty, the
     * later ones renumbered; nothing past KWin's 25 desktops. KWin saves
     * then (KWIN-NOTES.md 209-211; virtualdesktops.cpp createVirtualDesktop).
     */
    createDesktop(position: number, name: string): void {
        if (this.desktops.length === 25) return;
        this.addDesktop(position, name);
        this.savedRows = this.desktopRows;
        this.signals.desktopsChanged.emit();
    }

    /** workspace.moveDesktop: to position, if that is another place in the list; KWin saves then (moveVirtualDesktop). */
    moveDesktop(desktop: VirtualDesktop, position: number): void {
        const from = this.desktops.indexOf(desktop);
        if (from < 0 || position < 0 || position >= this.desktops.length || position === from) return;
        this.desktops.splice(from, 1);
        this.desktops.splice(position, 0, desktop);
        this.renumber();
        this.savedRows = this.desktopRows;
        this.signals.desktopsChanged.emit();
    }

    /**
     * workspace.removeDesktop, as KWin does it (KWIN-NOTES.md 213): never the
     * last desktop; the later ones renumbered; where it was current, the
     * desktop now at its place (or the last) is; the rows clamped to the
     * count, and saved; then each window on it moves to that desktop, or
     * just leaves it if it is on others too.
     */
    removeDesktop(desktop: VirtualDesktop): void {
        const at = this.desktops.indexOf(desktop);
        if (at < 0 || this.desktops.length === 1) return;
        this.desktops.splice(at, 1);
        this.renumber();
        const next = this.desktops[Math.min(at, this.desktops.length - 1)]!;
        if (this.current === desktop) {
            this.current = next;
            for (const output of this.outputs) this.signals.currentDesktopChanged.emit(desktop, next, output);
        }
        this.desktopRows = Math.min(this.desktopRows, this.desktops.length);
        this.savedRows = this.desktopRows;
        for (const w of this.fakeWindows) {
            const on = w.desktops;
            if (on.indexOf(desktop) >= 0) w.desktops = on.length > 1 ? on.filter((d) => d !== desktop) : [next];
        }
        this.signals.desktopsChanged.emit();
    }

    /**
     * KWin's Window to Desktop <direction> (useractions.cpp windowToDesktop):
     * the current desktop goes to the next one in the grid that way, always
     * wrapping round, taking the active window with it.
     */
    windowToDesktop(dx: number, dy: number): void {
        const w = this.active;
        const { width, height } = this.workspace.desktopGridSize;
        const at = this.desktops.indexOf(this.current);
        const x = (at % width + dx + width) % width;
        const y = (Math.floor(at / width) + dy + height) % height;
        const d = this.desktops[y * width + x];
        if (!w || !d || d === this.current) return;
        this.impl(w).desktops = [d];
        this.setCurrentDesktop(d);
    }

    /**
     * KWin's Switch One Desktop <direction> (VirtualDesktopManager::moveTo):
     * shows the next desktop in the grid that way, past the empty cells of a
     * short last row; at the edge the other end if wrapDesktops, else the
     * same desktop, which changes nothing (KWIN-NOTES.md 221).
     */
    switchDesktop(dx: number, dy: number): void {
        const { width, height } = this.workspace.desktopGridSize;
        const at = this.desktops.indexOf(this.current);
        let [x, y] = [at % width, Math.floor(at / width)];
        let d: VirtualDesktop | undefined;
        do {
            [x, y] = [x + dx, y + dy];
            if (!this.wrapDesktops && (x < 0 || x >= width || y < 0 || y >= height)) return;
            [x, y] = [(x + width) % width, (y + height) % height];
            d = this.desktops[y * width + x];
        } while (!d);
        this.setCurrentDesktop(d);
    }

    private addDesktop(position: number, name: string): void {
        const at = Math.max(0, Math.min(position, this.desktops.length));
        const n = this.nextDesktop++;
        this.desktops.splice(at, 0, guarded<VirtualDesktop>(new FakeDesktop(this, `desktop-${n}`, name || `Desktop ${at + 1}`, at + 1), `VirtualDesktop ${n}`));
        this.renumber();
    }

    private renumber(): void {
        this.desktops.forEach((d, i) => {
            (d as { x11DesktopNumber: number }).x11DesktopNumber = i + 1;
        });
    }

    /**
     * Switches every output to desktop d: no tile changes, so no window
     * moves (tilemanager.cpp, currentChanged). currentDesktopChanged comes
     * once per output, after KWin's own handler, which on the active output
     * activates the first window of d's focus chain shown there, else its
     * desktop window, else none (KWIN-NOTES.md 114, 200).
     */
    setCurrentDesktop(d: VirtualDesktop): void {
        const previous = this.current;
        if (previous === d) return;
        this.current = d;
        const active = this.workspace.activeScreen;
        for (const output of this.outputs) {
            if (output === active) {
                const next = this.focusChain.slice().reverse().find((x) => this.shownOn(x, output)) ?? this.windows.find((x) => x.desktopWindow && this.shownOn(x, output)) ?? null;
                if (next !== this.active) this.activate(next);
            }
            this.signals.currentDesktopChanged.emit(previous, d, output);
        }
    }

    /**
     * KWin's Switch to Screen (Workspace::switchToOutput): activates the
     * first window of the focus chain shown on output, else its desktop
     * window, unless that is active already or there is neither, then makes
     * output the active output (KWIN-NOTES.md 94, 199).
     */
    switchToOutput(output: Output): void {
        const next = this.focusChain.slice().reverse().find((x) => this.shownOn(x, output)) ?? this.windows.find((x) => x.desktopWindow && this.shownOn(x, output));
        if (next && next !== this.active) this.activate(next);
        this.activeOutput = output;
    }

    /** Whether window shows on output, on the current desktop: what KWin's focus chain can activate there (FocusChain::getForActivation). */
    private shownOn(window: Window, output: Output): boolean {
        const w = this.impls.get(window);
        return !!w && this.fakeWindows.indexOf(w) >= 0 && !w.minimized && w.isOnDesktop(this.current) && window.output === output;
    }

    /** Switches activity: root tiles are shared by all activities, so nothing else changes (KWIN-NOTES.md 27). */
    setCurrentActivity(a: string): void {
        if (this.activity === a) return;
        this.activity = a;
        this.signals.currentActivityChanged.emit(a);
    }

    /** KWin activates the window: unminimised first, then windowActivated (KWIN-NOTES.md 49). */
    activate(window: Window | null): void {
        if (window) {
            this.impl(window).minimized = false;
            this.activeOutput = window.output;
            this.toTop(window);
            this.focusChain = this.focusChain.filter((x) => x !== window).concat([window]);
        }
        this.active = window;
        this.signals.windowActivated.emit(window);
    }

    /** @internal Puts window on top of the stacking order (Workspace::raiseWindow). */
    toTop(window: Window): void {
        const i = this.stack.indexOf(window);
        if (i >= 0) this.stack.splice(i, 1);
        this.stack.push(window);
    }

    /** KWin reports the window on another output, keeping its tile: a frame that lags (a slow client's late ack, KWIN-NOTES.md 100) or overruns it (168). KWin's own moves to another output untile it (sendToOutput). */
    setOutput(window: Window, output: Output): void {
        const w = this.impl(window);
        w.outputValue = output;
        w.outputChanged.emit();
    }

    /**
     * The output is unplugged (or disabled): KWin moves each of its windows
     * to the first output left, as sendToOutput does, drops the output and
     * emits screensChanged (KWIN-NOTES.md 163).
     */
    unplug(output: Output): void {
        const i = this.outputs.indexOf(output);
        const to = this.outputs.find((o) => o !== output);
        if (i < 0 || !to) return;
        for (const w of this.fakeWindows) if (w.outputValue === output) this.sendToOutput(w.api, to);
        this.unplugged.set(output, this.fakeOutputs.splice(i, 1)[0]!);
        this.outputs.splice(i, 1);
        this.workspaceImpl.screensChanged.emit();
    }

    /** The output is plugged in again, last; KWin then moves its windows back (sendToOutput each). */
    plug(output: Output): void {
        const fake = this.unplugged.get(output);
        if (!fake) return;
        this.unplugged.delete(output);
        this.fakeOutputs.push(fake);
        this.outputs.push(output);
        this.workspaceImpl.screensChanged.emit();
    }

    /** The pointer moves onto output: it becomes KWin's active output (KWIN-NOTES.md 94). */
    movePointer(output: Output): void {
        this.activeOutput = output;
    }

    /**
     * workspace.sendClientToScreen (Window::sendToOutput): a custom-tiled
     * window is forgotten by its tiles (untiled where it is), then moved to
     * the same place in the other output's work area, made smaller if it
     * doesn't fit there (keepInArea), keeping that frame for when it is
     * untiled later (81), and an active window's output becomes
     * the active output. A plain move is applied at once, output included;
     * a resize waits for the client's ack (KWIN-NOTES.md 93). Positions are
     * kept relative to the area's corner, not scaled from its centre.
     */
    sendToOutput(window: Window, output: Output): void {
        const w = this.impl(window);
        if (this.outputAt(w.pending) === output) return;
        if (this.active === window) this.activeOutput = output;
        const tiled = !!w.requested;
        if (tiled) this.forgetWindow(w);
        const [from, to] = [RectF.of(this.clientArea(MAXIMIZE_AREA, this.outputAt(w.pending))), RectF.of(this.clientArea(MAXIMIZE_AREA, output))];
        const moved = w.pending.copy();
        moved.setWidth(Math.min(moved.width, to.width));
        moved.setHeight(Math.min(moved.height, to.height));
        moved.moveLeft(Math.min(Math.max(moved.left - from.left + to.left, to.left), to.right - moved.width));
        moved.moveTop(Math.min(Math.max(moved.top - from.top + to.top, to.top), to.bottom - moved.height));
        // Sent away while tiled, it keeps its tile's size: that is the frame it gets back when untiled later (KWIN-NOTES.md 81).
        if (tiled) w.restore = moved.copy();
        w.moveResize(moved);
    }

    /** @internal Workspace::outputAt: the output nearest the centre of r. */
    outputAt(r: RectF): Output {
        const [x, y] = [r.centerX(), r.centerY()];
        const distance = (o: FakeOutput): number => {
            const g = o.geometry;
            const dx = Math.min(Math.max(x, g.x), g.x + g.width - 1) - x;
            const dy = Math.min(Math.max(y, g.y), g.y + g.height - 1) - y;
            return dx * dx + dy * dy;
        };
        let best = 0;
        this.fakeOutputs.forEach((o, i) => {
            if (distance(o) < distance(this.fakeOutputs[best]!)) best = i;
        });
        return this.outputs[best]!;
    }

    /** @internal */
    clientArea(option: number, output: Output): QRect {
        const o = this.fakeOutputs[this.outputs.indexOf(output)];
        if (!o) throw new Error("FakeKWin: unknown output");
        if (option === MAXIMIZE_AREA) return { ...o.workArea };
        if (option === FULL_SCREEN_AREA) return { ...o.geometry };
        throw notModelled(`clientArea(${option})`);
    }

    /** workspace.rootTile(output, desktop). New roots are empty and horizontal; KWin's start with the user's layout. */
    rootTile(output: Output, desktop: VirtualDesktop): RootTile {
        return this.root(output, desktop);
    }

    private root(output: Output, desktop: VirtualDesktop): FakeRootTile {
        const o = this.outputs.indexOf(output);
        if (o < 0 || this.desktops.indexOf(desktop) < 0) throw new Error("FakeKWin: unknown output or desktop");
        const key = `${o}/${desktop.id}`;
        let root = this.roots.get(key);
        if (!root) {
            root = new FakeRootTile(this, this.fakeOutputs[o]!, desktop);
            this.roots.set(key, root);
        }
        return root;
    }

    /** @internal Every root of the desktop, one per output. */
    rootsOf(desktop: VirtualDesktop): FakeTile[] {
        return this.outputs.map((o) => this.root(o, desktop));
    }

    get windows(): Window[] {
        return this.fakeWindows.map((w) => w.api);
    }

    /** A new, untiled window, as if a client had just mapped it; emits workspace.windowAdded (after windowActivated if `active`). */
    addWindow(opts: FakeWindowOptions): Window {
        const frame = opts.frame ?? { x: 100, y: 100, width: 300, height: 200 };
        const output = opts.output ?? this.outputs[0]!;
        const w = new FakeWindow(this, opts.caption, frame, opts.desktops ?? [], this.nextId++, output, opts.activities ?? [], { ...NORMAL_WINDOW, ...opts.type });
        this.fakeWindows.push(w);
        this.impls.set(w.api, w);
        this.stack.push(w.api);
        if (opts.transientFor) {
            w.transientFor = opts.transientFor;
            (w as unknown as { transient: boolean }).transient = true;
        }
        if (opts.opacity !== undefined) w.opacity = opts.opacity;
        if (opts.noBorder) w.startBorderless();
        if (opts.titleBar) w.decorate(opts.titleBar);
        if (opts.keeps) w.keeps = opts.keeps;
        if (opts.active) this.activate(w.api);
        this.signals.windowAdded.emit(w.api);
        return w.api;
    }

    /**
     * The screen locks: KWin shows a greeter on each output, a client of its
     * own (KWIN-NOTES.md 164), and draws no other window, so every client
     * acks its configures without taking their size (168).
     */
    lock(): void {
        this.locked = true;
        this.greeters = this.outputs.map((output) => this.addWindow({ caption: "", output, frame: output.geometry, type: GREETER }));
    }

    /** It unlocks: windows are drawn again, each at the size it has (nothing is sent), then the greeters go (KWIN-NOTES.md 164). */
    unlock(): void {
        this.locked = false;
        this.greeters.splice(0).forEach((g) => { this.closeWindow(g); });
    }

    /** The client sets a new title. */
    setCaption(window: Window, caption: string): void {
        const w = this.impl(window);
        w.caption = caption;
        w.captionChanged.emit();
    }

    /**
     * The client closes: Window.closed fires, the window still active and
     * in its tiles; then KWin gives focus to the window that had it last,
     * if the closed one had it (activateNext); then every tile drops the
     * window (Tile listens to workspace.windowRemoved), and windowRemoved
     * fires (xdgshellwindow.cpp destroyWindow, workspace.cpp
     * removeWaylandWindow; KWIN-NOTES.md 162).
     */
    closeWindow(window: Window): void {
        const w = this.impl(window);
        w.closed.emit();
        if (this.active === window) this.activateNext(window);
        this.fakeWindows.splice(this.fakeWindows.indexOf(w), 1);
        this.stack.splice(this.stack.indexOf(window), 1);
        for (let i = this.constraints.length - 1; i >= 0; i--) {
            if (this.constraints[i]!.split(" < ").indexOf(w.caption) >= 0) this.constraints.splice(i, 1);
        }
        const trees: FakeTile[] = this.removedTiles.slice();
        this.roots.forEach((root) => trees.push(root));
        trees.forEach((tree) => tree.visit((t) => { t.drop(w); }));
        if (this.active === window) this.active = null;
        this.signals.windowRemoved.emit(window);
    }

    /**
     * Workspace::activateNextWindow, as the closed window goes: the window
     * that had focus last before it, not minimised, on the current desktop
     * (FocusChain::nextForDesktop); none if there is none.
     */
    private activateNext(window: Window): void {
        const next = this.focusChain.slice().reverse().find((x) => {
            const w = x !== window && this.impls.get(x);
            return !!w && this.fakeWindows.indexOf(w) >= 0 && !w.minimized && w.isOnDesktop(this.current);
        });
        if (next) this.activate(next);
    }

    /**
     * The next event-loop turn: deleteLater() destroys removed tiles (a
     * window that asked for one is left untiled), then each client acks its
     * last configure, so frameGeometryChanged and then tileChanged fire. A
     * minimised client keeps its size (KWIN-NOTES.md 168).
     */
    flush(): void {
        this.removedTiles.splice(0).forEach((t) => t.destroy());
        this.fakeWindows.slice().forEach((w) => (this.stalled.has(w) ? w.send() : w.ack()));
    }

    /** A client that stops acking (a slow or stopped one, as SIGSTOP leaves it): KWin still sends its configures; on: false, it acks the last at the next flush. */
    stall(window: Window, on: boolean): void {
        const w = this.impl(window);
        if (on) this.stalled.add(w);
        else this.stalled.delete(w);
    }

    /** The end of a turn with busy clients: KWin sends the configures it scheduled, and no client acks yet. */
    send(): void {
        this.fakeWindows.forEach((w) => w.send());
    }

    /** @internal Window::exitQuickTileMode: every tile forgets the window (Tile::forget), which doesn't move it. */
    /** KWin lets go of the window, untiling it where it is, as sendToOutput does before the client acks the move (KWIN-NOTES.md 93). */
    untile(window: Window): void {
        const w = this.impl(window);
        if (!w.requested) return;
        this.roots.forEach((root) => root.visit((t) => { t.drop(w); }));
        w.requestTile(null);
    }

    forgetWindow(w: FakeWindow): void {
        this.roots.forEach((root) => root.visit((t) => { t.drop(w); }));
        w.requested = null;
    }

    /**
     * The user starts dragging the window's title bar, the pointer at `at`:
     * interactiveMoveResizeStarted with move true, then the first motion
     * untiles it, back to its pre-tile frame, and its tile stays
     * (KWIN-NOTES.md 30, 31). Then stepMove() for each motion, and
     * finishMove() or cancelMove() to end it.
     */
    startMove(window: Window, at: QPoint = this.cursor): void {
        const w = this.impl(window);
        this.cursor = { ...at };
        w.move = true;
        w.moveStart = w.requested;
        w.interactiveMoveResizeStarted.emit();
        const tile = w.requested;
        if (tile) {
            tile.drop(w);
            w.requestTile(null);
        }
    }

    /**
     * A motion to `to`: cursorPos is already there when Stepped fires, and
     * KWin hides the outline after the handlers return (KWIN-NOTES.md 30,
     * 34; not while Shift or an edge snap shows its own, which the fake
     * doesn't model). The window's frame stays put; move it to another
     * output by writing its frameGeometry there (its output follows it).
     */
    stepMove(window: Window, to: QPoint): void {
        const w = this.impl(window);
        this.cursor = { ...to };
        // The pointer has moved: the active output is the one under it (KWIN-NOTES.md 94).
        const under = this.fakeOutputs.findIndex((o) => to.x >= o.geometry.x && to.x < o.geometry.x + o.geometry.width && to.y >= o.geometry.y && to.y < o.geometry.y + o.geometry.height);
        if (under >= 0) this.activeOutput = this.outputs[under]!;
        w.interactiveMoveResizeStepped.emit(w.frame.toQRect());
        this.outline = null;
    }

    /** The user releases the button: KWin hides the outline, then Finished, with move already false (KWIN-NOTES.md 30, 34). */
    finishMove(window: Window): void {
        const w = this.impl(window);
        w.move = false;
        this.outline = null;
        w.interactiveMoveResizeFinished.emit();
    }

    /** Escape: KWin puts the window back in the tile the move started in, then Finished (KWIN-NOTES.md 35). */
    cancelMove(window: Window): void {
        const w = this.impl(window);
        w.move = false;
        this.outline = null;
        if (w.moveStart && this.removedTiles.indexOf(w.moveStart) < 0) w.moveStart.take(w);
        w.interactiveMoveResizeFinished.emit();
    }

    /**
     * The user drags an edge of a tiled window, the pointer at `at`: resize
     * true until finishResize (KWIN-NOTES.md 7, 30); dragEdge() for each
     * motion meanwhile.
     */
    startResize(window: Window, at: QPoint = this.cursor): void {
        this.cursor = { ...at };
        const w = this.impl(window);
        w.resize = true;
        w.interactiveMoveResizeStarted.emit();
    }

    finishResize(window: Window): void {
        const w = this.impl(window);
        w.resize = false;
        w.interactiveMoveResizeFinished.emit();
    }

    /** A step of the user's edge drag during startResize: KWin's Tile::resizeFromGravity moves that edge of the tile, as resizeByPixels does. */
    dragEdge(tile: Tile, edge: Edge, px: number): void {
        tile.resizeByPixels(px, edge);
    }

    /** The user drags a tile edge in the Meta+T editor (KWIN-NOTES.md 45): a relativeGeometry write from outside the script. */
    editGeometry(tile: Tile, rect: QRect): void {
        tile.relativeGeometry = rect;
    }

    /** The user splits a tile in the Meta+T editor (KWIN-NOTES.md 45). */
    editSplit(tile: Tile, direction: LayoutDirection): void {
        tile.split(direction);
    }

    /** Another script writes a tile's minimum size: Tessellate's tiles then hold what they would refuse (KWIN-NOTES.md 102). */
    editMinimumSize(tile: Tile, size: QSize): void {
        tile.minimumSize = size;
    }

    /** The user drops a window in a custom tile with Shift held (KWIN-NOTES.md 8). */
    dropInTile(tile: Tile, window: Window): void {
        tile.manage(window);
    }

    /** @internal A destroyed tile: windows' QPointers to it become null. */
    forgetTile(t: FakeTile): void {
        for (const w of this.fakeWindows) {
            if (w.requested === t) w.requested = null;
            if (w.committed === t) w.committed = null;
            if (w.moveStart === t) w.moveStart = null;
        }
    }

    /** Handlers connected to the window's signals (also once it has closed). */
    windowConnections(window: Window): number {
        const w = this.impls.get(window);
        if (!w) throw new Error("FakeKWin: not a window of this FakeKWin");
        return connectionsOf(w);
    }

    /** Handlers connected to the workspace's and the outputs' signals. */
    workspaceConnections(): number {
        return this.fakeOutputs.reduce((n, o) => n + connectionsOf(o), connectionsOf(this.workspaceImpl));
    }

    /** The size each configure KWin has sent the window asked for, in order: what a traced client would log (one per turn at most, KWIN-NOTES.md 161). */
    configures(window: Window): { width: number; height: number }[] {
        return this.impl(window).configures.slice();
    }

    /** @internal */
    impl(window: Window): FakeWindow {
        const w = this.impls.get(window);
        if (!w || this.fakeWindows.indexOf(w) < 0) throw new Error("FakeKWin: not an open window of this FakeKWin");
        return w;
    }
}
