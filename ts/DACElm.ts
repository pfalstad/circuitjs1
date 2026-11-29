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
import { CircuitElm } from "./CircuitElm";
import { CircuitNode } from "./CircuitNode";
import { StringTokenizer } from "./StringTokenizer";
import { EditInfo } from "./EditInfo";
import type { EngineChip } from "./digital/engine";

export class DACElm extends ChipElm {
    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xa: number, ya: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined) {
            super(xa, ya);
        } else {
            super(xa, ya, xb, yb!, f!, st!);
        }
    }

    getChipName(): string { return "DAC"; }
    needsBits(): boolean { return true; }
    allowBus(): boolean { return true; }

    setupPins(): void {
        if (!this.bits)
            return;
        this.sizeX = 2;
        const bitsY = this.useBus() ? 1 : (this.bits > 2 ? this.bits : 2);
        this.sizeY = bitsY > 2 ? bitsY : 2;
        this.pins = new Array(this.getPostCount());
        this.makeBitPins(this.bits, 0, ChipElm.SIDE_W, 0, "D", false, false, false);
        this.pins[this.bits]        = new Pin(this, 0, ChipElm.SIDE_E, "O");
        this.pins[this.bits].output = true;
        this.pins[this.bits + 1]    = new Pin(this, this.sizeY - 1, ChipElm.SIDE_E, "V+");
        this.allocNodes();
    }

    doStep(): void {
        let ival = 0;
        for (let i = 0; i !== this.bits; i++)
            if (this.nodes[i].v > this.getThreshold())
                ival |= 1 << i;
        const ivalmax = (1 << this.bits) - 1;
        const v = ival * this.nodes[this.bits + 1].v / ivalmax;
        CircuitElm.sim.updateVoltageSource(CircuitNode.ground, this.nodes[this.bits], this.pins[this.bits].voltSource, v);
    }

    /** The chip driving each D pin, set by bindAnalogOutputs() when the digital graph is built,
     * so digitalAnalogUpdate() can read the live value between frames (node voltages are only
     * synced once per frame). A null entry (nothing digital drives that pin) reads its node. */
    digitalInputChips: (EngineChip | null)[] | null = null;

    /** Digital-path stand-in for doStep() (which only runs under the analog MNA solve): computes
     * the output voltage straight from the node voltages syncDigitalToNodesNew() already wrote for
     * the D pins and V+, and writes it to the output node. Returns true if the output changed, so
     * syncAnalogOutputs() can settle a chain of DACs (one's output feeding another's V+) in any
     * order. */
    digitalAnalogUpdate(): boolean {
        let ival = 0;
        const chips = this.digitalInputChips;
        for (let i = 0; i !== this.bits; i++) {
            const chip = chips?.[i];
            if (chip ? chip.currentValue() === 1 : this.nodes[i].v > this.getThreshold())
                ival |= 1 << i;
        }
        const ivalmax = (1 << this.bits) - 1;
        const v = ival * this.nodes[this.bits + 1].v / ivalmax;
        const out = this.nodes[this.bits];
        if (out.v === v) return false;
        out.v = v;
        return true;
    }

    getVoltageSourceCount(): number { return 1; }
    getPostCount(): number { return this.bits + 2; }
    getDumpType(): number { return 166; }

    // there's already a V+ pin, how does that relate to high logic voltage?  figure out later
    isDigitalChip(): boolean { return false; }

    showPropertiesOnCreate(): boolean { return false; }
    getChipEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("# of Bits", this.bits, 1, 1).setDimensionless().setStructural();
        return null;
    }

    setChipEditValue(n: number, ei: EditInfo): void {
        if (n === 0) {
            if (ei.value >= 2) {
                this.bits = Math.trunc(ei.value);
                this.setupPins();
                this.setPoints();
            } else
                ei.setError("must be >= 2");
        }
    }
}
