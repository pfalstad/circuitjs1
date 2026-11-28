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
import { EditInfo } from "./EditInfo";

/** Addressable latch (74LS259 at 3 address bits): 2^n level-sensitive latches sharing one data
 * input D, with the address A0..A(n-1) picking which one /G writes.
 *
 *   /CLR /G
 *    H   L   addressable latch: the addressed Q follows D, the others hold
 *    H   H   memory: every Q holds
 *    L   L   demultiplexer: the addressed Q follows D, the others are 0
 *    L   H   clear: every Q is 0
 *
 * The latch state is the output pins' own values, which ChipElm saves and restores. */
export class AddressableLatchElm extends ChipElm {
    // post layout: A0..A(n-1), D, /G, /CLR, then Q0..Q(2^n-1)
    addrPost(i: number): number { return i; }
    get dPost(): number { return this.bits; }
    get gPost(): number { return this.bits + 1; }
    get clrPost(): number { return this.bits + 2; }
    qPost(i: number): number { return this.bits + 3 + i; }
    outputCount(): number { return 1 << this.bits; }

    needsBits(): boolean { return true; }
    defaultBitCount(): number { return 3; }
    getChipName(): string { return "Addressable Latch (74259)"; }

    setupPins(): void {
        if (!this.bits) return;
        const n = this.bits, outs = this.outputCount();
        this.sizeX = 3;
        this.sizeY = Math.max(n + 3, outs);
        this.pins = new Array(this.getPostCount());
        for (let i = 0; i < n; i++)
            this.pins[this.addrPost(i)] = new Pin(this, i, ChipElm.SIDE_W, "A" + i);
        this.pins[this.dPost] = new Pin(this, n, ChipElm.SIDE_W, "D");
        const g = this.pins[this.gPost] = new Pin(this, n + 1, ChipElm.SIDE_W, "/G");
        g.fixName();
        const clr = this.pins[this.clrPost] = new Pin(this, n + 2, ChipElm.SIDE_W, "/CLR");
        clr.fixName();
        for (let i = 0; i < outs; i++) {
            const p = this.pins[this.qPost(i)] = new Pin(this, i, ChipElm.SIDE_E, "Q" + i);
            p.output = true;
            p.state = true;
        }
        this.allocNodes();
    }

    getPostCount(): number { return this.bits ? this.bits + 3 + this.outputCount() : 0; }
    getVoltageSourceCount(): number { return this.outputCount(); }

    execute(): void {
        let addr = 0;
        for (let i = 0; i < this.bits; i++)
            if (this.pins[this.addrPost(i)].value) addr |= 1 << i;
        const d = this.pins[this.dPost].value;
        const enabled = !this.pins[this.gPost].value;
        const clear = !this.pins[this.clrPost].value;
        for (let i = 0; i < this.outputCount(); i++) {
            const p = this.pins[this.qPost(i)];
            if (enabled && i === addr)
                p.value = d;
            else if (clear)
                p.value = false;
        }
    }

    getChipEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("# of Address Bits", this.bits, 1, 1).setDimensionless().setStructural();
        return null;
    }

    setChipEditValue(n: number, ei: EditInfo): void {
        if (n === 0) {
            if (ei.value >= 1 && ei.value <= 6) {
                this.bits = Math.trunc(ei.value);
                this.setupPins();
                this.setPoints();
            } else
                ei.setError("must be 1-6");
        }
    }

    getXmlDumpType(): string { return "alatch"; }
}
