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

import { loadModelLibrary } from "./ModelTypes";
import { ModelRegistry } from "./ModelRegistry";
import { CirSim } from "./CirSim";
import { ElementFactory } from "./ElementFactory";
import { SimulationManager } from "./SimulationManager";
import { ScopeManager } from "./ScopeManager";
import { Menus } from "./Menus";
import { CircuitElm } from "./CircuitElm";
import { StringTokenizer } from "./StringTokenizer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { WireRouter } from "./WireRouter";
import { Locale } from "./Locale";
import { ExportAsLocalFileDialog } from "./ExportAsLocalFileDialog";
import { Scope } from "./Scope";
import { DiodeModel } from "./DiodeModel";
import { TransistorModel } from "./TransistorModel";
import { CustomLogicModel } from "./CustomLogicModel";
import { SubcircuitModel } from "./SubcircuitModel";
import { parseIntStrict, parseFloatStrict } from "./NumberParse";

/**
 * Handles all circuit loading, parsing, clearing, setup-file fetching,
 * and low-level import logic.
 *
 * CirSim should only call high-level methods on this class.
 */
export class CircuitLoader {

    private readonly app: CirSim;     // was CirSim – the main app/UI object
    private readonly sim: SimulationManager;      // the simulation engine
    private readonly scopes: ScopeManager;        // to clear/add scopes
    private readonly menus: Menus;                // to toggle check items (dots, volts, etc.)

    // Flags (copied from CirSim for clarity – you can keep them here or reference app's constants)
    static readonly RC_RETAIN       = 1;
    static readonly RC_NO_CENTER    = 2;
    static readonly RC_SUBCIRCUITS  = 4;
    static readonly RC_KEEP_TITLE   = 8;
    // restoring an earlier state of the same circuit (undo/redo, leaving a subcircuit editor),
    // so keep its local models, including ones no element uses yet
    static readonly RC_KEEP_MODELS  = 16;

    constructor(app: CirSim, sim: SimulationManager,
                scopes: ScopeManager, menus: Menus) {
        this.app   = app;
        this.sim   = sim;
        this.scopes = scopes;
        this.menus = menus;
    }

    clearCircuit(): void {
	WireRouter.lastRouter = null;
        this.app.mouse.clearMouseElm();
        // the element being edited (maybe an inner element of a subcircuit instance) is going away
        CirSim.editDialog?.closeDialog();
        for (const ce of this.app.elmList) {
            ce.delete();
        }
        this.sim.resetTime();
	this.sim.solverType = SimulationManager.SOLVER_AUTO;
        this.app.elmList.length = 0;
        this.app.hintType = -1;
        this.sim.maxTimeStep = 5e-6;
        this.sim.minTimeStep = 50e-12;
        this.menus.dotsCheckItem.setState(false);
        this.menus.smallGridCheckItem.setState(false);
        this.menus.powerCheckItem.setState(false);
        this.menus.voltsCheckItem.setState(true);
        this.menus.showValuesCheckItem.setState(true);
        this.app.autoDCOnReset = false;
        this.app.setGrid();
        this.app.ui.speedBar.setValue(117);
        this.app.ui.currentBar.setValue(50);
        this.app.ui.powerBar.setValue(50);
        CircuitElm.voltageRange = 5;
        this.scopes.clearScopes();
        this.sim.lastIterTime = 0;
        if (this.app.ui.subcircuitStack.length > 0) {
            this.app.ui.subcircuitStack.length = 0;
            this.app.ui.elmList = this.app.elmList;
            this.app.ui.updateSubcircuitPath();
        }
    }

    // model library files (saved from the Model Manager) are XML circuit files containing
    // only models, marked with lib="1" (sublib="1" in older files, which held only subcircuits)
    static isModelLibrary(text: string): boolean {
        return /^<cir\b[^>]*\b(sub)?lib="1"/.test(text);
    }

    // load models from a library file, making them global.  Leaves the current circuit alone.
    readModelLibrary(text: string): void {
        const doc = new DOMParser().parseFromString(text, "text/xml");
        const xml = new CircuitXMLDeserializer(this.app);
        const models = loadModelLibrary(xml, doc.documentElement);
        // make any existing elements and subcircuit instances pick up the new definitions
        if (models.length > 0)
            this.app.updateModels();
        for (const tm of models)
            if (tm.type.tag === "ccm")
                this.app.refreshModels(tm.model.name);
        if (models.length === 0)
            this.app.ui.showToast(Locale.LS("No models found in file"));
        else
            this.app.ui.showToast(Locale.LS("Loaded models: ") + models.map(tm => tm.model.name).join(", "));
    }

    // reads happen in the order they were asked for, even when an earlier one is still
    // waiting for its classes
    private pendingRead: Promise<void> | null = null;

    // read a circuit (or a model library, or a clipboard being pasted), once the element
    // classes it uses are loaded.  If they already are, it's read before this returns.
    async readCircuit(text: string, flags: number = 0): Promise<void> {
        // leading whitespace would keep an XML circuit from being recognized as one
        text = text.trimStart();
        const missing = ElementFactory.missing(CirSim.classesUsedBy(text));
        if (missing.length === 0 && this.pendingRead == null) {
            this.readCircuitNow(text, flags);
            return;
        }
        const loading = ElementFactory.ensureLoaded(missing);
        const prev = this.pendingRead;
        const read = (async () => {
            await prev?.catch(() => {});
            try {
                await loading;
            } catch (e) {
                // read what we can; the elements that couldn't be loaded are reported and left out
                CirSim.console("can't load element classes: " + e);
            }
            this.readCircuitNow(text, flags);
        })();
        this.pendingRead = read;
        try {
            await read;
        } finally {
            if (this.pendingRead === read)
                this.pendingRead = null;
        }
    }

    // read a circuit whose element classes are all loaded: one that came from this session,
    // like an undo state
    readCircuitNow(text: string, flags: number = 0): void {
        text = text.trimStart();
        // a post selection (Select/Drag Posts mode) refers to the old elements
        this.app.mouse?.clearPostSelection();
        if (CircuitLoader.isModelLibrary(text)) {
            this.readModelLibrary(text);
            return;
        }
        // a different circuit, so drop the previous one's local models (but not when loading a
        // subcircuit's contents to edit it)
        if ((flags & (CircuitLoader.RC_RETAIN | CircuitLoader.RC_KEEP_MODELS)) === 0 &&
                this.app.contextStack.length === 0)
            ModelRegistry.clearAllLocal();
        // Whatever's about to load didn't come through readSetupFile/
        // readSetupExtraFile (they set these themselves right after this
        // returns), so it's not exportable as a Start Circuit reference.
        this.app.currentCircuitFile = null;
        this.app.currentCircuitTitle = null;
        this.app.currentCircuitExtraKey = null;
        if (text.startsWith("<")) {
	    if ((flags & CircuitLoader.RC_RETAIN) == 0)
		this.clearCircuit();
            const xml = new CircuitXMLDeserializer(this.app);
            xml.readCircuit(text, flags);
            return;
        }
        this.readCircuitText(text, flags);
        if ((flags & CircuitLoader.RC_KEEP_TITLE) == 0) {
            this.app.setCircuitTitle(null);
        }
    }

    async loadCircuitFromUrl(url: string, title: string | null): Promise<void> {
        try {
            const response = await fetch(url);
            if (response.ok) {
                const text = await response.text();
                await this.readCircuit(text, CircuitLoader.RC_KEEP_TITLE);
                this.app.allowSave(false);
                this.app.unsavedChanges = false;
                this.app.savedFlag = true;
            } else {
                window.alert(Locale.LS("Can't load circuit!"));
                console.log("Bad file server response:" + response.statusText);
            }
        } catch (e) {
            window.alert(Locale.LS("Can't load circuit!"));
            console.log("File Error Response", e);
        }

        if (title != null) {
            this.app.setCircuitTitle(title);
        }
        this.app.unsavedChanges = false;
    }

    private readCircuitText(text: string, flags: number): void {
        if ((flags & CircuitLoader.RC_RETAIN) == 0) {
            this.clearCircuit();
        }
        const subs = (flags & CircuitLoader.RC_SUBCIRCUITS) != 0;

        const lines = text.split(/\r?\n|\r/);
        for (const line of lines) {
            if (line.length === 0) continue;
            const st = new StringTokenizer(line, " +\t\n\r\f");
            while (st.hasMoreTokens()) {
                const type = st.nextToken();
                let tint = type.charCodeAt(0);
                try {
                    if (subs && tint !== '.'.charCodeAt(0)) continue;

                    if (tint === 'o'.charCodeAt(0)) {
                        const sc = new Scope(this.app, this.sim);
                        sc.undump(st);
                        this.scopes.addScope(sc);
                        break;
                    }
                    if (tint === 'h'.charCodeAt(0)) {
                        this.readHint(st);
                        break;
                    }
                    if (tint === '$'.charCodeAt(0)) {
                        this.readOptions(st, flags);
                        break;
                    }
                    if (tint === '!'.charCodeAt(0)) {
                        CustomLogicModel.undumpModel(st);
                        break;
                    }
                    if (tint === '%'.charCodeAt(0) || tint === '?'.charCodeAt(0) || tint === 'B'.charCodeAt(0)) {
                        // ignore afilter-specific stuff
                        break;
                    }

                    if (tint >= '0'.charCodeAt(0) && tint <= '9'.charCodeAt(0))
                        tint = parseIntStrict(type);

                    if (tint === 34) {
                        DiodeModel.undumpModel(st);
                        break;
                    }
                    if (tint === 32) {
                        TransistorModel.undumpModel(st);
                        break;
                    }
                    if (tint === 38) {
                        const adj = new (window as any).Adjustable(st, this.app);
                        if (adj.elm != null)
                            this.app.adjustables.push(adj);
                        break;
                    }
                    if (tint === '.'.charCodeAt(0)) {
                        SubcircuitModel.undumpModel(st);
                        break;
                    }

                    const x1 = parseIntStrict(st.nextToken());
                    const y1 = parseIntStrict(st.nextToken());
                    const x2 = parseIntStrict(st.nextToken());
                    const y2 = parseIntStrict(st.nextToken());
                    const f  = parseIntStrict(st.nextToken());

                    const newce = CirSim.createCe(tint, x1, y1, x2, y2, f, st);
                    if (newce == null) {
                        CirSim.console("unrecognized dump type: " + type);
                        break;
                    }
                    // make sure it has a node for each post with the settings just loaded
                    // (nodes are only assigned when the circuit is stamped, which doesn't
                    // happen while the simulation is stopped)
                    newce.allocNodes();
                    newce.setPoints();
                    this.app.elmList.push(newce);
                } catch (ee) {
                    CirSim.console("exception while undumping " + ee);
		    debugger;
                    this.app.consoleExceptionOccurred = true;
                    break;
                }
                break;
            }
        }

	this.finishReadCircuit(flags);
    }

    finishReadCircuit(flags: number): void {
        this.app.setPowerBarEnable();
        this.app.enableItems();

        if ((flags & CircuitLoader.RC_RETAIN) == 0) {
            for (let i = 0; i < this.app.adjustables.length; i++) {
                if (!this.app.adjustables[i].createSlider(this.app))
                    this.app.adjustables.splice(i--, 1);
            }
        }

        this.app.needAnalyze();
        if ((flags & CircuitLoader.RC_NO_CENTER) == 0)
            this.app.centerCircuit();

        if ((flags & CircuitLoader.RC_SUBCIRCUITS) != 0)
            this.app.updateModels();

        // AudioInputElm.clearCache();
        // DataInputElm.clearCache();
    }

    private readHint(st: StringTokenizer): void {
        this.app.hintType  = parseIntStrict(st.nextToken());
        this.app.hintItem1 = parseIntStrict(st.nextToken());
        this.app.hintItem2 = parseIntStrict(st.nextToken());
    }

    private readOptions(st: StringTokenizer, importFlags: number): void {
        const flags = parseIntStrict(st.nextToken());
        if ((importFlags & CircuitLoader.RC_RETAIN) != 0) {
            if ((flags & 2) != 0)
                this.menus.smallGridCheckItem.setState(true);
            return;
        }

        this.readCircuitFlags(flags);
        this.sim.maxTimeStep = this.sim.timeStep = parseFloatStrict(st.nextToken());
        const sp = parseFloatStrict(st.nextToken());
        const sp2 = Math.trunc(Math.log(10 * sp) * 24 + 61.5);
        this.app.ui.speedBar.setValue(sp2);
        this.app.ui.currentBar.setValue(parseIntStrict(st.nextToken()));
        CircuitElm.voltageRange = parseFloatStrict(st.nextToken());
        try {
            this.app.ui.powerBar.setValue(parseIntStrict(st.nextToken()));
            this.sim.minTimeStep = parseFloatStrict(st.nextToken());
        } catch (ignored) {}
        this.app.setGrid();
    }

    readCircuitFlags(flags: number): void {
        this.menus.dotsCheckItem.setState((flags & 1) != 0);
        this.menus.smallGridCheckItem.setState((flags & 2) != 0);
        this.menus.voltsCheckItem.setState((flags & 4) == 0);
        this.menus.powerCheckItem.setState((flags & 8) == 8);
        this.menus.showValuesCheckItem.setState((flags & 16) == 0);
        this.sim.adjustTimeStep = (flags & 64) != 0;
        this.app.autoDCOnReset = (flags & 128) != 0;
    }

    // fallbackUrls, if given, are tried in order if url can't be loaded (e.g.
    // circuits/ falling back to applied/, then to each extra menu's directory)
    async loadFileFromURL(url: string, fallbackUrls?: string[]): Promise<void> {
	const tryNext = (): Promise<void> | undefined => {
	    if (!fallbackUrls || fallbackUrls.length === 0) return undefined;
	    return this.loadFileFromURL(fallbackUrls[0], fallbackUrls.slice(1));
	};
	try {
	    const response = await fetch(url);
	    if (!response.ok) {
		const next = tryNext();
		if (next) return next;
	    }
	    if (response.ok) {
		const text = await response.text();
		await this.readCircuit(text, CircuitLoader.RC_KEEP_TITLE);
		// offer the same name in Save As
		const name = url.replace(/[?#].*$/, "").replace(/^.*\//, "");
		ExportAsLocalFileDialog.setLastFileName(name === "" || name === "blank.txt" ? null : name);
		this.app.allowSave(false);
		this.app.unsavedChanges = false;
		this.app.savedFlag = true;
	    } else {
		window.alert(Locale.LS("Can't load circuit!"));
		console.log("Bad file server response:" + response.statusText);
	    }
	} catch (e) {
	    const next = tryNext();
	    if (next) return next;
	    // (e.g. a network error, or another site that doesn't allow CORS)
	    window.alert(Locale.LS("Can't load circuit!"));
	    console.log("failed file reading", e);
	}
    }

}
