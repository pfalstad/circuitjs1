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

// contributed by Edward Calver

import { ChipElm, Pin } from "./ChipElm";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { EditInfo } from "./EditInfo";
import { Checkbox } from "./Checkbox";
import { StringTokenizer } from "./StringTokenizer";

export class PisoShiftElm extends ChipElm {
    static readonly FLAG_NEW_BEHAVIOR = 2;
    // Options below need FLAG_NEW_BEHAVIOR.  Their pins go after the D inputs, so the
    // existing post numbers (LD, CLK, Q, SER, D*) never move.
    static readonly FLAG_SYNC_LOAD  = 4;   // /LD sampled on the clock edge (74166, 74195)
    static readonly FLAG_PAR_OUT    = 8;   // parallel outputs Q0..Q(n-1)
    static readonly FLAG_INV_OUT    = 16;  // inverted serial output /Q(n-1)
    static readonly FLAG_CLEAR      = 32;  // async active-low /CLR
    static readonly FLAG_CLK_INHIBIT = 64; // INH high blocks the clock (74166)

    data: boolean[] = [];
    dataIndex: number = 0;
    clockState: boolean = false;
    loadState: boolean = false;
    dataPinIndex: number = 0;

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xa: number, ya: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        super(xa, ya, xb, yb, f, st);
        if (st !== undefined) {
            this.data = new Array<boolean>(this.bits).fill(false);
            ChipElm.readBits(st, this.data);
        } else {
            this.data = new Array<boolean>(this.bits).fill(false);
            this.flags |= PisoShiftElm.FLAG_NEW_BEHAVIOR;
        }
        this.setupPins();
    }

    dumpXml(doc: Document, elem: Element): void { super.dumpXml(doc, elem); }

    dumpXmlState(doc: Document, elem: Element): void {
        super.dumpXmlState(doc, elem);
        const newData = new Array<boolean>(this.data.length).fill(false);
        for (let i = 0; i < this.data.length; i++)
            newData[i] = this.data[(i + this.dataIndex) % this.data.length];
        CircuitXMLSerializer.dumpAttr(elem, "dt", ChipElm.writeBitsToString(newData));
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        super.undumpXml(xml);
        this.data = new Array<boolean>(this.bits).fill(false);
        this.dataIndex = 0;
        const dt = xml.parseStringAttr("dt", null);
        if (dt !== null)
            ChipElm.readBitsFromString(dt, this.data);
    }

    getDumpType(): number { return 186; }
    getChipName(): string { return "PISO shift register"; }
    needsBits(): boolean { return true; }
    defaultBitCount(): number { return 8; }
    hasNewBhvr(): boolean { return (this.flags & PisoShiftElm.FLAG_NEW_BEHAVIOR) !== 0; }
    private opt(f: number): boolean { return this.hasNewBhvr() && (this.flags & f) !== 0; }
    syncLoad(): boolean { return this.opt(PisoShiftElm.FLAG_SYNC_LOAD); }
    hasParOut(): boolean { return this.opt(PisoShiftElm.FLAG_PAR_OUT); }
    hasInvOut(): boolean { return this.opt(PisoShiftElm.FLAG_INV_OUT); }
    hasClear(): boolean { return this.opt(PisoShiftElm.FLAG_CLEAR); }
    hasClkInhibit(): boolean { return this.opt(PisoShiftElm.FLAG_CLK_INHIBIT); }

    // post indices of the optional pins (-1 if absent)
    parOutPinIndex = -1;
    invOutPinIndex = -1;
    clearPinIndex = -1;
    inhibitPinIndex = -1;

    reset(): void {
        super.reset();
        this.data = new Array<boolean>(this.bits).fill(false);
    }

    setupPins(): void {
        const extraW = (this.hasClkInhibit() ? 1 : 0) + (this.hasClear() ? 1 : 0);
        this.sizeX = this.bits + 2;
        this.sizeY = 3 + extraW;
        this.pins = new Array(this.getPostCount());

        this.pins[0] = new Pin(this, 1, ChipElm.SIDE_W, this.syncLoad() ? "/LD" : "LD");
        this.pins[0].fixName();
        this.pins[1] = new Pin(this, 2, ChipElm.SIDE_W, "");
        this.pins[1].clock = true;

        // with parallel outputs, Q(n-1) moves to the end of the Q row rather than appearing twice
        this.pins[2] = this.hasParOut() ? new Pin(this, this.bits, ChipElm.SIDE_S, "Q" + (this.bits - 1)) :
            new Pin(this, 1, ChipElm.SIDE_E, "Q" + (this.hasNewBhvr() ? this.bits - 1 : this.bits));
        this.pins[2].output = true;

        if (this.hasNewBhvr()) {
            this.pins[3] = new Pin(this, 0, ChipElm.SIDE_W, "SER");
            this.dataPinIndex = 4;
        } else {
            this.dataPinIndex = 3;
        }

        for (let i = 0; i < this.bits; i++)
            this.pins[this.dataPinIndex + i] = new Pin(this, this.bits - i, ChipElm.SIDE_N, "D" + (this.bits - (i + 1)));

        let n = this.dataPinIndex + this.bits;
        this.parOutPinIndex = this.invOutPinIndex = this.clearPinIndex = this.inhibitPinIndex = -1;
        if (this.hasParOut()) {
            // Q0..Q(n-2), each under its D input; Q(n-1) is post 2
            this.parOutPinIndex = n;
            for (let k = 0; k < this.bits - 1; k++) {
                const p = this.pins[n + k] = new Pin(this, k + 1, ChipElm.SIDE_S, "Q" + k);
                p.output = true;
            }
            n += this.bits - 1;
        }
        if (this.hasInvOut()) {
            this.invOutPinIndex = n;
            const p = this.pins[n++] = new Pin(this, this.hasParOut() ? 1 : 2, ChipElm.SIDE_E, "/Q" + (this.bits - 1));
            p.fixName();
            p.output = true;
        }
        let w = 3;
        if (this.hasClkInhibit()) {
            this.inhibitPinIndex = n;
            this.pins[n++] = new Pin(this, w++, ChipElm.SIDE_W, "INH");
        }
        if (this.hasClear()) {
            this.clearPinIndex = n;
            const p = this.pins[n++] = new Pin(this, w++, ChipElm.SIDE_W, "/CLR");
            p.fixName();
        }

        this.writeOutputs();
        this.allocNodes();
    }

    /** value of stage k (k=0 next to SER, k=bits-1 drives Q) in the circular buffer */
    stage(k: number): boolean {
        if (!this.hasNewBhvr())
            return this.data[this.dataIndex] ?? false;
        return this.data[(this.dataIndex + this.bits - 1 - k) % this.bits] ?? false;
    }

    writeOutputs(): void {
        if (!this.hasNewBhvr() || !this.data || this.data.length !== this.bits || !this.pins[2])
            return;
        const last = this.stage(this.bits - 1);
        this.pins[2].value = last;
        if (this.parOutPinIndex >= 0)
            for (let k = 0; k < this.bits - 1; k++)
                this.pins[this.parOutPinIndex + k].value = this.stage(k);
        if (this.invOutPinIndex >= 0)
            this.pins[this.invOutPinIndex].value = !last;
    }

    getPostCount(): number {
        return (this.hasNewBhvr() ? 4 : 3) + this.bits + (this.hasParOut() ? this.bits - 1 : 0) +
            (this.hasInvOut() ? 1 : 0) + (this.hasClkInhibit() ? 1 : 0) + (this.hasClear() ? 1 : 0);
    }
    getVoltageSourceCount(): number { return 1 + (this.hasParOut() ? this.bits - 1 : 0) + (this.hasInvOut() ? 1 : 0); }

    loadClock(): void {
        this.clockState = this.pins[1].value ||
            (this.inhibitPinIndex >= 0 && this.pins[this.inhibitPinIndex].value);
        this.loadState = this.pins[0].value;
    }

    execute(): void {
        if (this.hasNewBhvr() && (this.syncLoad() || this.parOutPinIndex >= 0 || this.clearPinIndex >= 0 ||
                this.invOutPinIndex >= 0 || this.inhibitPinIndex >= 0)) {
            this.executeExtended();
            return;
        }
        // LOAD raised
        if (this.pins[0].value !== this.loadState) {
            this.loadState = this.pins[0].value;
            if (this.loadState && this.data.length > 0) {
                if (this.hasNewBhvr()) {
                    this.pins[2].value = this.pins[this.dataPinIndex].value;
                    this.dataIndex = 0;
                } else {
                    this.dataIndex = -1;
                }
                for (let i = 0; i < this.data.length; i++)
                    this.data[i] = this.pins[this.dataPinIndex + i].value;
            }
        }
        // CLK raised
        if (this.pins[1].value !== this.clockState) {
            this.clockState = this.pins[1].value;
            if (this.clockState) {
                if (this.dataIndex >= 0)
                    this.data[this.dataIndex] = this.hasNewBhvr() && this.pins[3].value;
                this.dataIndex++;
                if (this.dataIndex >= this.data.length)
                    this.dataIndex = 0;
                this.pins[2].value = this.data[this.dataIndex];
            }
        }
    }

    private load(): void {
        for (let i = 0; i < this.data.length; i++)
            this.data[i] = this.pins[this.dataPinIndex + i].value;
        this.dataIndex = 0;
    }

    /** Behavior with any of the optional pins/modes enabled (new behavior only). */
    private executeExtended(): void {
        // internal clock = CLK OR INH, as on the 74166
        const clk = this.pins[1].value || (this.inhibitPinIndex >= 0 && this.pins[this.inhibitPinIndex].value);
        const rising = clk && !this.clockState;
        this.clockState = clk;
        if (this.clearPinIndex >= 0 && !this.pins[this.clearPinIndex].value) {
            this.data.fill(false);
            this.dataIndex = 0;
        } else if (this.syncLoad()) {
            if (rising) {
                if (!this.pins[0].value)
                    this.load();
                else
                    this.shift();
            }
        } else {
            if (this.pins[0].value !== this.loadState) {
                this.loadState = this.pins[0].value;
                if (this.loadState)
                    this.load();
            }
            if (rising)
                this.shift();
        }
        this.writeOutputs();
    }

    private shift(): void {
        // the slot holding Q's value is reused for the new stage 0
        this.data[this.dataIndex] = this.pins[3].value;
        this.dataIndex = (this.dataIndex + 1) % this.data.length;
    }

    showPropertiesOnCreate(): boolean { return false; }
    static readonly OPTIONS: [number, string][] = [
        [PisoShiftElm.FLAG_SYNC_LOAD,   "Synchronous Load (/LD)"],
        [PisoShiftElm.FLAG_PAR_OUT,     "Parallel Outputs"],
        [PisoShiftElm.FLAG_INV_OUT,     "Inverted Output"],
        [PisoShiftElm.FLAG_CLEAR,       "Clear Pin"],
        [PisoShiftElm.FLAG_CLK_INHIBIT, "Clock Inhibit Pin"],
    ];

    getChipEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("# of Bits", this.bits, 1, 1).setDimensionless().setStructural();
        if (this.hasNewBhvr() && n >= 1 && n <= PisoShiftElm.OPTIONS.length) {
            const [f, label] = PisoShiftElm.OPTIONS[n - 1];
            const ei = new EditInfo("", 0, -1, -1);
            ei.checkbox = new Checkbox(label, (this.flags & f) !== 0);
            return ei.setStructural();
        }
        return null;
    }

    setChipEditValue(n: number, ei: EditInfo): void {
        if (n === 0 && ei.value !== this.bits && ei.value >= 1) {
            this.bits = Math.trunc(ei.value);
            this.data = new Array<boolean>(this.bits).fill(false);
            this.dataIndex = 0;
            this.setupPins();
            this.setPoints();
        }
        if (this.hasNewBhvr() && n >= 1 && n <= PisoShiftElm.OPTIONS.length) {
            this.flags = ei.changeFlag(this.flags, PisoShiftElm.OPTIONS[n - 1][0]);
            this.setupPins();
            this.setPoints();
        }
    }
}
