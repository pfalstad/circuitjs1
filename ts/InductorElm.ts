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
import { Inductor } from "./Inductor";
import { Graphics } from "./Graphics";
import { StringTokenizer } from "./StringTokenizer";
import { Locale } from "./Locale";
import { EditInfo } from "./EditInfo";
import { Checkbox } from "./Checkbox";
import { FindPathInfo } from "./FindPathInfo";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { parseFloatStrict } from "./NumberParse";
import type { Rating } from "./Rating";

const ratings: readonly Rating<InductorElm>[] = [
    { key: "wi", label: "Inductor current", field: "Winding Current Warning (A)", unit: "A", initial: 1,
      read: e => Math.abs(e.current), hint: "Reduce the current or choose a winding with a higher current rating." },
    { key: "wsat", label: "Inductor saturation", field: "Saturation Warning (A)", unit: "A",
      initial: e => e.saturationCurrent, read: e => Math.abs(e.current),
      hint: "Reduce the peak current or choose a core with a higher saturation current." },
];

export class InductorElm extends CircuitElm {
    getRatings(): readonly Rating[] { return ratings; }
    // Core saturation is reversible. Only the winding can burn out.
    canFailOpen(rating: Rating): boolean { return rating.key === "wi"; }

    ind: Inductor;
    inductance: number;
    initialCurrent: number;
    saturationCurrent: number; // 0 = disabled (linear)
    seriesResistance: number;

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xa: number, ya: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined) {
            super(xa, ya);
            this.ind = new Inductor(CircuitElm.sim);
            this.inductance = 1;
            this.initialCurrent = 0;
            this.saturationCurrent = 0;
            this.seriesResistance = 1;
            this.ind.setup(this.inductance, this.current, this.flags, this.saturationCurrent);
        } else {
            super(xa, ya, xb, yb!, f!);
            this.ind = new Inductor(CircuitElm.sim);
            this.inductance = parseFloatStrict(st!.nextToken());
            this.current = parseFloatStrict(st!.nextToken());
            this.initialCurrent = 0;
            this.saturationCurrent = 0;
            this.seriesResistance = 0;
            try {
                this.initialCurrent = parseFloatStrict(st!.nextToken());
                this.saturationCurrent = parseFloatStrict(st!.nextToken());
            } catch (e) {}
            this.ind.setup(this.inductance, this.current, this.flags, this.saturationCurrent);
            this.allocNodes();
        }
    }
    getDumpType(): number { return 'l'.charCodeAt(0); }
    isInductorElm(): boolean { return true; }

    dumpXml(doc: Document, elem: Element): void {
        super.dumpXml(doc, elem);
        CircuitXMLSerializer.dumpAttr(elem, "l", this.inductance);
        CircuitXMLSerializer.dumpAttr(elem, "ic", this.initialCurrent);
        if (this.saturationCurrent !== 0)
            CircuitXMLSerializer.dumpAttr(elem, "isat", this.saturationCurrent);
        if (this.seriesResistance !== 0)
            CircuitXMLSerializer.dumpAttr(elem, "sr", this.seriesResistance);
    }

    dumpXmlState(doc: Document, elem: Element): void {
        CircuitXMLSerializer.dumpAttr(elem, "i", this.current);
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        super.undumpXml(xml);
        this.inductance = xml.parseDoubleAttr("l", this.inductance);
        this.initialCurrent = xml.parseDoubleAttr("ic", this.initialCurrent);
        this.current = xml.parseDoubleAttr("i", this.current);
        this.saturationCurrent = xml.parseDoubleAttr("isat", this.saturationCurrent);
        // sr is only saved when nonzero, so a missing sr means 0 (not the new-element default of 1).
        // But keep it on state-restore calls ("ix", from CompositeElm.undumpXml), which have no settings.
        const stateRestore = xml.parseStringAttr("ix", null) != null;
        this.seriesResistance = xml.parseDoubleAttr("sr", stateRestore ? this.seriesResistance : 0);
        this.ind.setup(this.inductance, this.current, this.flags, this.saturationCurrent);
        this.allocNodes();
    }

    setPoints(): void {
        super.setPoints();
        this.calcLeads(32);
    }
    draw(g: Graphics): void {
        const v1 = this.nodes[0].v;
        const v2 = this.nodes[1].v;
        let i: number;
        const hs = 8;
        this.setBbox(this.point1, this.point2, hs);
        this.draw2Leads(g);
        this.setPowerColor(g, false);
        this.drawCoil(g, 8, this.lead1, this.lead2, v1, v2);
        if (this.showValues()) {
            const s = CircuitElm.getShortUnitText(this.inductance, "H");
            this.drawValues(g, s, hs);
        }
        this.doDots(g);
        this.drawPosts(g);
    }
    reset(): void {
        this.curcount = 0;
        this.current = this.initialCurrent;
        this.ind.resetTo(this.initialCurrent);
    }
    // The inductor companion model is stamped between nodes 0 and getIndNode2().
    // For an ideal inductor, that's node 1.  If a series resistance is set,
    // it's an internal node 2, and a resistor is placed between nodes 2 and 1,
    // modeled on CapacitorElm's seriesResistance handling.  This is derived
    // from seriesResistance rather than cached at stamp() time, because
    // calculateCurrent() can run (from setNodeVoltage()) after the resistance
    // is edited but before the circuit is re-stamped.
    getIndNode2(): number { return (this.seriesResistance > 0) ? 2 : 1; }
    stamp(): void {
        if (this.failure) {
            this.ind.reset();
            CircuitElm.sim.stampResistor(this.nodes[0], this.nodes[this.getIndNode2()], CircuitElm.openResistance);
        } else {
            this.ind.stamp(this.nodes[0], this.nodes[this.getIndNode2()]);
        }
        if (this.seriesResistance > 0)
            CircuitElm.sim.stampResistor(this.nodes[1], this.nodes[2], this.seriesResistance);
    }
    startIteration(): void {
        if (this.failure) return;
        this.ind.startIteration(this.nodes[0].v-this.nodes[this.getIndNode2()].v);
    }
    nonLinear(): boolean { return this.ind.nonLinear(); }
    calculateCurrent(): void {
        const voltdiff = this.nodes[0].v-this.nodes[this.getIndNode2()].v;
        this.current = this.failure ? voltdiff / CircuitElm.openResistance : this.ind.calculateCurrent(voltdiff);
    }
    // doStep() doesn't use the node voltages (except to pass them to Inductor, which doesn't)
    isConverged(): boolean { return true; }

    doStep(): void {
        if (this.failure) return;
        const voltdiff = this.nodes[0].v-this.nodes[this.getIndNode2()].v;
        this.ind.doStep(voltdiff);
    }
    getInternalNodeCount(): number { return (this.seriesResistance > 0) ? 1 : 0; }
    getInfo(arr: string[]): void {
        arr[0] = (this.saturationCurrent > 0) ? "inductor (sat)" : "inductor";
        this.getBasicInfo(arr);
        arr[3] = "L = " + CircuitElm.getUnitText(this.inductance, "H");
        arr[4] = "P = " + CircuitElm.getUnitText(this.getPower(), "W");
        if (this.saturationCurrent > 0) {
            const lEff = this.ind.calcEffectiveInductance(this.current);
            arr[5] = "Leff = " + CircuitElm.getUnitText(lEff, "H");
            arr[6] = "Isat = " + CircuitElm.getUnitText(this.saturationCurrent, "A");
        }
    }

    getScopeText(v: number): string {
        return Locale.LS("inductor") + ", " + CircuitElm.getUnitText(this.inductance, "H");
    }

    getEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("Inductance (H)", this.inductance, 1e-2, 10).setPositive();
        if (n === 1) {
            const ei = new EditInfo("", 0, -1, -1);
            ei.checkbox = new Checkbox("Trapezoidal Approximation",
                                       this.ind.isTrapezoidal());
            return ei;
        }
        if (n === 2)
            return new EditInfo("Initial Current (on Reset) (A)", this.initialCurrent);
        if (n === 3)
            return new EditInfo("Saturation Current (A) (0=none)", this.saturationCurrent);
        if (n === 4)
            return new EditInfo("Series Resistance", this.seriesResistance);
        return null;
    }

    setEditValue(n: number, ei: EditInfo): void {
        if (n === 0)
            this.inductance = ei.value;
        if (n === 1) {
            if (ei.checkbox!.getState())
                this.flags &= ~Inductor.FLAG_BACK_EULER;
            else
                this.flags |= Inductor.FLAG_BACK_EULER;
        }
        if (n === 2)
            this.initialCurrent = ei.value;
        if (n === 3) {
            if (ei.value >= 0)
                this.saturationCurrent = ei.value;
            else
                ei.setError("must be >= 0");
        }
        if (n === 4) {
            if (ei.value >= 0) {
                this.seriesResistance = ei.value;
                this.allocNodes();
            } else
                ei.setError("must be >= 0");
        }
        this.ind.setup(this.inductance, this.current, this.flags, this.saturationCurrent);
    }

    getShortcut(): number { return 'L'.charCodeAt(0); }
    getInductance(): number { return this.inductance; }
    setInductance(l: number): void {
        this.inductance = l;
        this.ind.setup(this.inductance, this.current, this.flags, this.saturationCurrent);
    }
    setSaturationCurrent(isat: number): void {
        this.saturationCurrent = isat;
        this.ind.setup(this.inductance, this.current, this.flags, this.saturationCurrent);
    }
    getSaturationCurrent(): number { return this.saturationCurrent; }
    getSeriesResistance(): number { return this.seriesResistance; }
    setSeriesResistance(r: number): void {
        this.seriesResistance = r;
        this.allocNodes();
    }
    isIdealInductor(): boolean { return this.seriesResistance === 0; }
    validate(): boolean {
        const fpi = new FindPathInfo(FindPathInfo.INDUCT, this, this.getNode(1), CircuitElm.sim);
        if (!fpi.findPath(this.getNode(0)))
            this.reset();
        return true;
    }
}
