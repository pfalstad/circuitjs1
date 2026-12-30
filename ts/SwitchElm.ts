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
import { Rectangle } from "./Rectangle";
import { StringTokenizer } from "./StringTokenizer";
import { EditInfo } from "./EditInfo";
import { Checkbox } from "./Checkbox";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { WireRouter } from "./WireRouter";
import { parseIntStrict } from "./NumberParse";
import { KeyNames } from "./KeyNames";

// SPST switch
export class SwitchElm extends CircuitElm {
    momentary: boolean;
    // position 0 == closed, position 1 == open
    position: number;
    posCount: number;
    resistance: number = 0;
    static readonly COMPOSITE_CLOSED_R = 0.001;
    static readonly FLAG_IEC = 2;
    static readonly FLAG_LABEL = 4;
    label: string | null;
    // stored like a simulator shortcut: a single char, either the typed character or a
    // KeyNames placeholder (F-keys, Ctrl-<key>, etc). Saved in files by readable name.
    keyShortcut: string | null;
    heldKeyCode = 0; // keyCode that pressed this (momentary) switch, so key-up can release it
    // 0 = no sidebar button; otherwise this key gets a button in the sidebar, and the number
    // is its place in the button row (buttons are listed in the order they were added)
    buttonOrder = 0;

    constructor(xx: number, yy: number);
    constructor(xx: number, yy: number, mm: boolean);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xa: number, ya: number, xbOrMm?: number | boolean, yb?: number, f?: number, st?: StringTokenizer) {
        if (yb === undefined) {
            super(xa, ya);
            if (typeof xbOrMm === 'boolean') {
                const mm = xbOrMm;
                this.position = mm ? 1 : 0;
                this.momentary = mm;
            } else {
                this.momentary = false;
                this.position = 0;
            }
            this.posCount = 2;
            this.label = null;
            this.keyShortcut = null;
        } else {
            super(xa, ya, xbOrMm as number, yb, f!);
            const str = st!.nextToken();
            const isLogicInput = this.isLogicInputElm();
            if (str === 'true')
                this.position = isLogicInput ? 0 : 1;
            else if (str === 'false')
                this.position = isLogicInput ? 1 : 0;
            else
                this.position = parseIntStrict(str);
            this.momentary = st!.nextToken() === 'true';
            this.posCount = 2;
            this.label = null;
            if ((this.flags & SwitchElm.FLAG_LABEL) !== 0)
                this.label = st!.nextToken();
            this.keyShortcut = null;
        }
    }

    getDumpType(): number { return 's'.charCodeAt(0); }

    dumpXml(doc: Document, elem: Element): void {
        super.dumpXml(doc, elem);
        // (flipping a switch doesn't count as modifying the circuit)
        if (this.position !== 0 && !CircuitXMLSerializer.comparing)
            CircuitXMLSerializer.dumpAttr(elem, "p", this.position);
        if (this.momentary)
            CircuitXMLSerializer.dumpAttr(elem, "mm", this.momentary);
        if (this.label !== null)
            CircuitXMLSerializer.dumpAttr(elem, "lab", this.label);
        if (this.keyShortcut !== null)
            CircuitXMLSerializer.dumpAttr(elem, "key", KeyNames.displayText(this.keyShortcut)!);
        if (this.keyShortcut !== null && this.buttonOrder > 0)
            CircuitXMLSerializer.dumpAttr(elem, "btn", this.buttonOrder);
        if (this.resistance !== 0)
            CircuitXMLSerializer.dumpAttr(elem, "r", this.resistance);
    }

    // the position is also state, so it's saved per instance inside a subcircuit (the
    // dumpXml copy is the default, e.g. in a subcircuit model).  always written, so a switch
    // moved to position 0 doesn't get the model's position back on reload.  (for top-level
    // elements, state goes in the same XML element, which may already have it)
    dumpXmlState(doc: Document, elem: Element): void {
        super.dumpXmlState(doc, elem);
        if (elem.getAttribute("p") === null)
            CircuitXMLSerializer.dumpAttr(elem, "p", this.position);
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        super.undumpXml(xml);
        this.position = xml.parseIntAttr("p", this.position);
        this.momentary = xml.parseBooleanAttr("mm", this.momentary);
        this.label = xml.parseStringAttr("lab", this.label);
        const key = xml.parseStringAttr("key", null);
        if (key != null)
            this.keyShortcut = KeyNames.parseName(key);
        this.buttonOrder = xml.parseIntAttr("btn", this.buttonOrder);
        this.resistance = xml.parseDoubleAttr("r", this.resistance);
    }

    ps: Point = new Point();
    ps2: Point = new Point();
    extraPoints: Point[] = [];

    readonly openhs = 16;

    setPoints(): void {
        super.setPoints();
        this.calcLeads(32);
        this.ps  = new Point();
        this.ps2 = new Point();

        if (this.useIECSymbol()) {
            this.extraPoints = this.newPointArray(7);
            this.interpPoint(this.lead1!, this.lead2!, this.extraPoints[0], .5, this.openhs/2);
            this.interpPoint(this.lead1!, this.lead2!, this.extraPoints[1], .5, 24);
            this.interpPoint(this.lead1!, this.lead2!, this.extraPoints[2], .5-.1, 24);
            this.interpPoint(this.lead1!, this.lead2!, this.extraPoints[3], .5+.1, 24);
            this.interpPoint(this.lead1!, this.lead2!, this.extraPoints[4], .5, 19);
            this.interpPoint(this.lead1!, this.lead2!, this.extraPoints[5], .5-.1, 16);
            this.interpPoint(this.lead1!, this.lead2!, this.extraPoints[6], .5, 13);
        }
    }

    draw(g: Graphics): void {
        const hs1 = (this.position === 1) ? 0 : 2;
        const hs2 = (this.position === 1) ? this.openhs : 2;
        this.setBbox(this.point1, this.point2, this.openhs);

        this.draw2Leads(g);

        if (this.position === 0)
            this.doDots(g);

        if (!this.needsHighlight())
            g.setColor(CircuitElm.whiteColor);
        this.interpPoint(this.lead1!, this.lead2!, this.ps,  0, hs1);
        this.interpPoint(this.lead1!, this.lead2!, this.ps2, 1, hs2);

        CircuitElm.drawThickLine(g, this.ps, this.ps2);

        if (this.label !== null) {
            g.setColor(this.needsHighlight() ? CircuitElm.selectColor : CircuitElm.whiteColor);
            if (Math.abs(this.dy) > Math.abs(this.dx))
                g.drawString(this.label, this.x+10, (this.y < this.y2 ? this.lead1! : this.lead2!).y-5);
            else {
                g.save();
                g.context.textAlign = "center" as CanvasTextAlign;
                g.drawString(this.label, (this.x+this.x2)/2, (this.x2 > this.x) ? this.y+15 : this.y-15);
                g.restore();
            }
        }

        if (this.useIECSymbol()) {
            g.drawLine(this.extraPoints[2], this.extraPoints[3]);
            g.setLineDash(3, 3);
            this.interpPoint(this.lead1!, this.lead2!, this.extraPoints[0], .5, this.position === 1 ? this.openhs/2 : 2);
            if (this.momentary)
                g.drawLine(this.extraPoints[1], this.extraPoints[0]);
            else {
                g.drawLine(this.extraPoints[6], this.extraPoints[0]);
                g.drawLine(this.extraPoints[1], this.extraPoints[4]);
            }
            g.setLineDash(0, 0);
            if (!this.momentary) {
                g.drawLine(this.extraPoints[4], this.extraPoints[5]);
                g.drawLine(this.extraPoints[6], this.extraPoints[5]);
            }
        }

        this.drawPosts(g);
    }

    isSwitchElm(): boolean { return true; }

    getSwitchRect(): Rectangle {
        this.interpPoint(this.lead1!, this.lead2!, this.ps,  0, this.openhs);
        const x = Math.min(this.lead1!.x, this.lead2!.x, this.ps.x);
        const y = Math.min(this.lead1!.y, this.lead2!.y, this.ps.y);
        const w = Math.abs(this.lead2!.x - this.lead1!.x) + Math.abs(this.ps.x - this.lead1!.x);
        const h = Math.abs(this.lead2!.y - this.lead1!.y) + Math.abs(this.ps.y - this.lead1!.y);
        return new Rectangle(x, y, w, h);
    }

    calculateCurrent(): void {
        if (this.position === 1)
            this.current = 0;
        else if (this.resistance > 0)
            this.current = (this.nodes[0].v - this.nodes[1].v) / this.resistance;
        else if (this.parent != null)
            this.current = (this.nodes[0].v - this.nodes[1].v) / SwitchElm.COMPOSITE_CLOSED_R;
    }

    mouseUp(): void {
        if (this.momentary)
            this.toggle();
    }

    simpleToggle(): void {
        this.position++;
        if (this.position >= this.posCount)
            this.position = 0;
    }

    // does the circuit need to be analyzed again after changing position?
    toggleNeedsAnalyze(): boolean { return true; }

    toggle(): void {
        CircuitElm.recordToggle(this);
        this.simpleToggle();
        if (this.label !== null) {
            for (let i = 0; i !== CircuitElm.sim.elmList.length; i++) {
                const o = CircuitElm.sim.elmList[i];
                if (o instanceof SwitchElm && o !== this) {
                    const s2 = o as SwitchElm;
                    if (this.label === s2.label)
                        s2.simpleToggle();
                }
            }
        }
    }

    getElmType(): string { return "switch (SPST)"; }

    getInfo(arr: string[]): void {
        arr[0] = this.momentary ? "push switch (SPST)" : "switch (SPST)";
        if (this.position === 1) {
            arr[1] = "open";
            arr[2] = "Vd = " + CircuitElm.getVoltageDText(this.getVoltageDiff());
        } else {
            arr[1] = "closed";
            arr[2] = "V = " + CircuitElm.getVoltageText(this.nodes[0].v);
            arr[3] = "I = " + CircuitElm.getCurrentDText(this.getCurrent());
        }
    }

    getConnection(n1: number, n2: number): boolean { return this.position === 0; }
    isWireEquivalent(): boolean { return this.position === 0 && this.parent == null && this.resistance === 0; }
    isRemovableWire(): boolean { return this.position === 0 && this.parent == null && this.resistance === 0; }

    stamp(): void {
        if (this.position === 0) {
            if (this.resistance > 0)
                CircuitElm.sim.stampResistor(this.nodes[0], this.nodes[1], this.resistance);
            else if (this.parent != null)
                CircuitElm.sim.stampResistor(this.nodes[0], this.nodes[1], SwitchElm.COMPOSITE_CLOSED_R);
        }
    }

    useIECSymbol(): boolean { return (this.flags & SwitchElm.FLAG_IEC) !== 0; }

    showPropertiesOnCreate(): boolean { return false; }
    getEditInfo(n: number): EditInfo | null {
        if (n === 0) {
            const ei = new EditInfo("", 0, -1, -1);
            ei.checkbox = new Checkbox("Momentary Switch", this.momentary);
            return ei;
        }
        if (n === 1)
            return EditInfo.createCheckbox("IEC Symbol", this.useIECSymbol());
        if (n === 2)
            return new EditInfo("Label (for linking)", this.label === null ? "" : this.label);
        if (n === 3)
            return this.getKeyShortcutEditInfo();
        if (n === 4) {
            const ei = new EditInfo("On Resistance (ohms)", this.resistance);
            ei.setNonNegative();
            return ei;
        }
        return null;
    }

    setEditValue(n: number, ei: EditInfo): void {
        if (n === 0)
            this.momentary = ei.checkbox!.getState();
        if (n === 1) {
            this.flags = ei.changeFlag(this.flags, SwitchElm.FLAG_IEC);
            this.setPoints();
        }
        if (n === 2) {
            this.label = ei.textf!.value;
            if (this.label.length === 0) {
                this.label = null;
                this.flags &= ~SwitchElm.FLAG_LABEL;
            } else
                this.flags |= SwitchElm.FLAG_LABEL;
        }
        if (n === 3)
            this.setKeyShortcutEditValue(ei);
        if (n === 4)
            this.resistance = ei.value;
    }

    // helper methods for keyboard shortcut edit field, usable by subclasses
    getKeyShortcutEditInfo(): EditInfo {
        const ei = new EditInfo("Keyboard Shortcut",
            this.keyShortcut === null ? "" : KeyNames.displayText(this.keyShortcut)!).setKeyCapture();
        ei.keyButton = new Checkbox("Sidebar Button", this.keyShortcut !== null && this.buttonOrder > 0);
        return ei;
    }

    setKeyShortcutEditValue(ei: EditInfo): void {
        this.keyShortcut = KeyNames.parseName(ei.textf!.value);
        if (this.keyShortcut === null || !ei.keyButton!.getState())
            this.buttonOrder = 0;
        else if (this.buttonOrder === 0)
            this.buttonOrder = this.nextButtonOrder();	// newly added button goes at the end of the row
    }

    nextButtonOrder(): number {
        let max = 0;
        for (const ce of CircuitElm.sim.elmList)
            if (ce instanceof SwitchElm)
                max = Math.max(max, ce.buttonOrder);
        return max + 1;
    }

    addRoutingObstacle(router: WireRouter): void {
        if (this.x === this.x2 || this.y === this.y2) {
            router.addWire(this.x, this.y, this.x2, this.y2);
            const pa = this.interpPoint(this.lead1!, this.lead2!, 0, 0);
            const pb = this.interpPoint(this.lead1!, this.lead2!, 1, this.openhs);
            router.addObstacle(pa.x, pa.y, pb.x, pb.y);
        }
    }

    getShortcut(): number { return 's'.charCodeAt(0); }

    addJSMethods(): void {
        super.addJSMethods();
        this._jsProxy!['getPosition'] = () => this.position;
    }
}
