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

    TestPointElm by Bill Collis
*/

import { CircuitElm } from "./CircuitElm";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { Choice } from "./Choice";
import { CustomLogicModel } from "./CustomLogicModel";
import { WaveformMeter } from "./WaveformMeter";
import { EditInfo } from "./EditInfo";
import { Font } from "./Font";
import { Graphics } from "./Graphics";
import { Point } from "./Point";
import { StringTokenizer } from "./StringTokenizer";
import { parseIntStrict } from "./NumberParse";

export class TestPointElm extends CircuitElm {
    meter: number;

    static readonly TP_VOL = 0;
    static readonly TP_RMS = 1;
    static readonly TP_MAX = 2;
    static readonly TP_MIN = 3;
    static readonly TP_P2P = 4;
    static readonly TP_BIN = 5;
    static readonly TP_FRQ = 6;
    static readonly TP_PER = 7;
    static readonly TP_PWI = 8;
    static readonly TP_DUT = 9;
    static readonly TP_AVG = 10;
    static readonly FLAG_LABEL = 1;

    binaryLevel: number = 0;
    selectedValue: number = 0;
    lastStepCount: number = 0;
    wave = new WaveformMeter();
    label: string;

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xxOrXa: number, yyOrYa: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined) {
            super(xxOrXa, yyOrYa);
            this.meter = TestPointElm.TP_VOL;
            this.label = "TP";
        } else {
            super(xxOrXa, yyOrYa, xb, yb!, f!);
            this.meter = parseIntStrict(st!.nextToken());
            if ((this.flags & TestPointElm.FLAG_LABEL) !== 0)
                this.label = CustomLogicModel.unescape(st!.nextToken());
            else
                this.label = "TP";
        }
    }

    reset(): void {
        super.reset();
        this.wave.reset();
        this.binaryLevel = 0;
        this.selectedValue = 0;
        this.lastStepCount = 0;
    }

    getDumpType(): number { return 368; }
    getPostCount(): number { return 1; }

    setPoints(): void {
        super.setPoints();
        this.lead1 = new Point();
    }

    dumpXml(doc: Document, elem: Element): void {
        super.dumpXml(doc, elem);
        CircuitXMLSerializer.dumpAttr(elem, "me", this.meter);
        if (this.label !== "TP")
            CircuitXMLSerializer.dumpAttr(elem, "lb", this.label);
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        super.undumpXml(xml);
        this.meter = xml.parseIntAttr("me", this.meter);
        this.label = xml.parseStringAttr("lb", "TP") ?? "TP";
    }

    getMeter(): string {
        switch (this.meter) {
        case TestPointElm.TP_VOL: return "V";
        case TestPointElm.TP_RMS: return "V(rms)";
        case TestPointElm.TP_AVG: return "V(avg)";
        case TestPointElm.TP_MAX: return "Vmax";
        case TestPointElm.TP_MIN: return "Vmin";
        case TestPointElm.TP_P2P: return "Peak to peak";
        case TestPointElm.TP_BIN: return "Binary";
        case TestPointElm.TP_FRQ: return "Frequency";
        case TestPointElm.TP_PER: return "Period";
        case TestPointElm.TP_PWI: return "Pulse width";
        case TestPointElm.TP_DUT: return "Duty cycle";
        }
        return "";
    }

    drawText(g: Graphics, str: string, str2: string, pt1: Point, pt2: Point): void {
        const w1 = Math.floor(g.context.measureText(str).width);
        const w2 = Math.floor(g.context.measureText(str2).width);
        const spacing = 14;
        const wmax = Math.max(w1, w2);
        const h = Math.floor(g.currentFontSize);
        g.save();
        g.context.textBaseline = "middle";
        let x = pt2.x, y = pt2.y;
        if (pt1.y !== pt2.y) {
            x -= wmax / 2;
            y += CircuitElm.sign(pt2.y - pt1.y) * h;
            if (pt2.y < pt1.y)
                y -= spacing - 4;
        } else {
            if (pt2.x > pt1.x)
                x += 4;
            else
                x -= 4 + wmax;
        }
        g.drawString(str,  x + (wmax - w1) / 2, y);
        g.drawString(str2, x + (wmax - w2) / 2, y + spacing);
        this.adjustBbox(x, y - h / 2, x + wmax, y + spacing + h / 2);
        g.restore();
    }

    draw(g: Graphics): void {
        g.save();
        const selected = this.needsHighlight();
        const f = new Font("SansSerif", selected ? Font.BOLD : 0, 14);
        g.setFont(f);
        g.setColor(selected ? CircuitElm.selectColor : CircuitElm.whiteColor);

        let s = this.label;
        this.interpPoint(this.point1, this.point2, this.lead1!,
            1 - (Math.floor(g.context.measureText("TP").width) / 2 + 8) / this.dn);
        this.setBbox(this.point1, this.lead1!, 0);

        switch (this.meter) {
            case TestPointElm.TP_VOL: s = CircuitElm.getUnitText(this.nodes[0].v, "V"); break;
            case TestPointElm.TP_RMS: s = CircuitElm.getUnitText(this.wave.rms, "V(rms)"); break;
            case TestPointElm.TP_AVG: s = CircuitElm.getUnitText(this.wave.avg, "V(avg)"); break;
            case TestPointElm.TP_MAX: s = CircuitElm.getUnitText(this.wave.max, "Vpk"); break;
            case TestPointElm.TP_MIN: s = CircuitElm.getUnitText(this.wave.min, "Vmin"); break;
            case TestPointElm.TP_P2P: s = CircuitElm.getUnitText(this.wave.max - this.wave.min, "Vp2p"); break;
            case TestPointElm.TP_BIN: s = this.binaryLevel + ""; break;
            case TestPointElm.TP_FRQ: s = CircuitElm.getUnitText(this.wave.frequency, "Hz"); break;
            case TestPointElm.TP_PER: break;
            case TestPointElm.TP_PWI: s = CircuitElm.getUnitText(this.wave.pulseWidth, "s"); break;
            case TestPointElm.TP_DUT: s = CircuitElm.showFormat.format(this.wave.dutyCycle); break;
        }
        this.drawText(g, this.label, s, this.point1, this.lead1!);

        this.setVoltageColor(g, this.nodes[0].v);
        if (selected)
            g.setColor(CircuitElm.selectColor);
        CircuitElm.drawThickLine(g, this.point1, this.lead1!);
        this.drawPosts(g);
        g.restore();
    }

    stepFinished(): void {
        if (CircuitElm.sim.timeStepCount === this.lastStepCount)
            return;
        this.lastStepCount = CircuitElm.sim.timeStepCount;
        const v = this.nodes[0].v;
        // binary threshold is a fixed 2.5V (assumes ~5V logic levels); not scaled to the circuit's actual voltage range
        this.binaryLevel = (v < 2.5) ? 0 : 1;
        this.wave.step(v, CircuitElm.sim.t);
        switch (this.meter) {
        case TestPointElm.TP_VOL: this.selectedValue = this.nodes[0].v; break;
        case TestPointElm.TP_RMS: this.selectedValue = this.wave.rms; break;
        case TestPointElm.TP_AVG: this.selectedValue = this.wave.avg; break;
        case TestPointElm.TP_MAX: this.selectedValue = this.wave.max; break;
        case TestPointElm.TP_MIN: this.selectedValue = this.wave.min; break;
        case TestPointElm.TP_P2P: this.selectedValue = this.wave.max - this.wave.min; break;
        case TestPointElm.TP_BIN: this.selectedValue = this.binaryLevel; break;
        case TestPointElm.TP_FRQ: this.selectedValue = this.wave.frequency; break;
        case TestPointElm.TP_PER: this.selectedValue = this.wave.period; break;
        case TestPointElm.TP_PWI: this.selectedValue = this.wave.pulseWidth; break;
        case TestPointElm.TP_DUT: this.selectedValue = this.wave.dutyCycle; break;
        }
    }

    getScopeValue(x: number): number { return this.selectedValue; }

    getVoltageDiff(): number { return this.nodes[0].v; }

    getInfo(arr: string[]): void {
        arr[0] = "Test Point";
        let i = 1;
        arr[i++] = this.getMeterLine(this.meter);
        // show the rest of the already-tracked values too, skipping whichever one is selected above.
        // frequency is left out here since it's just 1/period;
        // binary value is left out to make room for average, since arr[] only has room for 10 entries total
        if (this.meter !== TestPointElm.TP_VOL) arr[i++] = this.getMeterLine(TestPointElm.TP_VOL);
        if (this.meter !== TestPointElm.TP_MAX) arr[i++] = this.getMeterLine(TestPointElm.TP_MAX);
        if (this.meter !== TestPointElm.TP_MIN) arr[i++] = this.getMeterLine(TestPointElm.TP_MIN);
        if (this.meter !== TestPointElm.TP_RMS) arr[i++] = this.getMeterLine(TestPointElm.TP_RMS);
        if (this.meter !== TestPointElm.TP_AVG) arr[i++] = this.getMeterLine(TestPointElm.TP_AVG);
        if (this.meter !== TestPointElm.TP_P2P) arr[i++] = this.getMeterLine(TestPointElm.TP_P2P);
        if (this.meter !== TestPointElm.TP_PER) arr[i++] = this.getMeterLine(TestPointElm.TP_PER);
        if (this.meter !== TestPointElm.TP_PWI) arr[i++] = this.getMeterLine(TestPointElm.TP_PWI);
        if (this.meter !== TestPointElm.TP_DUT) arr[i++] = this.getMeterLine(TestPointElm.TP_DUT);
    }

    getMeterLine(m: number): string {
        switch (m) {
        case TestPointElm.TP_VOL: return "V = "          + CircuitElm.getUnitText(this.nodes[0].v, "V");
        case TestPointElm.TP_RMS: return "V(rms) = "     + CircuitElm.getUnitText(this.wave.rms, "V");
        case TestPointElm.TP_AVG: return "V(avg) = "     + CircuitElm.getUnitText(this.wave.avg, "V");
        case TestPointElm.TP_MAX: return "Vmax = "        + CircuitElm.getUnitText(this.wave.max, "Vpk");
        case TestPointElm.TP_MIN: return "Vmin = "        + CircuitElm.getUnitText(this.wave.min, "Vmin");
        case TestPointElm.TP_P2P: return "Vp2p = "        + CircuitElm.getUnitText(this.wave.max - this.wave.min, "Vp2p");
        case TestPointElm.TP_BIN: return "Binary:"        + this.binaryLevel;
        case TestPointElm.TP_FRQ: return "Freq = "        + CircuitElm.getUnitText(this.wave.frequency, "Hz");
        case TestPointElm.TP_PER: return "Period = "      + CircuitElm.getUnitText(this.wave.period, "s");
        case TestPointElm.TP_PWI: return "Pulse width = " + CircuitElm.getUnitText(this.wave.pulseWidth, "s");
        case TestPointElm.TP_DUT: return "Duty cycle = "  + CircuitElm.showFormat.format(this.wave.dutyCycle);
        }
        return "";
    }

    getEditInfo(n: number): EditInfo | null {
        if (n === 0) {
            const ei = new EditInfo("Value", this.selectedValue, -1, -1);
            ei.choice = new Choice();
            ei.choice.add("Voltage");
            ei.choice.add("RMS Voltage");
            ei.choice.add("Average Voltage");
            ei.choice.add("Max Voltage");
            ei.choice.add("Min Voltage");
            ei.choice.add("P2P Voltage");
            ei.choice.add("Binary Value");
            // TP_AVG's value isn't contiguous with the other meter constants shown here (it was
            // appended after TP_DUT to avoid renumbering saved circuits), so map it explicitly.
            ei.choice.select(this.meterChoiceIndex(this.meter));
            return ei;
        }
        if (n === 1) {
            const ei = new EditInfo("Label", 0, -1, -1);
            ei.text = this.label;
            return ei;
        }
        return null;
    }

    meterChoices(): number[] {
        return [TestPointElm.TP_VOL, TestPointElm.TP_RMS, TestPointElm.TP_AVG, TestPointElm.TP_MAX,
            TestPointElm.TP_MIN, TestPointElm.TP_P2P, TestPointElm.TP_BIN];
    }

    meterChoiceIndex(m: number): number {
        const choices = this.meterChoices();
        for (let i = 0; i !== choices.length; i++)
            if (choices[i] === m)
                return i;
        return 0;
    }

    setEditValue(n: number, ei: EditInfo): void {
        if (n === 0)
            this.meter = this.meterChoices()[ei.choice.getSelectedIndex()];
        if (n === 1)
            this.label = ei.textf ? ei.textf.value : (ei.text ?? "TP");
    }

    isTestPointElm(): boolean { return true; }
}
