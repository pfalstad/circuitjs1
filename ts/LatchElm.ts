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
import { VoltageSource } from "./VoltageSource";
import { StringTokenizer } from "./StringTokenizer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { EditInfo } from "./EditInfo";
import { Choice } from "./Choice";
import { Checkbox } from "./Checkbox";
import { appendInfoLine, digitalStateTextForOutput, digitalOutputPosts, digitalOutputPin } from "./digital/DigitalGraphBuilder";
import type { DigitalInitialState } from "./digital/DigitalGraphBuilder";
import { chipStart, POS_EDGE_PIN as posEdge } from "./digital/chip_desc";
import type { ChipDesc, ChipLogic } from "./digital/chip_desc";
import type { DigitalSynthesis } from "./digital/DigitalGraphBuilder";
import { gateDelayLH, gateDelayHL } from "./digital/constants";

export class LatchElm extends ChipElm implements DigitalInitialState {
    static readonly FLAG_STATE = 2;
    static readonly FLAG_NO_EDGE = 4;
    static readonly FLAG_RESET = 8;
    static readonly FLAG_SET = 16;
    // enable mode stored in bits 5-6: 0=none, 1=one each, 2=two each
    static readonly FLAG_ENABLE_MASK = 32 | 64;
    static readonly FLAG_ENABLE_SHIFT = 5;
    static readonly FLAG_RESET_INVERT = 128;

    hasReset(): boolean { return (this.flags & LatchElm.FLAG_RESET) !== 0; }
    hasSet(): boolean { return (this.flags & LatchElm.FLAG_SET) !== 0; }
    resetActiveLow(): boolean { return (this.flags & LatchElm.FLAG_RESET_INVERT) !== 0; }
    enableMode(): number { return (this.flags & LatchElm.FLAG_ENABLE_MASK) >> LatchElm.FLAG_ENABLE_SHIFT; }
    inputEnableCount(): number { return this.enableMode(); }
    outputEnableCount(): number { return this.enableMode(); }
    hasOutputEnable(): boolean { return this.enableMode() > 0; }

    // pin indices, set by setupPins().  "declare" so that no field initializer resets
    // them after super() has already called setupPins()
    declare loadPin: number;
    declare resetPin: number;
    declare setPin: number;
    declare ie1Pin: number;
    declare ie2Pin: number;
    declare oe1Pin: number;
    declare oe2Pin: number;
    declare intNodes: number;
    vSources: VoltageSource[] | null = null;

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xxOrXa: number, yyOrYa: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined) {
            super(xxOrXa, yyOrYa);
            this.flags |= LatchElm.FLAG_STATE;
            this.setupPins();
        } else {
            super(xxOrXa, yyOrYa, xb, yb!, f!, st!);

            // add FLAG_STATE flag to old latches so their state gets saved
            if ((this.flags & LatchElm.FLAG_STATE) === 0) {
                this.flags |= LatchElm.FLAG_STATE;
                this.setupPins();
            }
            this.restoreOutputValues();
        }
    }
    getChipName(): string { return this.isEdgeTriggered() ? "Register" : "Latch"; }
    needsBits(): boolean { return true; }
    allowBus(): boolean { return true; }
    isEdgeTriggered(): boolean { return (this.flags & LatchElm.FLAG_NO_EDGE) === 0; }
    nonLinear(): boolean { return this.hasOutputEnable(); }

    setupPins(): void {
        this.sizeX = 2;
        const ieCount = this.inputEnableCount();
        const oeCount = this.outputEnableCount();
        const extraLeftPins = (this.hasReset() ? 1 : 0) + (this.hasSet() ? 1 : 0) + ieCount;
        const extraRightPins = oeCount;
        const bitsY = this.useBus() ? 1 : this.bits;
        this.sizeY = Math.max(bitsY + 1 + extraLeftPins, bitsY + extraRightPins);
        this.pins = new Array(this.getPostCount());
        this.makeBitPins(this.bits, 0, ChipElm.SIDE_W, 0, "I", false, false, false);
        this.makeBitPins(this.bits, 0, ChipElm.SIDE_E, this.bits, "O", !this.hasOutputEnable(), (this.flags & LatchElm.FLAG_STATE) !== 0, false);
        // a 1-bit latch is a plain D latch / flip-flop: D and Q, not I0 and O0
        if (this.bits === 1 && !this.useBus()) {
            this.pins[0].text = "D";
            this.pins[1].text = "Q";
        }
        let pinIndex = this.bits * 2;
        let leftPos = bitsY;
        let rightPos = bitsY;

        this.pins[this.loadPin = pinIndex++] = new Pin(this, leftPos++, ChipElm.SIDE_W, this.isEdgeTriggered() ? "" : "Ld");
        this.pins[this.loadPin].clock = this.isEdgeTriggered();
        if (this.hasReset()) {
            this.pins[this.resetPin = pinIndex++] = new Pin(this, leftPos++, ChipElm.SIDE_W, "R");
            this.pins[this.resetPin].lineOver = this.resetActiveLow();
        }
        if (this.hasSet())
            this.pins[this.setPin = pinIndex++] = new Pin(this, leftPos++, ChipElm.SIDE_W, "S");
        rightPos = leftPos;
        if (ieCount >= 1) {
            this.pins[this.ie1Pin = pinIndex++] = new Pin(this, leftPos++, ChipElm.SIDE_W, "IE");
            this.pins[this.ie1Pin].lineOver = true;
        }
        if (ieCount >= 2) {
            this.pins[this.ie2Pin = pinIndex++] = new Pin(this, leftPos++, ChipElm.SIDE_W, "IE");
            this.pins[this.ie2Pin].lineOver = true;
        }
        if (oeCount >= 1) {
            this.pins[this.oe1Pin = pinIndex++] = new Pin(this, rightPos++, ChipElm.SIDE_E, "OE");
            this.pins[this.oe1Pin].lineOver = true;
        }
        if (oeCount >= 2) {
            this.pins[this.oe2Pin = pinIndex++] = new Pin(this, rightPos++, ChipElm.SIDE_E, "OE");
            this.pins[this.oe2Pin].lineOver = true;
        }
        this.intNodes = pinIndex;
        this.allocNodes();
    }

    lastLoad: boolean = false;
    outputValues: boolean[] | null = null;

    lastOutputValues(): boolean[] {
        if (this.outputValues === null)
            this.outputValues = new Array(this.bits).fill(false);
        return this.outputValues;
    }

    restoreOutputValues(): void {
        const ov = this.lastOutputValues();
        for (let i = 0; i !== this.bits; i++)
            ov[i] = this.pins[i + this.bits].value;
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        super.undumpXml(xml);
        this.restoreOutputValues();
    }

    reset(): void {
        super.reset();
        this.outputValues = null;
    }

    loadClock(): void { this.lastLoad = this.pins[this.loadPin].value; }

    // execute() is used by ChipElm.doStep() when there's no output enable.
    // when output enable is present, we override doStep() entirely.
    execute(): void {
        this.doLoad();
        for (let i = 0; i !== this.bits; i++)
            this.pins[i + this.bits].value = this.lastOutputValues()[i];
    }

    // shared load logic
    doLoad(): void {
        // (lastOutputValues() recreates the array if reset() cleared it)
        const ov = this.lastOutputValues();
        if (this.hasSet() && this.pins[this.setPin].value) {
            for (let i = 0; i !== this.bits; i++)
                ov[i] = true;
            this.lastLoad = this.pins[this.loadPin].value;
            return;
        }
        if (this.hasReset() && (this.pins[this.resetPin].value !== this.resetActiveLow())) {
            for (let i = 0; i !== this.bits; i++)
                ov[i] = false;
            this.lastLoad = this.pins[this.loadPin].value;
            return;
        }
        let inputEnabled = true;
        if (this.inputEnableCount() >= 1 && this.pins[this.ie1Pin].value)
            inputEnabled = false;
        if (this.inputEnableCount() >= 2 && this.pins[this.ie2Pin].value)
            inputEnabled = false;
        if (inputEnabled && this.pins[this.loadPin].value && (!this.isEdgeTriggered() || !this.lastLoad))
            for (let i = 0; i !== this.bits; i++)
                ov[i] = this.pins[i].value;
        this.lastLoad = this.pins[this.loadPin].value;
    }

    /** DigitalInitialState - see its own docstring. Each output post IS its own state cell (see
     * digitalSynthesis() below, same direct-output convention as CounterElm's
     * digitalSynthesisWholeRegister()/digitalSynthesisRipple()), so digitalOutputPin() names the
     * right pin directly - no separate internal state pin to translate through. this.pins[post]
     * already holds what ChipElm.undumpXml()/restoreOutputValues() restored, so an imported latch
     * resumes at its saved value instead of restarting cleared. */
    digitalInitialState(): { pin: number, value: number }[] | null {
        return digitalOutputPosts(this).map(post => ({ pin: digitalOutputPin(this, post)!, value: this.pins[post].value ? 1 : 0 }));
    }

    getInfo(arr: string[]): void {
        super.getInfo(arr);
        if (ChipElm.app.developerMode) {
            let k = 0;
            for (const pin of this.pins) {
                if (!pin.output) continue;
                appendInfoLine(arr, `${pin.text}: ${digitalStateTextForOutput(this, k)}`);
                k++;
            }
        }
    }

    /** Tri-state output-enable mode (hasOutputEnable()) stamps a real resistor/high-Z network
     * onto the Q pins (see doStep()/stamp() below) - there's no bus/high-Z concept in the digital
     * engine at all yet, so such a latch simply isn't representable here (null, per
     * DigitalSynthesis's own "not a digital source right now" convention) and falls back to the
     * analog path. Otherwise each bit is its own single-cell state machine, exactly like
     * CounterElm's direct-output bit-cells: no separate buffer is needed since a latch's Q pin has
     * no /Q sibling and no cross-bit dependency the way DFlipFlopElm/JKFlipFlopElm's shared master
     * cell does (see their own docstrings for why THEY need the indirection).
     *
     * Level-sensitive ("Latch") mode needs no eventPins at all: `pin[Qpin] = enabled ? pin[Dpin] :
     * prevPin[Qpin]` is a pure function of currently-live inputs (the classic mux-with-feedback
     * model of a transparent latch), so it's already a plain combinational LUT cell that
     * re-evaluates on any input change - matching doLoad()'s own "copy every step the load pin is
     * high, whatever bits[i] is doing" semantics exactly, transfers included mid-level rather than
     * only at a detected edge. Edge-triggered ("Register") mode instead gates the copy on
     * posEdge(Ldpin), matching doLoad()'s own `!this.lastLoad` rising-edge guard. Set/Reset (when
     * present) are checked first in both modes, exactly per doLoad()'s own priority (Set, then
     * Reset, then the load/edge logic) - both async overrides regardless of load/enable state. */
    digitalSynthesis(): DigitalSynthesis | null {
        if (this.hasOutputEnable()) return null;

        const bits = this.bits;
        const postCount = this.getPostCount();
        const pinMap = new Map<number, number>();
        for (let i = 0; i < postCount; i++) pinMap.set(i, i + 1);

        const Ldpin = this.loadPin + 1;
        const hasR = this.hasReset(), hasS = this.hasSet();
        const Rpin = hasR ? this.resetPin + 1 : 0;
        const Spin = hasS ? this.setPin + 1 : 0;
        const ieCount = this.inputEnableCount();
        const IE1pin = ieCount >= 1 ? this.ie1Pin + 1 : 0;
        const IE2pin = ieCount >= 2 ? this.ie2Pin + 1 : 0;
        const invertBit = this.resetActiveLow() ? 1 : 0;
        const edgeTriggered = this.isEdgeTriggered();

        const desc: ChipDesc[] = [];
        for (let w = 0; w < bits; w++) {
            const Dpin = w + 1;
            const Qpin = bits + w + 1;

            const stateIn: number[] = [Dpin, Ldpin];
            if (hasR) stateIn.push(Rpin);
            if (hasS) stateIn.push(Spin);
            if (ieCount >= 1) stateIn.push(IE1pin);
            if (ieCount >= 2) stateIn.push(IE2pin);

            const logic: ChipLogic = (pin, prevPin, eventPin) => {
                const isSet = hasS ? pin[Spin] : 0;
                const isReset = hasR ? (pin[Rpin] ^ invertBit) : 0;
                let inputEnabled = 1;
                if (ieCount >= 1 && pin[IE1pin]) inputEnabled = 0;
                if (ieCount >= 2 && pin[IE2pin]) inputEnabled = 0;

                if (isSet) pin[Qpin] = 1;
                else if (isReset) pin[Qpin] = 0;
                else {
                    const load = edgeTriggered ? posEdge(pin, eventPin, Ldpin) : pin[Ldpin] !== 0;
                    pin[Qpin] = (inputEnabled && load) ? pin[Dpin] : prevPin[Qpin];
                }
            };

            const builder = chipStart(logic).inputPins(...stateIn).outputPin(Qpin).prevOutputPin(Qpin);
            if (edgeTriggered) builder.eventPins(Ldpin);
            // no dice-ts reference part for a generic width latch/register. A transparent latch
            // is gate-like (it stands for a pass transistor and its storage node in NMOS
            // circuits), so it takes the default gate delay, as TriStateElm does; a register
            // reuses DFlipFlopElm's state-cell delay as a placeholder
            desc.push(edgeTriggered ? builder.outputDelayNs(10.0, 10.0) : builder.outputDelayS(gateDelayLH, gateDelayHL));
        }
        return { desc, pinMap };
    }

    startIteration(): void {
        if (!this.hasOutputEnable()) {
            super.startIteration();
            return;
        }
        for (let i = 0; i < this.getPostCount(); i++) {
            const p = this.pins[i];
            if (!p.output)
                p.value = this.nodes[i].v > this.getThreshold();
        }
        if (!this.skipAfterLoad())
            this.doLoad();
    }

    doStep(): void {
        if (!this.hasOutputEnable()) {
            super.doStep();
            return;
        }

        let outputEnabled = true;
        if (this.outputEnableCount() >= 1 && this.pins[this.oe1Pin].value)
            outputEnabled = false;
        if (this.outputEnableCount() >= 2 && this.pins[this.oe2Pin].value)
            outputEnabled = false;

        for (let i = 0; i < this.bits; i++) {
            const v = this.lastOutputValues()[i] ? this.highVoltage : 0;
            CircuitElm.sim.updateVoltageSource(CircuitNode.ground, this.nodes[this.intNodes + i], this.vSources![i], v);
            if (outputEnabled)
                CircuitElm.sim.stampResistor(this.nodes[this.intNodes + i], this.nodes[this.bits + i], 1);
            else
                CircuitElm.sim.stampResistor(this.nodes[this.bits + i], CircuitNode.ground, 1e8);
        }
    }

    stamp(): void {
        if (!this.hasOutputEnable()) {
            super.stamp();
            return;
        }
        for (let i = 0; i < this.bits; i++) {
            CircuitElm.sim.stampVoltageSource(CircuitNode.ground, this.nodes[this.intNodes + i], this.vSources![i]);
            CircuitElm.sim.stampNonLinear(this.nodes[this.intNodes + i]);
            CircuitElm.sim.stampNonLinear(this.nodes[this.bits + i]);
        }
    }

    getVoltageSourceCount(): number { return this.bits; }

    getInternalNodeCount(): number {
        return this.hasOutputEnable() ? this.bits : 0;
    }

    setVoltageSource(j: number, vs: VoltageSource): void {
        if (this.hasOutputEnable()) {
            if (this.vSources === null || this.vSources.length !== this.bits)
                this.vSources = new Array(this.bits);
            this.vSources[j] = vs;
            vs.setNodes(CircuitNode.ground, this.nodes[this.intNodes + j]);
        } else {
            super.setVoltageSource(j, vs);
        }
    }

    getMatrixConnection(n1: number, n2: number): boolean {
        if (this.hasOutputEnable()) {
            for (let i = 0; i < this.bits; i++)
                if (this.comparePair(n1, n2, this.intNodes + i, this.bits + i))
                    return true;
        }
        return false;
    }

    getConnection(n1: number, n2: number): boolean { return false; }
    hasGroundConnection(n1: number): boolean {
        if (this.hasOutputEnable())
            return (n1 >= this.bits && n1 < this.bits * 2);
        return this.pins[n1].output;
    }

    getPostCount(): number {
        return this.bits * 2 + 1
            + (this.hasReset() ? 1 : 0) + (this.hasSet() ? 1 : 0)
            + this.inputEnableCount() + this.outputEnableCount();
    }
    getDumpType(): number { return 168; }

    showPropertiesOnCreate(): boolean { return false; }
    getChipEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("# of Bits", this.bits, 1, 1).setDimensionless().setStructural();
        if (n === 1)
            return EditInfo.createCheckbox("Edge Triggered", this.isEdgeTriggered());
        if (n === 2)
            return EditInfo.createCheckbox("Reset Pin", this.hasReset()).setStructural();
        if (n === 3)
            return EditInfo.createCheckbox("Set Pin", this.hasSet()).setStructural();
        if (n === 4) {
            const ei = new EditInfo("Enable Pins", 0);
            ei.choice = new Choice();
            ei.choice.add("None");
            ei.choice.add("1 Input/Output Enable");
            ei.choice.add("2 Input/Output Enables");
            ei.choice.select(this.enableMode());
            return ei.setStructural();
        }
        if (n === 5 && this.hasReset())
            return EditInfo.createCheckbox("Invert Reset", this.resetActiveLow());
        return null;
    }

    setChipEditValue(n: number, ei: EditInfo): void {
        if (n === 0) {
            if (ei.value >= 1 && this.bits !== Math.floor(ei.value)) {
                this.bits = Math.floor(ei.value);
                this.setupPins();
                this.setPoints();
            } else if (ei.value < 1)
                ei.setError("must be >= 1");
        }
        if (n === 1) {
            this.flags = ei.changeFlagInverted(this.flags, LatchElm.FLAG_NO_EDGE);
            this.setupPins();
            this.setPoints();
            ei.newDialog = true;
        }
        if (n === 2) {
            this.flags = ei.changeFlag(this.flags, LatchElm.FLAG_RESET);
            this.setupPins();
            this.allocNodes();
            this.setPoints();
        }
        if (n === 3) {
            this.flags = ei.changeFlag(this.flags, LatchElm.FLAG_SET);
            this.setupPins();
            this.allocNodes();
            this.setPoints();
        }
        if (n === 4) {
            const mode = ei.choice!.getSelectedIndex();
            this.flags = (this.flags & ~LatchElm.FLAG_ENABLE_MASK) | (mode << LatchElm.FLAG_ENABLE_SHIFT);
            this.setupPins();
            this.allocNodes();
            this.setPoints();
        }
        if (n === 5) {
            this.flags = ei.changeFlag(this.flags, LatchElm.FLAG_RESET_INVERT);
            this.setupPins();
            this.setPoints();
        }
    }
}
