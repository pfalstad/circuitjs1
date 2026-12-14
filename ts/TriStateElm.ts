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

import { CircuitElm } from "./CircuitElm";
import { CircuitNode } from "./CircuitNode";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { EditInfo } from "./EditInfo";
import { GateElm, disableOptimizationEditInfo } from "./GateElm";
import { Graphics } from "./Graphics";
import { Point } from "./Point";
import { Polygon } from "./Polygon";
import { StringTokenizer } from "./StringTokenizer";
import { VoltageSource } from "./VoltageSource";
import { chipStart, MAX_PINS } from "./digital/chip_desc";
import { TIMESCALE, gateDelayLH, gateDelayHL } from "./digital/constants";
import type { ChipDesc, ChipLogic } from "./digital/chip_desc";
import type { DigitalSynthesis, DigitalTriStateDriver, DigitalTriStateEnable, DigitalDriveStrength } from "./digital/DigitalGraphBuilder";
import { appendInfoLine, digitalOutputChip, digitalStateTextForOutput, digitalStateTextNew, getCurrentDigitalGraph } from "./digital/DigitalGraphBuilder";
import { WireRouter } from "./WireRouter";
import { parseFloatStrict } from "./NumberParse";

export class TriStateElm extends CircuitElm implements DigitalTriStateDriver, DigitalTriStateEnable, DigitalDriveStrength {
    resistance: number = 0;
    r_on: number;
    r_off: number;
    r_off_ground: number;
    highVoltage: number;
    busWidth: number = 1;
    optimizationDisabled = false; // see DigitalSynthesis.optimizationDisabled
    voltageSources: VoltageSource[];

    readonly FLAG_FLIP   = 1;
    readonly FLAG_FLIP_X = 2;
    readonly FLAG_FLIP_Y = 4;

    open: boolean = false;
    ps: Point;
    point3: Point;
    lead3: Point;
    busLead1: Point;
    gatePoly: Polygon;

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xa: number, ya: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        super(xa, ya, xb, yb, f);
        if (st !== undefined) {
            this.r_on = 0.1; this.r_off = 1e10; this.r_off_ground = 0; this.highVoltage = 5;
            try {
                this.r_on = parseFloatStrict(st.nextToken());
                this.r_off = parseFloatStrict(st.nextToken());
                this.r_off_ground = parseFloatStrict(st.nextToken());
                this.highVoltage = parseFloatStrict(st.nextToken());
            } catch (e) {}
        } else {
            this.r_on = 0.1; this.r_off = 1e10; this.r_off_ground = 1e8;
            this.highVoltage = GateElm.lastHighVoltage;
        }
        this.noDiagonal = true;
        this.allocNodes();
    }

    dumpXml(doc: Document, elem: Element): void {
        super.dumpXml(doc, elem);
        CircuitXMLSerializer.dumpAttr(elem, "ron", this.r_on);
        CircuitXMLSerializer.dumpAttr(elem, "roff", this.r_off);
        CircuitXMLSerializer.dumpAttr(elem, "rog", this.r_off_ground);
        CircuitXMLSerializer.dumpAttr(elem, "hi", this.highVoltage);
        if (this.busWidth !== 1)
            CircuitXMLSerializer.dumpAttr(elem, "bw", this.busWidth);
        if (this.optimizationDisabled)
            CircuitXMLSerializer.dumpAttr(elem, "nopt", true);
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        super.undumpXml(xml);
        this.r_on = xml.parseDoubleAttr("ron", this.r_on);
        this.r_off = xml.parseDoubleAttr("roff", this.r_off);
        this.r_off_ground = xml.parseDoubleAttr("rog", this.r_off_ground);
        this.highVoltage = xml.parseDoubleAttr("hi", this.highVoltage);
        this.busWidth = xml.parseIntAttr("bw", 1);
        this.optimizationDisabled = xml.parseBooleanAttr("nopt", this.optimizationDisabled);
        this.allocNodes();
    }

    getDumpType(): number { return 180; }
    getXmlDumpType(): string { return "ts"; }
    setHighVoltage(hv: number): void { this.highVoltage = hv; }

    setPoints(): void {
        super.setPoints();
        const len = 32;
        this.calcLeads(len);
        this.adjustLeadsToGrid((this.flags & this.FLAG_FLIP_X) !== 0, (this.flags & this.FLAG_FLIP_Y) !== 0);
        this.ps = new Point();
        const hs = 16;
        let ww = 16;
        if (ww > this.dn / 2) ww = Math.trunc(this.dn / 2);
        const triPoints = this.newPointArray(3);
        this.interpPoint2(this.lead1!, this.lead2!, triPoints[0], triPoints[1], 0, hs + 2);
        triPoints[2] = this.interpPoint(this.lead1!, this.lead2!, 0.5 + (ww - 2) / len);
        this.gatePoly = this.createPolygon(triPoints);
        this.busLead1 = this.interpPoint(this.point1, this.lead1!, 1 - 2 / this.dn);
        const sign = (this.flags & this.FLAG_FLIP) === 0 ? -1 : 1;
        this.point3 = this.interpPoint(this.lead1!, this.lead2!, 0.5, sign * hs);
        this.lead3  = this.interpPoint(this.lead1!, this.lead2!, 0.5, sign * (hs/2 + 2));
    }

    draw(g: Graphics): void {
        const hs = 16;
        this.setBbox(this.point1, this.point2, hs);
        this.setVoltageColor(g, this.nodes[2 * this.busWidth].v);
        CircuitElm.drawThickLine(g, this.point3, this.lead3);
        if (this.busWidth > 1) {
            this.setVoltageColor(g, this.nodes[0].v);
            CircuitElm.drawThickLine(g, this.point1, this.busLead1, 5);
            this.setVoltageColor(g, this.nodes[this.busWidth].v);
            CircuitElm.drawThickLine(g, this.lead2!, this.point2, 5);
        } else {
            this.draw2Leads(g);
        }
        g.setColor(CircuitElm.lightGrayColor);
        CircuitElm.drawThickPolygon(g, this.gatePoly);
        this.curcount = this.updateDotCountImpl(this.current, this.curcount);
        this.drawDots(g, this.lead2!, this.point2, this.curcount);
        this.drawPosts(g);
    }

    controlNode(): number { return 2 * this.busWidth; }
    internalNode(bit: number): number { return 2 * this.busWidth + 1 + bit; }

    /** One AND(control, data) cell per bit: the digital engine has no third (high-impedance)
     * state, so a disabled bit contributes a plain 0 instead of floating - see
     * DigitalTriStateDriver's own docstring in DigitalGraphBuilder.ts. Safe on its own for a
     * single driver (a pulled-down bus reads 0 when nothing drives it); when several TriStateElm/
     * SRAMElm outputs share one node, isTriStateOutput() below tells the graph builder it's safe
     * to OR them together into one synthesized bus driver instead of flagging a wiring conflict. */
    digitalSynthesis(): DigitalSynthesis {
        const n = this.busWidth;
        const controlPin = n + 1;
        const pinMap = new Map<number, number>();
        const desc: ChipDesc[] = [];

        for (let i = 0; i < n; i++) {
            const dataPin = i + 1;
            const outPin = n + 2 + i;
            const logic: ChipLogic = (pin) => { pin[outPin] = pin[dataPin] & pin[controlPin]; };
            desc.push(chipStart(logic).inputPins(dataPin, controlPin).outputPin(outPin)
                .outputDelayS(gateDelayLH, gateDelayHL));
            pinMap.set(i, dataPin);
            pinMap.set(this.busWidth + i, outPin);
        }
        pinMap.set(this.controlNode(), controlPin);

        // The enable as a cell of its own, for a charge-storing node (see DigitalTriStateEnable):
        // it falls with the data cells above and rises two ticks after them. (A delay becomes
        // max(1, trunc(seconds / TIMESCALE)) ticks - see Chip's constructor - so the rise is
        // computed from the data cells' own tick count, plus a half tick against rounding.)
        const dataRiseTicks = Math.max(1, Math.trunc(gateDelayLH / TIMESCALE));
        desc.push(chipStart((pin) => { pin[this.enablePin()] = pin[controlPin]; })
            .inputPins(controlPin).outputPin(this.enablePin())
            .outputDelayS((dataRiseTicks + 2.5) * TIMESCALE, gateDelayHL));

        return { desc, pinMap, optimizationDisabled: this.optimizationDisabled };
    }

    private enablePin(): number { return 2 * this.busWidth + 2; }

    digitalTriStateEnablePin(postIndex: number): number | null {
        return this.isTriStateOutput(postIndex) && this.enablePin() <= MAX_PINS ? this.enablePin() : null;
    }

    digitalDriveResistance(_postIndex: number): number { return this.r_on; }

    isTriStateOutput(postIndex: number): boolean {
        return postIndex >= this.busWidth && postIndex < 2 * this.busWidth;
    }

    calculateCurrent(): void {
        this.current = 0;
        for (let i = 0; i < this.busWidth; i++) {
            const intNode = this.internalNode(i);
            const outNode = this.busWidth + i;
            const current31 = (this.nodes[intNode].v - this.nodes[outNode].v) / this.resistance;
            const current10 = this.r_off_ground === 0 ? 0 : this.nodes[outNode].v / this.r_off_ground;
            this.current += current31 - current10;
        }
    }

    getCurrentIntoNode(n: number): number {
        if (n >= this.busWidth && n < 2 * this.busWidth) return this.current / this.busWidth;
        return 0;
    }

    nonLinear(): boolean { return true; }

    stamp(): void {
        for (let i = 0; i < this.busWidth; i++) {
            CircuitElm.sim.stampVoltageSource(CircuitNode.ground, this.nodes[this.internalNode(i)], this.voltageSources[i]);
            CircuitElm.sim.stampNonLinear(this.nodes[this.internalNode(i)]);
            CircuitElm.sim.stampNonLinear(this.nodes[this.busWidth + i]);
        }
    }

    doStep(): void {
        this.open = this.nodes[this.controlNode()].v < this.highVoltage * 0.5;
        this.resistance = this.open ? this.r_off : this.r_on;
        for (let i = 0; i < this.busWidth; i++) {
            const intNode = this.internalNode(i);
            const outNode = this.busWidth + i;
            CircuitElm.sim.stampResistor(this.nodes[intNode], this.nodes[outNode], this.resistance);
            if (this.r_off_ground > 0)
                CircuitElm.sim.stampResistor(this.nodes[outNode], CircuitNode.ground, this.r_off_ground);
            CircuitElm.sim.updateVoltageSource(CircuitNode.ground, this.nodes[intNode], this.voltageSources[i],
                this.nodes[i].v > this.highVoltage * 0.5 ? this.highVoltage : 0);
        }
    }

    drag(xx: number, yy: number): void {
        let flip = (xx < this.x) === (yy < this.y);
        xx = this.snapGrid(xx); yy = this.snapGrid(yy);
        if (Math.abs(this.x - xx) < Math.abs(this.y - yy)) xx = this.x;
        else { flip = !flip; yy = this.y; }
        this.flags = flip ? (this.flags | this.FLAG_FLIP) : (this.flags & ~this.FLAG_FLIP);
        super.drag(xx, yy);
    }

    getPostCount(): number { return 2 * this.busWidth + 1; }
    getInternalNodeCount(): number { return this.busWidth; }
    getVoltageSourceCount(): number { return this.busWidth; }

    setVoltageSource(n: number, v: VoltageSource): void {
        if (!this.voltageSources || this.voltageSources.length !== this.busWidth)
            this.voltageSources = new Array(this.busWidth);
        this.voltageSources[n] = v;
        v.setNodes(CircuitNode.ground, this.nodes[this.internalNode(n)]);
    }

    getMatrixConnection(n1: number, n2: number): boolean {
        for (let i = 0; i < this.busWidth; i++)
            if (this.comparePair(n1, n2, this.busWidth + i, this.internalNode(i))) return true;
        return false;
    }

    getPost(n: number): Point {
        if (n < this.busWidth)
            return this.busWidth > 1 ? new Point(this.point1.x, this.point1.y, n) : this.point1;
        if (n < 2 * this.busWidth)
            return this.busWidth > 1 ? new Point(this.point2.x, this.point2.y, n - this.busWidth) : this.point2;
        return this.point3;
    }

    getPostWidth(n: number): number { return n < 2 * this.busWidth ? this.busWidth : 1; }

    // block the whole triangle (it's 2*hs+4 tall), including the control lead.  The
    // control post is on the edge of the obstacle, so wires can still reach it from outside.
    addRoutingObstacle(router: WireRouter): void {
        this.addRoutingObstacleWithLeads(router, 16);
    }

    getInfo(arr: string[]): void {
        arr[0] = "tri-state buffer";
        if (this.busWidth > 1) arr[0] += " (" + this.busWidth + ")";
        arr[1] = this.open ? "open" : "closed";
        arr[2] = "Vd = " + CircuitElm.getVoltageDText(this.getVoltageDiff());
        arr[3] = "I = " + CircuitElm.getCurrentDText(this.getCurrent());
        arr[4] = "Vc = " + CircuitElm.getVoltageText(this.nodes[this.controlNode()].v);
        if (CircuitElm.app.developerMode) {
            // each bit's own cell, and what the output node is resolved by if that's another chip
            // (several drivers on the node, or a pass network: a net chip of the graph's own)
            const graph = getCurrentDigitalGraph();
            for (let i = 0; i < this.busWidth; i++) {
                const b = this.busWidth > 1 ? " " + i : "";
                const own = graph ? digitalOutputChip(this, this.busWidth + i, graph.chipsByElm) : null;
                appendInfoLine(arr, `opt${b}: ` + digitalStateTextNew(own));
                const node = graph ? graph.triStateChipByNode.get(this.nodes[this.busWidth + i]) : undefined;
                if (node && node !== own)
                    appendInfoLine(arr, `opt${b} node: ` + digitalStateTextForOutput(this, i));
            }
        }
    }

    getConnection(n1: number, n2: number): boolean { return false; }
    hasGroundConnection(n1: number): boolean { return n1 >= this.busWidth && n1 < 2 * this.busWidth; }

    showPropertiesOnCreate(): boolean { return false; }
    getEditInfo(n: number): EditInfo | null {
        if (n === 0) return new EditInfo("On Resistance (ohms)", this.r_on, 0, 0).setPositive();
        if (n === 1) return new EditInfo("Off Resistance (ohms)", this.r_off, 0, 0).setPositive();
        if (n === 2) return new EditInfo("Output Pulldown Resistance (ohms)", this.r_off_ground, 0, 0).setPositive();
        if (n === 3) return new EditInfo("High Logic Voltage", this.highVoltage, 1, 10).setUnitStep();
        if (n === 4) return new EditInfo("Bus Width", this.busWidth, 1, 32).setDimensionless();
        if (n === 5) return disableOptimizationEditInfo(this.optimizationDisabled);
        return null;
    }

    setEditValue(n: number, ei: EditInfo): void {
        if (n === 0 && ei.value > 0) this.r_on = ei.value;
        if (n === 1 && ei.value > 0) this.r_off = ei.value;
        if (n === 2 && ei.value > 0) this.r_off_ground = ei.value;
        if (n === 3) this.highVoltage = GateElm.lastHighVoltage = ei.value;
        if (n === 4) {
            if (ei.value >= 1) { this.busWidth = Math.trunc(ei.value); this.allocNodes(); }
            else ei.setError("must be >= 1");
        }
        if (n === 5) this.optimizationDisabled = ei.checkbox!.getState();
    }

    flipX(c2: number, count: number): void { this.flags ^= this.FLAG_FLIP | this.FLAG_FLIP_X; super.flipX(c2, count); }
    flipY(c2: number, count: number): void { this.flags ^= this.FLAG_FLIP | this.FLAG_FLIP_Y; super.flipY(c2, count); }
    flipXY(c2: number, count: number): void { this.flags ^= this.FLAG_FLIP; super.flipXY(c2, count); }
}
