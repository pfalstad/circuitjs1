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

import { ChipElm, Pin } from "./ChipElm";
import { StringTokenizer } from "./StringTokenizer";
import { EditInfo } from "./EditInfo";
import { chipStart } from "./digital/chip_desc";
import type { ChipDesc, ChipLogic } from "./digital/chip_desc";
import { appendInfoLine, digitalStateTextForOutput } from "./digital/DigitalGraphBuilder";
import type { DigitalSynthesis } from "./digital/DigitalGraphBuilder";

export class FullAdderElm extends ChipElm {
    // "Disable Optimization", handled by ChipElm (see hasGenericOptimizationSetting())
    optimizationDisabled = false;
    hasGenericOptimizationSetting(): boolean { return true; }

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xxOrXa: number, yyOrYa: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined) {
            super(xxOrXa, yyOrYa);
            this.flags |= FullAdderElm.FLAG_BITS;
            this.bits = 4;
            this.setupPins();
        } else {
            super(xxOrXa, yyOrYa, xb, yb!, f!, st!);
            if (!this.needsBits())
                this.bits = 1;
            this.setupPins();
        }
    }
    static readonly FLAG_BITS = 2;

    getChipName(): string { return "Adder"; }
    carryIn: number = 0;
    carryOut: number = 0;

    setupPins(): void {
        this.sizeX = 2;
        const bitsY = this.useBus() ? 1 : this.bits;
        this.sizeY = bitsY * 2 + 1;
        this.pins = new Array(this.getPostCount());

        this.makeBitPins(this.bits, 0,      ChipElm.SIDE_W, 0,           "A", false, false, false);
        this.makeBitPins(this.bits, bitsY,  ChipElm.SIDE_W, this.bits,   "B", false, false, false);
        this.makeBitPins(this.bits, 2,      ChipElm.SIDE_E, this.bits*2, "S", true,  false, false);
        this.carryIn  = this.bits * 3;
        this.carryOut = this.bits * 3 + 1;
        this.pins[this.carryOut] = new Pin(this, 0, ChipElm.SIDE_E, "C");
        this.pins[this.carryOut].output = true;
        this.pins[this.carryIn] = new Pin(this, bitsY * 2, ChipElm.SIDE_W, "Cin");
        this.allocNodes();
    }
    getPostCount(): number {
        return this.bits * 3 + 2;
    }
    getVoltageSourceCount(): number { return this.bits + 1; }

    execute(): void {
        let c = this.pins[this.carryIn].value ? 1 : 0;
        for (let i = 0; i !== this.bits; i++) {
            const v = (this.pins[i].value ? 1 : 0) + (this.pins[i + this.bits].value ? 1 : 0) + c;
            c = (v > 1) ? 1 : 0;
            this.writeOutput(i + this.bits * 2, ((v & 1) === 1));
        }
        this.writeOutput(this.carryOut, (c === 1));
    }

    /** Purely combinational, generalized to `bits` from dice-ts/src/chips/7483.ts's 4-bit shape:
     * the word is split into 4-bit groups, each built like a 7483 - every sum cell reconstructs
     * the running total of the group's bits at or below its own weight plus the group's carry-in,
     * and extracts its own bit; the group's carry-out is that total one bit further. Groups ripple
     * through internal carry pins. One cell over the whole word instead would need a
     * 2^(2*bits+1)-entry truth table (chip.ts builds them by brute force), which hangs the build
     * for a 16-bit adder. Up to 4 bits this is exactly the old single-group shape. No clock, no
     * prevOutputPin/eventPins - matches GateElm.digitalSynthesis()'s plain-combinational convention. */
    digitalSynthesis(): DigitalSynthesis {
        const bits = this.bits;
        const postCount = this.getPostCount();
        const pinMap = new Map<number, number>();
        for (let i = 0; i < postCount; i++) pinMap.set(i, i + 1);

        const aPin = (w: number) => w + 1;
        const bPin = (w: number) => w + bits + 1;
        const sPin = (w: number) => w + bits * 2 + 1;
        const cinPin = bits * 3 + 1;
        const coutPin = bits * 3 + 2;
        let nextPin = coutPin + 1;

        const GROUP = 4;
        const desc: ChipDesc[] = [];
        let groupCin = cinPin;
        for (let lo = 0; lo < bits; lo += GROUP) {
            const hi = Math.min(lo + GROUP, bits); // exclusive
            const cin = groupCin;
            // total of this group's A/B pairs from lo up to (exclusive) `top`, plus its carry-in
            const total = (pin: Int32Array, top: number) => {
                let value = pin[cin];
                for (let j = lo; j < top; j++) value += (pin[aPin(j)] + pin[bPin(j)]) << (j - lo);
                return value;
            };
            const pairs = (top: number) => {
                const inPins = [cin];
                for (let j = lo; j < top; j++) inPins.push(aPin(j), bPin(j));
                return inPins;
            };
            for (let w = lo; w < hi; w++) {
                const out = sPin(w);
                const logic: ChipLogic = (pin) => { pin[out] = (total(pin, w + 1) >> (w - lo)) & 1; };
                // matches dice-ts's 7483 sum-output delay (~/Projects/dice-ts/src/chips/7483.ts)
                desc.push(chipStart(logic).inputPins(...pairs(w + 1)).outputPin(out).outputDelayNs(16.0, 16.0));
            }
            const cout = hi === bits ? coutPin : nextPin++;
            const coutLogic: ChipLogic = (pin) => { pin[cout] = (total(pin, hi) >> (hi - lo)) & 1; };
            // matches dice-ts's 7483 carry-out delay
            desc.push(chipStart(coutLogic).inputPins(...pairs(hi)).outputPin(cout).outputDelayNs(9.0, 11.0));
            groupCin = cout;
        }

        return { desc, pinMap };
    }

    getInfo(arr: string[]): void {
        super.getInfo(arr);
        // One line per bit (not a summary): see CounterElm.getInfo()'s docstring for why -
        // uses each pin's own real label (pins[i].text, e.g. "S0") rather than a made-up
        // index, since S/C ordering depends on setupPins()'s layout, not a fixed index.
        let k = 0;
        for (const pin of this.pins) {
            if (!pin.output) continue;
            if (ChipElm.app.developerMode)
                appendInfoLine(arr, `${pin.text}: ${digitalStateTextForOutput(this, k)}`);
            k++;
        }
    }

    getDumpType(): number { return 196; }
    needsBits(): boolean { return (this.flags & FullAdderElm.FLAG_BITS) !== 0; }
    allowBus(): boolean { return this.needsBits(); }

    showPropertiesOnCreate(): boolean { return false; }
    getChipEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("# of Bits", this.bits, 1, 1).setDimensionless().setPositive().setStructural();
        return super.getChipEditInfo(n);
    }
    setChipEditValue(n: number, ei: EditInfo): void {
        if (n === 0) {
            this.bits = Math.floor(ei.value);
            this.flags |= FullAdderElm.FLAG_BITS;
            this.setupPins();
            this.setPoints();
            this.allocNodes();
            return;
        }
        super.setChipEditValue(n, ei);
    }
}
