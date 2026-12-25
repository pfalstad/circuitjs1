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
import { chipStart, POS_EDGE_PIN as posEdge } from "./digital/chip_desc";
import type { ChipDesc, ChipLogic } from "./digital/chip_desc";
import { digitalOutputPosts, digitalOutputPin } from "./digital/DigitalGraphBuilder";
import type { DigitalInitialState, DigitalSynthesis } from "./digital/DigitalGraphBuilder";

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
export class UniversalShiftElm extends ChipElm implements DigitalInitialState {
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

    /** One cell per bit, holding its own state, clocked by CLK's rising edge: it picks its own
     * value (hold), its left neighbor or SR (shift right), its right neighbor or SL (shift
     * left) or its D input (load) by S1/S0, and /CLR low clears it asynchronously.  A neighbor
     * is read at the edge before its own cell's output has changed (every cell has the same
     * delay), so the whole register shifts at once.  Each cell reads at most 7 inputs plus the
     * clock event and its previous output. */
    digitalSynthesis(): DigitalSynthesis {
        const n = this.bits;
        const pinMap = new Map<number, number>();
        for (let i = 0; i < this.getPostCount(); i++) pinMap.set(i, i + 1);
        const clk = this.clkPost + 1, clr = this.clrPost + 1, s0 = this.s0Post + 1, s1 = this.s1Post + 1;
        const desc: ChipDesc[] = [];
        for (let k = 0; k < n; k++) {
            const out = this.qPost(k) + 1, d = this.dPost(k) + 1;
            const fromLeft = k === 0 ? this.srPost + 1 : this.qPost(k - 1) + 1;
            const fromRight = k === n - 1 ? this.slPost + 1 : this.qPost(k + 1) + 1;
            const logic: ChipLogic = (pin, prevPin, eventPin) => {
                let v = prevPin[out];
                if (!pin[clr]) v = 0;
                else if (posEdge(pin, eventPin, clk)) {
                    if (pin[s0] && pin[s1]) v = pin[d];
                    else if (pin[s0]) v = pin[fromLeft];
                    else if (pin[s1]) v = pin[fromRight];
                }
                pin[out] = v;
            };
            const inputs = [clk, clr, s0, s1, d, fromLeft];
            if (fromRight !== fromLeft) inputs.push(fromRight);
            // 74LS194: about 18ns clock to output
            desc.push(chipStart(logic).inputPins(...inputs).eventPins(clk)
                .outputPin(out).prevOutputPin(out).outputDelayNs(18.0, 18.0));
        }
        return { desc, pinMap };
    }

    /** Every Q pin is its own state cell, so the restored pin values seed it directly. */
    digitalInitialState(): { pin: number, value: number }[] | null {
        return digitalOutputPosts(this).map(post => ({ pin: digitalOutputPin(this, post)!, value: this.pins[post].value ? 1 : 0 }));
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
