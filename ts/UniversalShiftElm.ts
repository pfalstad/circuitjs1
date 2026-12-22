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

/** Bidirectional universal shift register (74194 at 4 bits).  On each rising clock edge,
 *
 *   S1 S0
 *    L  L   hold
 *    L  H   shift right: Q0 <- SR, Qk <- Q(k-1)   (toward Q(n-1); QA->QD on the 74194)
 *    H  L   shift left:  Q(n-1) <- SL, Qk <- Q(k+1)
 *    H  H   parallel load: Qk <- Dk
 *
 * /CLR is asynchronous and active low.  The register state is the output pins' own values,
 * which ChipElm saves and restores. */
export class UniversalShiftElm extends ChipElm {
    // post layout: D0..D(n-1), Q0..Q(n-1), SR, SL, S0, S1, CLK, /CLR
    dPost(k: number): number { return k; }
    qPost(k: number): number { return this.bits + k; }
    get srPost(): number { return 2 * this.bits; }
    get slPost(): number { return 2 * this.bits + 1; }
    get s0Post(): number { return 2 * this.bits + 2; }
    get s1Post(): number { return 2 * this.bits + 3; }
    get clkPost(): number { return 2 * this.bits + 4; }
    get clrPost(): number { return 2 * this.bits + 5; }

    needsBits(): boolean { return true; }
    defaultBitCount(): number { return 4; }
    getChipName(): string { return "Universal Shift Register (74194)"; }

    setupPins(): void {
        if (!this.bits) return;
        const n = this.bits;
        // D on top and Q on the bottom, Q0 on the left: shifting right moves data left to
        // right, with SR coming in on the left and SL on the right
        this.sizeX = n + 2;
        this.sizeY = 5;
        this.pins = new Array(this.getPostCount());
        for (let k = 0; k < n; k++) {
            this.pins[this.dPost(k)] = new Pin(this, k + 1, ChipElm.SIDE_N, "D" + k);
            const q = this.pins[this.qPost(k)] = new Pin(this, k + 1, ChipElm.SIDE_S, "Q" + k);
            q.output = true;
            q.state = true;
        }
        this.pins[this.srPost] = new Pin(this, 0, ChipElm.SIDE_W, "SR");
        this.pins[this.s0Post] = new Pin(this, 1, ChipElm.SIDE_W, "S0");
        this.pins[this.s1Post] = new Pin(this, 2, ChipElm.SIDE_W, "S1");
        this.pins[this.clkPost] = new Pin(this, 3, ChipElm.SIDE_W, "");
        this.pins[this.clkPost].clock = true;
        const clr = this.pins[this.clrPost] = new Pin(this, 4, ChipElm.SIDE_W, "/CLR");
        clr.fixName();
        this.pins[this.slPost] = new Pin(this, 0, ChipElm.SIDE_E, "SL");
        this.allocNodes();
    }

    getPostCount(): number { return this.bits ? 2 * this.bits + 6 : 0; }
    getVoltageSourceCount(): number { return this.bits; }

    loadClock(): void { this.lastClock = this.pins[this.clkPost].value; }

    execute(): void {
        const n = this.bits;
        const clk = this.pins[this.clkPost].value;
        const rising = clk && !this.lastClock;
        this.lastClock = clk;
        if (!this.pins[this.clrPost].value) {
            for (let k = 0; k < n; k++)
                this.pins[this.qPost(k)].value = false;
            return;
        }
        if (!rising)
            return;
        const q = Array.from({ length: n }, (_, k) => this.pins[this.qPost(k)].value);
        const s0 = this.pins[this.s0Post].value, s1 = this.pins[this.s1Post].value;
        for (let k = 0; k < n; k++) {
            let v = q[k];
            if (s0 && s1)
                v = this.pins[this.dPost(k)].value;
            else if (s0)
                v = k === 0 ? this.pins[this.srPost].value : q[k - 1];
            else if (s1)
                v = k === n - 1 ? this.pins[this.slPost].value : q[k + 1];
            this.pins[this.qPost(k)].value = v;
        }
    }

    getChipEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("# of Bits", this.bits, 1, 1).setDimensionless().setStructural();
        return null;
    }

    setChipEditValue(n: number, ei: EditInfo): void {
        if (n === 0) {
            if (ei.value >= 1) {
                this.bits = Math.trunc(ei.value);
                this.setupPins();
                this.setPoints();
            } else
                ei.setError("must be >= 1");
        }
    }

    getXmlDumpType(): string { return "ushift"; }
}
