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

/** Digital (magnitude) comparator (7485 at 4 bits): compares unsigned A and B and drives A<B, A=B or
 * A>B.  When A equals B, the cascade inputs (from the next less significant stage) decide,
 * as on the 74LS85:
 *
 *   IA>B IA<B IA=B   A>B A<B A=B
 *    X    X    H      L   L   H
 *    H    L    L      H   L   L
 *    L    H    L      L   H   L
 *    H    H    L      L   L   L
 *    L    L    L      H   H   L
 *
 * so the outputs are A=B = IA=B, A>B = !IA=B & !IA<B, A<B = !IA=B & !IA>B.  The cascade
 * inputs are optional (off by default); without them it acts as if IA=B were high. */
export class DigitalComparatorElm extends ChipElm {
    static readonly FLAG_CASCADE = 1 << 1;
    hasCascade(): boolean { return this.hasFlag(DigitalComparatorElm.FLAG_CASCADE); }

    // post layout: A0..A(n-1), B0..B(n-1), outputs A<B, A=B, A>B, then (optional) cascade
    // inputs IA<B, IA=B, IA>B
    aPost(i: number): number { return i; }
    bPost(i: number): number { return this.bits + i; }
    get outPost(): number { return 2 * this.bits; }
    get cascadePost(): number { return 2 * this.bits + 3; }

    needsBits(): boolean { return true; }
    defaultBitCount(): number { return 4; }
    allowBus(): boolean { return true; }
    getChipName(): string { return "Digital Comparator (7485)"; }

    setupPins(): void {
        if (!this.bits) return;
        const n = this.bits;
        const rows = this.useBus() ? 1 : n;
        const cascade = this.hasCascade();
        // with cascade inputs, they go under A and B with the outputs beside them; without,
        // the outputs sit beside A and B, centered
        this.sizeX = cascade ? 3 : 2;
        this.sizeY = cascade ? 2 * rows + 3 : Math.max(2 * rows, 3);
        const outRow = cascade ? 2 * rows : Math.floor((this.sizeY - 3) / 2);
        this.pins = new Array(this.getPostCount());
        this.makeBitPins(n, 0, ChipElm.SIDE_W, this.aPost(0), "A", false, false, false);
        this.makeBitPins(n, rows, ChipElm.SIDE_W, this.bPost(0), "B", false, false, false);
        ["A<B", "A=B", "A>B"].forEach((name, k) => {
            const p = this.pins[this.outPost + k] = new Pin(this, outRow + k, ChipElm.SIDE_E, name);
            p.output = true;
        });
        if (cascade)
            ["IA<B", "IA=B", "IA>B"].forEach((name, k) =>
                this.pins[this.cascadePost + k] = new Pin(this, 2 * rows + k, ChipElm.SIDE_W, name));
        this.allocNodes();
    }

    getPostCount(): number { return this.bits ? 2 * this.bits + 3 + (this.hasCascade() ? 3 : 0) : 0; }
    getVoltageSourceCount(): number { return 3; }

    execute(): void {
        let cmp = 0;
        for (let i = this.bits - 1; i >= 0 && cmp === 0; i--) {
            const a = this.pins[this.aPost(i)].value, b = this.pins[this.bPost(i)].value;
            if (a !== b)
                cmp = a ? 1 : -1;
        }
        let lt = cmp < 0, eq = false, gt = cmp > 0;
        if (cmp === 0) {
            const c = this.hasCascade();
            const iLt = c && this.pins[this.cascadePost].value;
            const iEq = !c || this.pins[this.cascadePost + 1].value;
            const iGt = c && this.pins[this.cascadePost + 2].value;
            eq = iEq;
            gt = !iEq && !iLt;
            lt = !iEq && !iGt;
        }
        this.pins[this.outPost].value = lt;
        this.pins[this.outPost + 1].value = eq;
        this.pins[this.outPost + 2].value = gt;
    }

    getChipEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("# of Bits", this.bits, 1, 1).setDimensionless().setStructural();
        if (n === 1)
            return EditInfo.createCheckbox("Cascade Inputs", this.hasCascade()).setStructural();
        return null;
    }

    setChipEditValue(n: number, ei: EditInfo): void {
        if (n === 0) {
            if (ei.value >= 1 && ei.value <= 32) {
                this.bits = Math.trunc(ei.value);
                this.setupPins();
                this.setPoints();
            } else
                ei.setError("must be 1-32");
        }
        if (n === 1) {
            this.flags = ei.changeFlag(this.flags, DigitalComparatorElm.FLAG_CASCADE);
            this.setupPins();
            this.setPoints();
        }
    }

    getXmlDumpType(): string { return "dcmp"; }
}
