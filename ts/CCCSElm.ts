/*
    Copyright (C) Paul Falstad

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

import { ChipElm, Pin } from "./ChipElm";
import { CircuitElm } from "./CircuitElm";
import { CircuitNode } from "./CircuitNode";
import { StringTokenizer } from "./StringTokenizer";
import { VoltageSource } from "./VoltageSource";
import { VoltageElm } from "./VoltageElm";
import { EditInfo } from "./EditInfo";
import { VCCSElm } from "./VCCSElm";
import { SimulationManager } from "./SimulationManager";

export class CCCSElm extends VCCSElm {
    static readonly FLAG_SPICE = 2;

    voltageSources: VoltageElm[] = [];
    declare inputPairCount: number;
    declare lastCurrents: number[];

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xa: number, ya: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined) {
            super(xa, ya);
            this.exprString = "2*a";
            this.parseExpr();
        } else {
            super(xa, ya, xb, yb!, f!, st!);
            this.setupPins();
        }
    }

    setupPins(): void {
        if (!this.inputCount)
	    this.inputCount = 0;
        this.sizeX = 2;
        this.sizeY = this.inputCount > 2 ? this.inputCount : 2;
        this.inputPairCount = Math.floor(this.inputCount / 2);
        this.pins = new Array(this.inputCount + 2);
        for (let i = 0; i !== this.inputPairCount; i++) {
            this.pins[i * 2]     = new Pin(this, i * 2,     ChipElm.SIDE_W, String.fromCharCode(65 + i) + "+");
            this.pins[i * 2 + 1] = new Pin(this, i * 2 + 1, ChipElm.SIDE_W, String.fromCharCode(65 + i) + "-");
            this.pins[i * 2 + 1].output = true;
        }
        const i = this.inputPairCount;
        this.pins[i * 2]     = new Pin(this, 0, ChipElm.SIDE_E, "O+");
        this.pins[i * 2].output = true;
        this.pins[i * 2 + 1] = new Pin(this, 1, ChipElm.SIDE_E, "O-");
        this.lastCurrents = new Array(this.inputPairCount + 1).fill(0);
        this.allocExprArrays();
        this.allocNodes();
    }

    // our pin inputs are currents, handled by their own loop below, so the generic
    // expression-input machinery only covers the v()/i() references
    protected getPinExprInputCount(): number { return 0; }

    getChipName(): string { return "CCCS"; }

    stamp(): void {
        const sim = SimulationManager.theSim;
        if (this.isSpiceStyle()) {
            for (let i = 0; i !== this.inputCount; i += 2)
                this.pins[i + 1].voltSource = this.voltageSources[i / 2].getVoltageSource();
        } else {
            // 0V voltage source for each input pair to measure current
            for (let i = 0; i !== this.inputCount; i += 2) {
                const vn1 = this.pins[i + 1].voltSource!;
                sim.stampVoltageSource(this.nodes[i], this.nodes[i + 1], vn1, 0);
            }
        }
        this.linear = this.getLinear();
        if (this.linear !== null) {
            const op = this.nodes[this.inputCount], om = this.nodes[this.inputCount + 1];
            if (this.broken) {
                sim.stampResistor(op, om, 1e8);
                return;
            }
            for (let i = 0; i !== this.inputPairCount; i++)
                if (this.linear[i] !== 0)
                    sim.stampCCCS(om, op, this.pins[i * 2 + 1].voltSource!, this.linear[i]);
            sim.stampCurrentSource(om, op, this.linear[this.inputPairCount]);
            return;
        }
        sim.stampNonLinear(this.nodes[this.inputCount]);
        sim.stampNonLinear(this.nodes[this.inputCount + 1]);
    }

    protected getLinear(): number[] | null {
        const c = this.expr?.getLinearCoefficients() ?? null;
        if (c === null)
            return null;
        const n = this.inputPairCount;
        // i is the same as a
        if (n > 0 && n < 9) {
            c[0] += c[8];
            c[8] = 0;
        }
        return c.slice(n, 9).some(x => x !== 0) ? null : [...c.slice(0, n), c[9]];
    }

    // true if the output current needs to be recalculated from the final input currents
    private outputStale: boolean = false;

    isConverged(): boolean {
        // (doStep() also needs to update the input currents if they come from other elements, and
        // check the v()/i() references)
        if (this.broken || this.isSpiceStyle() || this.engine.getRefCount() > 0)
            return false;
        if (!this.currentsConverged())
            return false;
        this.outputStale = true;
        return true;
    }

    private currentsConverged(): boolean {
        const convergeLimit = this.getConvergeLimit() * 0.1;
        for (let i = 0; i <= this.inputPairCount; i++) {
            const cur = this.pins[i * 2 + 1].current;
            if (Math.abs(cur - this.lastCurrents[i]) > convergeLimit)
                return false;
        }
        return true;
    }

    doStep(): void {
        if (this.linear !== null)
            return;
        const sim = SimulationManager.theSim;
        this.outputStale = false;

        if (this.broken) {
            this.pins[this.inputCount].current = 0;
            this.pins[this.inputCount + 1].current = 0;
            sim.stampResistor(this.nodes[this.inputCount], this.nodes[this.inputCount + 1], 1e8);
            return;
        }

        if (this.isSpiceStyle()) {
            for (let i = 0; i !== this.inputPairCount; i++)
                this.pins[i * 2 + 1].current = this.voltageSources[i].getCurrent();
        }

        // check convergence
        if (!this.currentsConverged())
            sim.converged = false;

        for (let i = 0; i <= this.inputPairCount; i++)
            this.lastCurrents[i] = this.pins[i * 2 + 1].current;

        // check convergence on the v()/i() references
        if (!this.engine.checkConvergence(this.getConvergeLimit()))
            sim.converged = false;

        if (this.expr != null) {
            for (let i = 0; i !== this.inputPairCount; i++)
                this.setCurrentExprValue(i, this.pins[i * 2 + 1].current);
            this.exprState.t = sim.t;
            const v0 = this.expr.eval(this.exprState);
            let rs = v0;

            this.pins[this.inputCount].current     = v0;
            this.pins[this.inputCount + 1].current = -v0;

            for (let i = 0; i !== this.inputPairCount; i++) {
                const cur = this.pins[i * 2 + 1].current;
                let dv = cur - this.lastCurrents[i];
                if (Math.abs(dv) < 1e-6) dv = 1e-6;
                this.setCurrentExprValue(i, cur);
                const v = this.expr.eval(this.exprState);
                this.setCurrentExprValue(i, cur - dv);
                const v2 = this.expr.eval(this.exprState);
                let dx = (v - v2) / dv;
                if (Math.abs(dx) < 1e-6)
                    dx = this.sign(dx, 1e-6);
                sim.stampCCCS(this.nodes[this.inputCount + 1], this.nodes[this.inputCount],
                    this.pins[i * 2 + 1].voltSource!, dx);
                rs -= dx * cur;
                this.setCurrentExprValue(i, cur);
            }

            // partial derivatives for the v()/i() references.  the pin currents were
            // already differentiated above, so this pass only picks up the references;
            // it re-derives the same v0, so subtracting it leaves just their residual.
            if (this.engine.getRefCount() > 0)
                rs += this.engine.evalAndStamp(false) - v0;

            sim.stampCurrentSource(this.nodes[this.inputCount + 1], this.nodes[this.inputCount], rs);
        }

        this.engine.saveInputs();
    }

    // our output is a current source from O- to O+ (v0 isn't negated as it is in VCCSElm)
    stampInputDerivative(pos: CircuitNode, neg: CircuitNode, dx: number): void {
        SimulationManager.theSim.stampVCCurrentSource(
            this.nodes[this.inputCount + 1], this.nodes[this.inputCount], pos, neg, dx);
    }

    stampInputDerivativeVS(ivs: VoltageSource, dx: number): void {
        SimulationManager.theSim.stampCCCS(
            this.nodes[this.inputCount + 1], this.nodes[this.inputCount], ivs, dx);
    }

    stepFinished(): void {
        if (this.linear !== null) {
            let v = this.broken ? 0 : this.linear[this.inputPairCount];
            for (let i = 0; i !== this.inputPairCount; i++) {
                if (this.isSpiceStyle())
                    this.pins[i * 2 + 1].current = this.voltageSources[i].getCurrent();
                const x = this.pins[i * 2 + 1].current;
                this.setCurrentExprValue(i, x);
                if (!this.broken)
                    v += this.linear[i] * x;
            }
            this.pins[this.inputCount].current     = v;
            this.pins[this.inputCount + 1].current = -v;
        }
        if (this.outputStale && this.expr != null) {
            for (let i = 0; i !== this.inputPairCount; i++)
                this.setCurrentExprValue(i, this.pins[i * 2 + 1].current);
            const v0 = this.expr.eval(this.exprState);
            this.pins[this.inputCount].current     = v0;
            this.pins[this.inputCount + 1].current = -v0;
        }
        this.outputStale = false;
        this.exprState.updateLastValues(this.pins[this.inputCount].current);
    }

    private setCurrentExprValue(n: number, cur: number): void {
        if (n === 0 && this.inputPairCount < 9)
            this.exprState.values[8] = cur;
        this.exprState.values[n] = cur;
    }

    getPostCount(): number { return (this.inputCount ?? 0) + 2; }
    getVoltageSourceCount(): number { return this.isSpiceStyle() ? 0 : this.inputPairCount; }
    getDumpType(): number { return 215; }

    getConnection(n1: number, n2: number): boolean {
        return Math.floor(n1 / 2) === Math.floor(n2 / 2);
    }

    hasCurrentOutput(): boolean { return true; }
    isSpiceStyle(): boolean { return (this.flags & CCCSElm.FLAG_SPICE) !== 0; }

    setCurrent(vs: VoltageSource, c: number): void {
        for (let i = 0; i !== this.inputCount; i += 2) {
            if (this.pins[i + 1].voltSource === vs) {
                this.pins[i].current = -c;
                this.pins[i + 1].current = c;
                return;
            }
        }
    }

    setChipEditValue(n: number, ei: EditInfo): void {
        if (n === 1) {
            if (ei.value < 0 || ei.value > 8 || (ei.value % 2) === 1)
                return;
            this.inputCount = Math.round(ei.value);
            this.setupPins();
            this.allocNodes();
            this.setPoints();
        } else {
            super.setChipEditValue(n, ei);
        }
    }

    setParentList(elmList: CircuitElm[]): void {
        super.setParentList(elmList);   // resolves our v()/i() references
        if (!this.isSpiceStyle())
            return;
        this.voltageSources = new Array(this.inputPairCount).fill(null);
        for (let i = 0; i !== this.inputCount; i += 2) {
            for (let j = 0; j !== elmList.length; j++) {
                const ce = elmList[j];
                if (!ce.isVoltageElm()) continue;
                if (ce.getNode(0) === this.nodes[i] && ce.getNode(1) === this.nodes[i + 1])
                    this.voltageSources[i / 2] = ce as VoltageElm;
            }
        }
    }

    setVoltageSource(j: number, vs: VoltageSource): void {
        if (this.isSpiceStyle()) {
            this.pins[this.inputCount].voltSource = vs;
        } else {
            super.setVoltageSource(j, vs);
            vs.setNodes(this.nodes[j * 2], this.nodes[j * 2 + 1]);
        }
    }

    getInfo(arr: string[]): void {
        super.getInfo(arr);
        let i = 1;
        let j = 0;
        for (j = 0; j !== this.inputCount; j += 2)
            arr[i++] = this.pins[j].text + " = " + CCCSElm.getCurrentText(-this.pins[j].current);
        arr[i++] = this.pins[j].text + " = " + CCCSElm.getVoltageText(this.nodes[j].v) + "; " +
                   this.pins[j + 1].text + " = " + CCCSElm.getVoltageText(this.nodes[j + 1].v);
        arr[i++] = "I = " + CCCSElm.getCurrentText(this.pins[j].current);
        arr[i] = null!;
    }
}
