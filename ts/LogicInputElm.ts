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

import { SwitchElm } from "./SwitchElm";
import { CircuitElm } from "./CircuitElm";
import { CircuitNode } from "./CircuitNode";
import { Graphics } from "./Graphics";
import { Font } from "./Font";
import { StringTokenizer } from "./StringTokenizer";
import { EditInfo } from "./EditInfo";
import { Checkbox } from "./Checkbox";
import { Rectangle } from "./Rectangle";
import { WireRouter } from "./WireRouter";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { appendInfoLine, digitalStateTextForOutput } from "./digital/DigitalGraphBuilder";
import { sourceCell, pushSourceValue } from "./digital/nativeKinds";
import type { ChipDesc } from "./digital/chip_desc";
import type { EngineChip } from "./digital/engine";
import type { DigitalSynthesis } from "./digital/DigitalGraphBuilder";
import { parseFloatStrict } from "./NumberParse";

export class LogicInputElm extends SwitchElm {
    static readonly FLAG_TERNARY = 1;
    static readonly FLAG_NUMERIC = 2;
    // (4 is SwitchElm.FLAG_LABEL)
    static readonly FLAG_TRISTATE = 8;
    // position when a tri-state input isn't driving its output
    static readonly POS_X = 2;
    hiV: number;
    loV: number;
    // whether we had a voltage source as of the last analysis.  position may have changed since
    // (e.g. from a JavaScript time step hook), but the matrix is still set up for this
    private driving: boolean = true;
    private outputV: number = 0;

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xa: number, ya: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined) {
            super(xa, ya, false);
            this.hiV = 5;
            this.loV = 0;
        } else {
            super(xa, ya, xb, yb!, f!, st!);
            try {
                this.hiV = parseFloatStrict(st!.nextToken());
                this.loV = parseFloatStrict(st!.nextToken());
            } catch (e) {
                this.hiV = 5;
                this.loV = 0;
            }
            this.setPosCount();
        }
    }

    isTernary(): boolean { return (this.flags & LogicInputElm.FLAG_TERNARY) !== 0; }
    isNumeric(): boolean { return (this.flags & (LogicInputElm.FLAG_TERNARY | LogicInputElm.FLAG_NUMERIC)) !== 0; }

    // A user-toggleable digital source - the other one besides RailElm's DC/clock rails.
    // Ternary mode is a genuine 3-level voltage, not a boolean, so it's excluded - same scope
    // restriction RailElm places on its own non-square/non-DC waveforms. A tri-state input set to
    // X isn't a source at all: it's left out of the netlist, so its node is whatever else drives it.
    isDigitalSource(): boolean { return !this.isTernary() && !this.isDisconnected(); }

    private digitalHigh(): boolean { return this.position !== 0; }

    /** The analog voltage syncDigitalToNodes() should write back for a
     * given boolean state - see RailElm.getDigitalVoltage() for why this
     * is duck-typed rather than that function special-casing RailElm's
     * own fields. */
    getDigitalVoltage(v: boolean): number { return v ? this.hiV : this.loV; }

    /** Phase 2 (see noble-stirring-rabin.md): unlike RailElm's DC tie (a genuine constant, bound
     * straight to _VCC/_GND - see DigitalTieSource), this value changes live via toggle() below,
     * so it needs its own tiny zero-input CUSTOM_CHIP rather than a shared sentinel. Its
     * customUpdate mirrors dice-ts's own chips/input.ts digitalInput() pattern: only ever
     * schedules a 0-delay self-event (letting Chip.updateOutput()'s generic output^=1 apply the
     * flip) when the desired value actually differs from the chip's current output. Called once
     * at Circuit-construction time (Chip.initialize()) for the correct initial value, and again
     * from toggle() below for every live click - same function either way. */
    private static pushDigitalValue(chip: EngineChip, high: boolean): void {
        pushSourceValue(chip, high);
    }

    /** Set by whoever builds the digital graph (DigitalGraphBuilder.buildDigitalCircuit()'s
     * chipsByElm) to this element's own synthesized Chip, so toggle() below has something to
     * push a live value change into. null until then (or for a ternary or disconnected
     * LogicInputElm, which isDigitalSource() excludes from the netlist entirely). */
    digitalChip: EngineChip | null = null;

    digitalSynthesis(): DigitalSynthesis | null {
        if (!this.isDigitalSource()) return null;
        const desc: ChipDesc[] = [
            sourceCell(() => this.digitalHigh()).outputPin(1),
        ];
        return { desc, pinMap: new Map([[0, 1]]) };
    }

    /** SwitchElm.toggle() (called from MouseManager.doSwitch() on click)
     * updates this.position, but MouseManager deliberately skips
     * needAnalyze() for a LogicInputElm specifically (toggling one
     * shouldn't force a full re-stamp/rewire) - so nothing else re-derives
     * the digital graph's view of this source's value. This is the only
     * place a live toggle actually gets noticed downstream in digital
     * mode - pushing straight into this.digitalChip (set once by
     * SimulationManager.initDigitalCircuit() - see that field's own
     * docstring) is the whole mechanism. */
    toggle(): void {
        super.toggle();
        // a tri-state input's toggle reanalyzes (see toggleNeedsAnalyze()), which adds or removes
        // the source
        if (!this.isDigitalSource() || this.toggleNeedsAnalyze()) return;
        if (this.digitalChip) LogicInputElm.pushDigitalValue(this.digitalChip, this.digitalHigh());
    }

    // L, H, and X (disconnected), unlike ternary, which has three voltage levels
    isTriState(): boolean { return (this.flags & LogicInputElm.FLAG_TRISTATE) !== 0; }
    isDisconnected(): boolean { return this.isTriState() && this.position === LogicInputElm.POS_X; }

    private setPosCount(): void {
        this.posCount = (this.isTernary() || this.isTriState()) ? 3 : 2;
        // a momentary switch goes back by toggling again, which needs two positions
        if (this.posCount !== 2)
            this.momentary = false;
    }

    // set FLAG_TERNARY, FLAG_TRISTATE, or neither (0).  They use the third position
    // differently, so only one is allowed
    private setThreePositionFlag(flag: number): void {
        this.flags &= ~(LogicInputElm.FLAG_TERNARY | LogicInputElm.FLAG_TRISTATE);
        this.flags |= flag;
        this.setPosCount();
        this.position = Math.min(this.position, this.posCount - 1);
    }

    // normally doStep() picks up the new voltage, but going to or from X adds or removes
    // the voltage source
    toggleNeedsAnalyze(): boolean { return this.isTriState(); }

    getDumpType(): number { return 'L'.charCodeAt(0); }
    showPropertiesOnCreate(): boolean { return false; }

    dumpXml(doc: Document, elem: Element): void {
        super.dumpXml(doc, elem);
        if (this.hiV !== 5)
            CircuitXMLSerializer.dumpAttr(elem, "hi", this.hiV);
        if (this.loV !== 0)
            CircuitXMLSerializer.dumpAttr(elem, "lo", this.loV);
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        super.undumpXml(xml);
        this.hiV = xml.parseDoubleAttr("hi", this.hiV);
        this.loV = xml.parseDoubleAttr("lo", this.loV);
        this.setPosCount();
    }

    getPostCount(): number { return 1; }

    setPoints(): void {
        super.setPoints();
        this.lead1 = this.interpPoint(this.point1, this.point2, 1 - 12/this.dn);
    }

    draw(g: Graphics): void {
        g.save();
        const f = new Font("SansSerif", Font.BOLD, 20);
        g.setFont(f);
        g.setColor(this.needsHighlight() ? CircuitElm.selectColor : CircuitElm.whiteColor);
        let s = this.position === 0 ? "L" : "H";
        if (this.isNumeric())
            s = "" + this.position;
        if (this.isDisconnected())
            s = "X";
        this.setBbox(this.point1, this.lead1!, 0);
        this.drawCenteredText(g, s, this.x2, this.y2, true);
        this.setVoltageColor(g, this.nodes[0].v);
        CircuitElm.drawThickLine(g, this.point1, this.lead1!);
        this.updateDotCount();
        this.drawDots(g, this.point1, this.lead1!, -this.curcount);
        this.drawPosts(g);
        g.restore();
    }

    getSwitchRect(): Rectangle {
        return new Rectangle(this.x2 - 10, this.y2 - 10, 20, 20);
    }

    setCurrent(vs: any, c: number): void { this.current = c; }
    calculateCurrent(): void {
        // no voltage source to set it
        if (!this.driving)
            this.current = 0;
    }

    stamp(): void {
        if (!this.driving)
            return;
        CircuitElm.sim.stampVoltageSource(CircuitNode.ground, this.nodes[0], this.voltSource);
    }

    isLogicInputElm(): boolean { return true; }
    isWireEquivalent(): boolean { return false; }
    isRemovableWire(): boolean { return false; }

    doStep(): void {
        if (!this.driving)
            return;
        // (if we were just disconnected, hold the output until we're analyzed again)
        if (this.isTernary())
            this.outputV = this.loV + this.position * (this.hiV - this.loV) * .5;
        else if (!this.isDisconnected())
            this.outputV = (this.position === 0) ? this.loV : this.hiV;
        CircuitElm.sim.updateVoltageSource(CircuitNode.ground, this.nodes[0], this.voltSource, this.outputV);
    }

    getVoltageSourceCount(): number { return this.isDisconnected() ? 0 : 1; }
    getVoltageDiff(): number { return this.nodes[0].v; }
    getElmType(): string { return "logic input"; }

    getInfo(arr: string[]): void {
        arr[0] = "logic input";
        arr[1] = (this.position === 0) ? "low" : "high";
        if (this.isNumeric())
            arr[1] = "" + this.position;
        if (this.isDisconnected())
            arr[1] = "hi-Z";
        arr[1] += " (" + CircuitElm.getVoltageText(this.nodes[0].v) + ")";
        arr[2] = "I = " + CircuitElm.getCurrentText(this.getCurrent());
        if (this.isDigitalSource() && CircuitElm.app.developerMode)
            appendInfoLine(arr, "opt: " + digitalStateTextForOutput(this, 0));
    }

    hasGroundConnection(n1: number): boolean { return !this.isDisconnected(); }

    getEditInfo(n: number): EditInfo | null {
        if (n === 0) {
            const ei = new EditInfo("", 0, 0, 0);
            ei.checkbox = new Checkbox("Momentary Switch", this.momentary);
            return ei;
        }
        if (n === 1)
            return new EditInfo("High Logic Voltage", this.hiV, 10, -10).setUnitStep();
        if (n === 2)
            return new EditInfo("Low Voltage", this.loV, 10, -10).setUnitStep();
        if (n === 3) {
            const ei = new EditInfo("", 0, 0, 0);
            ei.checkbox = new Checkbox("Numeric", this.isNumeric());
            return ei;
        }
        if (n === 4) {
            const ei = new EditInfo("", 0, 0, 0);
            ei.checkbox = new Checkbox("Ternary", this.isTernary());
            return ei;
        }
        if (n === 5)
            return EditInfo.createCheckbox("Tri-State", this.isTriState());
        if (n === 6)
            return this.getKeyShortcutEditInfo();
        return null;
    }

    setEditValue(n: number, ei: EditInfo): void {
        if (n === 0) {
            this.momentary = ei.checkbox.getState();
            if (this.momentary)
                this.setThreePositionFlag(0);
            ei.newDialog = true;
        }
        if (n === 1)
            this.hiV = ei.value;
        if (n === 2)
            this.loV = ei.value;
        if (n === 3) {
            if (ei.checkbox.getState())
                this.flags |= LogicInputElm.FLAG_NUMERIC;
            else {
                // ternary is always numeric
                this.flags &= ~LogicInputElm.FLAG_NUMERIC;
                if (this.isTernary())
                    this.setThreePositionFlag(0);
            }
            ei.newDialog = true;
        }
        if (n === 4 || n === 5) {
            const flag = (n === 4) ? LogicInputElm.FLAG_TERNARY : LogicInputElm.FLAG_TRISTATE;
            this.setThreePositionFlag(ei.checkbox.getState() ? flag : 0);
            ei.newDialog = true;
        }
        if (n === 6)
            this.setKeyShortcutEditValue(ei);
    }

    addRoutingObstacle(router: WireRouter): void {
        router.addWire(this.point1.x, this.point1.y, this.lead1!.x, this.lead1!.y);
        router.addObstacle(this.x2 - 10, this.y2 - 10, this.x2 + 10, this.y2 + 10);
    }

    getShortcut(): number { return 'i'.charCodeAt(0); }

    // set the input from JavaScript: false/0 = low, true/1 = high (0..2 if ternary,
    // 2 = disconnected if tri-state)
    setPositionJS(p: number | boolean): void {
        let pos = (typeof p === "boolean") ? (p ? 1 : 0) : Math.round(p);
        pos = Math.max(0, Math.min(this.posCount - 1, pos));
        if (pos === this.position)
            return;
        this.position = pos;
        if (this.toggleNeedsAnalyze())
            CircuitElm.app.needAnalyze();   // rebuilds the digital graph, which reads position
        else {
            // no reanalysis needed, doStep() picks up the new voltage (digital mode: push it like toggle())
            if (this.isDigitalSource() && this.digitalChip)
                LogicInputElm.pushDigitalValue(this.digitalChip, this.digitalHigh());
            CircuitElm.app.repaint();
        }
    }

    addJSMethods(): void {
        super.addJSMethods();
        const p = this._jsProxy!;
        p['setPosition'] = (v: number | boolean) => this.setPositionJS(v);
        p['toggle']      = () => this.setPositionJS((this.position + 1) % this.posCount);
    }

    getCurrentIntoNode(n: number): number { return this.current; }

    validate(): boolean {
        this.driving = !this.isDisconnected();
        return !this.driving || this.validateRailNode(0);
    }
}
