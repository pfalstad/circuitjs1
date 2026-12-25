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
import { CircuitLoader } from "./CircuitLoader";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { ModelRegistry } from "./ModelRegistry";

class UndoItem {
    dump: string;
    // the circuit without what the simulation changes by itself, to compare with
    key: string;
    // the change between this state and the next one replaced the whole circuit
    largeChange = false;
    // the zoom and pan, which undo used to restore (see loadUndoItem())
    // scale: number;
    // transform4: number;
    // transform5: number;

    constructor(sim: CirSim, dump: string) {
        this.dump = dump;
        this.key = UndoItem.makeKey(sim, dump);
        // this.scale = sim.transform[0];
        // this.transform4 = sim.transform[4];
        // this.transform5 = sim.transform[5];
    }

    // Like the dump, but with only the state the user can edit, and without the scopes' auto
    // scale.  Unlike the dump used to check for unsaved changes, it has switch and slider
    // positions and the scopes, since undo restores those.
    private static makeKey(sim: CirSim, dump: string): string {
        ModelRegistry.clearAllDumpedFlags();
        const doc = document.implementation.createDocument(null, "cir", null);
        const root = doc.documentElement;
        for (const ce of sim.elmList) {
            const elem = doc.createElement(ce.getXmlDumpType());
            ce.dumpXml(doc, elem);
            ce.dumpUserState(doc, elem);
            root.appendChild(elem);
        }
        const elmCount = root.children.length;
        const sm = sim.scopeManager;
        for (let i = 0; i !== sm.scopeCount; i++)
            sm.scopes[i].dumpXml(doc, root);
        // auto scale changes by itself (a manual scale is in ms)
        for (let i = elmCount; i < root.children.length; i++)
            for (const plot of Array.from(root.children[i].children))
                if (!plot.hasAttribute("ms"))
                    plot.removeAttribute("sc");
        for (const adj of sim.adjustables)
            adj.dumpXml(doc, root, sim);
        // the circuit's own settings are in the dump's root tag
        const settings = UndoManager.withoutSliders(dump.substring(0, dump.indexOf(">") + 1));
        return [settings, sim.hintType, sim.hintItem1, sim.hintItem2, CircuitXMLSerializer.prettyPrint(doc)].join("\n");
    }
}

export class UndoManager {
    sim: CirSim;
    undoStack: UndoItem[];
    redoStack: UndoItem[];

    constructor(sim: CirSim) {
        this.sim = sim;
        this.undoStack = [];
        this.redoStack = [];
    }

    // the dump without the sidebar slider settings (simulation speed, current speed, power
    // brightness), which are saved in the root element
    static withoutSliders(dump: string): string {
        const end = dump.indexOf('>');
        if (end < 0)
            return dump;
        return dump.substring(0, end).replace(/ (ic|cb|pb)="[^"]*"/g, "") + dump.substring(end);
    }

    // save the current state before (or after) a change.  largeChange = the change is about to
    // replace the whole circuit, so undoing or redoing it should center the circuit
    pushUndo(largeChange: boolean = false): void {
        this.redoStack.length = 0;
        const s = this.sim.dumpCircuit();
        // (moving a sidebar slider isn't an undoable change, and shouldn't mark the circuit changed)
        const top = this.undoStack[this.undoStack.length - 1];
        if (top != null && UndoManager.withoutSliders(s) === UndoManager.withoutSliders(top.dump)) {
            // (it's the next change that counts)
            top.largeChange = largeChange;
            return;
        }
        const item = new UndoItem(this.sim, s);
        item.largeChange = largeChange;
        this.undoStack.push(item);
        this.enableUndoRedo();
        this.sim.savedFlag = false;
        this.sim.unsavedChanges = true;
    }

    doUndo(): void {
        this.undoOrRedo(this.undoStack, this.redoStack);
    }

    doRedo(): void {
        this.undoOrRedo(this.redoStack, this.undoStack);
    }

    // load the top state of the from stack, pushing the current state onto the other stack
    private undoOrRedo(from: UndoItem[], to: UndoItem[]): void {
        const cur = new UndoItem(this.sim, this.sim.dumpCircuit());
        // skip states that are the same as the current one except for simulation state like
        // capacitor voltages (edits push the state after the change too, and it's different by
        // now if the simulation is running), so undo doesn't appear to do nothing
        while (from.length > 0 && from[from.length - 1].key === cur.key)
            from.pop();
        if (from.length > 0) {
            const item = from.pop()!;
            // it's the same change in the other direction
            cur.largeChange = item.largeChange;
            to.push(cur);
            this.loadUndoItem(item);
        }
        this.enableUndoRedo();
    }

    // (this leaves the zoom and pan alone, since changing them isn't an undoable change, unless
    // the whole circuit was replaced; then it centers the circuit, like loading it does)
    loadUndoItem(ui: UndoItem): void {
        // everything in an undo state was loaded when it was saved
        ModelRegistry.loadingUndoState = true;
        try {
            this.sim.loader.readCircuitNow(ui.dump, CircuitLoader.RC_KEEP_MODELS |
                (ui.largeChange ? 0 : CircuitLoader.RC_NO_CENTER));
        } finally {
            ModelRegistry.loadingUndoState = false;
        }
        // this.sim.transform[0] = this.sim.transform[3] = ui.scale;
        // this.sim.transform[4] = ui.transform4;
        // this.sim.transform[5] = ui.transform5;
    }

    async doRecover(): Promise<void> {
        this.pushUndo(true);
        await this.sim.loader.readCircuit(this.sim.recovery!);
        this.sim.allowSave(false);
        this.sim.menus.recoverItem.setEnabled(false);
        this.sim.unsavedChanges = false;
    }

    enableUndoRedo(): void {
        this.sim.menus.redoItem.setEnabled(this.redoStack.length > 0);
        this.sim.menus.undoItem.setEnabled(this.undoStack.length > 0);
    }

    writeRecoveryToStorage(): void {
        CirSim.console("write recovery");
        const stor = window.localStorage;
        if (stor == null)
            return;
        // while a subcircuit is being edited in place, the circuit on screen is just its
        // contents; keep the whole circuit (as it was when editing started) instead
        const ctx = this.sim.contextStack;
        const s = ctx.length > 0 ? ctx[0].circuitDump : this.sim.dumpCircuit();
        stor.setItem("circuitRecovery", s);
    }

    readRecovery(): void {
        const stor = window.localStorage;
        if (stor == null)
            return;
        this.sim.recovery = stor.getItem("circuitRecovery");
    }
}
