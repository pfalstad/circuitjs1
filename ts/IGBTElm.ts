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

import { CompositeElm } from "./CompositeElm";
import { CircuitElm } from "./CircuitElm";
import { MosfetElm } from "./MosfetElm";
import { MosfetModel } from "./MosfetModel";
import { TransistorElm } from "./TransistorElm";
import { TransistorModel } from "./TransistorModel";
import { DiodeElm } from "./DiodeElm";
import { StringTokenizer } from "./StringTokenizer";
import { EditInfo } from "./EditInfo";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { Graphics } from "./Graphics";
import { Point } from "./Point";
import { Polygon } from "./Polygon";
import { WireRouter } from "./WireRouter";

// IGBT, modeled as an N-channel MOSFET driving the base of a low-gain PNP transistor.  The PNP's
// emitter is the IGBT's collector, so there's a diode drop when it's on.  When it turns off, the
// charge stored in the PNP's base has no way out but to recombine, which gives the tail current.
export class IGBTElm extends CompositeElm {
    // node 0 = gate
    // node 1 = collector
    // node 2 = emitter

    static readonly FLAG_DIODE = 2;
    static readonly FLAG_FLIP = 4;

    threshold: number = 5;
    beta: number = 5;       // of the MOSFET (A/V^2)
    pnpGain: number = .5;   // beta of the PNP, which carries gain/(1+gain) of the current
    // these are 0 (ideal) by default.  500ns, 1nF and 30pF or so are realistic for a 20A part
    tailTime: number = 0;   // time constant of the tail current
    capGE: number = 0;
    capGC: number = 0;

    private mosfet: MosfetElm;
    private pnp: TransistorElm;
    private diode: DiodeElm | null;

    // inside, 1 = gate, 2 = collector, 3 = emitter, 4 = PNP base
    private static modelString = "NMosfetElm 1 3 4\rPTransistorElm 4 3 2";
    private static diodeModelString = "\rDiodeElm 3 2";
    private static modelExternalNodes = [1, 2, 3];

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xa: number, ya: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined)
            super(xa, ya);
        else
            super(xa, ya, xb, yb!, f!);
        this.noDiagonal = true;
        this.setup();
    }

    hasDiode(): boolean { return this.hasFlag(IGBTElm.FLAG_DIODE); }

    // create the elements inside
    private setup(): void {
        this.loadComposite(null, IGBTElm.modelString + (this.hasDiode() ? IGBTElm.diodeModelString : ""),
            IGBTElm.modelExternalNodes);
        this.mosfet = this.compElmList[0] as MosfetElm;
        this.pnp = this.compElmList[1] as TransistorElm;
        this.diode = this.hasDiode() ? this.compElmList[2] as DiodeElm : null;
        // new elements use the last model the user picked, so change that
        this.mosfet.modelName = "default-nodiode";
        this.mosfet.setup();
        this.pnp.modelName = "default";
        this.pnp.setup();
        if (this.diode != null) {
            this.diode.modelName = "default";
            this.diode.setup();
        }
        this.setParameters();
    }

    // give the elements inside models with our parameters.  These aren't in the model registries,
    // so they don't show up in lists of models or get saved
    private setParameters(): void {
        const mm = new MosfetModel(this.mosfet.model);
        mm.name = "igbt-mosfet";
        mm.threshold = this.mosfet.vt = this.threshold;
        mm.beta = this.mosfet.beta = this.beta;
        mm.capGS = this.capGE;
        mm.capGD = this.capGC;
        this.mosfet.model = mm;

        const tm = new TransistorModel(this.pnp.model);
        tm.name = "igbt-pnp";
        // with the base open, the charge TF*Ic is used up by the base current, Ic/beta
        tm.transitTimeF = this.tailTime / this.pnpGain;
        this.pnp.model = tm;
        this.pnp.chargeValid = false;
        this.pnp.beta = this.pnpGain;
    }

    reset(): void {
        super.reset();
        this.curcount_c = this.curcount_e = this.curcount_g = this.curcount_d = 0;
    }

    getDumpType(): number { return 444; }

    getXmlDumpType(): string { return "IGBT"; }

    dumpXml(doc: Document, elem: Element): void {
        super.dumpXml(doc, elem);
        CircuitXMLSerializer.dumpAttr(elem, "vt", this.threshold);
        CircuitXMLSerializer.dumpAttr(elem, "be", this.beta);
        CircuitXMLSerializer.dumpAttr(elem, "pb", this.pnpGain);
        if (this.tailTime !== 0)
            CircuitXMLSerializer.dumpAttr(elem, "tt", this.tailTime);
        if (this.capGE !== 0)
            CircuitXMLSerializer.dumpAttr(elem, "cge", this.capGE);
        if (this.capGC !== 0)
            CircuitXMLSerializer.dumpAttr(elem, "cgc", this.capGC);
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        // create the diode, if there is one, before the state of the elements inside is loaded.
        // (if we're in a subcircuit whose state is being restored, there are no flags, and no change)
        const f = xml.parseIntAttr("f", this.flags);
        if (((f ^ this.flags) & IGBTElm.FLAG_DIODE) !== 0) {
            this.flags = f;
            this.setup();
        }
        super.undumpXml(xml);
        this.threshold = xml.parseDoubleAttr("vt", this.threshold);
        this.beta = xml.parseDoubleAttr("be", this.beta);
        this.pnpGain = xml.parseDoubleAttr("pb", this.pnpGain);
        this.tailTime = xml.parseDoubleAttr("tt", this.tailTime);
        this.capGE = xml.parseDoubleAttr("cge", this.capGE);
        this.capGC = xml.parseDoubleAttr("cgc", this.capGC);
        // loading the PNP's state also sets its model back to the default
        this.setParameters();
    }

    readonly hs = 16;
    coll: Point[];
    emit: Point[];
    gate: Point[];
    rect: Point[];
    rectPoly: Polygon;
    arrowPoly: Polygon;
    diodeLeads: Point[];
    diodeCathode: Point[];
    diodePoly: Polygon;
    curcount_c: number = 0;
    curcount_e: number = 0;
    curcount_g: number = 0;
    curcount_d: number = 0;

    setPoints(): void {
        super.setPoints();
        const hs = this.hs;
        const flip = this.hasFlag(IGBTElm.FLAG_FLIP) ? -1 : 1;
        const hs2 = hs * this.dsign * flip;
        this.coll = this.newPointArray(2);
        this.emit = this.newPointArray(2);
        this.interpPoint2(this.point1, this.point2, this.coll[0], this.emit[0], 1, hs2);
        this.interpPoint2(this.point1, this.point2, this.coll[1], this.emit[1], 1 - 13 / this.dn, 6 * this.dsign * flip);
        // bar that the collector and emitter leads touch
        this.rect = this.newPointArray(4);
        this.interpPoint2(this.point1, this.point2, this.rect[0], this.rect[1], 1 - 16 / this.dn, hs);
        this.interpPoint2(this.point1, this.point2, this.rect[2], this.rect[3], 1 - 13 / this.dn, hs);
        this.rectPoly = this.createPolygon(this.rect[0], this.rect[2], this.rect[3], this.rect[1]);
        this.arrowPoly = this.calcArrow(this.emit[1], this.emit[0], 8, 4);
        // gate lead, and ends of gate
        this.gate = this.newPointArray(3);
        this.gate[0] = this.interpPoint(this.point1, this.point2, 1 - 22 / this.dn);
        this.interpPoint2(this.point1, this.point2, this.gate[1], this.gate[2], 1 - 22 / this.dn, hs * 3 / 4);

        if (this.hasDiode()) {
            const diodeHs = 6;
            const f = 1 + hs / this.dn;
            this.diodeLeads = this.newPointArray(4);
            this.interpPoint2(this.point1, this.point2, this.diodeLeads[3], this.diodeLeads[0], f, hs2);
            this.interpPoint2(this.point1, this.point2, this.diodeLeads[2], this.diodeLeads[1], f, diodeHs / 2 * this.dsign * flip);
            const pa = this.newPointArray(2);
            this.diodeCathode = this.newPointArray(2);
            this.interpPoint2(this.diodeLeads[1], this.diodeLeads[2], pa[0], pa[1], 0, diodeHs);
            this.interpPoint2(this.diodeLeads[1], this.diodeLeads[2], this.diodeCathode[0], this.diodeCathode[1], 1, diodeHs);
            this.diodePoly = this.createPolygon(pa[0], pa[1], this.diodeLeads[2]);
        }

        this.setPost(0, this.point1);
        this.setPost(1, this.coll[0]);
        this.setPost(2, this.emit[0]);
    }

    addRoutingObstacle(router: WireRouter): void {
        router.addObstacle([this.gate[1], this.gate[2], this.rect[0], this.rect[1], this.coll[0], this.emit[0]]);
        if (this.hasDiode())
            router.addObstacle([this.coll[0], this.emit[0], this.diodeLeads[0], this.diodeLeads[3]]);
        router.addWire(this.point1.x, this.point1.y, this.gate[0].x, this.gate[0].y);
    }

    draw(g: Graphics): void {
        this.setBbox(this.point1, this.point2, this.hs);
        const diodeCurrent = this.diode != null ? this.diode.getCurrent() : 0;

        // draw collector and emitter
        this.setVoltageColor(g, this.nodes[1].v);
        CircuitElm.drawThickLine(g, this.coll[0], this.coll[1]);
        this.setVoltageColor(g, this.nodes[2].v);
        CircuitElm.drawThickLine(g, this.emit[0], this.emit[1]);
        g.setColor(CircuitElm.lightGrayColor);
        g.fillPolygon(this.arrowPoly);

        // draw gate
        this.setVoltageColor(g, this.nodes[0].v);
        if (this.showPower())
            g.setColor(CircuitElm.lightGrayColor);
        CircuitElm.drawThickLine(g, this.point1, this.gate[0]);
        CircuitElm.drawThickLine(g, this.gate[1], this.gate[2]);

        // draw bar
        this.setVoltageColor(g, this.nodes[2].v);
        this.setPowerColor(g, true);
        g.fillPolygon(this.rectPoly);

        if (this.diode != null) {
            this.setVoltageColor(g, this.nodes[2].v);
            CircuitElm.drawThickLine(g, this.emit[0], this.diodeLeads[0]);
            CircuitElm.drawThickLine(g, this.diodeLeads[0], this.diodeLeads[1]);
            this.setPowerColor(g, true);
            g.fillPolygon(this.diodePoly);
            this.setVoltageColor(g, this.nodes[1].v);
            CircuitElm.drawThickLine(g, this.diodeCathode[0], this.diodeCathode[1]);
            CircuitElm.drawThickLine(g, this.diodeLeads[2], this.diodeLeads[3]);
            CircuitElm.drawThickLine(g, this.diodeLeads[3], this.coll[0]);
            this.adjustBbox(this.diodeLeads[0], this.diodeLeads[3]);
        }

        // draw dots
        this.curcount_g = this.updateDotCountImpl(-this.getCurrentIntoNode(0), this.curcount_g);
        this.curcount_c = this.updateDotCountImpl(-this.getCurrentIntoNode(1) + diodeCurrent, this.curcount_c);
        this.curcount_e = this.updateDotCountImpl(this.getCurrentIntoNode(2) + diodeCurrent, this.curcount_e);
        this.curcount_d = this.updateDotCountImpl(diodeCurrent, this.curcount_d);
        if (!this.isCreating()) {
            this.drawDots(g, this.point1, this.gate[0], this.curcount_g);
            this.drawDots(g, this.coll[0], this.coll[1], this.curcount_c);
            this.drawDots(g, this.emit[1], this.emit[0], this.curcount_e);
            if (this.diode != null) {
                this.drawDots(g, this.emit[0], this.diodeLeads[0], this.curcount_d);
                this.drawDots(g, this.diodeLeads[0], this.diodeLeads[3], this.curcount_d);
                this.drawDots(g, this.diodeLeads[3], this.coll[0], this.curcount_d);
            }
        }

        if ((this.needsHighlight() || this.isCreating()) && this.dy === 0) {
            g.setColor(CircuitElm.whiteColor);
            const ds = CircuitElm.sign(this.dx);
            const extra = this.hasDiode() ? this.hs * ds : 0;
            g.drawString("G", this.gate[0].x - 10 * ds, this.gate[0].y - 5);
            g.drawString("C", this.coll[0].x - 3 + 9 * ds + extra, this.coll[0].y + 4);
            g.drawString("E", this.emit[0].x - 3 + 9 * ds + extra, this.emit[0].y + 4);
        }
        this.drawPosts(g);
    }

    // collector current, and collector-emitter voltage
    getCurrent(): number { return -this.getCurrentIntoNode(1); }
    getVoltageDiff(): number { return this.nodes[1].v - this.nodes[2].v; }

    canViewInScope(): boolean { return true; }

    getElmType(): string { return "IGBT"; }

    getInfo(arr: string[]): void {
        arr[0] = "IGBT";
        arr[1] = "Vt = " + CircuitElm.getVoltageText(this.threshold) + ", β = " + this.beta;
        arr[2] = "Ic = " + CircuitElm.getCurrentText(this.getCurrent());
        arr[3] = "Ig = " + CircuitElm.getCurrentText(-this.getCurrentIntoNode(0));
        arr[4] = "Vge = " + CircuitElm.getVoltageText(this.nodes[0].v - this.nodes[2].v);
        arr[5] = "Vce = " + CircuitElm.getVoltageText(this.getVoltageDiff());
        arr[6] = "P = " + CircuitElm.getUnitText(this.getPower(), "W");
    }

    showPropertiesOnCreate(): boolean { return false; }

    getEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("Threshold Voltage", this.threshold);
        if (n === 1)
            return new EditInfo(EditInfo.makeLink("mosfet-beta.html", "Beta"), this.beta).setPositive();
        if (n === 2)
            return new EditInfo("PNP Beta", this.pnpGain).setDimensionless().setPositive();
        if (n === 3)
            return new EditInfo("Tail Time Constant (s)", this.tailTime).setNonNegative();
        if (n === 4)
            return new EditInfo("Gate-Emitter Capacitance (F)", this.capGE).setNonNegative();
        if (n === 5)
            return new EditInfo("Gate-Collector Capacitance (F)", this.capGC).setNonNegative();
        if (n === 6)
            return EditInfo.createCheckbox("Antiparallel Diode", this.hasDiode());
        if (n === 7)
            return EditInfo.createCheckbox("Swap E/C", this.hasFlag(IGBTElm.FLAG_FLIP));
        return null;
    }

    setEditValue(n: number, ei: EditInfo): void {
        if (n === 0)
            this.threshold = ei.value;
        if (n === 1 && ei.value > 0)
            this.beta = ei.value;
        if (n === 2 && ei.value > 0)
            this.pnpGain = ei.value;
        if (n === 3 && ei.value >= 0)
            this.tailTime = ei.value;
        if (n === 4 && ei.value >= 0)
            this.capGE = ei.value;
        if (n === 5 && ei.value >= 0)
            this.capGC = ei.value;
        if (n === 6 && ei.checkbox!.getState() !== this.hasDiode()) {
            this.flags = ei.changeFlag(this.flags, IGBTElm.FLAG_DIODE);
            this.setup();
        }
        if (n === 7)
            this.flags = ei.changeFlag(this.flags, IGBTElm.FLAG_FLIP);
        this.setParameters();
        this.setPoints();
    }

    flipX(c2: number, count: number): void {
        if (this.x === this.x2)
            this.flags ^= IGBTElm.FLAG_FLIP;
        super.flipX(c2, count);
    }

    flipY(c2: number, count: number): void {
        if (this.y === this.y2)
            this.flags ^= IGBTElm.FLAG_FLIP;
        super.flipY(c2, count);
    }

    flipXY(xmy: number, count: number): void {
        this.flags ^= IGBTElm.FLAG_FLIP;
        super.flipXY(xmy, count);
    }
}
