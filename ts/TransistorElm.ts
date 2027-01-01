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

import { CircuitElm } from "./CircuitElm";
import { TransistorModel } from "./TransistorModel";
import { CustomLogicModel } from "./CustomLogicModel";
import { Graphics } from "./Graphics";
import { Point } from "./Point";
import { Polygon } from "./Polygon";
import { StringTokenizer } from "./StringTokenizer";
import { Locale } from "./Locale";
import { EditInfo } from "./EditInfo";
import { Checkbox } from "./Checkbox";
import { Choice } from "./Choice";
import { WireRouter } from "./WireRouter";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { Scope } from "./Scope";
import { Color } from "./Color";
import { CirSim } from "./CirSim";
import { ScrollValuePopup } from "./ScrollValuePopup";
import { TypeScrollPopup } from "./TypeScrollPopup";
import { parseIntStrict, parseFloatStrict } from "./NumberParse";
import type { Rating } from "./Rating";

// Example small-signal limits. Power includes both the base and collector contributions.
const ratings: readonly Rating<TransistorElm>[] = [
    { key: "wi", label: "Collector current", field: "Collector Current Warning (A)", unit: "A", initial: .2,
      read: e => Math.abs(e.getCurrentIntoNode(1)), hint: "Reduce the collector current or use a higher current transistor." },
    { key: "wv", label: "Collector-emitter voltage", field: "Collector-Emitter Voltage Warning (V)", unit: "V", initial: 40,
      read: e => Math.abs(e.nodes[1].v - e.nodes[2].v), hint: "Limit the voltage across collector and emitter." },
    { key: "wr", label: "Reverse base-emitter voltage", field: "Reverse Base-Emitter Voltage Warning (V)", unit: "V", initial: 6,
      read: e => Math.max(0, e.pnp * (e.nodes[2].v - e.nodes[0].v)), hint: "Check transistor polarity and limit reverse base drive." },
    { key: "wp", label: "Transistor power", field: "Power Warning (W)", unit: "W", initial: .625,
      read: e => e.getPower(), hint: "Reduce the collector current or use a higher power transistor." },
];

export class TransistorElm extends CircuitElm {
    // node 0 = base
    // node 1 = collector
    // node 2 = emitter
    pnp: number;
    beta: number;
    gmin: number = 0;
    modelName: string;
    model: TransistorModel;
    static lastModelName: string = "default"; // never changes??
    static readonly FLAG_FLIP = 1;
    static readonly FLAG_CIRCLE = 2;
    static readonly FLAGS_GLOBAL = TransistorElm.FLAG_CIRCLE;
    static globalFlags: number = 0;
    badIters: number = 0;
    localSubIters: number = 0;

    constructor(xx: number, yy: number, pnpflag?: boolean);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xa: number, ya: number, xbOrPnp?: number | boolean, yb?: number, f?: number, st?: StringTokenizer) {
        if (typeof xbOrPnp !== "number") {
            super(xa, ya);
            this.pnp = xbOrPnp ? -1 : 1;
            this.beta = 100;
            this.modelName = TransistorElm.lastModelName;
            this.setup();
        } else {
            super(xa, ya, xbOrPnp!, yb!, f!);
            this.pnp = parseIntStrict(st!.nextToken());
            this.beta = 100;
            try {
                // the on-disk format stores these two tokens in the order
                // (volts[0]-volts[1]), (volts[0]-volts[2]) -- i.e. vbc then vbe --
                // even though Java's own field names call them lastvbe/lastvbc;
                // we store them here under their true electrical meaning instead
                this.lastvbc = parseFloatStrict(st!.nextToken());
                this.lastvbe = parseFloatStrict(st!.nextToken());
                this.justLoaded = true;
                this.beta = parseFloatStrict(st!.nextToken());
                this.modelName = CustomLogicModel.unescape(st!.nextToken());
            } catch (e) {
                this.modelName = "default";
            }
            TransistorElm.globalFlags = f! & TransistorElm.FLAGS_GLOBAL;
            this.setup();
        }
    }

    setup(): void {
        this.model = TransistorModel.getModelWithNameOrCopy(this.modelName, this.model ?? null);
        this.modelName = this.model.name;   // in case we couldn't find that model
        this.vcrit = TransistorElm.vt * Math.log(TransistorElm.vt / (Math.sqrt(2) * this.model.satCur));
        this.noDiagonal = true;
        this.chargeValid = false;   // the model may have changed
    }

    nonLinear(): boolean { return true; }

    onMouseWheel(e: WheelEvent): void {
        if (CirSim.typeScrollPopup != null && CirSim.typeScrollPopup.isShowing()) {
            CirSim.typeScrollPopup.doDeltaY(ScrollValuePopup.normalizeWheelDelta(e));
            return;
        }
        CirSim.typeScrollPopup = new TypeScrollPopup(e.clientX, e.clientY, ScrollValuePopup.normalizeWheelDelta(e), this, CircuitElm.app);
    }

    reset(): void {
        this.lastvbc = this.lastvbe = this.curcount_c = this.curcount_e = this.curcount_b = 0;
        this.chargeBE = this.chargeBC = this.capCurBE = this.capCurBC = 0;
        this.geqBE = this.geqBC = this.geqCB = this.ceqBE = this.ceqBC = 0;
        this.chargeValid = false;
        this.currentsValid = true;
        this.badIters = 0;
        this.localSubIters = 0;
        // start from zero, not from the voltages that were loaded
        this.justLoaded = false;
    }

    getDumpType(): number { return 't'.charCodeAt(0); }

    dumpXml(doc: Document, elem: Element): void {
        if (!(this.model.builtIn || this.model.dumped))
            this.model.dumpXml(doc);
        super.dumpXml(doc, elem);
        CircuitXMLSerializer.dumpAttr(elem, "pn", this.pnp);
        CircuitXMLSerializer.dumpAttr(elem, "be", this.beta);
        CircuitXMLSerializer.dumpAttr(elem, "mo", this.modelName);
    }

    dumpXmlState(doc: Document, elem: Element): void {
        // "vBE"/"vBC" (mixed case) are correctly-named, not cross-wired like Java's
        // lowercase "vbe"/"vbc" (see undumpXml, which still accepts the old names)
        // until the first step after a load, they're the ones that were loaded (the nodes'
        // voltages are still 0)
        CircuitXMLSerializer.dumpAttr(elem, "vBE", this.justLoaded ? this.lastvbe : this.nodes[0].v - this.nodes[2].v);
        CircuitXMLSerializer.dumpAttr(elem, "vBC", this.justLoaded ? this.lastvbc : this.nodes[0].v - this.nodes[1].v);
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        super.undumpXml(xml);
        this.pnp = xml.parseIntAttr("pn", this.pnp);
        this.beta = xml.parseDoubleAttr("be", this.beta);
        this.modelName = xml.parseStringAttr("mo", this.modelName);
        if (xml.currentXmlElement.getAttribute("vBE") != null || xml.currentXmlElement.getAttribute("vBC") != null) {
            this.lastvbe = xml.parseDoubleAttr("vBE", 0);
            this.lastvbc = xml.parseDoubleAttr("vBC", 0);
        } else {
            // legacy Java-compatible attributes: "vbe"/"vbc" are cross-wired relative
            // to their true electrical meaning, so swap them back here
            this.lastvbc = xml.parseDoubleAttr("vbe", 0);
            this.lastvbe = xml.parseDoubleAttr("vbc", 0);
        }
        this.justLoaded = true;
        TransistorElm.globalFlags = this.flags & TransistorElm.FLAGS_GLOBAL;
        this.setup();
    }

    updateModels(): void {
        this.setup();
    }

    dumpModelXml(doc: Document): void {
        if (!(this.model.builtIn || this.model.dumped))
            this.model.dumpXml(doc);
    }

    ic: number = 0;
    ie: number = 0;
    ib: number = 0;
    curcount_c: number = 0;
    curcount_e: number = 0;
    curcount_b: number = 0;

    // Charge stored in the junctions, from depletion capacitance (CJE/CJC) and transit time
    // (TF/TR), and the current into them.  All of these are in circuit reference (not
    // pnp-adjusted), from base to emitter or collector.
    chargeValid: boolean = false;   // false if we need to get chargeBE/BC from the present voltages
    chargeBE: number = 0;    // at end of previous time step
    chargeBC: number = 0;
    capCurBE: number = 0;    // currents at end of previous time step
    capCurBC: number = 0;
    geqBE: number = 0;       // companion model at the present iteration (computed in doStep)
    geqBC: number = 0;
    geqCB: number = 0;       // how the BE current depends on vbc, through the base charge
    ceqBE: number = 0;
    ceqBC: number = 0;

    rectPoly: Polygon;
    arrowPoly: Polygon;
    circleCenter: Point;

    hasCircle(): boolean { return (TransistorElm.globalFlags & TransistorElm.FLAG_CIRCLE) !== 0; }

    draw(g: Graphics): void {
        // pick up global flags changes
        if ((this.flags & TransistorElm.FLAGS_GLOBAL) !== TransistorElm.globalFlags)
            this.setPoints();

        this.setBbox(this.point1, this.point2, 16);
        if (this.hasCircle()) {
            g.setColor(Color.gray);
            CircuitElm.drawThickCircle(g, this.circleCenter.x, this.circleCenter.y, 20);
        }
        this.setPowerColor(g, true);
        // draw collector
        this.setVoltageColor(g, this.nodes[1].v);
        CircuitElm.drawThickLine(g, this.coll[0], this.coll[1]);
        // draw emitter
        this.setVoltageColor(g, this.nodes[2].v);
        CircuitElm.drawThickLine(g, this.emit[0], this.emit[1]);
        // draw arrow
        g.fillPolygon(this.arrowPoly);
        // draw base
        this.setVoltageColor(g, this.nodes[0].v);
        if (this.showPower())
            g.setColor(Color.gray);
        CircuitElm.drawThickLine(g, this.point1, this.base);
        // draw dots
        this.updateCurrents();
        this.curcount_b = this.updateDotCountImpl(-this.ib, this.curcount_b);
        this.drawDots(g, this.base, this.point1, this.curcount_b);
        this.curcount_c = this.updateDotCountImpl(-this.ic, this.curcount_c);
        this.drawDots(g, this.coll[1], this.coll[0], this.curcount_c);
        this.curcount_e = this.updateDotCountImpl(-this.ie, this.curcount_e);
        this.drawDots(g, this.emit[1], this.emit[0], this.curcount_e);
        // draw base rectangle
        this.setVoltageColor(g, this.nodes[0].v);
        this.setPowerColor(g, true);
        g.fillPolygon(this.rectPoly);

        if (this.needsHighlight() || this.isCreating()) {
            g.setColor(CircuitElm.whiteColor);
// IES
//		g.setFont(unitsFont);
            if (this.dy === 0) {
                g.drawString("B", this.base.x - (this.dx < 0 ? -2 : 10), this.base.y - 4);
                g.drawString("C", this.coll[0].x - (this.dx < 0 ? 13 : -6), this.coll[0].y + 4);
                g.drawString("E", this.emit[0].x - (this.dx < 0 ? 13 : -6), this.emit[0].y + 4);
            } else if (this.dx === 0) {
                g.drawString("B", this.base.x + 3, this.base.y - (this.dy < 0 ? -11 : 3));
                g.drawString("C", this.coll[0].x - 4, this.coll[0].y - (this.dy < 0 ? 7 : -14));
                g.drawString("E", this.emit[0].x - 4, this.emit[0].y - (this.dy < 0 ? 7 : -14));
            }
        }
        this.drawPosts(g);
    }

    getPost(n: number): Point | null {
        return (n === 0) ? this.point1 : (n === 1) ? this.coll[0] : this.emit[0];
    }

    getPostCount(): number { return 3; }

    getRatings(): readonly Rating[] { return ratings; }
    canFailOpen(): boolean { return true; }

    getPower(): number {
        this.updateCurrents();
        return (this.nodes[0].v - this.nodes[2].v) * this.ib + (this.nodes[1].v - this.nodes[2].v) * this.ic;
    }

    rect: Point[];
    coll: Point[];
    emit: Point[];
    base: Point;

    setPoints(): void {
        // these flags apply to all transistors
        this.flags &= ~TransistorElm.FLAGS_GLOBAL;
        this.flags |= TransistorElm.globalFlags;

        super.setPoints();
        const hs = 16;
        if ((this.flags & TransistorElm.FLAG_FLIP) !== 0)
            this.dsign = -this.dsign;
        const hs2 = hs * this.dsign * this.pnp;
        // calc collector, emitter posts
        this.coll = this.newPointArray(2);
        this.emit = this.newPointArray(2);
        this.interpPoint2(this.point1, this.point2, this.coll[0], this.emit[0], 1, hs2);
        // calc rectangle edges
        this.rect = this.newPointArray(4);
        this.interpPoint2(this.point1, this.point2, this.rect[0], this.rect[1], 1 - 16/this.dn, hs);
        this.interpPoint2(this.point1, this.point2, this.rect[2], this.rect[3], 1 - 13/this.dn, hs);
        // calc points where collector/emitter leads contact rectangle
        this.interpPoint2(this.point1, this.point2, this.coll[1], this.emit[1], 1 - 13/this.dn, 6*this.dsign*this.pnp);
        // calc point where base lead contacts rectangle
        this.base = this.interpPoint(this.point1, this.point2, 1 - 16/this.dn) as Point;
        // rectangle
        this.rectPoly = this.createPolygon(this.rect[0], this.rect[2], this.rect[3], this.rect[1]);

        // arrow
        if (this.pnp === 1) // npn
            this.arrowPoly = this.calcArrow(this.emit[1], this.emit[0], 8, 4);
        else                // pnp
            this.arrowPoly = this.calcArrow(this.emit[0], this.emit[1], 8, 4);

        this.circleCenter = this.interpPoint(this.base, this.point2, 0.5) as Point;
    }

    addRoutingObstacle(router: WireRouter): void {
        router.addObstacle([this.rect[0], this.rect[1], this.rect[2], this.rect[3], this.coll[0], this.emit[0]]);
        router.addWire(this.point1.x, this.point1.y, this.base.x, this.base.y);
    }

    static readonly leakage = 1e-13; // 1e-6;
    // Electron thermal voltage at SPICE's default temperature of 27 C (300.15 K):
    static readonly vt = 0.025865;
    vcrit: number = 0;
    lastvbc: number = 0;
    lastvbe: number = 0;
    justLoaded: boolean = false;

    limitStep(vnew: number, vold: number): number {
        let arg: number;

        if (vnew > this.vcrit && Math.abs(vnew - vold) > (TransistorElm.vt + TransistorElm.vt)) {
            if (vold > 0) {
                arg = 1 + (vnew - vold) / TransistorElm.vt;
                if (arg > 0) {
                    vnew = vold + TransistorElm.vt * Math.log(arg);
                } else {
                    vnew = this.vcrit;
                }
            } else {
                vnew = TransistorElm.vt * Math.log(vnew / TransistorElm.vt);
            }
            CircuitElm.sim.converged = false;
        }
        return vnew;
    }

    // Calculate voltage-dependent junction depletion capacitance.
    // This is the SPICE standard formula: the PN junction's depletion
    // layer acts as a parallel-plate capacitor whose plate spacing
    // changes with applied voltage.
    //   vj  = voltage across the junction (positive = forward bias)
    //   cj0 = zero-bias capacitance (the value when no voltage is applied)
    //   vj0 = built-in junction potential (typically 0.6-0.8V for silicon)
    //   mj  = grading coefficient (0.33 for linearly graded, 0.5 for abrupt)
    static calcJunctionCap(vj: number, cj0: number, vj0: number, mj: number): number {
        if (cj0 <= 0)
            return 0;
        const fc = 0.5;
        if (vj < fc * vj0) {
            // Normal depletion region: C increases as reverse bias decreases
            return cj0 / Math.pow(1 - vj/vj0, mj);
        } else {
            // Forward bias beyond fc*Vj: linear extrapolation to avoid
            // the singularity at V=Vj where capacitance would go to infinity
            return cj0 / Math.pow(1 - fc, 1 + mj) * (1 - fc*(1+mj) + mj*vj/vj0);
        }
    }

    // Charge stored in that capacitance: its integral from 0 to vj (qbe and qbc in SPICE)
    static calcJunctionCharge(vj: number, cj0: number, vj0: number, mj: number): number {
        if (cj0 <= 0)
            return 0;
        if (Math.abs(1 - mj) < 1e-6)
            mj = 1 - 1e-6;    // avoid dividing by zero
        const fc = 0.5;
        const vf = fc * vj0;
        if (vj < vf)
            return cj0 * vj0 * (1 - Math.pow(1 - vj/vj0, 1 - mj)) / (1 - mj);
        const f1 = vj0 * (1 - Math.pow(1 - fc, 1 - mj)) / (1 - mj);
        return cj0 * (f1 + ((1 - fc*(1+mj)) * (vj - vf) + mj/(2*vj0) * (vj*vj - vf*vf)) / Math.pow(1 - fc, 1 + mj));
    }

    hasCharge(): boolean {
        const m = this.model;
        return m.junctionCapBE > 0 || m.junctionCapBC > 0 || m.transitTimeF > 0 || m.transitTimeR > 0;
    }

    stamp(): void {
        if (this.failure) {
            this.reset();
            this.ib = this.ic = this.ie = 0;
            CircuitElm.sim.stampResistor(this.nodes[0], this.nodes[1], CircuitElm.openResistance);
            CircuitElm.sim.stampResistor(this.nodes[0], this.nodes[2], CircuitElm.openResistance);
            return;
        }
        CircuitElm.sim.stampNonLinear(this.nodes[0]);
        CircuitElm.sim.stampNonLinear(this.nodes[1]);
        CircuitElm.sim.stampNonLinear(this.nodes[2]);
    }

    // results of calcModel(): currents into the collector and base (as if NPN), conductances, and
    // some values needed to calculate the stored charge
    private cc = 0; private cb = 0;
    private gpi = 0; private gmu = 0; private go = 0; private gm = 0;
    private cbe = 0; private gbe = 0; private cbc = 0; private gbc = 0;
    private qb = 1; private dqbdve = 0; private dqbdvc = 0;

    // false if ib, ic, and ie are from the iteration before the last one
    private currentsValid: boolean = true;

    // calculate the currents and conductances at these voltages
    private calcModel(vbc: number, vbe: number): void {
        /*
         *   dc model paramters (from Spice 3f5, bjtload.c)
         */
        const csat = this.model.satCur;
        const oik = this.model.invRollOffF;
        const c2 = this.model.BEleakCur;
        const vte = this.model.leakBEemissionCoeff * TransistorElm.vt;
        const oikr = this.model.invRollOffR;
        const c4 = this.model.BCleakCur;
        const vtc = this.model.leakBCemissionCoeff * TransistorElm.vt;

//          double rbpr=model.minBaseResist;
//          double rbpi=model.baseResist-rbpr;
//          double xjrb=model.baseCurrentHalfResist;

        let vtn = TransistorElm.vt * this.model.emissionCoeffF;
        let evbe: number, cbe: number, gbe: number, cben: number, gben: number, evben: number, evbc: number, cbc: number, gbc: number, cbcn: number, gbcn: number, evbcn: number;
        let qb: number, dqbdve: number, dqbdvc: number, q2: number, sqarg: number, arg: number;
        if (vbe > -5*vtn) {
            evbe = Math.exp(vbe/vtn);
            cbe = csat*(evbe-1) + this.gmin*vbe;
            gbe = csat*evbe/vtn + this.gmin;
            if (c2 === 0) {
                cben = 0;
                gben = 0;
            } else {
                evben = Math.exp(vbe/vte);
                cben = c2*(evben-1);
                gben = c2*evben/vte;
            }
        } else {
            gbe = -csat/vbe + this.gmin;
            cbe = gbe*vbe;
            gben = -c2/vbe;
            cben = gben*vbe;
        }
        vtn = TransistorElm.vt * this.model.emissionCoeffR;
        if (vbc > -5*vtn) {
            evbc = Math.exp(vbc/vtn);
            cbc = csat*(evbc-1) + this.gmin*vbc;
            gbc = csat*evbc/vtn + this.gmin;
            if (c4 === 0) {
                cbcn = 0;
                gbcn = 0;
            } else {
                evbcn = Math.exp(vbc/vtc);
                cbcn = c4*(evbcn-1);
                gbcn = c4*evbcn/vtc;
            }
        } else {
            gbc = -csat/vbc + this.gmin;
            cbc = gbc*vbc;
            gbcn = -c4/vbc;
            cbcn = gbcn*vbc;
        }
        /*
         *   determine base charge terms
         */
        const q1 = 1/(1 - this.model.invEarlyVoltF*vbc - this.model.invEarlyVoltR*vbe);
        if (oik === 0 && oikr === 0) {
            qb = q1;
            dqbdve = q1*qb*this.model.invEarlyVoltR;
            dqbdvc = q1*qb*this.model.invEarlyVoltF;
        } else {
            q2 = oik*cbe + oikr*cbc;
            arg = Math.max(0, 1 + 4*q2);
            sqarg = 1;
            if (arg !== 0) sqarg = Math.sqrt(arg);
            qb = q1*(1 + sqarg)/2;
            dqbdve = q1*(qb*this.model.invEarlyVoltR + oik*gbe/sqarg);
            dqbdvc = q1*(qb*this.model.invEarlyVoltF + oikr*gbc/sqarg);
        }

        let cc = 0;
        const cex = cbe;
        const gex = gbe;
        /*
         *   determine dc incremental conductances
         */
        cc = cc + (cex - cbc)/qb - cbc/this.model.betaR - cbcn;
        const cb = cbe/this.beta + cben + cbc/this.model.betaR + cbcn;

        // get currents
        this.ic = this.pnp * cc;
        this.ib = this.pnp * cb;
        this.ie = this.pnp * (-cc - cb);
        this.currentsValid = true;

/*            double gx=rbpr+rbpi/qb;   // base resistance commented out for now
            if(xjrb != 0) {
                double arg1=Math.max(cb/xjrb,1e-9);
                double arg2=(-1+Math.sqrt(1+14.59025*arg1))/2.4317/Math.sqrt(arg1);
                arg1=Math.tan(arg2);
                gx=rbpr+3*rbpi*(arg1-arg2)/arg2/arg1/arg1;
            }
            if(gx != 0) gx=1/gx;*/
        const gpi = this.gpi = gbe/this.beta + gben;
        const gmu = this.gmu = gbc/this.model.betaR + gbcn;
        const go = this.go = (gbc + (cex - cbc)*dqbdvc/qb)/qb;
        const gm = this.gm = (gex - (cex - cbc)*dqbdve/qb)/qb - go;
        this.cc = cc;
        this.cb = cb;
        this.cbe = cbe;
        this.gbe = gbe;
        this.cbc = cbc;
        this.gbc = gbc;
        this.qb = qb;
        this.dqbdve = dqbdve;
        this.dqbdvc = dqbdvc;
    }

    // we only calculate the currents at the final voltages if someone wants them
    private updateCurrents(): void {
        if (!this.currentsValid)
            this.calcModel(this.lastvbc, this.lastvbe);
    }

    isConverged(): boolean {
        // (stepFinished() calculates the currents)
        if (this.failure)
            return true;
        // stepFinished() needs the charge calculated from the final voltages
        if (this.hasCharge())
            return false;
        const vbc = this.pnp * (this.nodes[0].v - this.nodes[1].v);
        const vbe = this.pnp * (this.nodes[0].v - this.nodes[2].v);
        if (!(Math.abs(vbc - this.lastvbc) <= .01 && Math.abs(vbe - this.lastvbe) <= .01))
            return false;
        this.lastvbc = vbc;
        this.lastvbe = vbe;
        this.localSubIters = 0;
        this.gmin = 1e-12;
        this.currentsValid = false;
        return true;
    }

    doStep(): void {
        if (this.failure) return;
        let vbc = this.justLoaded ? this.pnp * this.lastvbc : this.pnp * (this.nodes[0].v - this.nodes[1].v); // typically negative
        let vbe = this.justLoaded ? this.pnp * this.lastvbe : this.pnp * (this.nodes[0].v - this.nodes[2].v); // typically positive
        this.justLoaded = false;
        // the stored charge is exponential in the voltage, and errors in it add up, so be stricter
        // if there is any (unless we're having trouble)
        const hasCharge = this.hasCharge();
        const tol = hasCharge && this.localSubIters < 30 ? .001 : .01;
        const notConverged = Math.abs(vbc - this.lastvbc) > tol ||
            Math.abs(vbe - this.lastvbe) > tol;
        if (notConverged)
            CircuitElm.sim.converged = false;

        // track per-transistor convergence difficulty
        if (notConverged)
            this.localSubIters++;
        else
            this.localSubIters = 0;

        // To prevent a possible singular matrix, put a tiny conductance in parallel
        // with each P-N junction.
//	    gmin = leakage * 0.01;
        this.gmin = 1e-12;

        if (this.localSubIters > 100 && this.badIters < 5) {
            // if THIS transistor has trouble converging, put a conductance in
            // parallel with all P-N junctions.  Use per-transistor iteration
            // count to avoid contaminating unrelated transistors elsewhere
            // in the circuit.
            this.gmin = Math.exp(-9*Math.log(10)*(1 - this.localSubIters/300.));
            if (this.gmin > .1)
                this.gmin = .1;
        }

        vbc = this.limitStep(vbc, this.lastvbc);
        vbe = this.limitStep(vbe, this.lastvbe);
        this.lastvbc = vbc;
        this.lastvbe = vbe;

        this.calcModel(vbc, vbe);
        const { cc, cb, gpi, gmu, go, gm } = this;
        const ceqbe = this.pnp * (cc + cb - vbe*(gm + go + gpi) + vbc*go);
        const ceqbc = this.pnp * (-cc + vbe*(gm + go) - vbc*(gmu + go));

        if (!isFinite(this.ib) || isNaN(this.ic))
            CircuitElm.sim.stop("infinite transistor current", this);

        // stamp matrix.
        // Node 0 is the base, node 1 the collector, node 2 the emitter.
        CircuitElm.sim.stampMatrix(this.nodes[1], this.nodes[1], gmu+go);
        CircuitElm.sim.stampMatrix(this.nodes[1], this.nodes[0], -gmu+gm);
        CircuitElm.sim.stampMatrix(this.nodes[1], this.nodes[2], -gm-go);
        CircuitElm.sim.stampMatrix(this.nodes[0], this.nodes[0], gpi+gmu);
        CircuitElm.sim.stampMatrix(this.nodes[0], this.nodes[2], -gpi);
        CircuitElm.sim.stampMatrix(this.nodes[0], this.nodes[1], -gmu);
        CircuitElm.sim.stampMatrix(this.nodes[2], this.nodes[0], -gpi-gm);
        CircuitElm.sim.stampMatrix(this.nodes[2], this.nodes[1], -go);
        CircuitElm.sim.stampMatrix(this.nodes[2], this.nodes[2], gpi+gm+go);

        /*
         *  load current excitation vector (right side)
         */
        CircuitElm.sim.stampRightSide(this.nodes[0], -ceqbe - ceqbc);
        CircuitElm.sim.stampRightSide(this.nodes[1], ceqbc);
        CircuitElm.sim.stampRightSide(this.nodes[2], ceqbe);

        // Junction charge storage, as in SPICE: the current into each junction is the change in
        // its charge at the present iteration's voltages, using trapezoidal integration.
        // It's linearized as a conductance (Geq) in parallel with a current source (Ceq).
        if (hasCharge) {
            const m = this.model;
            const { cbe, gbe, cbc, gbc, qb, dqbdve, dqbdvc } = this;
            let qbe = TransistorElm.calcJunctionCharge(vbe, m.junctionCapBE, m.junctionPotBE, m.junctionExpBE);
            let capbe = TransistorElm.calcJunctionCap(vbe, m.junctionCapBE, m.junctionPotBE, m.junctionExpBE);
            let capcb = 0;
            if (m.transitTimeF > 0 && vbe > 0) {
                // leave out gmin, which can be large if we're having trouble converging
                const cf = (cbe - this.gmin*vbe)/qb;
                qbe += m.transitTimeF*cf;
                capbe += m.transitTimeF*(gbe - this.gmin - cf*dqbdve)/qb;
                capcb = -m.transitTimeF*cf*dqbdvc/qb;
            }
            const qbc = TransistorElm.calcJunctionCharge(vbc, m.junctionCapBC, m.junctionPotBC, m.junctionExpBC) +
                m.transitTimeR*(cbc - this.gmin*vbc);
            const capbc = TransistorElm.calcJunctionCap(vbc, m.junctionCapBC, m.junctionPotBC, m.junctionExpBC) +
                m.transitTimeR*(gbc - this.gmin);
            if (!this.chargeValid) {
                // first iteration, so these are the voltages we're starting from
                this.chargeBE = this.pnp*qbe;
                this.chargeBC = this.pnp*qbc;
                this.capCurBE = this.capCurBC = 0;
                this.chargeValid = true;
            }
            const ag = 2/CircuitElm.sim.timeStep;
            this.geqBE = ag*capbe;
            this.geqCB = ag*capcb;
            this.geqBC = ag*capbc;
            this.ceqBE = ag*(this.pnp*qbe - this.chargeBE) - this.capCurBE - this.pnp*(this.geqBE*vbe + this.geqCB*vbc);
            this.ceqBC = ag*(this.pnp*qbc - this.chargeBC) - this.capCurBC - this.pnp*this.geqBC*vbc;

            // BE: between base (node 0) and emitter (node 2), also controlled by base-collector voltage
            CircuitElm.sim.stampMatrix(this.nodes[0], this.nodes[0],  this.geqBE + this.geqCB);
            CircuitElm.sim.stampMatrix(this.nodes[0], this.nodes[1], -this.geqCB);
            CircuitElm.sim.stampMatrix(this.nodes[0], this.nodes[2], -this.geqBE);
            CircuitElm.sim.stampMatrix(this.nodes[2], this.nodes[0], -this.geqBE - this.geqCB);
            CircuitElm.sim.stampMatrix(this.nodes[2], this.nodes[1],  this.geqCB);
            CircuitElm.sim.stampMatrix(this.nodes[2], this.nodes[2],  this.geqBE);
            // Current source (positive = base to emitter)
            CircuitElm.sim.stampRightSide(this.nodes[0], -this.ceqBE);
            CircuitElm.sim.stampRightSide(this.nodes[2],  this.ceqBE);

            // BC: between base (node 0) and collector (node 1)
            CircuitElm.sim.stampMatrix(this.nodes[0], this.nodes[0],  this.geqBC);
            CircuitElm.sim.stampMatrix(this.nodes[1], this.nodes[1],  this.geqBC);
            CircuitElm.sim.stampMatrix(this.nodes[0], this.nodes[1], -this.geqBC);
            CircuitElm.sim.stampMatrix(this.nodes[1], this.nodes[0], -this.geqBC);
            // Current source (positive = base to collector)
            CircuitElm.sim.stampRightSide(this.nodes[0], -this.ceqBC);
            CircuitElm.sim.stampRightSide(this.nodes[1],  this.ceqBC);
        }
    }

    isTransistorElm(): boolean { return true; }

    getScopeText(x: number): string {
        let t = "";
        switch (x) {
        case Scope.VAL_IB: t = "Ib"; break;
        case Scope.VAL_IC: t = "Ic"; break;
        case Scope.VAL_IE: t = "Ie"; break;
        case Scope.VAL_VBE: t = "Vbe"; break;
        case Scope.VAL_VBC: t = "Vbc"; break;
        case Scope.VAL_VCE: t = "Vce"; break;
        case Scope.VAL_POWER: t = "P"; break;
        }
        return Locale.LS("transistor") + ", " + t;
    }

    getElmType(): string { return "transistor"; }

    getInfo(arr: string[]): void {
        this.updateCurrents();
        arr[0] = Locale.LS("transistor") + (this.pnp === -1 ? " (PNP)" : " (NPN)");
        arr[1] = this.model.name + ", β=" + CircuitElm.showFormat.format(this.beta);
        const vbc = this.nodes[0].v - this.nodes[1].v;
        const vbe = this.nodes[0].v - this.nodes[2].v;
        const vce = this.nodes[1].v - this.nodes[2].v;
        if (this.failure)
            arr[2] = "Component failure";
        else if (vbc*this.pnp > .2)
            arr[2] = vbe*this.pnp > .2 ? "saturation" : "reverse active";
        else
            arr[2] = vbe*this.pnp > .2 ? "fwd active" : "cutoff";
        arr[2] = Locale.LS(arr[2]);
        arr[3] = "Ic = " + CircuitElm.getCurrentText(this.ic);
        arr[4] = "Ib = " + CircuitElm.getCurrentText(this.ib);
        arr[5] = "Vbe = " + CircuitElm.getVoltageText(vbe);
        arr[6] = "Vbc = " + CircuitElm.getVoltageText(vbc);
        arr[7] = "Vce = " + CircuitElm.getVoltageText(vce);
        arr[8] = "P = " + CircuitElm.getUnitText(this.getPower(), "W");
        /*
        if (this.model.junctionCapBE > 0 || this.model.junctionCapBC > 0 || this.model.transitTimeF > 0 || this.model.transitTimeR > 0) {
            let cjeVal = TransistorElm.calcJunctionCap(vbe*this.pnp, this.model.junctionCapBE, this.model.junctionPotBE, this.model.junctionExpBE);
            let cjcVal = TransistorElm.calcJunctionCap(vbc*this.pnp, this.model.junctionCapBC, this.model.junctionPotBC, this.model.junctionExpBC);
            // Add diffusion capacitance from transit time
            if (this.model.transitTimeF > 0) {
                const vtn = TransistorElm.vt * this.model.emissionCoeffF;
                const gdBE = this.model.satCur * Math.exp(vbe*this.pnp / vtn) / vtn;
                cjeVal += this.model.transitTimeF * gdBE;
            }
            if (this.model.transitTimeR > 0) {
                const vtn = TransistorElm.vt * this.model.emissionCoeffR;
                const gdBC = this.model.satCur * Math.exp(vbc*this.pnp / vtn) / vtn;
                cjcVal += this.model.transitTimeR * gdBC;
            }
            const cTotal = cjeVal + cjcVal;
            if (cTotal > 0 && this.ic !== 0) {
                // gm = Ic / Vt (transconductance at operating point)
                const gmVal = Math.abs(this.ic) / TransistorElm.vt;
                const ft = gmVal / (2 * Math.PI * cTotal);
                arr[8] = "ft = " + CircuitElm.getUnitText(ft, "Hz");
            }
        }
        */
    }

    getScopeValue(x: number): number {
        this.updateCurrents();
        switch (x) {
        case Scope.VAL_IB: return this.ib;
        case Scope.VAL_IC: return this.ic;
        case Scope.VAL_IE: return this.ie;
        case Scope.VAL_VBE: return this.nodes[0].v - this.nodes[2].v;
        case Scope.VAL_VBC: return this.nodes[0].v - this.nodes[1].v;
        case Scope.VAL_VCE: return this.nodes[1].v - this.nodes[2].v;
        case Scope.VAL_POWER: return this.getPower();
        }
        return 0;
    }

    getScopeUnits(x: number): number {
        switch (x) {
        case Scope.VAL_IB: case Scope.VAL_IC:
        case Scope.VAL_IE: return Scope.UNITS_A;
        case Scope.VAL_POWER: return Scope.UNITS_W;
        default: return Scope.UNITS_V;
        }
    }

    models: TransistorModel[];

    showPropertiesOnCreate(): boolean { return false; }
    getEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("Beta/hFE", this.beta, 10, 1000).setDimensionless();
        if (n === 1) {
            const ei = new EditInfo("", 0, -1, -1);
            const state = (this.flags & TransistorElm.FLAG_FLIP) !== 0;
            ei.checkbox = new Checkbox("Swap E/C", state);
            return ei;
        }
        if (n === 2)
            return EditInfo.createCheckbox("Draw Circle", this.hasCircle());
        if (n === 3) {
            const ei = new EditInfo("Model", 0, -1, -1);
            this.models = TransistorModel.getModelList();
            ei.choice = new Choice();
            for (let i = 0; i !== this.models.length; i++) {
                const dm = this.models[i];
                ei.choice.add(dm.getDescription());
                if (dm === this.model)
                    ei.choice.select(i);
            }
            return ei;
        }
        if (n === 4) {
            const ei = new EditInfo("", 0, -1, -1);
            ei.button = { label: Locale.LS("Create New Model") };
            return ei;
        }
        if (n === 5) {
            if (this.model.readOnly)
                return null;
            const ei = new EditInfo("", 0, -1, -1);
            ei.button = { label: Locale.LS("Edit Model") };
            return ei;
        }
        return null;
    }

    newModelCreated(tm: TransistorModel): void {
        this.model = tm;
        this.modelName = this.model.name;
        this.setup();
    }

    setEditValue(n: number, ei: EditInfo): void {
        if (n === 0) {
            this.beta = ei.value;
            this.setup();
        }
        if (n === 1) {
            if (ei.checkbox.getState())
                this.flags |= TransistorElm.FLAG_FLIP;
            else
                this.flags &= ~TransistorElm.FLAG_FLIP;
            this.setPoints();
        }
        if (n === 2) {
            TransistorElm.globalFlags = ei.changeFlag(TransistorElm.globalFlags, TransistorElm.FLAG_CIRCLE);
            return;
        }
        if (n === 3) {
            this.model = this.models[ei.choice.getSelectedIndex()];
            this.modelName = this.model.name;
            this.setup();
            ei.newDialog = true;
            return;
        }
        if (n === 4) {
            const newModel = new TransistorModel(this.model);
            // the dialog is loaded when it's first needed
            import("./EditTransistorModelDialog").then(({ EditTransistorModelDialog }) => {
                const editDialog = new EditTransistorModelDialog(newModel, CirSim.theApp, this);
                CirSim.diodeModelEditDialog = editDialog;
                editDialog.show();
            });
            return;
        }
        if (n === 5) {
            if (this.model.readOnly) {
                // probably never reached
                window.alert(Locale.LS("This model cannot be modified.  Change the model name to allow customization."));
                return;
            }
            import("./EditTransistorModelDialog").then(({ EditTransistorModelDialog }) => {
                const editDialog = new EditTransistorModelDialog(this.model, CirSim.theApp, null);
                CirSim.diodeModelEditDialog = editDialog;
                editDialog.show();
            });
            return;
        }
    }

    setBeta(b: number): void {
        this.beta = b;
        this.setup();
    }

    stepFinished(): void {
        if (this.failure) {
            this.ic = (this.nodes[1].v - this.nodes[0].v) / CircuitElm.openResistance;
            this.ie = (this.nodes[2].v - this.nodes[0].v) / CircuitElm.openResistance;
            this.ib = -this.ic - this.ie;
            return;
        }
        // stop for huge currents that make simulator act weird
        if (Math.abs(this.ic) > 1e12 || Math.abs(this.ib) > 1e12)
            CircuitElm.sim.stop("max current exceeded", this);

        // if this transistor needed gmin ramping, it was a bad iteration.
        // If we have 5 of those in a row, give up on gmin for this transistor.
        if (this.localSubIters > 100)
            this.badIters++;
        else
            this.badIters = 0;

        // Save the junction charges and the currents into them for the next time step, and
        // add those currents to the terminal currents.
        if (this.chargeValid && this.hasCharge()) {
            const v_be = this.nodes[0].v - this.nodes[2].v;
            const v_bc = this.nodes[0].v - this.nodes[1].v;
            const icapBE = this.geqBE*v_be + this.geqCB*v_bc + this.ceqBE;
            const icapBC = this.geqBC*v_bc + this.ceqBC;
            const h = CircuitElm.sim.timeStep/2;
            this.chargeBE += h*(icapBE + this.capCurBE);
            this.chargeBC += h*(icapBC + this.capCurBC);
            this.capCurBE = icapBE;
            this.capCurBC = icapBC;
            this.ib += icapBE + icapBC;
            this.ie -= icapBE;
            this.ic -= icapBC;
        }

        this.localSubIters = 0;
    }

    flipX(c2: number, count: number): void {
        if (this.x === this.x2)
            this.flags ^= TransistorElm.FLAG_FLIP;
        super.flipX(c2, count);
    }

    flipY(c2: number, count: number): void {
        if (this.y === this.y2)
            this.flags ^= TransistorElm.FLAG_FLIP;
        super.flipY(c2, count);
    }

    flipXY(xmy: number, count: number): void {
        this.flags ^= TransistorElm.FLAG_FLIP;
        super.flipXY(xmy, count);
    }

    setFlipped(flip: boolean): void {
        if (((this.flags & TransistorElm.FLAG_FLIP) !== 0) !== flip)
            this.flags ^= TransistorElm.FLAG_FLIP;
    }

    canViewInScope(): boolean { return true; }

    getCurrentIntoNode(n: number): number {
        this.updateCurrents();
        if (n === 0) return -this.ib;
        if (n === 1) return -this.ic;
        return -this.ie;
    }
}

export class NTransistorElm extends TransistorElm {
    constructor(xx: number, yy: number) { super(xx, yy, false); }
    getDumpClass(): typeof TransistorElm { return TransistorElm; }
    getShortcut(): number { return 'n'.charCodeAt(0); }
}

export class PTransistorElm extends TransistorElm {
    constructor(xx: number, yy: number) { super(xx, yy, true); }
    getDumpClass(): typeof TransistorElm { return TransistorElm; }
    getShortcut(): number { return 'p'.charCodeAt(0); }
}
