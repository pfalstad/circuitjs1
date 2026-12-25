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

// GWT conversion (c) 2015 by Iain Sharp

// For information about the theory behind this, see Electronic Circuit & System Simulation Methods by Pillage
// or https://github.com/sharpie7/circuitjs1/blob/master/INTERNALS.md

import { ModelRegistry } from "./ModelRegistry";
import { Menus } from "./Menus";
import { MouseManager } from "./MouseManager";
import { ElementFactory, type LazyElementClass } from "./ElementFactory";
import { StringTokenizer } from "./StringTokenizer";
import { Rectangle } from "./Rectangle";
import { Locale } from "./Locale";
import { CircuitXMLSerializer as CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitElm } from "./CircuitElm";
import { ScopeManager } from "./ScopeManager";
import { ExportAsLocalFileDialog } from "./ExportAsLocalFileDialog";
import { HookRegistry } from "./HookRegistry";
import { UndoManager } from "./UndoManager";

// GWT Timer equivalent — drives the simulation/render loop via setInterval
class CirSimTimer {
    private app: CirSim;
    private intervalId: ReturnType<typeof setInterval> | null = null;

    constructor(app: CirSim) {
        this.app = app;
    }

    scheduleRepeating(ms: number): void {
        if (this.intervalId != null)
            clearInterval(this.intervalId);
        this.intervalId = setInterval(() => {
            try {
                this.app.ui?.updateCircuit();
            } catch (e) {
                CirSim.debugger();
                CirSim.console("exception in updateCircuit " + e);
                console.error(e);
                this.app.consoleExceptionOccurred = true;
            }
            if (this.app.consoleExceptionOccurred)
                this.app.ui?.drawExceptionIndicator();
        }, ms);
    }

    cancel(): void {
        if (this.intervalId != null) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
    }
}

// What init() needs that CirSim can't import itself: they import modules that import
// CirSim, so importing them here would evaluate some of those before CirSim and
// CircuitElm are ready.  startup.ts, which imports everything, passes them in.
export interface StartupModules {
    SimulationManager: typeof import("./SimulationManager").SimulationManager;
    UIManager: typeof import("./UIManager").UIManager;
    ImageExporter: typeof import("./ImageExporter").ImageExporter;
    CommandManager: typeof import("./CommandManager").CommandManager;
    CircuitLoader: typeof import("./CircuitLoader").CircuitLoader;
    registerElements: () => void;
    registerLastElements: () => void;
}

export class CirSim {
    static readonly pi: number = 3.14159265358979323846;
    static readonly infoWidth: number = 160;

    static readonly HINT_LC: number = 1;
    static readonly HINT_RC: number = 2;
    static readonly HINT_3DB_C: number = 3;
    static readonly HINT_TWINT: number = 4;
    static readonly HINT_3DB_L: number = 5;

    // Recalibrates the speed bar's exponential curve (see getIterCount()) so that one of its
    // integer notches lands on exactly 1x real-time playback at maxTimeStep = 1ps (digital/
    // constants.ts's default TIMESCALE) instead of straddling 1x between neighboring notches.
    static readonly SPEED_CALIBRATION: number = 1.01670561017853792000;

    static theApp: CirSim;

    elmList: any[] = [];  // CircuitElm[]
    postDrawList: any[] = [];  // Point[]
    badConnectionList: any[] = [];  // Point[]
    railsWithoutGround = false;
    adjustables: any[] = [];  // Adjustable[]

    // saved context stack for editing subcircuit models
    contextStack: CircuitContext[] = [];

    menus: Menus;
    mouse: MouseManager;
    ui: any = null;          // UIManager — set during UIManager.init()
    sim: any = null;         // SimulationManager
    undoManager: UndoManager = null!;
    imageExporter: any = null;
    commands: any = null;    // CommandManager
    scopeManager: ScopeManager = null;
    loader: any = null;      // CircuitLoader
    jsInterface: any = null;

    analyzeFlag: boolean = false;
    savedFlag: boolean = false;
    simRunning: boolean = true;  // read directly by UIManager/SimulationManager
    dumpMatrix: boolean = false;
    dcAnalysisFlag: boolean = false;
    autoDCOnReset: boolean = false;
    showPropsOnCreate: boolean = false;
    showPropsOnClick: boolean = true;
    // set by edits (pushUndo() and so on), even ones that change nothing, like a click;
    // isModified() checks whether the circuit really changed.  Clearing it (after a load
    // or save) takes a new savedDump after the next frame, once scopes are set up.
    private unsavedChangesFlag: boolean = false;
    get unsavedChanges(): boolean { return this.unsavedChangesFlag; }
    set unsavedChanges(b: boolean) {
        this.unsavedChangesFlag = b;
        if (!b)
            this.savedDumpPending = true;
    }
    savedDump: string | null = null;  // dumpCircuitForCompare() as of the last load or save
    savedDumpPending: boolean = true;
    shown: boolean = false;
    developerMode: boolean = false;
    showResistanceInVoltageSources: boolean = false;

    hintType: number = -1;
    hintItem1: number = 0;
    hintItem2: number = 0;

    stopMessage: string | null = null;
    consoleExceptionOccurred: boolean = false;
    stopElm: any = null;
    scopeElmArr: any[] | null = null;

    minFrameRate: number = 20;
    recovery: string | null = null;

    startCircuit: string | null = null;
    startLabel: string | null = null;
    startCircuitText: string | null = null;
    startCircuitLink: string | null = null;

    // circuit layout
    transform: number[] = [0, 0, 0, 0, 0, 0]; // [scaleX, 0, 0, scaleY, transX, transY]
    circuitArea: Rectangle = new Rectangle(0, 0, 800, 600);
    gridSize: number = 16;
    gridMask: number = ~15;
    gridRound: number = 7;

    shortcuts: Map<number, string> = new Map();
    // format is "cmd:<menu>:<item>"
    static readonly RUNSTOP_SHORTCUT_ACTION = "cmd:key:runstop";
    static readonly COMMAND_PALETTE_SHORTCUT_ACTION = "cmd:key:commandpalette";
    // commands (as opposed to components) that can be assigned a shortcut in the shortcuts dialog
    static readonly SHORTCUT_COMMANDS: { label: string; action: string }[] = [
        { label: "Start/Stop Simulation", action: CirSim.RUNSTOP_SHORTCUT_ACTION },
        { label: "Command Palette",       action: CirSim.COMMAND_PALETTE_SHORTCUT_ACTION },
        { label: "Mirror X",              action: "cmd:key:mirrorX" },
        { label: "Mirror Y",              action: "cmd:key:mirrorY" },
        { label: "Rotate CCW",            action: "cmd:key:rotateCCW" },
        { label: "Rotate CW",             action: "cmd:key:rotateCW" },
    ];
    classToLabelMap: Map<string, string> = new Map();

    random: { nextInt(): number; nextDouble(): number } = {
        nextInt:    () => Math.floor(Math.random() * 2147483647),
        nextDouble: () => Math.random(),
    };

    // simulation timer
    readonly FASTTIMER: number = 16; // ms between frames (~60fps)
    readonly timer: CirSimTimer = new CirSimTimer(this);

    // dialog stubs — set when dialogs open
    static editDialog: any = null;
    static customLogicEditDialog: any = null;
    static diodeModelEditDialog: any = null;
    static relayModelEditDialog: any = null;
    static mosfetModelEditDialog: any = null;
    static scrollValuePopup: any = null;
    static typeScrollPopup: any = null;
    static dialogShowing: any = null;
    static aboutBox: any = null;
    static commandPalette: any = null; // non-null while the command palette popup is open

    static readonly baseTitle: string = "Circuit Simulator";
    static readonly versionString: string = "5.0.6ts-digital (alpha)";

    // maps integer dump type code → class name (built by register())
    static dumpTypeMap: Map<number, string> = new Map();
    // maps XML dump type string → class name
    static xmlDumpTypeMap: Map<string, string> = new Map();


    constructor() {
        CirSim.theApp = this;
        this.menus = new Menus();
        this.mouse = new MouseManager(this, null);
    }

    async init(m: StartupModules): Promise<void> {
        const { SimulationManager, UIManager, ImageExporter, CommandManager, CircuitLoader,
                registerElements, registerLastElements } = m;

        // set viewport meta for CSS media queries
        const meta = document.createElement('meta');
        meta.name = 'viewport';
        meta.content = 'width=device-width';
        document.head.appendChild(meta);

        let running = true;

        this.sim = new SimulationManager(this);

        // The digital engine: WASM unless ?engine=ts, or if the module fails to load.
        if (new QueryParameters().getValue("engine") !== "ts") {
            try {
                const { loadWasmEngine } = await import('./digital/wasmEngine');
                await loadWasmEngine();
                this.sim.digitalEngine = "wasm";
            } catch (e) {
                console.error("WASM digital engine failed to load, using the TypeScript one", e);
            }
        }
        console.log(`digital engine: ${this.sim.digitalEngine}`);

        CircuitElm.initClass(this, this.sim);

        this.ui = new UIManager(this);
        this.undoManager = new UndoManager(this);
        this.undoManager.readRecovery();
        this.imageExporter = new ImageExporter(this);
        this.commands = new CommandManager(this);

        const qp = new QueryParameters();
        let positiveColor: string | null = null;
        let negativeColor: string | null = null;
        let neutralColor: string | null = null;
        let selectColor: string | null = null;
        let currentColor: string | null = null;
        let mouseModeReq: string | null = null;

        try {
            let cct = qp.getValue("cct");
            if (cct != null)
                this.startCircuitText = cct.replace(/%24/g, "$");
            if (this.startCircuitText == null)
                this.startCircuitText = CirSim.getElectronStartCircuitText();
            const ctz = qp.getValue("ctz");
            if (ctz != null)
                this.startCircuitText = this.decompress(ctz);
            this.startCircuit = qp.getValue("startCircuit");
            this.startLabel   = qp.getValue("startLabel");
            this.startCircuitLink = qp.getValue("startCircuitLink");
            running = qp.getBooleanValue("running", true);
            positiveColor = qp.getValue("positiveColor");
            negativeColor = qp.getValue("negativeColor");
            neutralColor  = qp.getValue("neutralColor");
            selectColor   = qp.getValue("selectColor");
            currentColor  = qp.getValue("currentColor");
            mouseModeReq  = qp.getValue("mouseMode");
        } catch (e) {}

        this.transform = [0, 0, 0, 0, 0, 0];
        this.shortcuts = new Map();
        this.elmList = [];

        registerElements();
        // the built-in subcircuit models are built as soon as anything asks for a model
        await HookRegistry.loadModelClasses?.();
        registerLastElements();

        this.ui.init();

        this.adjustables = [];

        this.ui.setColors(positiveColor, negativeColor, neutralColor, selectColor, currentColor);
        this.ui.setWheelSensitivity();

        try {
            HookRegistry.loadModelsFromStorage?.();
        } catch (e) {
            CirSim.console("Exception: " + e);
        }

        this.loader = new CircuitLoader(this, this.sim, this.scopeManager, this.menus);
        (window as any).TestManager?.init(this);

        if ((window as any).TestManager?.loadingTestCircuit) {
            this.startCircuitText = this.startCircuit = null;
        } else if (this.startCircuitText != null) {
            this.menus.getSetupList(false);
            await this.loader.readCircuit(this.startCircuitText);
            const electronFileName = CirSim.getElectronStartCircuitFileName();
            if (electronFileName != null)
                this.setCircuitTitle(electronFileName);
            this.unsavedChanges = false;
        } else {
            if (this.stopMessage == null && this.startCircuitLink != null) {
                this.loader.readCircuit("");
                this.menus.getSetupList(false);
                (window as any).ImportFromDropboxDialog?.setSim(this);
                (window as any).ImportFromDropboxDialog?.doImportDropboxLink(this.startCircuitLink, false);
            } else {
                this.loader.readCircuit("");
                if (this.stopMessage == null && this.startCircuit != null) {
                    this.menus.getSetupList(false);
                    this.menus.readSetupFile(this.startCircuit, this.startLabel);
                } else
                    this.menus.getSetupList(true);
            }
        }

        if (mouseModeReq != null)
            this.commands?.menuPerformed("main", mouseModeReq);

        this.undoManager?.enableUndoRedo();
        this.commands?.enablePaste();
        this.jsInterface = HookRegistry.createJSInterface?.(this);
        this.jsInterface?.setupJSInterface();

        this.setSimRunning(running);
    }

    isPrintable(): boolean { return this.menus.printableCheckItem.getState(); }

    // delegation methods for UIManager
    setOptionInStorage(key: string, val: boolean): void { this.ui.setOptionInStorage(key, val); }
    getOptionFromStorage(key: string, val: boolean): boolean { return this.ui.getOptionFromStorage(key, val); }
    saveShortcuts(): void { this.ui.saveShortcuts(); }

    composeSubcircuitMenu(): void { this.ui.composeSubcircuitMenu(); }

    setiFrameHeight(): void { this.ui.setiFrameHeight(); }

    centerCircuit(): void { this.ui.centerCircuit(); }

    getCircuitBounds(): Rectangle { return this.ui.getCircuitBounds(); }

    setSimRunning(s: boolean): void { this.ui.setSimRunning(s); }

    simIsRunning(): boolean { return this.ui.simIsRunning(); }

    repaint(): void { this.ui.repaint(); }

    updateCircuit(): void { this.ui.updateCircuit(); }

    setStopElm(ce: any, msg: string | null): void {
        this.stopElm = ce;
        this.stopMessage = msg;
    }

    drawBottomArea(g: any): void { this.ui.drawBottomArea(g); }

    getBackgroundColor(): any { return this.ui.getBackgroundColor(); }

    onTimeStep(): void {
        this.scopeManager.timeStep();
        this.jsInterface?.callTimeStepHook();
    }

    needAnalyze(): void {
        this.analyzeFlag = true;
        this.repaint();
        this.mouse.enableDisableMenuItems();
    }

    getElm(n: number): any {
        if (n >= this.elmList.length)
            return null;
        return this.elmList[n];
    }

    getIterCount(): number {
        // IES - remove interaction
        if (this.ui.speedBar.getValue() == 0)
            return 0;

        return .1 * Math.exp((this.ui.speedBar.getValue() - 61) / 24.) / CirSim.SPEED_CALIBRATION;
    }

    getHint(): string | null {
        const c1 = this.getElm(this.hintItem1);
        const c2 = this.getElm(this.hintItem2);
        if (c1 == null || c2 == null)
            return null;
        if (this.hintType == CirSim.HINT_LC) {
            if (!c1.isInductorElm())
                return null;
            if (!c2.isCapacitorElm())
                return null;
            return Locale.LS("res.f = ") + c1.constructor.getUnitText(1 / (2 * CirSim.pi * Math.sqrt(c1.inductance * c2.capacitance)), "Hz");
        }
        if (this.hintType == CirSim.HINT_RC) {
            if (!c1.isResistorElm())
                return null;
            if (!c2.isCapacitorElm())
                return null;
            return "RC = " + c1.constructor.getUnitText(c1.resistance * c2.capacitance, "s");
        }
        if (this.hintType == CirSim.HINT_3DB_C) {
            if (!c1.isResistorElm())
                return null;
            if (!c2.isCapacitorElm())
                return null;
            return Locale.LS("f.3db = ") +
                c1.constructor.getUnitText(1 / (2 * CirSim.pi * c1.resistance * c2.capacitance), "Hz");
        }
        if (this.hintType == CirSim.HINT_3DB_L) {
            if (!c1.isResistorElm())
                return null;
            if (!c2.isInductorElm())
                return null;
            return Locale.LS("f.3db = ") +
                c1.constructor.getUnitText(c1.resistance / (2 * CirSim.pi * c2.inductance), "Hz");
        }
        if (this.hintType == CirSim.HINT_TWINT) {
            if (!c1.isResistorElm())
                return null;
            if (!c2.isCapacitorElm())
                return null;
            return Locale.LS("fc = ") +
                c1.constructor.getUnitText(1 / (2 * CirSim.pi * c1.resistance * c2.capacitance), "Hz");
        }
        return null;
    }

    findAdjustable(elm: any, item: number): any {
        for (let i = 0; i !== this.adjustables.length; i++) {
            const a = this.adjustables[i];
            if (a.elm == elm && a.editItem == item)
                return a;
        }
        return null;
    }

    static console(text: string): void { console.log(text); }

    static debugger(): void { debugger; }

    min(a: number, b: number): number { return (a < b) ? a : b; }
    max(a: number, b: number): number { return (a > b) ? a : b; }

    resetAction(): void { this.ui.resetAction(); }

    static isElectron(): boolean {
        return (window as any).openFile != undefined;
    }

    static getElectronStartCircuitText(): string | null {
        return (window as any).startCircuitText ?? null;
    }

    static getElectronStartCircuitFileName(): string | null {
        return (window as any).startCircuitFileName ?? null;
    }

    allowSave(b: boolean): void { this.ui.allowSave(b); }

    async importCircuitFromText(circuitText: string | null, subcircuitsOnly: boolean): Promise<void> {
        const { RC_SUBCIRCUITS, RC_RETAIN } = this.loader.constructor;
        // model library files don't replace the circuit
        if (circuitText != null && this.loader.constructor.isModelLibrary(circuitText))
            subcircuitsOnly = true;
        const flags = subcircuitsOnly ? (RC_SUBCIRCUITS | RC_RETAIN) : 0;
        if (!subcircuitsOnly)
            this.resetEditingContext();
        if (circuitText != null) {
            await this.loader.readCircuit(circuitText, flags);
            ExportAsLocalFileDialog.setLastFileName(null);
            this.allowSave(false);
            if (!subcircuitsOnly) {
                this.unsavedChanges = false;
                this.savedFlag = true;
            }
        }
    }

    dumpOptions(): string {
        let f = (this.menus.dotsCheckItem.getState()) ? 1 : 0;
        f |= (this.menus.smallGridCheckItem.getState()) ? 2 : 0;
        f |= (this.menus.voltsCheckItem.getState()) ? 0 : 4;
        f |= (this.menus.powerCheckItem.getState()) ? 8 : 0;
        f |= (this.menus.showValuesCheckItem.getState()) ? 0 : 16;
        // 32 = linear scale in afilter
        f |= this.sim.adjustTimeStep ? 64 : 0;
        f |= this.autoDCOnReset ? 128 : 0;
        const dump = "$ " + f + " " +
            this.sim.maxTimeStep + " " + this.getIterCount() + " " +
            this.ui.currentBar.getValue() + " " + CircuitElm.voltageRange + " " +
            this.ui.powerBar.getValue() + " " + this.sim.minTimeStep + "\n";
        return dump;
    }

    // a click pushes an undo item (and so sets unsavedChanges) even if nothing moves,
    // so check whether the circuit itself is different
    isModified(): boolean {
        if (!this.unsavedChanges)
            return false;
        if (this.savedDump == null || this.savedDumpPending)
            return true;
        return this.dumpCircuitForCompare() !== this.savedDump;
    }

    dumpCircuit(): string {
        ModelRegistry.clearAllDumpedFlags();
        return new CircuitXMLSerializer(this).dumpCircuit();
    }

    // for isModified(): leaves out state, scopes, sliders, switch positions and so on
    // (see CircuitXMLSerializer.comparing)
    dumpCircuitForCompare(): string {
        ModelRegistry.clearAllDumpedFlags();
        return new CircuitXMLSerializer(this).dumpCircuit(true);
    }

    setCircuitTitle(s: string | null): void { this.ui.setCircuitTitle(s); }

    clearCircuit(): void { this.loader.clearCircuit(); }
    readCircuit(s: string): Promise<void> { return this.loader.readCircuit(s); }

    pushContext(modelName: string): void {
        const ctx = new CircuitContext();
        ctx.circuitDump = this.dumpCircuit();
        ctx.undoStack = this.undoManager.undoStack;
        ctx.redoStack = this.undoManager.redoStack;
        ctx.transform = this.transform.slice();
        ctx.modelName = modelName;
        this.contextStack.push(ctx);
        this.undoManager.undoStack = [];
        this.undoManager.redoStack = [];
        this.undoManager.enableUndoRedo();
        this.ui.updateContextButtons();
    }

    popContext(): void {
        this.popContextAndGetChangedModels();
    }

    // pop context and return the list of models changed at deeper levels
    popContextAndGetChangedModels(): any[] {
        if (this.contextStack.length === 0)
            return [];
        const ctx = this.contextStack.splice(this.contextStack.length - 1, 1)[0];
        const { RC_NO_CENTER, RC_KEEP_MODELS } = this.loader.constructor;
        // everything in it was loaded when the context was pushed
        this.loader.readCircuitNow(ctx.circuitDump, RC_NO_CENTER | RC_KEEP_MODELS);
        this.transform = ctx.transform;
        this.undoManager.undoStack = ctx.undoStack;
        this.undoManager.redoStack = ctx.redoStack;
        this.undoManager.enableUndoRedo();
        this.ui.updateContextButtons();
        return ctx.changedModels;
    }

    resetEditingContext(): void {
        this.contextStack = [];
        this.ui.updateContextButtons();
    }

    isEditingContext(): boolean {
        return this.contextStack.length > 0;
    }

    getEditingModelName(): string | null {
        if (this.contextStack.length === 0)
            return null;
        return this.contextStack[this.contextStack.length - 1].modelName;
    }

    // delete sliders for an element
    deleteSliders(elm: any): void {
        if (this.adjustables == null)
            return;
        for (let i = this.adjustables.length - 1; i >= 0; i--) {
            const adj = this.adjustables[i];
            if (adj.elm == elm) {
                adj.deleteSlider(this);
                this.adjustables.splice(i, 1);
            }
        }
    }

    snapGrid(x: number): number {
        return (x + this.gridRound) & this.gridMask;
    }

    locateElm(elm: any): number {
        for (let i = 0; i !== this.elmList.length; i++)
            if (elm === this.elmList[i])
                return i;
        return -1;
    }

    setPowerBarEnable(): void { this.ui.setPowerBarEnable(); }

    enableItems(): void { this.ui.enableItems(); }

    setGrid(): void { this.ui.setGrid(); }

    setToolbar(): void { this.ui.setToolbar(); }

    setMouseMode(mode: number): void { this.ui.setMouseMode(mode); }

    setCursorStyle(s: string): void { this.ui.setCursorStyle(s); }

    dialogIsShowing(): boolean { return this.ui.dialogIsShowing(); }

    modalDialogIsShowing(): boolean { return this.ui.modalDialogIsShowing(); }

    updateToolbar(): void { this.ui.updateToolbar(); }

    getLabelTextForClass(cls: string): string { return this.ui.getLabelTextForClass(cls); }

    createNewLoadFile(): void { this.ui.createNewLoadFile(); }

    addWidgetToVerticalPanel(w: any): void { this.ui.addWidgetToVerticalPanel(w); }

    removeWidgetFromVerticalPanel(w: any): void { this.ui.removeWidgetFromVerticalPanel(w); }

    register(origClassName: string, elm: any): void {
        let className = origClassName;
        if (elm == null)
            return;
        // use the class name from getDumpClass if available
        if (elm.getDumpClass) {
            const cs = elm.getDumpClass();
            if (cs && cs.name) {
                className = cs.name;
                const dot = className.lastIndexOf('.');
                if (dot >= 0) className = className.substring(dot + 1);
            }
        }
        const xt: string = elm.getXmlDumpType ? elm.getXmlDumpType() : className;
        this.registerDumpTypes(className, elm.getDumpType(), xt);
    }

    // register a class that isn't loaded yet, from what registerElements.ts recorded about it
    registerLazy(lazy: LazyElementClass): void {
        ElementFactory.registerLazyClass(lazy);
        this.registerDumpTypes(lazy.dumpClass, lazy.dumpType, lazy.xmlDumpType);
    }

    private registerDumpTypes(className: string, t: number, xt: string): void {
        if (CirSim.dumpTypeMap == null) {
            CirSim.dumpTypeMap = new Map<number, string>();
            CirSim.xmlDumpTypeMap = new Map<string, string>();
        }
        if (t > 0) {
            const s = CirSim.dumpTypeMap.get(t);
            if (s != null) {
                if (s !== className)
                    CirSim.console("dump type conflict for " + className + " " + t);
            } else {
                CirSim.dumpTypeMap.set(t, className);
            }
        }

        const s2 = CirSim.xmlDumpTypeMap.get(xt);
        if (s2 != null) {
            if (s2 !== className)
                CirSim.console("xml dump type conflict for " + className + " " + xt);
        } else {
            CirSim.xmlDumpTypeMap.set(xt, className);
        }
    }

    // the element classes a circuit, model or clipboard text might need, to load them with
    // ElementFactory.ensureLoaded() before reading it.  It doesn't have to be exact, just
    // never miss one: the dump type at the start of each line of the text format, every XML
    // tag, and any class name mentioned anywhere (old-format subcircuit models list their
    // elements by class name, escaped into one token).  Also those of any subcircuit model
    // it uses by name, like a built-in one, which isn't saved with the circuit.
    static classesUsedBy(text: string): Set<string> {
        const models = HookRegistry.referencedModelText?.(text);
        return CirSim.classesMentionedIn(models ? text + "\n" + models : text);
    }

    private static classesMentionedIn(text: string): Set<string> {
        const names = new Set<string>();
        const add = (name: string | undefined) => {
            if (name == null)
                return;
            names.add(name);
            // constructElement() only uses an alias when there's no class by that name
            const alias = CirSim.classAliases[name];
            if (alias != null && !ElementFactory.hasClass(name) && ElementFactory.getLazyClass(name) == null)
                names.add(alias);
        };
        for (const m of text.matchAll(/^\s*(\S+)/gm)) {
            const type = m[1];
            add(CirSim.dumpTypeMap.get(/^\d+$/.test(type) ? parseInt(type) : type.charCodeAt(0)));
        }
        for (const m of text.matchAll(/<([A-Za-z_][\w.-]*)/g))
            add(CirSim.xmlDumpTypeMap.get(m[1]));
        for (const name of ElementFactory.lazyClassNames())
            if (text.includes(name))
                add(name);
        for (const name in CirSim.classAliases)
            if (text.includes(name))
                add(name);
        if (/^\s*n\s/m.test(text))
            add("NoiseElm");
        return names;
    }

    // load the element classes a text needs (see classesUsedBy())
    static async loadClassesFor(text: string): Promise<void> {
        await ElementFactory.ensureLoaded(CirSim.classesUsedBy(text));
    }

    // start loading what constructElement(name) needs (the class, or a subcircuit model's
    // elements), so it's ready by the time the user places one
    static preloadClass(name: string): void {
        ElementFactory.ensureLoaded(CirSim.classesForName(name))
            .catch(e => CirSim.console("can't load " + name + ": " + e));
    }

    // whether constructElement(name) has everything it needs loaded
    static isClassLoaded(name: string): boolean {
        return ElementFactory.missing(CirSim.classesForName(name)).length === 0;
    }

    // the classes constructElement(name) needs
    private static classesForName(name: string): string[] {
        if (name.startsWith("SubcircuitElm:"))
            return [...CirSim.classesUsedBy(name.substring(name.indexOf(':') + 1))];
        const alias = CirSim.classAliases[name];
        return alias != null && !ElementFactory.hasClass(name) && ElementFactory.getLazyClass(name) == null
            ? [alias] : [name];
    }

    // names constructElement() accepts that aren't the name of the class it makes, when
    // there's no class by that name
    static readonly classAliases: Record<string, string> = {
        VoltageElm: "DCVoltageElm",
        TransistorElm: "NTransistorElm",
        MosfetElm: "NMosfetElm",
        JfetElm: "NJfetElm",
        DarlingtonElm: "NDarlingtonElm",
        // if you take out RingCounterElm, it will break subcircuits
        // if you take out DecadeElm, it will break the menus and people's saved shortcuts
        DecadeElm: "RingCounterElm",
        // if you take out UserDefinedLogicElm, it will break people's saved shortcuts
        UserDefinedLogicElm: "CustomLogicElm",
    };

    static createCe(tint: number, x1: number, y1: number, x2: number, y2: number, f: number, st: StringTokenizer): any {
        // for old files
        if (tint === 'n'.charCodeAt(0))
            return ElementFactory.create("NoiseElm", x1, y1, x2, y2, f, st);

        const name = CirSim.dumpTypeMap.get(tint);
        if (name == null)
            return null;
        return ElementFactory.create(name, x1, y1, x2, y2, f, st);
    }

    static constructElement(n: string, x1: number, y1?: number): any {
        const elm = ElementFactory.create(n, x1, y1 ?? 0);
        if (elm != null)
            return elm;

        const alias = CirSim.classAliases[n];
        if (alias != null)
            return ElementFactory.create(alias, x1, y1 ?? 0);

        if (n.startsWith("SubcircuitElm:")) {
            const ix = n.indexOf(':') + 1;
            const name = n.substring(ix);
            return HookRegistry.createSubcircuitElm!(x1, y1 ?? 0, name);
        }
        return null;
    }

    updateModels(): void {
        for (const ce of this.elmList)
            ce.updateModels();
    }

    // force all SubcircuitElm with a given model name to re-fetch their model
    refreshModels(modelName: string): void {
        for (const ce of this.elmList) {
            if (ce.isSubcircuitElm && ce.isSubcircuitElm()) {
                if (ce.modelName === modelName) {
                    ce.model = null;
                    ce.updateModels();
                }
            }
        }
        this.needAnalyze();
    }

    isSelection(): boolean { return this.ui.isSelection(); }

    isMobile(el: HTMLElement): boolean {
        if (!el) return false;
        const style = getComputedStyle(el);
        return style.display !== 'none';
    }

    decompress(dump: string): string {
        return (window as any).LZString.decompressFromEncodedURIComponent(dump);
    }

    // instance wrappers for Java compatibility
    constructElement(name: string, x: number, y: number): any { return CirSim.constructElement(name, x, y); }
    console(s: string): void { CirSim.console(s); }

    getrand(x: number): number {
        let q = this.random.nextInt();
        if (q < 0) q = -q;
        return q % x;
    }
}

// Simple URL query parameter helper (replaces GWT QueryParameters)
class QueryParameters {
    private params: URLSearchParams;
    constructor() { this.params = new URLSearchParams(window.location.search); }
    getValue(key: string): string | null { return this.params.get(key); }
    getBooleanValue(key: string, def: boolean): boolean {
        const v = this.params.get(key);
        if (v == null) return def;
        return v !== "false" && v !== "0";
    }
}

export class CircuitContext {
    circuitDump: string = "";
    undoStack: any[] = [];
    redoStack: any[] = [];
    transform: number[] = [];
    modelName: string = "";
    changedModels: any[] = [];
}
