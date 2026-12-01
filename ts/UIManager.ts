/*
    Copyright (C) Paul Falstad and Iain Sharp

    This file is part of CircuitJS1.

    CircuitJS1 is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 2 of the License, or
    (at your option) any later version.

    CircuitJS1 is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with CircuitJS1.  If not, see <http://www.gnu.org/licenses/>.
*/

import { CirSim } from "./CirSim";
import { SimulationManager } from "./SimulationManager";
import { ElementFactory } from "./ElementFactory";
import { Menus, closeMenusAndOverlays } from "./Menus";
import { MouseManager } from "./MouseManager";
import { ScopeManager } from "./ScopeManager";
import { Scope } from "./Scope";
import { CircuitElm } from "./CircuitElm";
import { Color } from "./Color";
import { Graphics } from "./Graphics";
import { Rectangle } from "./Rectangle";
import { Point } from "./Point";
import { SwitchElm } from "./SwitchElm";
import { Locale } from "./Locale";
import { ExportAsLocalFileDialog } from "./ExportAsLocalFileDialog";
import { SubcircuitModel } from "./SubcircuitModel";
import { CircuitLoader } from "./CircuitLoader";
import { EditSubcircuitModelDialog } from "./EditSubcircuitModelDialog";
import { KeyNames } from "./KeyNames";
import { ScrollValuePopup } from "./ScrollValuePopup";
import { Toolbar } from "./Toolbar";
import { SubcircuitBar } from "./SubcircuitBar";
import { MyCommand } from "./MyCommand";
import { parseIntStrict, parseFloatStrict } from "./NumberParse";
import { CommandPaletteRegistry } from "./CommandPaletteRegistry";
import { EditDialog } from "./EditDialog";
import { ComponentSearch } from "./ComponentSearch";

// GWT KeyCodes equivalents
const KEY_BACKSPACE = 8;
const KEY_DELETE    = 46;
const KEY_ENTER     = 13;
const KEY_ESCAPE    = 27;
const KEY_SPACE     = 32;
const KEY_LEFT      = 37;
const KEY_RIGHT     = 39;
const KEY_UP        = 38;
const KEY_DOWN      = 40;
const KEY_A = 65, KEY_C = 67, KEY_D = 68, KEY_N = 78;
const KEY_O = 79, KEY_P = 80, KEY_S = 83, KEY_V = 86;
const KEY_X = 88, KEY_Y = 89, KEY_Z = 90;

// the Scrollbar drawn on each slider canvas, so redrawAll() can repaint them after a theme change
const scrollbarOfCanvas = new WeakMap<HTMLCanvasElement, Scrollbar>();

export class Scrollbar {
    static readonly HORIZONTAL = 1;
    private static readonly HMARGIN    = 2;
    private static readonly SCROLLHEIGHT = 16;
    private static readonly BARMARGIN  = 3;

    element: HTMLCanvasElement;
    private g: CanvasRenderingContext2D;
    private min: number;
    private max: number;
    private val: number;
    private stepSize: number = 0;
    private dragging: boolean = false;
    private enabled: boolean = true;
    private command: (() => void) | null = null;
    attachedElm: any = null;
    private vpw: number;
    private retriedDetached = false;
    // the step button (-1 left, +1 right, 0 none) under the mouse, and whether it's pressed
    private hoverButton = 0;
    private pressedButton = 0;

    constructor(orientation: number, value: number, visible: number, min: number, max: number,
                cmd?: () => void, elm?: any) {
        this.vpw = UIManager.VERTICALPANELWIDTH;
        this.min = min;
        this.max = max - 1;
        this.val = value;
        if (cmd) this.command = cmd;
        if (elm)  this.attachedElm = elm;

        const can = document.createElement('canvas');
        can.className = 'sliderBar';
        scrollbarOfCanvas.set(can, this);
        can.width  = this.vpw;
        can.height = Scrollbar.SCROLLHEIGHT;
        // as wide as the sidebar's content (see draw(), which then measures it)
        can.style.width   = '100%';
        can.style.height  = Scrollbar.SCROLLHEIGHT + 'px';
        can.style.display = 'block';
        can.style.cursor  = 'default';
        // A finger that lands on a slider while trying to scroll the sidebar used to drag the
        // slider instead: the touch handlers cancelled every gesture. With pan-y the browser
        // keeps vertical drags (scrolling the panel) and only horizontal drags reach the slider.
        can.style.touchAction = 'pan-y';
        this.element = can;
        this.g = can.getContext('2d')!;

        can.addEventListener('mousedown', (e) => {
            e.preventDefault();
            this.pressedButton = this.buttonAt(e.offsetX);
            this.doMouseDown(e.offsetX, true);
        });
        can.addEventListener('mousemove', (e) => {
            e.preventDefault();
            this.setHoverButton(this.dragging ? 0 : this.buttonAt(e.offsetX));
            if (this.dragging && e.buttons === 0) { this.dragging = false; return; }
            this.doMouseMove(e.offsetX);
        });
        can.addEventListener('mouseup', (e) => {
            e.preventDefault();
            if (this.pressedButton !== 0) {
                this.pressedButton = 0;
                this.draw();
            }
            if (this.enabled && this.dragging) {
                this.val = this.calcValueFromPos(e.offsetX);
                this.dragging = false;
                this.draw();
                if (this.command) this.command();
            }
        });
        can.addEventListener('mouseout', () => {
            this.pressedButton = 0;
            this.setHoverButton(0);
            if (this.dragging) return;
            if (this.enabled && this.attachedElm?.isMouseElm())
                CirSim.theApp.mouse.setMouseElm(null);
        });
        can.addEventListener('mouseover', () => {
            if (this.enabled && this.attachedElm)
                CirSim.theApp.mouse.setMouseElm(this.attachedElm);
        });
        can.addEventListener('wheel', (e) => this.onMouseWheel(e), { passive: false });

        // Do not cancel the gesture on touchstart: a vertical drag has to stay available for
        // scrolling the sidebar (touch-action: pan-y above). The slider only takes horizontal
        // moves, and only once the gesture has clearly gone sideways.
        let touchStartX = 0, touchStartY = 0;
        can.addEventListener('touchstart', (e) => {
            const t = e.touches[0];
            touchStartX = t.clientX; touchStartY = t.clientY;
            this.dragging = false;
            this.doMouseDown(t.clientX - can.getBoundingClientRect().left, false);
        }, { passive: true });
        can.addEventListener('touchmove', (e) => {
            const t = e.touches[0];
            const dx = Math.abs(t.clientX - touchStartX), dy = Math.abs(t.clientY - touchStartY);
            if (dy > dx) { this.dragging = false; return; }   // vertical: let the panel scroll
            e.preventDefault();
            this.doMouseMove(t.clientX - can.getBoundingClientRect().left);
        }, { passive: false });
        can.addEventListener('touchend', (e) => {
            e.preventDefault();
            if (this.enabled && this.dragging) {
                this.dragging = false;
                this.draw();
                if (this.command) this.command();
            }
        });
        can.addEventListener('touchcancel', (e) => {
            e.preventDefault();
            this.dragging = false;
        });

        this.draw();
    }

    private doMouseDown(x: number, mouse: boolean): void {
        if (!this.enabled) return;
        const vpw = this.vpw;
        const hm = Scrollbar.HMARGIN;
        const sh = Scrollbar.SCROLLHEIGHT;
        const bm = Scrollbar.BARMARGIN;
        const step = this.stepSize > 0 ? Math.max(1, Math.round(this.stepSize)) : 1;
        if (x < hm + sh) {
            this.val = this.snapToStep(Math.max(this.min, this.val - step));
        } else if (x > vpw - hm - sh) {
            this.val = this.snapToStep(Math.min(this.max, this.val + step));
        } else {
            this.val = this.calcValueFromPos(x);
            this.dragging = true;
        }
        this.draw();
        if (this.command) this.command();
    }

    // which step button is at x: -1 (left), +1 (right), or 0 (the track)
    private buttonAt(x: number): number {
        if (!this.enabled) return 0;
        const edge = Scrollbar.HMARGIN + Scrollbar.SCROLLHEIGHT;
        return x < edge ? -1 : x > this.vpw - edge ? 1 : 0;
    }

    private setHoverButton(b: number): void {
        if (b === this.hoverButton) return;
        this.hoverButton = b;
        this.element.style.cursor = b !== 0 ? 'pointer' : 'default';
        this.draw();
    }

    private doMouseMove(x: number): void {
        if (!this.enabled || !this.dragging) return;
        this.val = this.calcValueFromPos(x);
        this.draw();
        if (this.command) this.command();
    }

    private calcValueFromPos(x: number): number {
        const vpw = this.vpw;
        const hm = Scrollbar.HMARGIN;
        const sh = Scrollbar.SCROLLHEIGHT;
        const bm = Scrollbar.BARMARGIN;
        let v = this.min + (this.max - this.min) * (x - hm - sh - bm) / (vpw - 2 * (hm + sh + bm));
        v = Math.max(this.min, Math.min(this.max, v));
        return this.snapToStep(Math.round(v));
    }

    private snapToStep(v: number): number {
        if (this.stepSize > 0) {
            v = Math.round((v - this.min) / this.stepSize) * this.stepSize + this.min;
            v = Math.max(this.min, Math.min(this.max, v));
        }
        return Math.round(v);
    }

    setStepSize(step: number): void { this.stepSize = step; }

    // repaint every slider in the document, e.g. after the UI theme changed
    static redrawAll(): void {
        document.querySelectorAll('canvas.sliderBar').forEach(c =>
            scrollbarOfCanvas.get(c as HTMLCanvasElement)?.draw());
    }

    draw(): void {
        const g = this.g;
        const sh  = Scrollbar.SCROLLHEIGHT;
        const hm  = Scrollbar.HMARGIN;
        const bm  = Scrollbar.BARMARGIN;

        // colors come from the theme (--slider-* in style.css); a canvas can't use CSS
        // variables directly. Before the canvas is in the document there is no theme
        // to read, so fall back to the light colors.
        if (this.element.isConnected)
            this.retriedDetached = false;
        else if (!this.retriedDetached) {
            // not in the document yet (just constructed, and appended right after): paint
            // once more on the next frame. Only once, so a removed slider stops trying.
            this.retriedDetached = true;
            requestAnimationFrame(() => this.draw());
        }
        const css = getComputedStyle(this.element);
        const color = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;

        // the canvas is as wide as its container; take that width (the mouse handlers use it too)
        if (this.element.clientWidth > 0)
            this.vpw = this.element.clientWidth;

        const vpw = this.vpw;

        // match the backing store to the screen's pixel density, so the slider stays sharp
        const dpr = window.devicePixelRatio || 1;
        if (this.element.width !== Math.round(vpw * dpr) || this.element.height !== Math.round(sh * dpr)) {
            this.element.width  = Math.round(vpw * dpr);
            this.element.height = Math.round(sh * dpr);
        }
        g.setTransform(dpr, 0, 0, dpr, 0, 0);

        // transparent background: the sidebar shows through
        g.clearRect(0, 0, vpw, sh);

        // step buttons: a chevron centered in each end's click area (see buttonAt), on a
        // rounded background while hovered or pressed. The one that can't step any further
        // (value at min or max) is dimmed.
        const edge = hm + sh;
        for (const dir of [-1, 1]) {
            const cx = dir < 0 ? edge / 2 : vpw - edge / 2;
            if (this.enabled && (this.hoverButton === dir || this.pressedButton === dir)) {
                g.fillStyle = this.pressedButton === dir
                    ? color('--slider-button-active', '#d5dae1') : color('--slider-button-hover', '#e7ebf0');
                g.beginPath();
                g.roundRect(cx - 7, 0, 14, sh, 4);
                g.fill();
            }
            const atEnd = dir < 0 ? this.val <= this.min : this.val >= this.max;
            g.strokeStyle = this.enabled && !atEnd
                ? color('--slider-arrow', '#57606a') : color('--slider-disabled', '#c4cad2');
            g.lineWidth = 1.75;
            g.lineCap = 'round';
            g.lineJoin = 'round';
            const w = 2.25, h = 3.75;   // half width and half height of the chevron
            g.beginPath();
            g.moveTo(cx - dir * w + dir * 0.5, sh / 2 - h);
            g.lineTo(cx + dir * w + dir * 0.5, sh / 2);
            g.lineTo(cx - dir * w + dir * 0.5, sh / 2 + h);
            g.stroke();
        }
        g.lineJoin = 'miter';

        if (this.enabled) {
            // track
            g.strokeStyle = color('--slider-track', '#d0d6de');
            g.lineWidth = 5.0;
            g.lineCap = 'round';
            g.beginPath();
            g.moveTo(hm + sh + bm, sh / 2);
            g.lineTo(vpw - hm - sh - bm, sh / 2);
            g.stroke();

            const p = hm + sh + bm +
                (vpw - 2 * (hm + sh + bm)) * (this.val - this.min) / (this.max - this.min);

            // red (or highlight) filled portion
            g.strokeStyle = (this.attachedElm?.needsHighlight())
                ? (CircuitElm.selectColor?.getHexValue() ?? 'red') : color('--slider-fill', '#e5534b');
            g.beginPath();
            g.moveTo(hm + sh + bm, sh / 2);
            g.lineTo(p, sh / 2);
            g.stroke();
            g.lineCap = 'butt';

            // handle
            g.strokeStyle = color('--slider-thumb-border', '#57606a');
            g.lineWidth = 1.0;
            g.fillStyle = color('--slider-thumb', '#ffffff');
            g.beginPath();
            g.roundRect(p - 2.5, 1.5, 6, sh - 3, 2);
            g.fill();
            g.stroke();
        }
    }

    onMouseWheel(e: WheelEvent): void {
        e.preventDefault();
        if (this.enabled) this.setValue(this.val + Math.round(ScrollValuePopup.normalizeWheelDelta(e) / 3));
    }

    getValue(): number { return this.val; }

    setValue(v: number): void {
        if (v < this.min) v = this.min;
        else if (v > this.max) v = this.max;
        this.val = v;
        this.draw();
        if (this.command) this.command();
    }

    getMin(): number { return this.min; }
    getMax(): number { return this.max; }

    // min/max are inclusive (unlike the constructor's max, which is exclusive).
    // The current value is clamped into the new range.
    setBounds(min: number, max: number): void {
        if (!(max > min)) return;
        this.min = min;
        this.max = max;
        this.setValue(this.val);
    }

    enable():  void { this.enabled = true;  this.draw(); }
    disable(): void { this.enabled = false; this.dragging = false; this.draw(); }

    addChangeHandler(fn: () => void): void { this.command = fn; }
}

export class LoadFile {
    element: HTMLInputElement;
    static isSupported(): boolean { return !!(window.File && window.FileReader); }

    constructor(app: CirSim) {
        this.element = document.createElement('input');
        this.element.type = 'file';
        this.element.setAttribute('name', 'Import');
        this.element.id = 'LoadFileElement';
        this.element.accept = '.txt,.circuitjs';
        this.element.className = 'offScreen';
        this.element.addEventListener('change', () => LoadFile.doLoad(app));
    }

    static doLoad(app: CirSim): void {
        const input = document.getElementById('LoadFileElement') as HTMLInputElement;
        if (!input || !input.files || input.files.length < 1) return;
        const file = input.files[0];
        if (file.size >= 1280000) {
            alert('File too large!');
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            LoadFile.doLoadCallback(app, reader.result as string, file.name);
            app.createNewLoadFile();
        };
        reader.readAsText(file);
    }

    static async doLoadCallback(app: CirSim, text: string, name: string): Promise<void> {
        if (CircuitLoader.isModelLibrary(text)) {
            // library files just add global models; keep the current circuit and its title
            // (readCircuit() loads their element classes, then reads them as a library)
            await app.loader.readCircuit(text);
            return;
        }
        app.undoManager?.pushUndo();
        app.resetEditingContext();
        await app.loader.readCircuit(text);
        app.setCircuitTitle(name);
        ExportAsLocalFileDialog.setLastFileName(name);
        app.unsavedChanges = false;
        app.savedFlag = true;
    }
}

class CheckboxMenuItem {
    private _label: string;
    private _shortcut: string;
    private _state: boolean = false;
    private _command: (() => void) | null = null;
    _li: HTMLLIElement | null = null;  // linked DOM element, set by Menu.addCheckboxItem

    constructor(label: string, shortcut: string = "") {
        this._label = label;
        this._shortcut = shortcut;
    }

    getState(): boolean { return this._state; }
    setState(s: boolean): void {
        this._state = s;
        if (this._li) {
            const mark = this._li.querySelector('.checkMark') as HTMLElement | null;
            if (mark) mark.style.visibility = s ? 'visible' : 'hidden';
        }
    }
    getShortcut(): string { return this._shortcut; }
    // also redraws the shortcut shown in the menu (the label is built once, before saved
    // shortcuts are loaded), as a readable name like "F3" rather than the stored char
    setShortcut(s: string): void {
        this._shortcut = s;
        if (!this._li) return;
        let hint = this._li.querySelector('.shortcutHint') as HTMLElement | null;
        if (!hint) {
            hint = document.createElement('span');
            hint.className = 'shortcutHint';
            this._li.appendChild(hint);
        }
        hint.textContent = KeyNames.displayText(s) ?? s;
    }
    setScheduledCommand(cmd: { execute(): void }): void { this._command = () => cmd.execute(); }
    setCommand(cmd: { execute(): void }): void { this._command = () => cmd.execute(); }
    execute(): void { if (this._command) this._command(); }
    getLabel(): string { return this._label; }
}

class PerfEntry {
    parent: PerfEntry | null;
    children: Map<string, PerfEntry> = new Map();
    startTime: number = 0;
    endTime: number = 0;
    length: number = 0;

    constructor(p: PerfEntry | null) {
        this.parent = p;
    }

    addChild(name: string, entry: PerfEntry): boolean {
        if (!this.children.has(name)) {
            this.children.set(name, entry);
            return true;
        }
        return false;
    }
}

class PerfMonitor {
    rootCtxName: string = "";
    rootCtx: PerfEntry | null = null;
    ctx: PerfEntry | null = null;

    startContext(name: string): void {
        const newEntry = this.startNewEntry(this.ctx);
        if (this.ctx == null) {
            this.ctx = newEntry;
            if (this.rootCtx == null) {
                this.rootCtxName = name;
                this.rootCtx = this.ctx;
            }
        } else {
            if (this.ctx.addChild(name, newEntry))
                this.ctx = newEntry;
        }
    }

    stopContext(): void {
        if (this.ctx != null) {
            this.ctx.endTime = PerfMonitor.getTime();
            this.ctx.length = this.ctx.endTime - this.ctx.startTime;
            this.ctx = this.ctx.parent;
        }
    }

    private startNewEntry(parent: PerfEntry | null): PerfEntry {
        const newEntry = new PerfEntry(parent);
        newEntry.startTime = PerfMonitor.getTime();
        return newEntry;
    }

    static buildString(mon: PerfMonitor): { toString(): string } {
        const sb: string[] = [];
        if (mon.rootCtx != null)
            PerfMonitor.buildStringInternal(sb, mon.rootCtxName, mon.rootCtx, 0);
        return { toString: () => sb.join("") };
    }

    private static buildStringInternal(sb: string[], name: string, entry: PerfEntry, depth: number): void {
        for (let x = 0; x < depth; x++)
            sb.push("-");
        sb.push(name);
        sb.push(": ");
        sb.push(entry.length.toString());
        sb.push("\n");
        for (const [key, child] of entry.children)
            PerfMonitor.buildStringInternal(sb, key, child, depth + 1);
    }

    private static getTime(): number {
        return window.performance.now();
    }
}

// URLSearchParams-based replacement for GWT QueryParameters
class QueryParameters {
    private params: URLSearchParams;
    constructor() {
        this.params = new URLSearchParams(window.location.search);
    }
    getValue(key: string): string | null {
        return this.params.get(key);
    }
    getBooleanValue(key: string, defaultVal: boolean): boolean {
        const v = this.params.get(key);
        if (v === null) return defaultVal;
        return v === 'true' || v === '1';
    }
}

export class UIManager {

    static theUI: UIManager;

    app: CirSim;
    menus: Menus;
    scopeManager: ScopeManager;

    resetButton: HTMLButtonElement;
    runStopButton: HTMLButtonElement;
    dumpMatrixButton: HTMLButtonElement | null = null;
    powerLabel: HTMLElement;
    titleLabel: HTMLElement;
    speedBar: Scrollbar;
    currentBar: Scrollbar;
    powerBar: Scrollbar;
    contextPanel: HTMLElement | null = null;
    mouse: MouseManager;

    mouseModeStr: string = "Select";

    // timing/frame fields
    lastTime: number = 0;
    lastFrameTime: number = 0;
    secTime: number = 0;
    frames: number = 0;
    steps: number = 0;
    framerate: number = 0;
    steprate: number = 0;
    // Digital performance readout (see updatePerfReadout()): wall ms spent in updateCircuit()
    // this second, and sim time at the start of the second.
    busyMs: number = 0;
    secSimTime: number = 0;
    perfReadout: string[] | null = null;
    needsRepaint: boolean = false;
    hideInfoBox: boolean = false;
    hideMenu: boolean = false;
    lastCursorStyle: string | null = null;

    toolbar: Toolbar;
    componentSearch: ComponentSearch | null = null;
    subcircuitBar: SubcircuitBar;

    layoutPanel: HTMLElement;
    verticalPanel: HTMLElement;
    canvasWrapper: HTMLElement;
    buttonPanel: HTMLElement;
    mainMenuItems: CheckboxMenuItem[] = [];
    mainMenuItemNames: string[] = [];
    sidePanelCheckboxLabel: HTMLElement;

    loadFileInput: LoadFile | null = null;
    iFrame: HTMLIFrameElement | null = null;
    elmList: CircuitElm[];

    // stack of enclosing subcircuits when viewing composite internals
    subcircuitStack: any[] = [];

    cv: HTMLCanvasElement;
    cvcontext: CanvasRenderingContext2D;

    // canvas width/height in px (before device pixel ratio scaling)
    canvasWidth: number = 0;
    canvasHeight: number = 0;
    lastDevicePixelRatio: number = 0;

    static readonly MENUBARHEIGHT = 30;
    static readonly TOOLBARHEIGHT = 40;
    static VERTICALPANELWIDTH = 166; // default
    // the sidebar's width limits when the user drags its edge (see setSidebarWidth)
    static readonly MIN_SIDEBAR_WIDTH = 128;
    static readonly MAX_SIDEBAR_WIDTH = 400;
    // dragging the edge to make the sidebar narrower than this hides it (see setSidebarCollapsed)
    static readonly COLLAPSE_SIDEBAR_WIDTH = 64;
    sidebarResizer: HTMLElement | null = null;
    lastResizeTime: number = 0;

    // For tracking shift double-tap to open the command palette (see onKeyDown/onKeyUp).
    // A Shift press only counts as a tap if Shift was pressed and released on its own, not
    // used with another key (Shift-W) or the mouse (shift-drag); and the two taps only count
    // as a double tap if nothing else was pressed in between.
    private lastShiftKeyUpMs = 0;           // when the last tap ended, or 0 if it wasn't one
    private shiftUsedWithOther = false;     // something else pressed while Shift is held
    private keyPressedSinceShiftUp = false; // something else pressed since Shift was released
    // the last keydown closed the property editor to go to the circuit (see onKeyDown), so its
    // keypress is handled as a shortcut even though it was aimed at the editor's text field
    private keyPassedThrough = false;

    constructor(app: CirSim) {
        this.app = app;
        UIManager.theUI = this;
    }

    init(): void {
        let printable = false;
        let convention = true;
        let euroRes = false;
        let usRes = false;
        let showOhm = false;
        let running = true;
        let hideSidebar = false;
        let noEditing = false;
        let mouseWheelEdit = false;

        this.hideMenu = false;

        const qp = new QueryParameters();
        let positiveColor: string | null = null;
        let negativeColor: string | null = null;
        let neutralColor: string | null = null;
        let selectColor: string | null = null;
        let currentColor: string | null = null;
        let mouseModeReq: string | null = null;
        let euroGates = false;

        this.elmList = this.app.elmList;

        try {
            euroRes       = qp.getBooleanValue("euroResistors", false);
            euroGates     = qp.getBooleanValue("IECGates", this.getOptionFromStorage("euroGates", Locale.weAreInGermany()));
            usRes         = qp.getBooleanValue("usResistors", false);
            showOhm       = qp.getBooleanValue("showOhm", this.getOptionFromStorage("showOhm", false));
            running       = qp.getBooleanValue("running", true);
            hideSidebar   = qp.getBooleanValue("hideSidebar", false);
            this.hideMenu = qp.getBooleanValue("hideMenu", false);
            printable     = qp.getBooleanValue("whiteBackground", this.getOptionFromStorage("whiteBackground", false));
            convention    = qp.getBooleanValue("conventionalCurrent",
                               this.getOptionFromStorage("conventionalCurrent", true));
            noEditing     = !qp.getBooleanValue("editable", true);
            mouseWheelEdit = qp.getBooleanValue("mouseWheelEdit", this.getOptionFromStorage("mouseWheelEdit", true));
            positiveColor = qp.getValue("positiveColor");
            negativeColor = qp.getValue("negativeColor");
            neutralColor  = qp.getValue("neutralColor");
            selectColor   = qp.getValue("selectColor");
            currentColor  = qp.getValue("currentColor");
            mouseModeReq  = qp.getValue("mouseMode");
            this.hideInfoBox = qp.getBooleanValue("hideInfoBox", false);
        } catch (e) {
            CirSim.console("Exception: " + e);
        }

        let euroSetting = false;
        if (euroRes)
            euroSetting = true;
        else if (usRes)
            euroSetting = false;
        else
            euroSetting = this.getOptionFromStorage("euroResistors", !Locale.weAreInUS(true));

        // build main layout container
        this.layoutPanel = document.createElement('div');
        this.layoutPanel.className = 'layoutPanel';
        this.layoutPanel.style.cssText = 'position:absolute;inset:0;overflow:hidden;';

        this.app.ui = this;
        this.app.menus = this.menus = new Menus(this.app);
        this.menus.init();
        CommandPaletteRegistry.buildStatic(this.app); // after menus so mainMenuItems exist
        (CirSim as any).dumpTypeMap  = (CirSim as any).dumpTypeMap  || new Map();
        (CirSim as any).xmlDumpTypeMap = (CirSim as any).xmlDumpTypeMap || new Map();
        (CirSim as any).dumpTypeMap.set(403, "ScopeElm");
        (CirSim as any).xmlDumpTypeMap.set("Scope", "ScopeElm");

        this.menus.recoverItem.setEnabled(this.app.recovery != null);

        const width = window.innerWidth;
        UIManager.VERTICALPANELWIDTH = Math.floor(width / 5);
        if (UIManager.VERTICALPANELWIDTH > 166) UIManager.VERTICALPANELWIDTH = 166;
        if (UIManager.VERTICALPANELWIDTH < 128) UIManager.VERTICALPANELWIDTH = 128;
        // a width the user dragged the sidebar to before wins over that
        try {
            const stored = parseInt(localStorage.getItem("sidebarWidth") ?? "", 10);
            if (stored > 0)
                UIManager.VERTICALPANELWIDTH = UIManager.clampSidebarWidth(stored);
        } catch (e) {}
        // the touch layout sizes the collapsed sidebar from this value; its contents (sliders,
        // labels) are laid out for exactly this width
        document.documentElement.style.setProperty('--vpanel-width', UIManager.VERTICALPANELWIDTH + 'px');

        this.verticalPanel = document.createElement('div');
        this.verticalPanel.className = 'verticalPanel';
        this.verticalPanel.id = 'painel';
        this.verticalPanel.style.cssText =
            `position:absolute;top:${UIManager.MENUBARHEIGHT}px;right:0;bottom:0;width:${UIManager.VERTICALPANELWIDTH}px;overflow-x:hidden;overflow-y:auto;`;

        // mobile hamburger-style checkbox toggles for sidebar and top panel
        const sidePanelCheckbox = document.createElement('input');
        sidePanelCheckbox.type = 'checkbox';
        sidePanelCheckbox.id = 'trigger';
        sidePanelCheckbox.className = 'trigger';
        this.sidePanelCheckboxLabel = document.createElement('label');
        this.sidePanelCheckboxLabel.className = 'triggerLabel';
        this.sidePanelCheckboxLabel.setAttribute('for', 'trigger');

        const topPanelCheckbox = document.createElement('input');
        topPanelCheckbox.type = 'checkbox';
        topPanelCheckbox.id = 'toptrigger';
        topPanelCheckbox.className = 'toptrigger';
        const topPanelCheckboxLabel = document.createElement('label');
        topPanelCheckboxLabel.className = 'toptriggerlabel';
        topPanelCheckboxLabel.setAttribute('for', 'toptrigger');
        // the collapsed layout shows a labelled button instead of a bare burger glyph
        topPanelCheckboxLabel.textContent = Locale.LS("Menu");

        // Reset and Run/Stop: side by side if there's room (layout: .sidebarButtons in style.css)
        this.buttonPanel = document.createElement('div');
        this.buttonPanel.className = 'sidebarButtons';

        this.menus.pasteItem.setEnabled(false);

        this.menus.dotsCheckItem.setState(true);
        this.menus.voltsCheckItem.setState(true);
        this.menus.showValuesCheckItem.setState(true);
        // The collapsed touch layout has no room for the 40px icon strip and the menu already
        // reaches the same commands, so phones and tablets start without it
        // (Options > Toolbar brings it back at any time).
        const coarse = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
        this.menus.toolbarCheckItem.setState(
            !coarse &&
            !this.hideMenu && !noEditing && !hideSidebar &&
            (this.app as any).startCircuit == null &&
            (this.app as any).startCircuitText == null &&
            (this.app as any).startCircuitLink == null);
        this.app.showPropsOnCreate = this.getOptionFromStorage("showPropsOnCreate", false);
        this.app.showPropsOnClick = this.getOptionFromStorage("showPropsOnClick", true);
        this.menus.crossHairCheckItem.setState(this.getOptionFromStorage("crossHair", false));
        this.menus.euroResistorCheckItem.setState(euroSetting);
        this.menus.euroResistorCheckItem.setCommand({
            execute: () => {
                this.setOptionInStorage("euroResistors", this.menus.euroResistorCheckItem.getState());
                this.toolbar.setEuroResistors(this.menus.euroResistorCheckItem.getState());
            }
        });
        this.menus.showOhmCheckItem.setState(showOhm);
        this.menus.showOhmCheckItem.setCommand({
            execute: () => {
                this.setOptionInStorage("showOhm", this.menus.showOhmCheckItem.getState());
            }
        });
        this.menus.euroGatesCheckItem.setCommand({
            execute: () => {
                this.setOptionInStorage("euroGates", this.menus.euroGatesCheckItem.getState());
                for (const ce of this.elmList)
                    ce.setPoints();
            }
        });
        this.menus.euroGatesCheckItem.setState(euroGates);
        this.menus.printableCheckItem.setCommand({
            execute: () => {
                for (let i = 0; i < this.scopeManager.scopeCount; i++)
                    this.scopeManager.scopes[i].setRect(this.scopeManager.scopes[i].rect);
                this.setOptionInStorage("whiteBackground", this.menus.printableCheckItem.getState());
            }
        });
        this.menus.printableCheckItem.setState(printable);

        // UI theme: ?theme=light|dark|system for this page only, otherwise the stored choice
        let theme: string | null = null;
        try { theme = qp.getValue("theme"); } catch (e) {}
        if (theme == null) {
            try { theme = localStorage.getItem("uiTheme"); } catch (e) {}
        }
        this.setTheme(theme ?? "system", false);
        // following the system: the CSS switches by itself, but the slider canvases need a repaint
        window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => Scrollbar.redrawAll());

        this.menus.conventionCheckItem.setCommand({
            execute: () => {
                this.setOptionInStorage("conventionalCurrent", this.menus.conventionCheckItem.getState());
                const cc = CircuitElm.currentColor.getHexValue();
                // change the current color if it hasn't changed from the default
                if (cc === "#ffff00" || cc === "#00ffff")
                    CircuitElm.currentColor = this.menus.conventionCheckItem.getState() ? Color.yellow : Color.cyan;
            }
        });
        this.menus.conventionCheckItem.setState(convention);
        this.menus.noEditCheckItem.setState(noEditing);
        this.menus.mouseWheelEditCheckItem.setState(mouseWheelEdit);

        this.loadShortcuts();

        // add checkbox toggles to layout
        this.layoutPanel.appendChild(topPanelCheckbox);
        this.layoutPanel.appendChild(topPanelCheckboxLabel);

        this.toolbar = new Toolbar();
        this.toolbar.setEuroResistors(euroSetting);
        const menuBar = this.menus.menuBar;
        const vpw = hideSidebar ? 0 : UIManager.VERTICALPANELWIDTH;
        const mbh = this.hideMenu ? 0 : UIManager.MENUBARHEIGHT;
        if (hideSidebar) UIManager.VERTICALPANELWIDTH = 0;

        if (!this.hideMenu) {
            menuBar.style.cssText = `position:absolute;left:0;top:0;right:0;height:${UIManager.MENUBARHEIGHT}px;`;
            this.layoutPanel.appendChild(menuBar);
            // Always-visible component search, right-aligned in the menu bar.
            this.componentSearch = new ComponentSearch(this.app, menuBar);
        }

        // sidebar: right strip from below menu bar to bottom
        if (!hideSidebar) {
            this.layoutPanel.appendChild(sidePanelCheckbox);
            this.layoutPanel.appendChild(this.sidePanelCheckboxLabel);
            this.layoutPanel.appendChild(this.verticalPanel);
        }

        // toolbar: left of sidebar, below menu bar
        this.toolbar.element.classList.add('mainToolbar');
        this.toolbar.element.style.position = 'absolute';
        this.toolbar.element.style.left = '0';
        this.toolbar.element.style.top = mbh + 'px';
        this.toolbar.element.style.right = vpw + 'px';
        this.toolbar.element.style.height = UIManager.TOOLBARHEIGHT + 'px';
        this.toolbar.element.style.overflow = 'hidden';
        this.layoutPanel.appendChild(this.toolbar.element);

        // canvas wrapper: fills space below toolbar, left of sidebar
        this.canvasWrapper = document.createElement('div');
        this.canvasWrapper.className = 'canvasWrapper';
        this.canvasWrapper.style.cssText =
            `position:absolute;top:${mbh + UIManager.TOOLBARHEIGHT}px;right:${vpw}px;bottom:0;left:0;overflow:hidden;`;
        this.layoutPanel.appendChild(this.canvasWrapper);

        if (!hideSidebar) {
            this.createSidebarResizer();
            // On a big screen the sidebar was hidden by dragging its edge; its tab brings it
            // back docked. (In the phone layout the tab opens it as a drawer over the canvas.)
            sidePanelCheckbox.addEventListener('change', () => {
                if (this.sidebarCollapsed && !UIManager.isDrawerLayout()) {
                    sidePanelCheckbox.checked = false;
                    this.setSidebarCollapsed(false);
                }
            });
            try {
                if (localStorage.getItem("sidebarCollapsed") === "true")
                    this.setSidebarCollapsed(true, false);
            } catch (e) {}
        }

        document.body.appendChild(this.layoutPanel);

        this.cv = document.createElement('canvas');
        this.cv.style.cssText = 'position:absolute;';
        this.canvasWrapper.appendChild(this.cv);

        window.addEventListener('resize', () => {
            // a sidebar dragged wide may not fit a smaller window
            if (this.sidebarResizer && UIManager.clampSidebarWidth(UIManager.VERTICALPANELWIDTH) !== UIManager.VERTICALPANELWIDTH)
                this.setSidebarWidth(UIManager.VERTICALPANELWIDTH);
            // canvas hasn't been laid out yet, so we can't recenter here
            this.lastResizeTime = Date.now();
            this.repaint();
        });

        this.cvcontext = this.cv.getContext('2d')!;
        this.app.scopeManager = this.scopeManager = new ScopeManager(this.app);

        this.subcircuitBar = new SubcircuitBar();
        document.body.appendChild(this.subcircuitBar.element);

        this.setToolbar(); // calls setCanvasSize()
        this.verticalPanel.appendChild(this.buttonPanel);

        this.resetButton = document.createElement('button');
        this.resetButton.textContent = Locale.LS("Reset");
        this.resetButton.className = 'topButton';
        this.resetButton.addEventListener('click', () => this.resetAction());
        this.buttonPanel.appendChild(this.resetButton);

        this.runStopButton = document.createElement('button');
        this.runStopButton.innerHTML = '<strong>RUN</strong>&nbsp;/&nbsp;Stop';
        this.runStopButton.className = 'topButton';
        this.runStopButton.addEventListener('click', () => this.setSimRunning(!this.simIsRunning()));
        this.buttonPanel.appendChild(this.runStopButton);

        // keep Reset and Run/Stop from taking keyboard focus, so a later
        // space/enter keypress doesn't trigger them again
        for (const b of [this.resetButton, this.runStopButton]) {
            b.tabIndex = -1;
            b.addEventListener('mousedown', (e) => e.preventDefault());
        }

        /*
        dumpMatrixButton = new Button("Dump Matrix");
        dumpMatrixButton.addClickHandler(new ClickHandler() {
            public void onClick(ClickEvent event) { dumpMatrix = true; }});
        verticalPanel.add(dumpMatrixButton);// IES for debugging
        */

        if (LoadFile.isSupported()) {
            this.loadFileInput = new LoadFile(this.app);
            this.verticalPanel.appendChild(this.loadFileInput.element);
        }

        let l: HTMLElement;
        l = document.createElement('div');
        l.textContent = Locale.LS("Simulation Speed");
        l.className = 'topSpace';
        this.verticalPanel.appendChild(l);

        // was max of 140
        this.speedBar = new Scrollbar(Scrollbar.HORIZONTAL, 3, 1, 0, 660);
        this.verticalPanel.appendChild(this.speedBar.element);

        l = document.createElement('div');
        l.textContent = Locale.LS("Current Speed");
        l.className = 'topSpace';
        //this.verticalPanel.appendChild(l);
        this.currentBar = new Scrollbar(Scrollbar.HORIZONTAL, 50, 1, 1, 100);
        //this.verticalPanel.appendChild(this.currentBar.element);

        this.powerLabel = document.createElement('div');
        this.powerLabel.textContent = Locale.LS("Power Brightness");
        this.powerLabel.className = 'topSpace';
        //this.verticalPanel.appendChild(this.powerLabel);
        this.powerBar = new Scrollbar(Scrollbar.HORIZONTAL, 50, 1, 1, 100);
        //this.verticalPanel.appendChild(this.powerBar.element);
        this.setPowerBarEnable();

        /*
        // for debugging
        Button exportImportButton = new Button("Export/Import");
        exportImportButton.addClickHandler(new ClickHandler() {
            public void onClick(ClickEvent event) {
                String dump = app.dumpCircuit();
                app.importCircuitFromText(dump, false);
            }
        });
        verticalPanel.add(exportImportButton);
        */

        if ((window as any).TestManager && (window as any).TestManager.enabled) {
            const tm = new (window as any).TestManager(this.app);
            tm.createUI(this.verticalPanel);
        }

        l = document.createElement('div');
        l.textContent = Locale.LS("Current Circuit:");
        l.className = 'topSpace sidebarSection';
        this.verticalPanel.appendChild(l);

        this.titleLabel = document.createElement('div');
        this.titleLabel.className = 'sidebarCircuitTitle';
        this.titleLabel.textContent = "Label";
        this.verticalPanel.appendChild(this.titleLabel);

        this.iFrame = document.createElement('iframe');
        this.iFrame.src = 'iframe.html';
        this.iFrame.style.width = '100%';   // height: style.css (the rest of the sidebar)
        this.iFrame.scrolling = 'no';
        this.verticalPanel.appendChild(this.iFrame);

        this.setGrid();

        this.app.mouse = this.mouse = new MouseManager(this.app, this);
        this.mouse.register(this.cv);
        this.mouse.enableDisableMenuItems();
        this.setiFrameHeight();

        // capture phase: menu items call stopPropagation(), which would otherwise keep this from
        // ever firing (leaving the Draw > Subcircuits menu empty)
        menuBar.addEventListener('click', () => this.mouse.doMainMenuChecks(), true);

        this.registerKeyHandlers();

        window.addEventListener('beforeunload', (event) => {
            // there is a bug in electron that makes it impossible to close the app if this warning is given
            if (this.app.isModified() && !(CirSim as any).isElectron())
                event.returnValue = Locale.LS("Are you sure?  There are unsaved changes.");
        });

        this.setColors(positiveColor, negativeColor, neutralColor, selectColor, currentColor);
        if (!running)
            this.setSimRunning(false);
    }

    static devicePixelRatio(): number {
        return window.devicePixelRatio || 1;
    }

    // ---- Canvas/Layout ----

    checkCanvasSize(): void {
        let expectedWidth  = window.innerWidth;
        let expectedHeight = window.innerHeight;
        expectedHeight -= (this.hideMenu ? 0 : UIManager.MENUBARHEIGHT);
        if (!this.app.isMobile(this.sidePanelCheckboxLabel))
            expectedWidth -= UIManager.VERTICALPANELWIDTH;
        if (this.menus.toolbarCheckItem.getState())
            expectedHeight -= UIManager.TOOLBARHEIGHT;
        expectedWidth  = Math.max(expectedWidth,  0);
        expectedHeight = Math.max(expectedHeight, 0);
        const dpr = UIManager.devicePixelRatio();
        if (this.canvasWidth !== expectedWidth || this.canvasHeight !== expectedHeight || this.lastDevicePixelRatio !== dpr)
            this.setCanvasSize();
    }

    setCanvasSize(): void {
        let width  = window.innerWidth;
        let height = window.innerHeight;
        height -= (this.hideMenu ? 0 : UIManager.MENUBARHEIGHT);

        if (!this.app.isMobile(this.sidePanelCheckboxLabel))
            width -= UIManager.VERTICALPANELWIDTH;
        if (this.menus.toolbarCheckItem.getState())
            height -= UIManager.TOOLBARHEIGHT;

        width  = Math.max(width,  0);
        height = Math.max(height, 0);

        if (this.cv) {
            this.cv.style.width  = width  + 'px';
            this.cv.style.height = height + 'px';
            this.canvasWidth  = width;
            this.canvasHeight = height;
            const scale = UIManager.devicePixelRatio();
            this.lastDevicePixelRatio = scale;
            this.cv.width  = Math.round(width  * scale);
            this.cv.height = Math.round(height * scale);
        }

        this.setCircuitArea();

        if (this.subcircuitBar) {
            const barTop = (this.hideMenu ? 0 : UIManager.MENUBARHEIGHT) +
                (this.menus.toolbarCheckItem.getState() ? UIManager.TOOLBARHEIGHT : 0);
            this.subcircuitBar.updatePosition(0, barTop, width);
        }

        // center circuit if we have no transform, or if a resize happened in the last second
        if (this.app.transform[0] === 0 || (Date.now() - this.lastResizeTime < 1000))
            this.centerCircuit();
    }

    setCircuitArea(): void {
        const height = this.canvasHeight;
        const width  = this.canvasWidth;
        let h: number;
        if (this.app.scopeManager == null || this.app.scopeManager.scopeCount === 0)
            h = 0;
        else
            h = Math.round(height * this.app.scopeManager.scopeHeightFraction);
        this.app.circuitArea = new Rectangle(0, 0, width, height - h);
    }

    centerCircuit(): void {
        if (this.elmList == null)
            return;

        const bounds = this.getZoomInBounds() ?? this.getCircuitBounds();
        this.setCircuitArea();

        let scale = 1;
        let cheight = this.app.circuitArea.height;

        if (this.app.scopeManager.scopeCount === 0 && this.app.circuitArea.width < 800) {
            const h = Math.round(cheight * this.app.scopeManager.scopeHeightFraction);
            cheight -= h;
        }

        // the subcircuit bar overlays the top of the canvas, so keep the circuit below it
        const barHeight = this.subcircuitBar ? this.subcircuitBar.getVisibleHeight() : 0;
        cheight = Math.max(cheight - barHeight, 1);

        if (bounds != null)
            scale = Math.min(this.app.circuitArea.width / (bounds.width + 140),
                             cheight / (bounds.height + 100));
        scale = Math.min(scale, 1.5);

        this.app.transform[0] = this.app.transform[3] = scale;
        this.app.transform[1] = this.app.transform[2] = this.app.transform[4] = this.app.transform[5] = 0;
        if (bounds != null) {
            this.app.transform[4] = (this.app.circuitArea.width - bounds.width * scale) / 2 - bounds.x * scale;
            this.app.transform[5] = barHeight + (cheight - bounds.height * scale) / 2 - bounds.y * scale;
        }
    }

    getZoomInBounds(): Rectangle | null {
        if (this.elmList == null)
            return null;
        for (const ce of this.elmList) {
            // (BoxElm is loaded lazily, so it isn't imported here)
            if (ce.isBoxElm() && (ce as any).zoomIn())
                return ce.getBoundingBox();
        }
        return null;
    }

    getCircuitBounds(): Rectangle | null {
        let minx = 30000, maxx = -30000, miny = 30000, maxy = -30000;
        for (const ce of this.elmList) {
            if (!ce.isCenteredText()) {
                minx = UIManager.min(ce.x, UIManager.min(ce.x2, minx));
                maxx = UIManager.max(ce.x, UIManager.max(ce.x2, maxx));
            }
            miny = UIManager.min(ce.y, UIManager.min(ce.y2, miny));
            maxy = UIManager.max(ce.y, UIManager.max(ce.y2, maxy));
            // use boundingBox for elements like chips/subcircuits whose
            // visual extent exceeds their x/y coordinates
            const bb = ce.getBoundingBox();
            if (bb != null) {
                if (!ce.isCenteredText()) {
                    minx = UIManager.min(bb.x, minx);
                    maxx = UIManager.max(bb.x + bb.width, maxx);
                }
                miny = UIManager.min(bb.y, miny);
                maxy = UIManager.max(bb.y + bb.height, maxy);
            }
        }
        if (minx > maxx)
            return null;
        return new Rectangle(minx, miny, maxx - minx, maxy - miny);
    }

    // ---- Repaint ----

    repaint(): void {
        if (!this.needsRepaint) {
            this.needsRepaint = true;
            setTimeout(() => {
                this.updateCircuit();
                this.needsRepaint = false;
            }, this.app.FASTTIMER);
        }
    }

    // ---- Sim Running ----

    setSimRunning(s: boolean): void {
        if (s) {
            if (this.app.stopMessage != null)
                return;
            this.app.simRunning = true;
            this.runStopButton.innerHTML = '<strong>RUN</strong>&nbsp;/&nbsp;Stop';
            this.runStopButton.className = 'topButton';
            this.app.timer.scheduleRepeating(this.app.FASTTIMER);
        } else {
            this.app.simRunning = false;
            this.runStopButton.innerHTML = 'Run&nbsp;/&nbsp;<strong>STOP</strong>';
            this.runStopButton.className = 'topButton-red';
            this.app.timer.cancel();
            this.repaint();
        }
    }

    simIsRunning(): boolean {
        return this.app.simRunning;
    }

    // find the element in "list" to highlight for target: either target itself, or,
    // if target is nested inside a subcircuit/composite not in list, walk up through
    // its owning composites until we reach one that's in list (e.g. the subcircuit
    // chip). Returns null if we walk off the top without finding target in list (e.g.
    // it belongs to a different, currently unopened part of the circuit hierarchy).
    findHighlightElm(target: CircuitElm, list: CircuitElm[] | null): CircuitElm | null {
        let ce: CircuitElm | null = target;
        while (ce != null && (list == null || !list.includes(ce)))
            ce = ce.parent;
        return ce;
    }

    // ---- Drawing/Display ----

    updateCircuit(): void {
        const frameStart = performance.now();
        const perfmon = new PerfMonitor();
        perfmon.startContext("updateCircuit()");

        this.checkCanvasSize();

        // analyze and run a batch of time steps; while a test runs, maybe several batches
        // before drawing, each as it would be in a frame of its own (switch events and the
        // end of the test take effect at the next batch's analyze), so tests run faster
        // than the display's frame rate allows
        const batches = SimulationManager.testHooks?.batchesPerFrame() ?? 1;
        for (let b = 0; b < batches; b++) {
            let didAnalyze = this.app.analyzeFlag;
            if (this.app.analyzeFlag || this.app.dcAnalysisFlag) {
                perfmon.startContext("analyzeCircuit()");
                this.app.sim.analyzeCircuit();
                this.app.analyzeFlag = false;
                perfmon.stopContext();
            }

            if (this.app.sim.needsStamp && this.app.simRunning) {
                perfmon.startContext("stampCircuit()");
                try {
                    this.app.sim.preStampAndStampCircuit();
                } catch (e) {
                    if (!SimulationManager.isStop(e)) {
                        this.app.sim.halt("Exception in stampCircuit()", null);
                        CirSim.console("Exception in stampCircuit: " + e);
                    }
                }
                perfmon.stopContext();
            }

            this.app.scopeManager.setupScopes();

            if (this.app.simRunning) {
                if (this.app.sim.needsStamp)
                    CirSim.console("needsStamp while simRunning?");

                perfmon.startContext("runCircuit()");
                try {
                    this.app.sim.runCircuit(didAnalyze);
                } catch (e) {
                    if (!SimulationManager.isStop(e)) {
                        CirSim.debugger();
                        CirSim.console("exception in runCircuit " + e);
                        this.app.consoleExceptionOccurred = true;
                    }
                }
                perfmon.stopContext();
            }
            if (!this.app.simRunning)
                break;
        }

        // app.stopElm may be buried inside a subcircuit, so find the top-level element to highlight
        const stopHighlightElm = this.app.stopElm == null ? null : this.findHighlightElm(this.app.stopElm, this.elmList);

        if (stopHighlightElm != null && stopHighlightElm !== this.mouse.getMouseElm())
            stopHighlightElm.setMouseElm(true);

        const g = new Graphics(this.cvcontext);

        if (this.menus.printableCheckItem.getState()) {
            CircuitElm.whiteColor = Color.black;
            CircuitElm.lightGrayColor = Color.black;
            g.setColor(Color.white);
            this.cv.style.backgroundColor = '#fff';
        } else {
            CircuitElm.whiteColor = Color.white;
            CircuitElm.lightGrayColor = Color.lightGray;
            g.setColor(Color.black);
            this.cv.style.backgroundColor = '#000';
        }

        g.fillRect(0, 0, this.canvasWidth, this.canvasHeight);

        const sysTime = Date.now();
        if (this.app.simRunning) {
            if (this.lastTime !== 0) {
                const inc = sysTime - this.lastTime;
                let c = this.currentBar.getValue();
                c = Math.exp(c / 3.5 - 14.2);
                CircuitElm.currentMult = 1.7 * inc * c;
                if (!this.menus.conventionCheckItem.getState())
                    CircuitElm.currentMult = -CircuitElm.currentMult;
            }
            this.lastTime = sysTime;
        } else {
            this.lastTime = 0;
        }

        if (sysTime - this.secTime >= 1000) {
            this.updatePerfReadout(sysTime - this.secTime);
            this.framerate = this.frames;
            this.steprate = this.steps;
            this.frames = 0;
            this.steps = 0;
            this.secTime = sysTime;
        }

        CircuitElm.powerMult = Math.exp(this.powerBar.getValue() / 4.762 - 7);

        perfmon.startContext("graphics");

        g.setFont(CircuitElm.unitsFont);

        this.cvcontext.lineCap = 'round';

        if (this.menus.noEditCheckItem.getState())
            g.drawLock(20, 30);

        g.setColor(Color.white);

        const scale = UIManager.devicePixelRatio();
        this.cvcontext.setTransform(
            this.app.transform[0] * scale, 0, 0,
            this.app.transform[3] * scale,
            this.app.transform[4] * scale,
            this.app.transform[5] * scale);

        // Find the scope cursor before drawing anything, since scope elements are drawn along with
        // the circuit.  If it were left from the last frame, its time could be relative to an
        // older trigger sweep, so a triggered scope element under the mouse would lose it on
        // every new sweep and flicker.
        this.selectScopeCursor();

        perfmon.startContext("elm.draw()");
        try {
            for (const ce of this.elmList) {
                if (this.menus.powerCheckItem.getState())
                    g.setColor(Color.gray);
                ce.draw(g);
            }
        } catch (e) {
            CirSim.debugger();
            CirSim.console("exception in elm.draw() " + e);
            this.app.consoleExceptionOccurred = true;
        }

        // draw stopHighlightElm on top of everything else so it's always visible
        try {
            if (stopHighlightElm != null) {
                if (this.menus.powerCheckItem.getState())
                    g.setColor(Color.gray);
                stopHighlightElm.draw(g);
            }
        } catch (e) {}
        perfmon.stopContext();

        if (this.mouse.mouseMode !== MouseManager.MODE_DRAG_ROW &&
                this.mouse.mouseMode !== MouseManager.MODE_DRAG_COLUMN) {
            for (let i = 0; i !== this.app.postDrawList.length; i++)
                CircuitElm.drawPost(g, this.app.postDrawList[i]);
        }

        if (this.mouse.tempMouseMode === MouseManager.MODE_DRAG_ROW ||
                this.mouse.tempMouseMode === MouseManager.MODE_DRAG_COLUMN ||
                this.mouse.tempMouseMode === MouseManager.MODE_DRAG_POST ||
                this.mouse.tempMouseMode === MouseManager.MODE_DRAG_SELECTED) {
            for (const ce of this.elmList) {
                // boxes and lines only show their dots while they're the ones being moved
                if (ce.isShapeElm() && ce !== this.mouse.getMouseElm() && !ce.isSelected())
                    continue;
                if (ce !== this.mouse.getMouseElm() || this.mouse.tempMouseMode !== MouseManager.MODE_DRAG_POST) {
                    g.setColor(Color.gray);
                    g.fillOval(ce.x - 3, ce.y - 3, 7, 7);
                    g.fillOval(ce.x2 - 3, ce.y2 - 3, 7, 7);
                } else {
                    ce.drawHandles(g, CircuitElm.selectColor);
                }
            }
        }

        if (this.mouse.mouseMode === MouseManager.MODE_SELECT_POSTS) {
            // show every post, and highlight the selected ones
            g.setColor(Color.gray);
            for (const ce of this.elmList) {
                for (let i = 0; i < ce.getPostCount(); i++) {
                    const p = ce.getPost(i);
                    if (p != null)
                        g.fillOval(p.x - 3, p.y - 3, 7, 7);
                }
            }
            g.setColor(CircuitElm.selectColor);
            for (const k of this.mouse.postSelLocs) {
                const [px, py] = k.split(",").map(Number);
                g.fillOval(px - 4, py - 4, 9, 9);
            }
            // outline moving elements that have no posts to show (text, boxes, ...)
            for (const ce of this.mouse.postSelRigid) {
                if (ce.getPostCount() === 0) {
                    const bb = ce.boundingBox;
                    g.drawRect(bb.x, bb.y, bb.width, bb.height);
                }
            }
        }

        if (this.mouse.tempMouseMode === MouseManager.MODE_SELECT && this.mouse.getMouseElm() != null) {
            this.mouse.getMouseElm().drawHandles(g, CircuitElm.selectColor);
            if (this.mouse.getMouseElm()!.isRoutedWireElm() && this.mouse.mouseCursorX >= 0) {
                const rw = this.mouse.getMouseElm() as any;
                const gx = this.mouse.inverseTransformX(this.mouse.mouseCursorX);
                const gy = this.mouse.inverseTransformY(this.mouse.mouseCursorY);
                const sp: Point | null = rw.getSnapPointOnWire(gx, gy);
                if (sp != null) {
                    g.setColor(CircuitElm.selectColor);
                    g.fillOval(sp.x - 4, sp.y - 4, 9, 9);
                }
            }
        }

        if (this.mouse.dragElm != null &&
                (this.mouse.dragElm.x !== this.mouse.dragElm.x2 ||
                 this.mouse.dragElm.y !== this.mouse.dragElm.y2)) {
            this.mouse.dragElm.draw(g);
            this.mouse.dragElm.drawHandles(g, CircuitElm.selectColor);
        }

        for (let i = 0; i !== this.app.badConnectionList.length; i++) {
            const cn: Point = this.app.badConnectionList[i];
            g.setColor(Color.red);
            g.fillOval(cn.x - 3, cn.y - 3, 7, 7);
        }

        if (this.mouse.selectedArea != null) {
            g.setColor(CircuitElm.selectColor);
            g.drawRect(this.mouse.selectedArea.x, this.mouse.selectedArea.y,
                       this.mouse.selectedArea.width, this.mouse.selectedArea.height);
        }

        if (this.menus.crossHairCheckItem.getState() && this.mouse.mouseCursorX >= 0
                && this.mouse.mouseCursorX <= this.app.circuitArea.width
                && this.mouse.mouseCursorY <= this.app.circuitArea.height) {
            g.setColor(Color.gray);
            const x = this.app.snapGrid(this.mouse.inverseTransformX(this.mouse.mouseCursorX));
            const y = this.app.snapGrid(this.mouse.inverseTransformY(this.mouse.mouseCursorY));
            g.drawLine(x, this.mouse.inverseTransformY(0), x, this.mouse.inverseTransformY(this.app.circuitArea.height));
            g.drawLine(this.mouse.inverseTransformX(0), y, this.mouse.inverseTransformX(this.app.circuitArea.width), y);
        }

        /*if (WireRouter.lastRouter != null)
            WireRouter.lastRouter.drawGrid(g.context, true);*/

        this.cvcontext.setTransform(scale, 0, 0, scale, 0, 0);

        perfmon.startContext("drawBottomArea()");
        this.drawBottomArea(g);
        perfmon.stopContext();

        g.setColor(Color.white);

        perfmon.stopContext(); // graphics

        if (stopHighlightElm != null && stopHighlightElm !== this.mouse.getMouseElm())
            stopHighlightElm.setMouseElm(false);

        this.frames++;

        if (this.app.dcAnalysisFlag) {
            this.app.dcAnalysisFlag = false;
            this.app.analyzeFlag = true;
        }

        this.lastFrameTime = this.lastTime;

        if (this.app.savedDumpPending) {
            this.app.savedDumpPending = false;
            this.app.savedDump = this.app.dumpCircuitForCompare();
        }

        perfmon.stopContext(); // updateCircuit

        if ((this.app as any).developerMode) {
            let height = 15;
            const increment = 15;
            g.drawString("Framerate: " + CircuitElm.showFormat.format(this.framerate), 10, height);
            g.drawString("Steprate: " + CircuitElm.showFormat.format(this.steprate), 10, height += increment);
            g.drawString("Steprate/iter: " + CircuitElm.showFormat.format(this.steprate / this.app.getIterCount()), 10, height += increment);
            g.drawString("iterc: " + CircuitElm.showFormat.format(this.app.getIterCount()), 10, height += increment);
            g.drawString("Frames: " + this.frames, 10, height += increment);

            if (this.mouse.mouseCursorX >= 0) {
                const cx = this.mouse.inverseTransformX(this.mouse.mouseCursorX);
                const cy = this.mouse.inverseTransformY(this.mouse.mouseCursorY);
                g.drawString("Mouse: (" + cx + ", " + cy + ")", 10, height += increment);
            }

            height += (increment * 2);

            const perfmonResult = PerfMonitor.buildString(perfmon).toString();
            const splits = perfmonResult.split("\n");
            for (let x = 0; x < splits.length; x++)
                g.drawString(splits[x], 10, height + (increment * x));
        }

        try {
            this.app.jsInterface?.callUpdateHook();
        } catch (e) {}
        this.busyMs += performance.now() - frameStart;
    }

    // Once a second: which digital engine is running, the speed actually achieved, how much of
    // the second the app was busy, how fast the engine itself runs (sim time per second of
    // engine time), and from those an estimate of the top speed - what the rest of the frame
    // costs stays put, the engine's share scales with speed.
    private updatePerfReadout(elapsedMs: number): void {
        const sim = this.app.sim;
        const simMs = (sim.t - this.secSimTime) * 1000;
        const engineMs = sim.digitalEngineMs;
        const busyMs = this.busyMs;
        this.secSimTime = sim.t;
        sim.digitalEngineMs = 0;
        this.busyMs = 0;
        if (!sim.digitalReady || simMs <= 0 || engineMs <= 0 || elapsedMs > 5000) {
            this.perfReadout = null;
            return;
        }
        const fmt = (x: number) => x >= 10 ? x.toFixed(0) : x.toFixed(2);
        const engineMsPerSimMs = engineMs / simMs;
        const otherMs = Math.max(0, busyMs - engineMs);
        const maxSpeed = (elapsedMs - otherMs) / engineMsPerSimMs / elapsedMs;
        this.perfReadout = [
            `${sim.digitalEngine}: ${fmt(simMs / elapsedMs)}x, busy ${Math.round(100 * busyMs / elapsedMs)}%`,
            `engine ${fmt(1 / engineMsPerSimMs)}x, est. max ${fmt(maxSpeed)}x`,
        ];
    }

    // called when updateCircuit() itself threw an exception, so drawBottomArea()
    // was never reached to show the warning there.
    drawExceptionIndicator(): void {
        const scale = UIManager.devicePixelRatio();
        this.cvcontext.setTransform(scale, 0, 0, scale, 0, 0);
        const g = new Graphics(this.cvcontext);
        const x = UIManager.max(this.canvasWidth - CirSim.infoWidth, 0) + 5;
        g.setFont(CircuitElm.unitsFont);
        g.setColor(Color.yellow);
        g.drawString("exception, see console!", x, this.canvasHeight - 10);
    }

    // Set the scope cursor (time and selected plot) from the mouse position over a scope, if any
    selectScopeCursor(): void {
        Scope.clearCursorInfo();
        // while dragging the splitter, the mouse sits on the top edge of the scopes;
        // don't treat that as hovering over a plot
        if (this.mouse.tempMouseMode === MouseManager.MODE_DRAG_SPLITTER)
            return;
        const ct = this.app.stopMessage != null ? 0 : this.app.scopeManager.scopeCount;
        for (let i = 0; i !== ct; i++)
            this.app.scopeManager.scopes[i].selectScope(this.mouse.mouseCursorX, this.mouse.mouseCursorY);
        if (this.app.scopeElmArr != null)
            for (let i = 0; i !== this.app.scopeElmArr.length; i++)
                this.app.scopeElmArr[i].selectScope(this.mouse.mouseCursorX, this.mouse.mouseCursorY);
    }

    drawBottomArea(g: Graphics): void {
        let leftX = 0;
        let h = 0;
        if (this.app.stopMessage == null && this.app.scopeManager.scopeCount === 0) {
            leftX = UIManager.max(this.canvasWidth - CirSim.infoWidth, 0);
            const h0 = Math.round(this.canvasHeight * this.app.scopeManager.scopeHeightFraction);
            h = (this.mouse.getMouseElm() == null) ? 70 : h0;
            if (this.hideInfoBox)
                h = 0;
        }
        if (this.app.stopMessage != null && this.app.circuitArea.height > this.canvasHeight - 30)
            h = 30;
        g.setColor(this.menus.printableCheckItem.getState() ? "#eee" : "#111");
        g.fillRect(leftX, this.app.circuitArea.height - h,
                   this.app.circuitArea.width, this.canvasHeight - this.app.circuitArea.height + h);
        g.setFont(CircuitElm.unitsFont);
        let ct = this.app.scopeManager.scopeCount;
        if (this.app.stopMessage != null)
            ct = 0;
        for (let i = 0; i !== ct; i++)
            this.app.scopeManager.scopes[i].draw(g);
        if (this.mouse.mouseWasOverSplitter) {
            g.setColor(CircuitElm.selectColor);
            g.setLineWidth(4.0);
            g.drawLine(0, this.app.circuitArea.height - 2, this.app.circuitArea.width, this.app.circuitArea.height - 2);
            g.setLineWidth(1.0);
        }
        g.setColor(CircuitElm.whiteColor);

        if (this.app.stopMessage != null) {
            g.drawString(this.app.stopMessage, 10, this.canvasHeight - 10);
        } else if (!this.hideInfoBox) {
            const info: (string | null)[] = new Array(20).fill(null);
            if (this.mouse.getMouseElm() != null) {
                if (this.mouse.mousePost === -1) {
                    this.mouse.getMouseElm().getInfo(info);
                    info[0] = Locale.LS(info[0]!);
                    if (info[1] != null)
                        info[1] = Locale.LS(info[1]);

                    if ((this.app as any).developerMode) {
                        // show node numbers for debugging
                        let ni: number;
                        for (ni = 0; info[ni] != null && ni < info.length - 1; ni++)
                            ;
                        try {
                            let nodeStr = "nodes:";
                            for (let nn = 0; nn < this.mouse.getMouseElm().getNodeCount(); nn++)
                                nodeStr += " " + this.mouse.getMouseElm().getNode(nn).index;
                            info[ni] = nodeStr;
                        } catch (e) {}
                    }
                } else {
                    info[0] = "V = " +
                        CircuitElm.getUnitText(this.mouse.getMouseElm().getPostVoltage(this.mouse.mousePost), "V");
                }
            } else {
                info[0] = "t = " + CircuitElm.getTimeText(this.app.sim.t);
                // nominal steprate assumes we're running at full speed; if the actual
                // measured steprate falls well short of that (e.g. we're limited by
                // minFrameRate), the "Nx" multiplier below would be misleading, so hide it
                const nominalSteprate = 160 * this.app.getIterCount();
                const timerate = nominalSteprate * this.app.sim.timeStep;
                if (timerate >= 0.1 && this.steprate >= nominalSteprate * 0.9)
                    info[0] += " (" + CircuitElm.showFormat.format(timerate) + "x)";
                info[1] = Locale.LS("time step = ") + CircuitElm.getTimeText(this.app.sim.timeStep);
                if (this.perfReadout != null && this.app.simIsRunning() && this.app.developerMode)
                    [info[2], info[3]] = this.perfReadout;
            }
            if (this.app.hintType !== -1) {
                let i: number;
                for (i = 0; info[i] != null; i++)
                    ;
                const s = this.app.getHint();
                if (s == null)
                    this.app.hintType = -1;
                else
                    info[i] = s;
            }
            let x = leftX + 5;
            if (ct !== 0)
                x = this.app.scopeManager.scopes[ct - 1].rightEdge() + 20;

            let i: number;
            for (i = 0; info[i] != null; i++)
                ;
            const badnodes = this.app.badConnectionList.length;
            if (badnodes > 0)
                info[i++] = badnodes + (badnodes === 1 ?
                    Locale.LS(" bad connection") : Locale.LS(" bad connections"));
            if (this.app.railsWithoutGround)
                info[i++] = Locale.LS("no ground node!");
            if (this.app.savedFlag)
                info[i++] = "(saved)";

            const ybase = this.app.circuitArea.height - h;
            for (i = 0; info[i] != null; i++)
                g.drawString(info[i]!, x, ybase + 15 * (i + 1));
        }
    }

    getBackgroundColor(): Color {
        if (this.menus.printableCheckItem.getState())
            return Color.white;
        return Color.black;
    }

    // ---- UI Controls ----

    setPowerBarEnable(): void {
        if (this.menus.powerCheckItem.getState()) {
            this.powerLabel.classList.remove('disabled');
            this.powerBar.enable();
        } else {
            this.powerLabel.classList.add('disabled');
            this.powerBar.disable();
        }
    }

    isReadOnly(): boolean {
        return this.menus.noEditCheckItem.getState() || this.subcircuitStack.length > 0;
    }

    isViewingSubcircuit(): boolean {
        return this.subcircuitStack.length > 0;
    }

    // can elm's properties be edited?  inside a subcircuit view, only state fields can be
    // (see EditDialog's state-only mode), so only elements that have some
    canEditProperties(elm: CircuitElm): boolean {
        if (!this.isReadOnly())
            return true;
        return this.isViewingSubcircuit() && !this.menus.noEditCheckItem.getState() &&
            EditDialog.hasStateFields(elm);
    }

    // show an element (menu bar) as a floating context-menu popup at the given client coordinates
    showContextPanel(content: HTMLElement, clientX: number, clientY: number): void {
        // remove any existing context panel
        if (this.contextPanel != null) {
            this.contextPanel.remove();
            this.contextPanel = null;
        }

        content.className = 'elmContextMenu';
        content.style.position = 'fixed';
        content.style.left = clientX + 'px';
        content.style.top  = clientY + 'px';
        // the menu bar element is reused: drop a height cap left over from a previous open
        content.style.maxHeight = '';
        content.style.overflowY = '';
        document.body.appendChild(content);
        this.contextPanel = content;

        // clamp to viewport
        const w = content.offsetWidth;
        const h = content.offsetHeight;
        const clampedX = Math.max(0, Math.min(clientX, window.innerWidth  - w));
        const clampedY = Math.max(0, Math.min(clientY, window.innerHeight - h));
        if (clampedX !== clientX || clampedY !== clientY) {
            content.style.left = clampedX + 'px';
            content.style.top  = clampedY + 'px';
        }

        // Clamping above places the panel by its top edge only, but opening a submenu inside
        // it makes it grow again -- and on a short touch viewport that growth ran past the
        // bottom edge, leaving the last entries cut off. Cap the height to the room below the
        // (possibly clamped) top and let the panel scroll instead. 6px: leave room for the
        // panel's own border/padding, which max-height does not cover.
        const room = window.innerHeight - clampedY - 6;
        if (h > room) {
            content.style.maxHeight = Math.max(60, room) + 'px';
            content.style.overflowY = 'auto';
        }

        // close on outside click
        const close = (evt: MouseEvent) => {
            if (!content.contains(evt.target as Node)) {
                content.remove();
                this.contextPanel = null;
                document.removeEventListener('mousedown', close, true);
            }
        };
        document.addEventListener('mousedown', close, true);
    }

    enableItems(): void {
    }

    // ---- Sidebar width ----

    // a sidebar width within the limits, and leaving at least half the window to the circuit
    static clampSidebarWidth(w: number): number {
        const max = Math.min(UIManager.MAX_SIDEBAR_WIDTH, Math.floor(window.innerWidth / 2));
        return Math.round(Math.max(UIManager.MIN_SIDEBAR_WIDTH, Math.min(w, max)));
    }

    // the width the sidebar gets when the user hasn't picked one: a fifth of the window, within limits
    static defaultSidebarWidth(): number {
        return Math.max(128, Math.min(166, Math.floor(window.innerWidth / 5)));
    }

    // true if the media query in style.css shows the sidebar as a drawer (phones, touch screens)
    static isDrawerLayout(): boolean {
        return window.matchMedia('only screen and (max-width: 600px), (pointer: coarse)').matches;
    }

    // Hide the sidebar (dragged narrower than COLLAPSE_SIDEBAR_WIDTH), leaving the tab that the
    // phone layout uses to open it; the html.sidebarCollapsed rules in style.css apply that
    // layout's sidebar rules. The sidebar keeps its width for when it comes back.
    sidebarCollapsed = false;
    setSidebarCollapsed(c: boolean, remember: boolean = true): void {
        if (c === this.sidebarCollapsed) return;
        this.sidebarCollapsed = c;
        document.documentElement.classList.toggle('sidebarCollapsed', c);
        if (remember) {
            try { localStorage.setItem("sidebarCollapsed", String(c)); } catch (e) {}
        }
        if (!this.cv) return;   // still building the layout
        this.setCanvasSize();
        Scrollbar.redrawAll();
        this.repaint();
    }

    // Resize the sidebar, and the toolbar and canvas beside it. The circuit stays where it is.
    setSidebarWidth(w: number): void {
        w = UIManager.clampSidebarWidth(w);
        UIManager.VERTICALPANELWIDTH = w;
        document.documentElement.style.setProperty('--vpanel-width', w + 'px');
        this.verticalPanel.style.width = w + 'px';
        this.toolbar.element.style.right = w + 'px';
        this.canvasWrapper.style.right = w + 'px';
        if (this.sidebarResizer)
            this.sidebarResizer.style.right = w + 'px';
        this.setCanvasSize();
        Scrollbar.redrawAll();
        this.repaint();
    }

    // The handle on the sidebar's left edge: drag it to resize the sidebar (the width is
    // remembered), double-click it to go back to the default width.
    private createSidebarResizer(): void {
        const h = document.createElement('div');
        h.className = 'sidebarResizer';
        h.title = Locale.LS("Drag to resize, double-click to reset");
        h.style.top = UIManager.MENUBARHEIGHT + 'px';
        h.style.right = UIManager.VERTICALPANELWIDTH + 'px';
        this.sidebarResizer = h;
        this.layoutPanel.appendChild(h);

        let startX = 0, startWidth = 0;
        h.addEventListener('pointerdown', (e: PointerEvent) => {
            if (e.button !== 0) return;
            e.preventDefault();
            startX = e.clientX;
            startWidth = UIManager.VERTICALPANELWIDTH;
            h.setPointerCapture(e.pointerId);
            h.classList.add('dragging');
        });
        h.addEventListener('pointermove', (e: PointerEvent) => {
            if (!h.hasPointerCapture(e.pointerId)) return;
            // dragging left makes the sidebar wider; far enough right hides it, and it comes
            // back at the width it had when the drag started
            const w = startWidth + startX - e.clientX;
            const collapse = w < UIManager.COLLAPSE_SIDEBAR_WIDTH;
            this.setSidebarWidth(collapse ? startWidth : w);
            this.setSidebarCollapsed(collapse, false);
        });
        const end = (e: PointerEvent) => {
            if (!h.hasPointerCapture(e.pointerId)) return;
            h.releasePointerCapture(e.pointerId);
            h.classList.remove('dragging');
            try {
                localStorage.setItem("sidebarWidth", String(UIManager.VERTICALPANELWIDTH));
                localStorage.setItem("sidebarCollapsed", String(this.sidebarCollapsed));
            } catch (ex) {}
        };
        h.addEventListener('pointerup', end);
        h.addEventListener('pointercancel', end);
        h.addEventListener('dblclick', () => {
            try { localStorage.removeItem("sidebarWidth"); } catch (ex) {}
            this.setSidebarWidth(UIManager.defaultSidebarWidth());
        });
    }

    setToolbar(): void {
        const showing = this.menus.toolbarCheckItem.getState();
        this.toolbar.element.style.display = showing ? 'flex' : 'none';
        if (this.canvasWrapper) {
            const mbh = this.hideMenu ? 0 : UIManager.MENUBARHEIGHT;
            const tbh = showing ? UIManager.TOOLBARHEIGHT : 0;
            this.canvasWrapper.style.top = (mbh + tbh) + 'px';
        }
        this.setCanvasSize();
    }

    updateToolbar(): void {
        if (this.mouse.dragElm != null)
            this.toolbar.setModeLabel(Locale.LS("Drag Mouse"));
        else
            this.toolbar.setModeLabel(Locale.LS("Mode: ") + (this.app as any).classToLabelMap?.get(this.mouseModeStr));
        this.toolbar.highlightButton(this.mouseModeStr);
    }

    pushSubcircuit(cce: any, allElms: CircuitElm[]): void {
        this.subcircuitStack.push(cce);
        this.elmList = allElms;
        this.updateSubcircuitPath();
        this.analyzeViewedCircuit();
        this.centerCircuit();
    }

    popSubcircuit(): void {
        if (this.subcircuitStack.length === 0)
            return;
        this.subcircuitStack.pop();
        if (this.subcircuitStack.length === 0)
            this.elmList = this.app.elmList;
        else {
            // re-enter the current top of stack
            const cce = this.subcircuitStack[this.subcircuitStack.length - 1];
            this.elmList = cce.buildDisplayElmList();
        }
        this.updateSubcircuitPath();
        this.analyzeViewedCircuit();
        this.centerCircuit();
	this.app.repaint();
    }

    // analyze after the viewed element list changes.  display wires only get their nodes (and so their
    // voltages) when the circuit is stamped, which doesn't happen while stopped, so stamp it now.
    private analyzeViewedCircuit(): void {
        this.app.sim.analyzeCircuit();
        if (this.app.simRunning || !this.app.sim.needsStamp)
            return;
        try {
            this.app.sim.preStampAndStampCircuit();
        } catch (e) {
            if (!SimulationManager.isStop(e))
                this.app.sim.halt("Exception in stampCircuit()", null);
        }
    }

    updateSubcircuitPath(): void {
        if (this.subcircuitStack.length === 0) {
            this.subcircuitBar.setSubcircuitPath(null);
        } else {
            let sb = Locale.LS("Viewing: ");
            for (let i = 0; i < this.subcircuitStack.length; i++) {
                if (i > 0) sb += " > ";
                sb += this.subcircuitStack[i].modelName;
            }
            this.subcircuitBar.setSubcircuitPath(sb);
        }
    }

    updateContextButtons(): void {
        this.subcircuitBar.setContextInfo((this.app as any).getEditingModelName());
    }

    setMouseMode(mode: number): void {
        this.mouse.mouseMode = mode;
        if (mode !== MouseManager.MODE_SELECT_POSTS)
            this.mouse.clearPostSelection();
        if (mode === MouseManager.MODE_ADD_ELM) {
            this.setCursorStyle("cursorCross");
            // the item was picked from a menu: clear the menus and the collapsed-layout
            // overlays so the canvas is visible for placing it
            closeMenusAndOverlays();
        } else
            this.setCursorStyle("cursorPointer");
    }

    setCursorStyle(s: string): void {
        if (this.lastCursorStyle != null)
            this.cv.classList.remove(this.lastCursorStyle);
        this.cv.classList.add(s);
        this.lastCursorStyle = s;
    }

    setGrid(): void {
        this.app.gridSize = (this.menus.smallGridCheckItem.getState()) ? 8 : 16;
        this.app.gridMask = ~(this.app.gridSize - 1);
        this.app.gridRound = this.app.gridSize / 2 - 1;
    }

    // ---- Dialogs ----

    // true when any dialog (including the non-modal property editor) is showing. Used for
    // keyboard handling, where the property editor still counts: Escape/Enter should keep
    // routing to it, and typing in its fields shouldn't leak out as tool shortcuts.
    dialogIsShowing(): boolean {
        if (CirSim.editDialog != null && CirSim.editDialog.isShowing())
            return true;
        return this.modalDialogIsShowing();
    }

    // true when a *modal* dialog is showing. The property editor (CirSim.editDialog) is
    // non-modal, so canvas/scope mouse handling should keep working while it's open; use
    // this (instead of dialogIsShowing()) at those call sites.
    modalDialogIsShowing(): boolean {
        if (CirSim.customLogicEditDialog != null && CirSim.customLogicEditDialog.isShowing())
            return true;
        if (CirSim.diodeModelEditDialog != null && CirSim.diodeModelEditDialog.isShowing())
            return true;
        if (CirSim.dialogShowing != null && CirSim.dialogShowing.isShowing())
            return true;
        if (this.contextPanel != null && (this.contextPanel as any).isShowing?.())
            return true;
        if (CirSim.scrollValuePopup != null && CirSim.scrollValuePopup.isShowing())
            return true;
        if (CirSim.typeScrollPopup != null && CirSim.typeScrollPopup.isShowing())
            return true;
        if (CirSim.aboutBox != null && CirSim.aboutBox.isShowing())
            return true;
        if (CirSim.commandPalette != null && CirSim.commandPalette.isShowing())
            return true; // blocks double-tap Shift while palette is open
        return false;
    }

    // ---- Keyboard ----

    private registerKeyHandlers(): void {
        document.addEventListener('keydown', (e) => this.onKeyDown(e));
        document.addEventListener('keyup',   (e) => this.onKeyUp(e));
        document.addEventListener('keypress', (e) => this.onKeyPress(e));
        // (a mouse button pressed or the wheel turned during or between Shift taps means
        // they're not a double tap, so shift-wheel zooming twice doesn't open the palette)
        document.addEventListener('mousedown', () => this.otherPressedForShiftTap(), true);
        document.addEventListener('wheel', () => this.otherPressedForShiftTap(), { capture: true, passive: true });
        document.addEventListener('touchstart', () => this.otherPressedForShiftTap(), { capture: true, passive: true });
    }

    private otherPressedForShiftTap(): void {
        this.shiftUsedWithOther = true;
        this.keyPressedSinceShiftUp = true;
    }

    // True when the event originates from a text entry control, so global
    // single-key shortcuts must stay out of the way.
    private isTextEntryTarget(e: Event): boolean {
        const t = e.target as HTMLElement | null;
        if (t == null)
            return false;
        const tag = t.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
    }

    private onKeyDown(e: KeyboardEvent): void {
        const code = e.keyCode;

        // A key pressed right after the property editor pops up may be meant for the circuit
        // instead; if so, close the editor and handle the key below as if it weren't there.
        // (Only keys aimed at the editor or nothing in particular, not the component search
        // field.  This comes before the text field check below, since the editor focuses its
        // first field.)
        this.keyPassedThrough = false;
        const ed = CirSim.editDialog;
        if (ed != null && ed.isShowing() && !this.modalDialogIsShowing() &&
                (!this.isTextEntryTarget(e) || ed.contains(e.target as Node)) &&
                ed.shouldPassKeyThrough(e)) {
            ed.closeDialog();
            this.keyPassedThrough = true;
        }

        // Typing in a text field (component search, dialogs) must not trigger canvas
        // shortcuts or the double-Shift palette gesture. The command palette's own
        // input is exempt: its arrow/Enter handling lives in this handler.
        if (!this.keyPassedThrough && !(CirSim.commandPalette != null && CirSim.commandPalette.isShowing()) &&
                this.isTextEntryTarget(e))
            return;

        // Handle a press-and-drag gesture started on a toolbar icon, which may end up
        // anywhere on the page (not just over the canvas), so it needs to be tracked here.
        if (this.mouse.isToolbarDragPending() && code === KEY_ESCAPE)
            this.mouse.cancelToolbarDrag();

        // Handle Shift key for net highlighting (works regardless of dialog state)
        if (code === 16) {
            if (!e.repeat) {
                this.mouse.netHighlightKeyHeld = true;
                this.mouse.updateNetHighlight();
                this.app.repaint();
                this.mouse.toolbarDragOrientationChanged(true);

                const now = Date.now();
                // Second Shift tap within 400 ms of the first, with nothing else pressed in
                // between, opens the palette.
                if (this.lastShiftKeyUpMs > 0 && now - this.lastShiftKeyUpMs < 400 &&
                        !this.keyPressedSinceShiftUp && !this.dialogIsShowing()) {
                    this.app.commands.menuPerformed("key", "commandpalette");
                    e.preventDefault();
                    this.lastShiftKeyUpMs = 0;
                }
                this.shiftUsedWithOther = false;
            }
        } else if (!e.repeat) {
            this.otherPressedForShiftTap();
        }

        if (this.dialogIsShowing()) {
            if (CirSim.scrollValuePopup != null && CirSim.scrollValuePopup.isShowing()) {
                if (code === KEY_ESCAPE || code === KEY_SPACE)
                    CirSim.scrollValuePopup.close(false);
                if (code === KEY_ENTER)
                    CirSim.scrollValuePopup.close(true);
            }
            if (CirSim.typeScrollPopup != null && CirSim.typeScrollPopup.isShowing()) {
                if (code === KEY_ESCAPE || code === KEY_SPACE)
                    CirSim.typeScrollPopup.close(false);
                if (code === KEY_ENTER)
                    CirSim.typeScrollPopup.close(true);
            }

            let dlg = CirSim.editDialog;
            if (CirSim.diodeModelEditDialog != null) dlg = CirSim.diodeModelEditDialog;
            if (CirSim.customLogicEditDialog != null) dlg = CirSim.customLogicEditDialog;
            if (CirSim.dialogShowing != null) dlg = CirSim.dialogShowing;
            if (dlg != null && dlg.isShowing()) {
                if (code === KEY_ESCAPE) dlg.closeDialog();
                if (code === KEY_ENTER)  dlg.enterPressed();
            }

            // Palette arrow/enter/esc handled here (not in the filter box) so selection
            // isn't reset by refreshList() on every key-up.
            if (CirSim.commandPalette != null && CirSim.commandPalette.isShowing()) {
                if (code === KEY_DOWN) {
                    CirSim.commandPalette.moveSelection(1);
                    e.preventDefault();
                    return;
                }
                if (code === KEY_UP) {
                    CirSim.commandPalette.moveSelection(-1);
                    e.preventDefault();
                    return;
                }
                if (code === KEY_ENTER) {
                    CirSim.commandPalette.executeSelected();
                    e.preventDefault();
                    return;
                }
                if (code === KEY_ESCAPE) {
                    CirSim.commandPalette.close();
                    e.preventDefault();
                    return;
                }
            }
            return;
        }

        if (this.isReadOnly()) {
            this.handleReadonlyKeyDown(e, code);
            return;
        }

        // handle key-up via keydown when checking arrow/delete etc.
        if (code === KEY_BACKSPACE || code === KEY_DELETE) {
            if (this.app.scopeManager.scopeSelected !== -1) {
                this.app.scopeManager.scopes[this.app.scopeManager.scopeSelected].setElm(null);
                this.app.scopeManager.scopeSelected = -1;
            } else {
                this.mouse.menuElm = null;
                this.app.commands.doDelete(true);
                e.preventDefault();
            }
        }
        if (code === KEY_ESCAPE) {
            this.setMouseMode(MouseManager.MODE_SELECT);
            this.mouseModeStr = "Select";
            this.updateToolbar();
            this.mouse.tempMouseMode = this.mouse.mouseMode;
            e.preventDefault();
        }

        if (code === KEY_LEFT || code === KEY_RIGHT || code === KEY_UP || code === KEY_DOWN) {
            let dx = 0, dy = 0;
            if (code === KEY_LEFT)  dx = -this.app.gridSize;
            if (code === KEY_RIGHT) dx = this.app.gridSize;
            if (code === KEY_UP)    dy = -this.app.gridSize;
            if (code === KEY_DOWN)  dy = this.app.gridSize;
            let hasSel = false;
            for (let i = 0; i !== this.elmList.length; i++)
                if (this.elmList[i].isSelected()) { hasSel = true; break; }
            if (hasSel) {
                this.app.undoManager.pushUndo();
                for (let i = 0; i !== this.elmList.length; i++) {
                    const ce = this.elmList[i];
                    if (ce.isSelected())
                        ce.move(dx, dy);
                }
                this.app.needAnalyze();
                e.preventDefault();
            }
        }

        // check if any menu items have a user-assigned keyboard shortcut matching this key
        // (used for keys like F3, Home, Ctrl-<key>, etc. which don't generate a keypress
        // event). User-assigned shortcuts take precedence over the hardcoded Ctrl/Meta
        // combos below (e.g. a user-assigned Ctrl-D wins over the hardcoded "duplicate").
        let customShortcutHandled = false;
        const placeholder = KeyNames.keyCodeToPlaceholder(code, e.shiftKey, e.ctrlKey, e.altKey, e.metaKey);
        if (placeholder >= 0 && !e.repeat) {
            const c = this.app.shortcuts.get(placeholder);
            if (c != null) {
                if (c.startsWith("cmd:")) {
                    const parts = c.split(":");
                    this.app.commands.menuPerformed(parts[1], parts[2]);
                } else {
                    this.setMouseMode(MouseManager.MODE_ADD_ELM);
                    this.mouseModeStr = c;
                    CirSim.preloadClass(c);
                    this.updateToolbar();
                    this.mouse.tempMouseMode = this.mouse.mouseMode;
                }
                e.preventDefault();
                customShortcutHandled = true;
            }
        }

        if (!customShortcutHandled && (e.ctrlKey || e.metaKey)) {
            if (code === KEY_C) { this.app.commands.menuPerformed("key", "copy");              e.preventDefault(); }
            if (code === KEY_X) { this.app.commands.menuPerformed("key", "cut");               e.preventDefault(); }
            if (code === KEY_V) { this.app.commands.menuPerformed("key", "paste");             e.preventDefault(); }
            if (code === KEY_Z) { this.app.commands.menuPerformed("key", "undo");              e.preventDefault(); }
            if (code === KEY_Y) { this.app.commands.menuPerformed("key", "redo");              e.preventDefault(); }
            if (code === KEY_D) { this.app.commands.menuPerformed("key", "duplicate");         e.preventDefault(); }
            if (code === KEY_A) { this.app.commands.menuPerformed("key", "selectAll");         e.preventDefault(); }
            if (code === KEY_P) { this.app.commands.menuPerformed("key", "print");             e.preventDefault(); }
            if (code === KEY_N && (CirSim as any).isElectron()) {
                this.app.commands.menuPerformed("key", "newwindow");
                e.preventDefault();
            }
            if (code === KEY_S) {
                let cmd = "exportaslocalfile";
                if ((CirSim as any).isElectron())
                    cmd = this.menus.saveFileItem.isEnabled() ? "save" : "saveas";
                this.app.commands.menuPerformed("key", cmd);
                e.preventDefault();
            }
            if (code === KEY_O) { this.app.commands.menuPerformed("key", "importfromlocalfile"); e.preventDefault(); }
        }
    }

    private onKeyUp(e: KeyboardEvent): void {
        const code = e.keyCode;

        // Handle Shift key for net highlighting (works regardless of dialog state)
        if (code === 16) {
            this.mouse.netHighlightKeyHeld = false;
            this.mouse.netHighlightSuppressed = false;
            this.mouse.updateNetHighlight();
            this.app.repaint();
            this.mouse.toolbarDragOrientationChanged(false);

            // (if Shift was used with something else, this wasn't a tap)
            this.lastShiftKeyUpMs = this.shiftUsedWithOther ? 0 : Date.now();
            this.keyPressedSinceShiftUp = false;
        }

        if (this.dialogIsShowing())
            return;

        if (this.isReadOnly())
            return;

        // handle momentary switches with keyboard shortcuts
        const keyStr = String.fromCharCode(code).toLowerCase();
        let released = false;
        for (let i = 0; i !== this.elmList.length; i++) {
            const ce = this.elmList[i];
            if (ce instanceof SwitchElm) {
                const se = ce as SwitchElm;
                if (se.momentary && se.keyShortcut != null && se.keyShortcut === keyStr) {
                    se.mouseUp();
                    released = true;
                    this.app.jsInterface?.callSwitchHook(se);
                }
            }
        }
        if (released) {
            this.mouse.heldSwitchElm = null;
            this.app.needAnalyze();
            this.app.repaint();
        }
    }

    private onKeyPress(e: KeyboardEvent): void {
        const cc = e.charCode;

        if (this.dialogIsShowing())
            return;

        // Don't turn typed characters in the component search field into zoom/switch
        // shortcuts.  (A key the property editor passed through is meant as one, though.)
        if (this.isTextEntryTarget(e) && !this.keyPassedThrough)
            return;

        if (cc === 45 /* '-' */) {
            this.app.commands.menuPerformed("key", "zoomout");
            e.preventDefault();
        }
        if (cc === 43 /* '+' */ || cc === 61 /* '=' */) {
            this.app.commands.menuPerformed("key", "zoomin");
            e.preventDefault();
        }
        if (cc === 48 /* '0' */) {
            this.app.commands.menuPerformed("key", "zoom100");
            e.preventDefault();
        }
        if (cc === 47 /* '/' */ && this.app.shortcuts.get(47) == null) {
            this.app.commands.menuPerformed("key", "commandpalette");
            e.preventDefault();
        }

        if (this.isReadOnly())
            return;

        // check if any switches have a keyboard shortcut matching this key
        // (cc==32 for spacebar is included so it can be assigned as a shortcut too;
        // it falls back to the hardcoded temporary-select-mode behavior below if unassigned)
        if (cc >= 32 && cc < 127) {
            const keyStr = String.fromCharCode(cc).toLowerCase();
            let toggled = false;
            if (!e.repeat) {
                for (let i = 0; i !== this.elmList.length; i++) {
                    const ce = this.elmList[i];
                    if (ce instanceof SwitchElm) {
                        const se = ce as SwitchElm;
                        if (se.keyShortcut != null && se.keyShortcut === keyStr) {
                            se.toggle();
                            if (!se.isLogicInputElm())
                                this.app.needAnalyze();
                            toggled = true;
                            this.app.jsInterface?.callSwitchHook(se);
                        }
                    }
                }
            }
            if (toggled) {
                e.preventDefault();
                this.app.repaint();
            } else if (this.doToolShortcut(cc)) {
                e.preventDefault();
            } else if (cc === KEY_SPACE) {
                this.setMouseMode(MouseManager.MODE_SELECT);
                this.mouseModeStr = "Select";
                this.updateToolbar();
                this.mouse.tempMouseMode = this.mouse.mouseMode;
                e.preventDefault();
            }
        }
    }

    // select the tool (or run the command) assigned to the key with char code cc.
    // returns false if no shortcut is assigned to it.
    doToolShortcut(cc: number): boolean {
        const c = this.app.shortcuts.get(cc);
        if (c == null)
            return false;
        if (c.startsWith("cmd:")) {
            const parts = c.split(":");
            this.app.commands.menuPerformed(parts[1], parts[2]);
            return true;
        }
        this.setMouseMode(MouseManager.MODE_ADD_ELM);
        this.mouseModeStr = c;
        CirSim.preloadClass(c);
        this.updateToolbar();
        this.mouse.tempMouseMode = this.mouse.mouseMode;
        return true;
    }

    private handleReadonlyKeyDown(e: KeyboardEvent, code: number): void {
        // readonly mode — still allow copying (zoom keys are handled via keypress)
        if (!(e.ctrlKey || e.metaKey))
            return;
        if (code === KEY_C) { this.app.commands.menuPerformed("key", "copy");      e.preventDefault(); }
        if (code === KEY_A) { this.app.commands.menuPerformed("key", "selectAll"); e.preventDefault(); }
    }

    // ---- Widget management ----

    createNewLoadFile(): void {
        if (this.loadFileInput == null) return;
        const newlf = new LoadFile(this.app);
        this.verticalPanel.replaceChild(newlf.element, this.loadFileInput.element);
        this.loadFileInput = newlf;
    }

    addWidgetToVerticalPanel(w: HTMLElement): void {
        if (this.verticalPanel == null)
            return;
        if (this.iFrame != null) {
            this.verticalPanel.insertBefore(w, this.iFrame);
            this.setiFrameHeight();
        } else {
            this.verticalPanel.appendChild(w);
        }
    }

    removeWidgetFromVerticalPanel(w: HTMLElement): void {
        if (this.verticalPanel == null)
            return;
        if (w.parentNode === this.verticalPanel)
            this.verticalPanel.removeChild(w);
        if (this.iFrame != null)
            this.setiFrameHeight();
    }

    // ---- Other ----

    // show a brief message that fades out on its own
    showToast(msg: string, ms: number = 3000): void {
        const t = document.createElement("div");
        t.className = "toast";
        t.textContent = msg;
        document.body.appendChild(t);
        setTimeout(() => {
            t.classList.add("fading");
            setTimeout(() => t.remove(), 500);
        }, ms);
    }

    setCircuitTitle(s: string | null): void {
        this.titleLabel.textContent = s == null ? null : s.replace(/_/g, "_​");
        if (s != null && s.length > 0)
            document.title = s + " - " + CirSim.baseTitle;
        else
            document.title = CirSim.baseTitle;
    }

    allowSave(b: boolean): void {
        if (this.menus.saveFileItem != null)
            this.menus.saveFileItem.setEnabled(b);
    }

    isSelection(): boolean {
        for (const ce of this.elmList)
            if (ce.isSelected())
                return true;
        return false;
    }

    resetAction(): void {
        this.app.consoleExceptionOccurred = false;
        this.app.analyzeFlag = true;
        if (this.app.autoDCOnReset)
            this.app.dcAnalysisFlag = true;
        if (this.app.sim.t === 0)
            this.setSimRunning(true);
        this.app.sim.resetTime();
        this.app.sim.resetNodes();
        for (const ce of this.elmList)
            ce.reset();
        this.app.scopeManager.resetGraphs();
        this.repaint();
    }

    composeSubcircuitMenu(): void {
        if (this.menus.subcircuitMenuBar == null)
            return;

        for (let mi = 0; mi !== 2; mi++) {
            const menu = this.menus.subcircuitMenuBar[mi];
            menu.clearItems();
            const list = SubcircuitModel.getModelList();
            for (let i = 0; i !== list.length; i++) {
                const name: string = list[i].name;
                const mi = this.getClassCheckItem(Locale.LS("Add ") + name, "SubcircuitElm:" + name);
                mi.setState(this.mouseModeStr === "SubcircuitElm:" + name);
                menu.addCheckboxItem(mi);
            }
        }
        MouseManager.lastSubcircuitMenuUpdate = SubcircuitModel.sequenceNumber;
    }

    getClassCheckItem(s: string, t: string): CheckboxMenuItem {
        if ((this.app as any).classToLabelMap == null)
            (this.app as any).classToLabelMap = new Map<string, string>();
        (this.app as any).classToLabelMap.set(t, s);

        let shortcut = "";
        let elm: any = null;
        // a class that isn't loaded yet was registered by registerElements(), which also
        // recorded its shortcut.  (A subcircuit whose elements aren't loaded has none.)
        const lazy = ElementFactory.getLazyClass(CirSim.classAliases[t] ?? t);
        if (CirSim.isClassLoaded(t)) {
            try {
                elm = this.app.constructElement(t, 0, 0);
            } catch (e) {
                this.app.console("exception: " + e);
            }
            this.app.register(t, elm);
            if (elm == null && t.indexOf("Elm") >= 0)
                this.app.console("can't create class: " + t);
        }
        const key = elm != null ? (elm.needsShortcut() ? elm.getShortcut() : 0) : (lazy?.shortcut ?? 0);
        if (key > 0) {
            shortcut += String.fromCharCode(key);
            if (this.app.shortcuts.get(key) != null && this.app.shortcuts.get(key) !== t)
                this.app.console("already have shortcut for " + String.fromCharCode(key) + " " + t);
            this.app.shortcuts.set(key, t);
        }
        elm?.delete();

        const mi = (shortcut === "")
            ? new CheckboxMenuItem(s)
            : new CheckboxMenuItem(s, shortcut);
        mi.setScheduledCommand(new MyCommand("main", t));
        this.mainMenuItems.push(mi);
        this.mainMenuItemNames.push(t);
        return mi;
    }

    setiFrameHeight(): void {
        if (this.iFrame == null)
            return;
        // nothing to do: the frame takes the rest of the sidebar's height by itself, as the
        // sidebar is a flex column (see .verticalPanel in style.css)
    }

    setColors(positiveColor: string | null, negativeColor: string | null,
              neutralColor: string | null, selectColor: string | null,
              currentColor: string | null): void {
        try {
            if (positiveColor == null)
                positiveColor = localStorage.getItem("positiveColor");
            if (negativeColor == null)
                negativeColor = localStorage.getItem("negativeColor");
            if (neutralColor == null)
                neutralColor = localStorage.getItem("neutralColor");
            if (selectColor == null)
                selectColor = localStorage.getItem("selectColor");
            if (currentColor == null)
                currentColor = localStorage.getItem("currentColor");
        } catch (e) {}

        if (positiveColor != null)
            CircuitElm.positiveColor = new Color(decodeURIComponent(positiveColor));
        else if (this.getOptionFromStorage("alternativeColor", false))
            CircuitElm.positiveColor = Color.blue;
        else
            CircuitElm.positiveColor = Color.green;

        if (negativeColor != null)
            CircuitElm.negativeColor = new Color(decodeURIComponent(negativeColor));
        else
            CircuitElm.negativeColor = Color.red;

        if (neutralColor != null)
            CircuitElm.neutralColor = new Color(decodeURIComponent(neutralColor));
        else
            CircuitElm.neutralColor = Color.gray;

        if (selectColor != null)
            CircuitElm.selectColor = new Color(decodeURIComponent(selectColor));
        else
            CircuitElm.selectColor = Color.cyan;

        if (currentColor != null)
            CircuitElm.currentColor = new Color(decodeURIComponent(currentColor));
        else
            CircuitElm.currentColor = this.menus.conventionCheckItem.getState() ? Color.yellow : Color.cyan;

        CircuitElm.setColorScale();
    }

    setWheelSensitivity(): void {
        this.mouse.wheelSensitivity = 1;
        try {
            const s = localStorage.getItem("wheelSensitivity");
            if (s != null)
                this.mouse.wheelSensitivity = parseFloatStrict(s);
        } catch (e) {}
    }

    getOptionFromStorage(key: string, val: boolean): boolean {
        try {
            const s = localStorage.getItem(key);
            if (s == null) return val;
            return s === "true";
        } catch (e) {
            return val;
        }
    }

    // Switch the UI theme: "light", "dark", or "system" (follow the system setting; anything
    // else counts as that too). style.css does the switching, keyed on <html data-theme>.
    // The circuit canvas keeps its own colors (Options->White Background).
    setTheme(theme: string, store: boolean = true): void {
        if (theme !== "light" && theme !== "dark")
            theme = "system";
        const root = document.documentElement;
        if (theme === "system")
            delete root.dataset.theme;
        else
            root.dataset.theme = theme;
        this.menus.themeSystemCheckItem.setState(theme === "system");
        this.menus.themeLightCheckItem.setState(theme === "light");
        this.menus.themeDarkCheckItem.setState(theme === "dark");
        if (store) {
            try { localStorage.setItem("uiTheme", theme); } catch (e) {}
        }
        Scrollbar.redrawAll();
    }

    setOptionInStorage(key: string, val: boolean): void {
        try {
            localStorage.setItem(key, val ? "true" : "false");
        } catch (e) {}
    }

    saveShortcuts(): void {
        try {
            let str = "1";
            for (const [key, sh] of this.app.shortcuts)
                str += ";" + key + "=" + sh;
            localStorage.setItem("shortcuts", str);
        } catch (e) {}
    }

    loadShortcuts(): void {
        try {
            const str = localStorage.getItem("shortcuts");
            if (str == null) return;
            const keys = str.split(";");

            this.app.shortcuts.clear();

            // the element menu is built twice (right-click menu and Draw menu), so there are
            // two items per class; clear all of them, skipping fixed labels like "(Alt-drag)"
            for (let i = 0; i !== this.mainMenuItems.length; i++) {
                const item = this.mainMenuItems[i];
                if (item.getShortcut().length > 1) continue;
                item.setShortcut("");
            }

            for (let i = 1; i < keys.length; i++) {
                const arr = keys[i].split("=");
                if (arr.length !== 2) continue;
                const c = parseIntStrict(arr[0]);
                let className = arr[1];
                // CustomCompositeElm was renamed SubcircuitElm; keep shortcuts saved by the old version
                if (className === "CustomCompositeElm" || className.startsWith("CustomCompositeElm:"))
                    className = "SubcircuitElm" + className.substring("CustomCompositeElm".length);
                this.app.shortcuts.set(c, className);

                for (let j = 0; j !== this.mainMenuItems.length; j++) {
                    if (this.mainMenuItemNames[j] === className) {
                        this.mainMenuItems[j].setShortcut(String.fromCharCode(c));
                    }
                }
            }
        } catch (e) {}
    }

    getLabelTextForClass(cls: string): string | undefined {
        return (this.app as any).classToLabelMap?.get(cls);
    }

    static min(a: number, b: number): number { return (a < b) ? a : b; }
    static max(a: number, b: number): number { return (a > b) ? a : b; }
}
