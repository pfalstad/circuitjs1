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

import { Scope } from "./Scope";
import type { ScopeElm } from "./ScopeElm";
import { ScopePopupMenu } from "./ScopePopupMenu";
import { CircuitElm } from "./CircuitElm";
import { CirSim } from "./CirSim";
import { Graphics } from "./Graphics";
import { Rectangle } from "./Rectangle";
import { Locale } from "./Locale";
import { Menu } from "./Menus";

export class ScopeManager {

    sim: CirSim;

    scopes: Scope[];
    scopeCount: number;
    scopeColCount: number[];
    scopeSelected: number = -1;
    scopeMenuSelected: number = -1;
    menuScope: number = -1;
    menuPlot: number = -1;
    scopeHeightFraction: number = 0.2;
    oldScopeCount: number = -1;
    scopePopupMenu: ScopePopupMenu | null = null;

    // submenu of "Add to Existing Scope" listing each scope
    selectScopeMenuBar: Menu | null = null;

    constructor(sim?: CirSim) {
        this.sim = sim as CirSim;
        this.scopes = new Array(20);
        this.scopeColCount = new Array(20).fill(0);
        this.scopeCount = 0;
        this.init();
    }

    init(): void {
        this.selectScopeMenuBar = new Menu(this.sim);
        // when mousing out of the scope menu, deselect any scope
        this.selectScopeMenuBar.ul.addEventListener('mouseleave', () => { this.scopeMenuSelected = -1; });
        this.scopePopupMenu = new ScopePopupMenu(this.sim);
    }

    composeSelectScopeMenu(sb: Menu): void {
        sb.clearItems();
        const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const add = (s: string, label: string, n: number) => {
            if (label !== "")
                s += " (" + esc(label) + ")";
            const li = sb.addCommand(s, "elm", "addToScope" + n);
            // when mousing over scope menu item, select associated scope
            li.addEventListener('mouseenter', () => { this.scopeMenuSelected = n; });
        };
        for (let i = 0; i < this.scopeCount; i++)
            add(Locale.LS("Scope") + " " + (i + 1), this.scopes[i].getScopeLabelOrText(), i);
        const c = this.countScopeElms();
        for (let j = 0; j < c; j++)
            add(Locale.LS("Undocked Scope") + " " + (j + 1), this.getNthScopeElm(j)!.elmScope.getScopeLabelOrText(), this.scopeCount + j);
    }

    scopeMenuIsSelected(s: Scope): boolean {
        if (this.scopeMenuSelected < 0)
            return false;
        if (this.scopeMenuSelected < this.scopeCount)
            return this.scopes[this.scopeMenuSelected] === s;
        return this.getNthScopeElm(this.scopeMenuSelected - this.scopeCount)?.elmScope === s;
    }

    /** Ticks across the widest scope showing a sampled (non-digital) plot, or 0 if none does.
     * On the digital path, DAC transitions within this window are replayed into the scopes
     * (digital/AnalogOutputs.ts). */
    analogWindowTicks(): number {
        let ticks = 0;
        const consider = (s: Scope | null | undefined) => {
            if (!s) return;
            const sampled = s.plots.some(p => p.elm !== null && p.digitalChip === null) ||
                (s.plot2d.enabled && !s.plot2d.digitalRaster);
            if (sampled) ticks = Math.max(ticks, s.speed * s.scopePointCount);
        };
        for (let i = 0; i !== this.scopeCount; i++) consider(this.scopes[i]);
        for (const se of this.sim.scopeElmArr ?? []) consider(se.elmScope);
        return ticks;
    }

    timeStep(): void {
        let i;
        for (i = 0; i !== this.scopeCount; i++)
            this.scopes[i].timeStep();
        const scopeElmArr = this.sim.scopeElmArr;
        if (scopeElmArr !== null) {
            for (i = 0; i !== scopeElmArr.length; i++)
                scopeElmArr[i].stepScope();
        }
    }

    setupScopes(): void {
        let i;

        // check scopes to make sure the elements still exist, and remove
        // unused scopes/columns
        let pos = -1;
        for (i = 0; i < this.scopeCount; i++) {
            if (!this.scopes[i]) {
                this.scopeCount = i;
                break;
            }
            if (this.scopes[i].needToRemove()) {
                let j;
                for (j = i; j < this.scopeCount; j++)
                    this.scopes[j] = this.scopes[j + 1];
                this.scopeCount--;
                i--;
                continue;
            }
            if (this.scopes[i].position > pos + 1)
                this.scopes[i].position = pos + 1;
            pos = this.scopes[i].position;
        }
        while (this.scopeCount > 0 && this.scopes[this.scopeCount - 1]?.getElm() === null)
            this.scopeCount--;
        const ui = this.sim.ui;
        const h = ui.canvasHeight - this.sim.circuitArea.height;
        pos = 0;
        for (i = 0; i !== this.scopeCount; i++)
            this.scopeColCount[i] = 0;
        for (i = 0; i !== this.scopeCount; i++) {
            pos = ScopeManager.max(this.scopes[i].position, pos);
            this.scopeColCount[this.scopes[i].position]++;
        }
        const colct = pos + 1;
        let iw = ui.scopeInfoWidth();
        if (colct <= 2)
            iw = Math.trunc(iw * 3 / 2);
        let w = Math.trunc((ui.canvasWidth - iw) / colct);
        const marg = 10;
        if (w < marg * 2)
            w = marg * 2;
        pos = -1;
        let colh = 0;
        let row = 0;
        let speed = 0;
        for (i = 0; i !== this.scopeCount; i++) {
            const s = this.scopes[i];
            if (s.position > pos) {
                pos = s.position;
                colh = Math.trunc(h / this.scopeColCount[pos]);
                row = 0;
                speed = s.speed;
            }
            if (s.speed !== speed) {
                s.speed = speed;
                s.resetGraph();
            }
            const r = new Rectangle(pos * w, ui.canvasHeight - h + colh * row, w - marg, colh);
            row++;
            if (!r.equals(s.rect))
                s.setRect(r);
        }
        if (this.oldScopeCount !== this.scopeCount) {
            ui.setCircuitArea();
            this.oldScopeCount = this.scopeCount;
        }
    }

    // we need to calculate wire currents for every iteration if someone is viewing a wire in the
    // scope.  Otherwise we can do it only once per frame.
    canDelayWireProcessing(): boolean {
        let i;
        for (i = 0; i !== this.scopeCount; i++)
            if (this.scopes[i].viewingWire())
                return false;
        for (const ce of this.sim.elmList)
            if ((ce as CircuitElm).isScopeElm() && (ce as any).elmScope !== null && (ce as any).elmScope.viewingWire())
                return false;
        return true;
    }

    countScopeElms(): number {
        let c = 0;
        for (let i = 0; i !== this.sim.elmList.length; i++) {
            if ((this.sim.elmList[i] as CircuitElm).isScopeElm())
                c++;
        }
        return c;
    }

    getNthScopeElm(n: number): ScopeElm | null {
        for (let i = 0; i !== this.sim.elmList.length; i++) {
            if ((this.sim.elmList[i] as CircuitElm).isScopeElm()) {
                n--;
                if (n < 0)
                    return this.sim.elmList[i] as ScopeElm;
            }
        }
        return null;
    }

    canStackScope(s: number): boolean {
        if (this.scopeCount < 2)
            return false;
        if (s === 0)
            s = 1;
        if (this.scopes[s].position === this.scopes[s - 1].position)
            return false;
        return true;
    }

    canCombineScope(s: number): boolean {
        return this.scopeCount >= 2;
    }

    canUnstackScope(s: number): boolean {
        if (this.scopeCount < 2)
            return false;
        if (s === 0)
            s = 1;
        if (this.scopes[s].position !== this.scopes[s - 1].position) {
            if (s + 1 < this.scopeCount && this.scopes[s + 1].position === this.scopes[s].position) // Allow you to unstack by selecting the top scope in the stack
                return true;
            else
                return false;
        }
        return true;
    }

    stackScope(s: number): void {
        if (!this.canStackScope(s))
            return;
        if (s === 0) {
            s = 1;
        }
        this.scopes[s].position = this.scopes[s - 1].position;
        for (s++; s < this.scopeCount; s++)
            this.scopes[s].position--;
    }

    unstackScope(s: number): void {
        if (!this.canUnstackScope(s))
            return;
        if (s === 0) {
            s = 1;
        }
        if (this.scopes[s].position !== this.scopes[s - 1].position) // Allow you to unstack by selecting the top scope in the stack
            s++;
        for (; s < this.scopeCount; s++)
            this.scopes[s].position++;
    }

    combineScope(s: number): void {
        if (!this.canCombineScope(s))
            return;
        if (s === 0) {
            s = 1;
        }
        this.scopes[s - 1].combine(this.scopes[s]);
        this.scopes[s].setElm(null);
    }

    stackAll(): void {
        let i;
        for (i = 0; i !== this.scopeCount; i++) {
            this.scopes[i].position = 0;
            this.scopes[i].showMax = this.scopes[i].showMin = false;
        }
    }

    unstackAll(): void {
        let i;
        for (i = 0; i !== this.scopeCount; i++) {
            this.scopes[i].position = i;
            this.scopes[i].showMax = true;
        }
    }

    combineAll(): void {
        let i;
        for (i = this.scopeCount - 2; i >= 0; i--) {
            this.scopes[i].combine(this.scopes[i + 1]);
            this.scopes[i + 1].setElm(null);
        }
    }

    separateAll(): void {
        let i;
        const newscopes: Scope[] = new Array(20);
        let ct = 0;
        for (i = 0; i < this.scopeCount; i++)
            ct = this.scopes[i].separate(newscopes, ct);
        this.scopes = newscopes;
        this.scopeCount = ct;
    }

    deleteUnusedScopeElms(): void {
        // Remove any scopeElms for elements that no longer exist
        for (let i = this.sim.elmList.length - 1; i >= 0; i--) {
            const ce = this.sim.elmList[i] as CircuitElm;
            if (ce.isScopeElm() && (ce as any).elmScope !== null && (ce as any).elmScope.needToRemove()) {
                ce.delete();
                this.sim.elmList.splice(i, 1);

                // need to rebuild scopeElmArr
                this.sim.needAnalyze();
            }
        }
    }

    addScope(sc: Scope): void {
        if (sc.position < 0)
            sc.position = this.scopeCount;
        this.scopes[this.scopeCount++] = sc;
    }

    isFull(): boolean { return this.scopeCount >= this.scopes.length; }

    // rearrange the docked scopes; each column is listed top to bottom
    setColumns(cols: Scope[][]): void {
        let n = 0, pos = 0;
        for (const col of cols) {
            if (col.length === 0)
                continue;
            for (const s of col) {
                s.position = pos;
                this.scopes[n++] = s;
            }
            pos++;
        }
        this.scopeCount = n;
        this.scopeSelected = -1;
    }

    // remove an undocked scope's element, but not the scope itself, which is going somewhere else
    removeScopeElm(elm: ScopeElm): void {
        elm.clearElmScope();
        const i = this.sim.elmList.indexOf(elm);
        if (i >= 0) {
            elm.delete();
            this.sim.elmList.splice(i, 1);
        }
        // (this is rebuilt when the circuit is analyzed, but the mouse could be pressed before that)
        if (this.sim.scopeElmArr != null)
            this.sim.scopeElmArr = this.sim.scopeElmArr.filter(e => e !== elm);
    }

    clearScopes(): void {
        this.scopeCount = 0;
    }

    resetGraphs(): void {
        for (let i = 0; i !== this.scopeCount; i++)
            this.scopes[i].resetGraphFull(true);
    }

    static max(a: number, b: number): number { return (a > b) ? a : b; }
}
