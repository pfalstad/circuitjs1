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
import { ChipElm, Pin } from "./ChipElm";
import { Font } from "./Font";
import { Graphics } from "./Graphics";
import { Point } from "./Point";
import { StringTokenizer } from "./StringTokenizer";
import { EditInfo } from "./EditInfo";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";

// splits a bus into its lines, or into several narrower buses.  It's drawn as a chip, or if compact, as just
// a line, which is a chip whose box has no width
export class BusSplitterElm extends ChipElm {
    static readonly FLAG_COMPACT = 1 << 1;

    // "bits" (inherited from ChipElm) is the number of outputs, since that's what it means in
    // files without bitsPerOutput: one output per bit
    bitsPerOutput: number = 1;

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xxOrXa: number, yyOrYa: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined) {
            super(xxOrXa, yyOrYa);
        } else {
            super(xxOrXa, yyOrYa, xb, yb!, f!, st!);
        }
    }
    getChipName(): string { return "Bus Splitter"; }
    needsBits(): boolean { return true; }
    isCompact(): boolean { return this.hasFlag(BusSplitterElm.FLAG_COMPACT); }
    allowsPinLayout(): boolean { return !this.isCompact(); }

    // (bitsPerOutput isn't set yet when the base class constructor calls setupPins())
    getTotalBits(): number { return this.bits * (this.bitsPerOutput ?? 1); }

    setupPins(): void {
        const totalBits = this.getTotalBits();
        const perOutput = this.bitsPerOutput ?? 1;
        this.sizeX = this.isCompact() ? 0 : 2;
        this.sizeY = this.bits;
        this.currents = new Array(totalBits).fill(0);
        this.pins = new Array(this.getPostCount());

        // bus side: all pins at same position
        for (let i = 0; i !== totalBits; i++) {
            this.pins[i] = new Pin(this, 0, ChipElm.SIDE_W, "Bus");
            this.pins[i].busWidth = totalBits;
            this.pins[i].busZ = i;
        }

        // output side: the pins of each output are at the same position
        for (let i = 0; i !== totalBits; i++) {
            const output = Math.floor(i / perOutput);
            // labeled with the bits it has, like 4-7
            const first = output * perOutput;
            const name = perOutput > 1 ? first + "-" + (first + perOutput - 1) : "" + first;
            const pin = new Pin(this, this.bits - 1 - output, ChipElm.SIDE_E, name);
            pin.busWidth = perOutput;
            pin.busZ = i % perOutput;
            this.pins[i + totalBits] = pin;
        }
    }

    currents: number[] = [];

    // the pins that get drawn: the bus, and then each output
    private drawnPins(): Pin[] { return this.pins.filter(p => p.busZ === 0); }

    // an output's label has the bits it has, so it doesn't need their number too
    getPinLabel(p: Pin): string { return p === this.pins[0] ? super.getPinLabel(p) : p.text; }

    // the ends of the line, which is the chip's box, but only going half as far past the first
    // and last outputs
    private getLineEnds(): [Point, Point] {
        const a = new Point(this.rectPointsX[0], this.rectPointsY[0]);
        const b = new Point(this.rectPointsX[2], this.rectPointsY[2]);
        // (the box is one cell long for each output, so this is a quarter of a cell)
        const f = .25 / this.bits;
        return [this.interpPoint(a, b, f), this.interpPoint(a, b, 1 - f)];
    }

    // where a pin meets the line
    private getLead(p: Pin): Point {
        return this.isFlippedXY() ? new Point(p.post.x, this.labelY) : new Point(this.labelX, p.post.y);
    }

    setPoints(): void {
        super.setPoints();
        // there's no box to click on, so include the leads
        if (this.isCompact()) {
            const [a, b] = this.getLineEnds();
            this.setBbox(a.x, a.y, b.x, b.y);
            for (const p of this.drawnPins())
                this.adjustBbox(p.post, this.getLead(p));
        }
    }

    getMouseDistance(gx: number, gy: number): number {
        if (!this.isCompact())
            return super.getMouseDistance(gx, gy);
        const dist = (a: Point, b: Point) => this.lineDistanceSq(a.x, a.y, b.x, b.y, gx, gy);
        return Math.min(dist(...this.getLineEnds()), ...this.drawnPins().map(p => dist(p.post, this.getLead(p))));
    }

    draw(g: Graphics): void {
        if (!this.isCompact()) {
            super.draw(g);
            return;
        }
        this.pins.forEach((p, i) => {
            if (p.busZ > 0)
                return;
            const lead = this.getLead(p);
            this.setVoltageColor(g, this.nodes[i].v);
            CircuitElm.drawThickLine(g, p.post, lead, p.busWidth > 1 ? 5 : 3);
            p.curcount = this.updateDotCountImpl(p.current, p.curcount);
            this.drawDots(g, lead, p.post, p.curcount);
        });
        g.setColor(this.needsHighlight() ? CircuitElm.selectColor : CircuitElm.lightGrayColor);
        CircuitElm.drawThickLine(g, ...this.getLineEnds(), 4);
        this.drawNumbers(g);
        this.drawPosts(g);
    }

    // number the outputs, next to where they meet the line
    private drawNumbers(g: Graphics): void {
        g.save();
        g.setFont(new Font("normal", 0, 10));
        g.setColor(CircuitElm.whiteColor);
        g.context.textBaseline = "middle";
        for (const p of this.drawnPins().slice(1)) {
            const { x, y } = this.getLead(p);
            if (!this.isFlippedXY()) {
                // above the lead, going away from the line
                const sign = Math.sign(p.post.x - x);
                g.context.textAlign = sign > 0 ? "left" : "right";
                g.drawString(p.text, x + 5 * sign, y - 8);
                continue;
            }
            // beside the lead, between the line and the post.  if there isn't room for that, only
            // label it when highlighted
            const sign = Math.sign(p.post.y - y);
            const fits = g.context.measureText(p.text).width <= this.cspc2 - 8;
            if (!(fits && this.csize > 1) && !this.needsHighlight())
                continue;
            if (fits) {
                g.context.textAlign = "left";
                g.drawString(p.text, x + 5, y + 7 * sign);
            } else {
                // turn it to go along the leads
                g.save();
                g.context.translate(x + 8, y + 5 * sign);
                g.context.rotate(-Math.PI / 2);
                g.context.textAlign = sign > 0 ? "right" : "left";
                g.drawString(p.text, 0, 0);
                g.restore();
            }
        }
        g.restore();
    }

    getPostCount(): number { return this.getTotalBits() * 2; }
    getBusWidth(): number { return this.getTotalBits(); }
    getVoltageSourceCount(): number { return 0; }

    getConnection(n1: number, n2: number): boolean {
        // bus pin i connects to output pin i+totalBits
        return Math.abs(n1 - n2) === this.getTotalBits();
    }

    isBusSplitterElm(): boolean { return true; }
    isWireEquivalent(): boolean { return true; }
    isRemovableWire(): boolean { return true; }

    getConnectedPost(n?: number): Point {
        // bus bit n connects to output pin n+totalBits
        return this.getPost((n ?? 0) + this.getTotalBits());
    }

    getCurrentIntoNode(n: number): number {
        const totalBits = this.getTotalBits();
        if (n < totalBits)
            return -this.currents[n];
        return this.currents[n - totalBits];
    }

    setWireCurrent(bit: number, c: number): void {
        this.currents[bit] = c;
        // only the first pin of the bus, and of each output, gets drawn, so give it the total
        // current of all its bits
        const totalBits = this.getTotalBits();
        let total = 0;
        for (let i = 0; i < totalBits; i++)
            total += this.currents[i];
        this.pins[0].current = -total;

        const first = bit - bit % this.bitsPerOutput;
        let sum = 0;
        for (let i = 0; i < this.bitsPerOutput; i++)
            sum += this.currents[first + i];
        this.pins[totalBits + first].current = sum;
    }

    dumpXml(doc: Document, elem: Element): void {
        super.dumpXml(doc, elem);
        if (this.bitsPerOutput !== 1)
            CircuitXMLSerializer.dumpAttr(elem, "bpo", this.bitsPerOutput);
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        // (before super.undumpXml(), which sets up the pins)
        this.bitsPerOutput = xml.parseIntAttr("bpo", this.bitsPerOutput);
        super.undumpXml(xml);
    }

    getDumpType(): number { return 433; }
    getXmlDumpType(): string { return "bs"; }

    getChipEditInfo(n: number): EditInfo | null {
        if (n === 0)
            return new EditInfo("# of Outputs", this.bits, 1, 1).setDimensionless().setStructural();
        if (n === 1)
            return new EditInfo("# of Bits Per Output", this.bitsPerOutput, 1, 1).setDimensionless().setStructural();
        if (n === 2)
            return EditInfo.createCheckbox("Compact", this.isCompact()).setStructural();
        return null;
    }
    setChipEditValue(n: number, ei: EditInfo): void {
        if (n === 2) {
            this.flags = ei.changeFlag(this.flags, BusSplitterElm.FLAG_COMPACT);
            this.setupPins();
            this.setPoints();
        }
        if (n !== 0 && n !== 1)
            return;
        if (!(ei.value >= 1)) {
            ei.setError("must be >= 1");
            return;
        }
        if (n === 0)
            this.bits = Math.floor(ei.value);
        else
            this.bitsPerOutput = Math.floor(ei.value);
        this.setupPins();
        // (one node per post: the circuit analysis only gives this a node for each post
        // that's connected to something, so without this, the new posts wouldn't have
        // nodes, and showing the voltage of one, when the mouse is over it, would fail)
        this.allocNodes();
        this.setPoints();
    }
}
