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
import { queueSizeEditInfo, parseQueueSizeEdit, disableOptimizationEditInfo } from "./GateElm";
import { Checkbox } from "./Checkbox";
import { StringTokenizer } from "./StringTokenizer";
import { appendInfoLine, digitalStateTextForOutput } from "./digital/DigitalGraphBuilder";
import type { DigitalInitialState, DigitalSynthesis } from "./digital/DigitalGraphBuilder";
import { chipStart, i1, POS_EDGE_PIN as posEdge } from "./digital/chip_desc";
import type { ChipDesc, ChipLogic } from "./digital/chip_desc";

export class PisoShiftElm extends ChipElm implements DigitalInitialState {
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
    queueSize: number = 0; // digital event queue size, 0 = default - see DigitalSynthesis.queueSize
    optimizationDisabled = false; // see DigitalSynthesis.optimizationDisabled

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

    dumpXml(doc: Document, elem: Element): void {
        super.dumpXml(doc, elem);
        if (this.queueSize !== 0)
            CircuitXMLSerializer.dumpAttr(elem, "qs", this.queueSize);
        if (this.optimizationDisabled)
            CircuitXMLSerializer.dumpAttr(elem, "nopt", true);
    }

    dumpXmlState(doc: Document, elem: Element): void {
        super.dumpXmlState(doc, elem);
        const newData = new Array<boolean>(this.data.length).fill(false);
        for (let i = 0; i < this.data.length; i++)
            newData[i] = this.data[(i + this.dataIndex) % this.data.length];
        CircuitXMLSerializer.dumpAttr(elem, "dt", ChipElm.writeBitsToString(newData));
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        super.undumpXml(xml);
        this.queueSize = xml.parseIntAttr("qs", this.queueSize);
        this.optimizationDisabled = xml.parseBooleanAttr("nopt", this.optimizationDisabled);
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

    // Pin numbers (chip_desc space, post index + 1 - see digitalSynthesis() below): LD and CLK
    // are always posts 0/1, Q is always post 2, so these three never move regardless of bits/
    // hasNewBhvr(). dataPin()/stagePin() below depend on those, so stay methods.
    private static readonly LD_PIN = 1;
    private static readonly CLK_PIN = 2;
    private static readonly Q_PIN = 3;

    /** Pin number of parallel input D(bits-1-i) - the i-th data post in pins[] array order (post
     * dataPinIndex+i), matching data[i]'s own meaning in execute()/dumpXmlState() above: data[0]
     * is the MSB (D(bits-1)), data[bits-1] the LSB (D0). */
    private dataPin(i: number): number { return this.dataPinIndex + i + 1; }

    /** Pin number of shift-chain stage k (k=0 nearest the serial input, k=bits-1 nearest Q) - see
     * digitalSynthesis()'s own docstring for why this indexing reproduces execute()'s circular
     * buffer exactly. The last stage (k===bits-1) IS the real Q post/pin (Q_PIN). With parallel
     * outputs every earlier stage is its own Qk post; otherwise it gets an internal-only pin,
     * allocated sequentially from i1 (chip_desc.ts's MultiplexerElm.buildMuxTree() uses the same
     * "i1, i1+1, ..." sequential-allocation idiom) - fine up to chip_desc's 48-pin-per-instance
     * budget (realistic bit counts only, same trade-off buildMuxTree() itself documents). */
    private stagePin(k: number): number {
        if (k === this.bits - 1) return PisoShiftElm.Q_PIN;
        return this.parOutPinIndex >= 0 ? this.parOutPinIndex + k + 1 : i1 + k;
    }

    /** First pin number free for other internal cells (the gated clock): after the posts, and
     * after any internal stage pins. */
    private freeInternalPin(): number {
        return Math.max(this.getPostCount() + 1, this.parOutPinIndex >= 0 ? i1 : i1 + this.bits - 1);
    }

    getInfo(arr: string[]): void {
        super.getInfo(arr);
        if (ChipElm.app.developerMode)
            appendInfoLine(arr, `Q: ${digitalStateTextForOutput(this, 0)}`);
    }

    /** Seeds every shift-chain stage (see digitalSynthesis() below) from the restored `data`
     * array. dumpXmlState()/undumpXml() above always normalize a save to dataIndex===0 (data[i]
     * rotated so it reads the same as if the register had just been loaded and then clocked i
     * times), and digitalSynthesis()'s own stage[k]===data[bits-1-k] invariant (see its docstring)
     * holds at dataIndex===0 same as any other time - so this can seed straight from data[] with
     * no rotation math of its own. */
    digitalInitialState(): { pin: number, value: number }[] | null {
        if (this.data.length !== this.bits) return null;
        const entries: { pin: number, value: number }[] = [];
        for (let k = 0; k < this.bits; k++)
            entries.push({ pin: this.stagePin(k), value: this.data[this.bits - 1 - k] ? 1 : 0 });
        if (this.invOutPinIndex >= 0)
            entries.push({ pin: this.invOutPinIndex + 1, value: this.data[0] ? 0 : 1 });
        return entries;
    }

    /** Models execute()'s circular data[]/dataIndex buffer as a genuine `bits`-stage shift chain
     * instead - stage k===0 is fed by the serial input (SER, or a fixed 0 when !hasNewBhvr(), same
     * as execute()'s `hasNewBhvr() && pins[3].value` term), each later stage k shifts in its
     * predecessor's own value, and the LAST stage (bits-1) drives the real Q pin directly. LD
     * (edge-triggered here, unlike a real 74165's async LEVEL-sensitive SH//LD - matches this
     * element's own execute(), which only reacts to LD's rising edge) loads every stage from its
     * own parallel data pin, taking priority over a same-tick CLK edge exactly like execute()'s
     * sequential LD-then-CLK if-blocks.
     *
     * Why this reproduces execute()'s circular-buffer output bit-for-bit: right after a load,
     * execute() sets Q (data[0]) to the MSB and, after w clocks, Q=data[w] - i.e. the visible
     * output walks data[] in ascending index order while dataIndex tracks "how many clocks since
     * load". A genuine physical chain shows the SAME sequence with the stages numbered in
     * REVERSE (stage bits-1, nearest Q, loaded from data[0]/the MSB; stage 0, nearest the serial
     * input, loaded from data[bits-1]/the LSB) - each clock hop moves data[0..w] one stage closer
     * to Q, so Q reads data[w] after w clocks either way. This still holds once the register is
     * running past the initial load, not just for the first `bits` clocks: at any dataIndex,
     * execute()'s own state satisfies stage[k] === data[(dataIndex + bits-1-k) % bits] - verified
     * by induction on both models stepping together - which collapses to stage[k]===data[bits-1-k]
     * at dataIndex===0 (right after any load), the same relation digitalInitialState() above
     * relies on.
     *
     * The options (new behavior only) change each stage's logic, not the chain:
     *   - Synchronous Load: on the clock edge, load if /LD is low, else shift (LD is then a plain
     *     input, not an event pin), as on the 74166/74195.
     *   - Clear Pin: /CLR low forces the stage to 0, asynchronously (a level input, checked on
     *     every evaluation).
     *   - Clock Inhibit Pin: the stages clock off GCLK = CLK OR INH, an internal 1ns cell, as
     *     on the 74166.
     *   - Parallel Outputs: the stages are the Qk posts themselves (see stagePin()).
     *   - Inverted Output: a duplicate of the last stage that drives its complement, so /Q has
     *     the same delay as Q rather than an inverter's worth more. */
    digitalSynthesis(): DigitalSynthesis {
        const postCount = this.getPostCount();
        const pinMap = new Map<number, number>();
        for (let i = 0; i < postCount; i++) pinMap.set(i, i + 1);

        const bits = this.bits;
        const ldPin = PisoShiftElm.LD_PIN;
        const serPin = this.hasNewBhvr() ? 4 : 0;
        const sync = this.syncLoad();
        const clrPin = this.clearPinIndex >= 0 ? this.clearPinIndex + 1 : 0;
        const desc: ChipDesc[] = [];

        let clkPin = PisoShiftElm.CLK_PIN;
        if (this.inhibitPinIndex >= 0) {
            const rawClk = clkPin, inhPin = this.inhibitPinIndex + 1;
            const gclk = clkPin = this.freeInternalPin();
            desc.push(chipStart((pin) => { pin[gclk] = pin[rawClk] | pin[inhPin]; })
                .inputPins(rawClk, inhPin).outputPin(gclk).outputDelayNs(1.0, 1.0));
        }

        // one stage cell; `invert` makes the /Q duplicate of the last stage
        const stage = (k: number, out: number, invert: boolean) => {
            const loadSrc = this.dataPin(bits - 1 - k);
            const serialSrc = k === 0 ? serPin : this.stagePin(k - 1);
            const x = invert ? 1 : 0;
            const logic: ChipLogic = (pin, prevPin, eventPin) => {
                let bit: number;
                if (clrPin && !pin[clrPin]) bit = 0;
                else if (sync) {
                    if (posEdge(pin, eventPin, clkPin)) bit = !pin[ldPin] ? pin[loadSrc] : serialSrc ? pin[serialSrc] : 0;
                    else bit = prevPin[out] ^ x;
                } else if (posEdge(pin, eventPin, ldPin)) bit = pin[loadSrc];
                else if (posEdge(pin, eventPin, clkPin)) bit = serialSrc ? pin[serialSrc] : 0;
                else bit = prevPin[out] ^ x;
                pin[out] = bit ^ x;
            };
            const inPins = [ldPin, clkPin, loadSrc];
            if (serialSrc) inPins.push(serialSrc);
            if (clrPin) inPins.push(clrPin);
            // (/Q starts high, matching an all-zero register until digitalInitialState() seeds it)
            return chipStart(logic).inputPins(...inPins).eventPins(...(sync ? [clkPin] : [ldPin, clkPin]))
                .outputPin(out).prevOutputPin(out).initialOutput(x).outputDelayNs(15.0, 15.0);
        };
        for (let k = 0; k < bits; k++)
            desc.push(stage(k, this.stagePin(k), false));
        if (this.invOutPinIndex >= 0)
            desc.push(stage(bits - 1, this.invOutPinIndex + 1, true));
        return { desc, pinMap, queueSize: this.queueSize, optimizationDisabled: this.optimizationDisabled };
    }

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

    /** edit index of "Event Queue Size" ("Disable Optimization" is next): after the options,
     * which only new-behavior elements have */
    private queueEditIndex(): number { return this.hasNewBhvr() ? PisoShiftElm.OPTIONS.length + 1 : 1; }

    getChipEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("# of Bits", this.bits, 1, 1).setDimensionless().setStructural();
        if (this.hasNewBhvr() && n >= 1 && n <= PisoShiftElm.OPTIONS.length) {
            const [f, label] = PisoShiftElm.OPTIONS[n - 1];
            const ei = new EditInfo("", 0, -1, -1);
            ei.checkbox = new Checkbox(label, (this.flags & f) !== 0);
            return ei.setStructural();
        }
        if (n === this.queueEditIndex())
            return queueSizeEditInfo(this.queueSize);
        if (n === this.queueEditIndex() + 1)
            return disableOptimizationEditInfo(this.optimizationDisabled);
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
        if (n === this.queueEditIndex()) {
            const qs = parseQueueSizeEdit(ei);
            if (qs !== null) this.queueSize = qs;
        }
        if (n === this.queueEditIndex() + 1)
            this.optimizationDisabled = ei.checkbox!.getState();
    }
}
