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
import { Graphics } from "./Graphics";
import { Point } from "./Point";
import { Polygon } from "./Polygon";
import { Font } from "./Font";
import { StringTokenizer } from "./StringTokenizer";
import { EditInfo } from "./EditInfo";
import { WireRouter } from "./WireRouter";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { parseFloatStrict } from "./NumberParse";

export class OpAmpElm extends CircuitElm {
    opsize: number;
    opheight: number;
    opwidth: number;
    opaddtext: number;
    maxOut: number;
    minOut: number;
    gain: number = 100000;  // (an old text-format op-amp with FLAG_GAIN but no gain value gets the default)
    gbw: number;
    readonly FLAG_SWAP = 1;
    readonly FLAG_SMALL = 2;
    readonly FLAG_LOWGAIN = 4;
    readonly FLAG_GAIN = 8;

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xa: number, ya: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined) {
            super(xa, ya);
            this.noDiagonal = true;
            this.maxOut = 15;
            this.minOut = -15;
            this.gbw = 1e6;
            this.flags = this.FLAG_GAIN; // need to do this before setSize()
            this.gain = 100000;
            this.setSize(this.useSmallGrid() ? 1 : 2);
        } else {
            super(xa, ya, xb, yb!, f!);
            this.maxOut = 15;
            this.minOut = -15;
            // GBW has no effect in this version of the simulator, but we
            // retain it to keep the file format the same
            this.gbw = 1e6;
            try {
                this.maxOut = parseFloatStrict(st!.nextToken());
                this.minOut = parseFloatStrict(st!.nextToken());
                this.gbw = parseFloatStrict(st!.nextToken());
                const v0 = parseFloatStrict(st!.nextToken());
                const v1 = parseFloatStrict(st!.nextToken());
                this.savedVd = v1 - v0;
                this.justLoaded = true;
                this.gain = parseFloatStrict(st!.nextToken());
            } catch (e) {}
            this.noDiagonal = true;
            this.setSize((f! & this.FLAG_SMALL) !== 0 ? 1 : 2);
            this.setGain();
        }
    }

    setGain(): void {
        if ((this.flags & this.FLAG_GAIN) !== 0)
            return;

        // gain of 100000 breaks e-amp-dfdx.txt
        // gain was 1000, but it broke amp-schmitt.txt
        this.gain = ((this.flags & this.FLAG_LOWGAIN) !== 0) ? 1000 : 100000;
    }

    dumpXml(doc: Document, elem: Element): void {
        super.dumpXml(doc, elem);
        CircuitXMLSerializer.dumpAttr(elem, "ma", this.maxOut);
        CircuitXMLSerializer.dumpAttr(elem, "mi", this.minOut);
        //CircuitXMLSerializer.dumpAttr(elem, "gb", this.gbw);
        CircuitXMLSerializer.dumpAttr(elem, "ga", this.gain);
    }

    // the input voltage difference, which the first time step uses (as the text format's
    // saved input voltages do), so a running circuit picks up where it was saved.  Until
    // that step, it's the one that was loaded
    dumpXmlState(doc: Document, elem: Element): void {
        const vd = this.justLoaded ? this.savedVd : this.nodes[1].v - this.nodes[0].v;
        if (vd !== 0)
            CircuitXMLSerializer.dumpAttr(elem, "vd", vd);
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        // "ix" is present when a subcircuit restores the state of an op-amp inside it, which
        // already has its flags (the state element has no "f", so zeroing them would lose
        // them); see GateElm
        const stateRestore = xml.parseStringAttr("ix", null) != null;
        if (!stateRestore)
            this.flags = 0; // size might have changed
        super.undumpXml(xml);
        this.maxOut = xml.parseDoubleAttr("ma", this.maxOut);
        this.minOut = xml.parseDoubleAttr("mi", this.minOut);
        //this.gbw = xml.parseDoubleAttr("gb", this.gbw);
        this.gain = xml.parseDoubleAttr("ga", this.gain);
        if (xml.parseStringAttr("vd", null) != null) {
            this.savedVd = xml.parseDoubleAttr("vd", 0);
            this.justLoaded = true;
        }
        this.setSize((this.flags & this.FLAG_SMALL) !== 0 ? 1 : 2);
    }

    reset(): void {
        super.reset();
        // start from zero, not from the voltage difference that was loaded.  lastvd is kept,
        // as in the Java version: which way the op-amp was saturated gets an oscillator
        // going again after a reset
        this.justLoaded = false;
    }

    nonLinear(): boolean { return true; }

    draw(g: Graphics): void {
        this.setBbox(this.point1, this.point2, this.opheight * 2);
        this.setVoltageColor(g, this.nodes[0].v);
        CircuitElm.drawThickLine(g, this.in1p[0], this.in1p[1]);
        this.setVoltageColor(g, this.nodes[1].v);
        CircuitElm.drawThickLine(g, this.in2p[0], this.in2p[1]);
        this.setVoltageColor(g, this.nodes[2].v);
        CircuitElm.drawThickLine(g, this.lead2!, this.point2);
        g.setColor(this.needsHighlight() ? CircuitElm.selectColor : CircuitElm.lightGrayColor);
        this.setPowerColor(g, true);
        CircuitElm.drawThickPolygon(g, this.triangle);
        g.setFont(this.plusFont);
        this.drawCenteredText(g, "-", this.textp[0].x, this.textp[0].y - 2, true);
        this.drawCenteredText(g, "+", this.textp[1].x, this.textp[1].y, true);
        this.curcount = this.updateDotCountImpl(this.current, this.curcount);
        this.drawDots(g, this.point2, this.lead2!, this.curcount);
        this.drawPosts(g);
    }

    getPower(): number { return this.nodes[2].v * this.current; }

    in1p: Point[];
    in2p: Point[];
    textp: Point[];
    triangle: Polygon;
    plusFont: Font;

    setSize(s: number): void {
        this.opsize = s;
        this.opheight = 8 * s;
        this.opwidth = 13 * s;
        this.flags = (this.flags & ~this.FLAG_SMALL) | ((s === 1) ? this.FLAG_SMALL : 0);
    }

    setPoints(): void {
        super.setPoints();
        if (this.dn > 150 && this.isCreating())
            this.setSize(2);
        let ww = this.opwidth;
        if (ww > this.dn / 2)
            ww = Math.floor(this.dn / 2);
        this.calcLeads(ww * 2);
        const hs = this.opheight * this.dsign;
        const hsSwapped = ((this.flags & this.FLAG_SWAP) !== 0) ? -hs : hs;
        this.in1p = this.newPointArray(2);
        this.in2p = this.newPointArray(2);
        this.textp = this.newPointArray(2);
        this.interpPoint2(this.point1, this.point2, this.in1p[0],  this.in2p[0],  0, hsSwapped);
        this.interpPoint2(this.lead1!, this.lead2!, this.in1p[1],  this.in2p[1],  0, hsSwapped);
        this.interpPoint2(this.lead1!, this.lead2!, this.textp[0], this.textp[1], .2, hsSwapped);
        const tris = this.newPointArray(2);
        this.interpPoint2(this.lead1!, this.lead2!, tris[0], tris[1], 0, hsSwapped * 2);
        this.triangle = this.createPolygon(tris[0], tris[1], this.lead2!);
        this.plusFont = new Font("SansSerif", 0, this.opsize === 2 ? 14 : 10);
    }

    getPostCount(): number { return 3; }

    getPost(n: number): Point {
        return (n === 0) ? this.in1p[0] : (n === 1) ? this.in2p[0] : this.point2;
    }

    getVoltageSourceCount(): number { return 1; }

    getInfo(arr: string[]): void {
        arr[0] = "op-amp";
        arr[1] = "V+ = " + CircuitElm.getVoltageText(this.nodes[1].v);
        arr[2] = "V- = " + CircuitElm.getVoltageText(this.nodes[0].v);
        // sometimes the voltage goes slightly outside range, to make
        // convergence easier.  so we hide that here.
        const vo = Math.max(Math.min(this.nodes[2].v, this.maxOut), this.minOut);
        arr[3] = "Vout = " + CircuitElm.getVoltageText(vo);
        arr[4] = "Iout = " + CircuitElm.getCurrentText(-this.current);
        arr[5] = "range = " + CircuitElm.getVoltageText(this.minOut) + " to " +
            CircuitElm.getVoltageText(this.maxOut);
    }

    // The output is an ideal voltage source up to this current (A).  Past it, the output voltage
    // sags by overloadResistance ohms.  Without that, an output driving a PN junction into another
    // ideal source has no finite solution, and ends in a singular matrix (sharpie7#1014).
    // Iterations that haven't converged yet can have big currents even if the real ones are small
    // (250A in delta-pwm.txt).  A limit below that is harmless, but changes which random numbers
    // are used, and so the exact waveforms that test expects
    static readonly overloadCurrent = 1000;
    static readonly overloadResistance = 1e-3;

    lastvd: number = 0;
    lastOverload: number = 0;   // 1 or -1 (the sign of the current) if overloaded, else 0
    savedVd: number = 0;
    justLoaded: boolean = false;

    // In the linear region, a circuit with net positive feedback has an equilibrium that a real
    // op-amp would move away from, but we have no dynamics to do that, so we'd stay there forever
    // (sharpie7#1009).  So when we converge in the linear region, check for that, and go to one of
    // the limits instead.  There's no need to check again until we leave the linear region, or the
    // circuit is stamped again (when a switch changes, for example)
    stabilityChecked: boolean = false;
    forceLimit: number = 0;     // 1 or -1 to go to that limit in the next iteration, else 0
    limitsTried: number = 0;    // in this time step
    lastVout: number = 0;       // at the end of the last time step

    // With net positive feedback, leaving one limit for the linear region gives a solution back past
    // the limit we left, so we'd go back and forth between them.  There's no solution on that side,
    // so go to the other limit.  (Only once per time step, in case that's wrong because of some other
    // nonlinear element; after that, doStep() picks randomly)
    region: number = 0;         // in the last iteration: 1 or -1 if at that limit, 0 if linear
    leftLimit: number = 0;      // the limit we were at just before the last iteration, if it was linear
    switched: boolean = false;  // already done in this time step

    startIteration(): void {
        this.limitsTried = this.forceLimit = 0;
        this.leftLimit = 0;
        this.switched = false;
        this.lastVout = this.nodes[2].v;
    }

    // response is the change in output voltage per volt added to it, 1/(1-loop gain).  If it's
    // negative, the loop gain is more than 1.  Returns true if we need to keep iterating
    checkStability(response: number): boolean {
        if (!(response < 0) || this.limitsTried === 2) {
            // stable, or neither limit is a solution
            this.stabilityChecked = true;
            return false;
        }
        // the output moves away from the equilibrium, starting from where it was
        const dir = this.lastVout >= this.nodes[2].v ? 1 : -1;
        this.forceLimit = this.limitsTried === 0 ? dir : -dir;
        this.limitsTried++;
        return true;
    }

    stamp(): void {
        this.stabilityChecked = false;
        CircuitElm.sim.stampNonLinearVS(this.voltSource!);
        CircuitElm.sim.stampMatrixVN(this.nodes[2], this.voltSource!, 1);
    }

    isConverged(): boolean {
        const vd = this.nodes[1].v - this.nodes[0].v;
        const vo = this.nodes[2].v;
        if (!(Math.abs(this.lastvd - vd) <= .1 && vo <= this.maxOut + .1 && vo >= this.minOut - .1) ||
            this.getOverload() !== this.lastOverload)
            return false;
        const maxVd = (this.maxOut - this.minOut) * .5 / this.gain;
        if (Math.abs(vd) < maxVd) {
            // in the linear region, so we need another iteration if we haven't checked the stability
            if (!this.stabilityChecked)
                return false;
        } else if (vd * this.lastvd < 0)
            return false;       // doStep() may not go to the limit
        this.lastvd = vd;
        return true;
    }

    // 1 or -1 (the sign of the current) if overloaded, else 0.
    // current is from the last iteration, and is positive flowing into the output
    getOverload(): number {
        return Math.abs(this.current) > OpAmpElm.overloadCurrent ? Math.sign(this.current) : 0;
    }

    doStep(): void {
        let vd = this.justLoaded ? this.savedVd : this.nodes[1].v - this.nodes[0].v;
        this.justLoaded = false;
        if (this.leftLimit !== 0 && !this.switched && this.forceLimit === 0 &&
                vd * this.leftLimit >= (this.maxOut - this.minOut) * .5 / this.gain) {
            this.forceLimit = -this.leftLimit;
            this.switched = true;
        }
        const lastRegion = this.region;
        if (this.forceLimit !== 0) {
            // a big enough input to go to the limit
            vd = this.lastvd = this.forceLimit * (this.maxOut - this.minOut) / this.gain;
            this.forceLimit = 0;
            CircuitElm.sim.converged = false;
        }
        const midpoint = (this.maxOut + this.minOut) * .5;
        if (Math.abs(this.lastvd - vd) > .1)
            CircuitElm.sim.converged = false;
        else if (this.nodes[2].v > this.maxOut + .1 || this.nodes[2].v < this.minOut - .1)
            CircuitElm.sim.converged = false;
        let x = 0;
        let dx = 0;
        const maxAdj = this.maxOut - midpoint;
        const minAdj = this.minOut - midpoint;
        if (vd >= maxAdj / this.gain && (this.lastvd >= 0 || CircuitElm.app.getrand(4) === 1)) {
            dx = 1e-4;
            x = this.maxOut - dx * maxAdj / this.gain;
            this.region = 1;
            this.stabilityChecked = false;
        } else if (vd <= minAdj / this.gain && (this.lastvd <= 0 || CircuitElm.app.getrand(4) === 1)) {
            dx = 1e-4;
            x = this.minOut - dx * minAdj / this.gain;
            this.region = -1;
            this.stabilityChecked = false;
        } else {
            dx = this.gain;
            x = midpoint;
            this.region = 0;
            if (!this.stabilityChecked)
                CircuitElm.sim.requestStabilityCheck(this);
        }
        this.leftLimit = (this.region === 0) ? lastRegion : 0;
        //System.out.println("opamp " + vd + " " + volts[2] + " " + dx + " "  + x + " " + lastvd + " " + sim.converged);

        // newton-raphson
        CircuitElm.sim.stampMatrixNV(this.voltSource!, this.nodes[0], dx);
        CircuitElm.sim.stampMatrixNV(this.voltSource!, this.nodes[1], -dx);
        CircuitElm.sim.stampMatrixNV(this.voltSource!, this.nodes[2], 1);
        CircuitElm.sim.stampRightSideVS(this.voltSource!, x);

        const overload = this.getOverload();
        if (overload !== this.lastOverload)
            CircuitElm.sim.converged = false;
        this.lastOverload = overload;
        if (overload !== 0) {
            // Vout = x + r * (I - overload * overloadCurrent)
            const r = OpAmpElm.overloadResistance;
            CircuitElm.sim.stampMatrixVV(this.voltSource!, this.voltSource!, -r);
            CircuitElm.sim.stampRightSideVS(this.voltSource!, -r * overload * OpAmpElm.overloadCurrent);
        }

        this.lastvd = vd;
    }

    // there is no current path through the op-amp inputs, but there
    // is an indirect path through the output to ground.
    validate(): boolean { return this.validateRailNode(2); }
    getConnection(n1: number, n2: number): boolean { return false; }
    getMatrixConnection(n1: number, n2: number): boolean { return true; }
    hasGroundConnection(n1: number): boolean { return (n1 === 2); }
    getVoltageDiff(): number { return this.nodes[2].v - this.nodes[1].v; }
    getDumpType(): number { return 'a'.charCodeAt(0); }

    showPropertiesOnCreate(): boolean { return false; }
    getEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("Max Output (V)", this.maxOut, 1, 20);
        if (n === 1)
            return new EditInfo("Min Output (V)", this.minOut, -20, 0);
        if (n === 2)
            return new EditInfo("Gain", this.gain, 10, 1000000).setPositive();
        return null;
    }

    setEditValue(n: number, ei: EditInfo): void {
        if (n === 0)
            this.maxOut = ei.value;
        if (n === 1)
            this.minOut = ei.value;
        if (n === 2)
            this.gain = ei.value;
    }

    getShortcut(): number { return 'a'.charCodeAt(0); }

    getCurrentIntoNode(n: number): number {
        if (n === 2)
            return -this.current;
        return 0;
    }

    flipX(c2: number, count: number): void {
        if (this.dx === 0)
            this.flags ^= this.FLAG_SWAP;
        super.flipX(c2, count);
    }

    flipY(c2: number, count: number): void {
        if (this.dy === 0)
            this.flags ^= this.FLAG_SWAP;
        super.flipY(c2, count);
    }

    flipXY(xmy: number, count: number): void {
        this.flags ^= this.FLAG_SWAP;
        super.flipXY(xmy, count);
    }

    addRoutingObstacle(router: WireRouter): void { this.addRoutingObstacleWithLeads(router, this.opwidth); }
}
