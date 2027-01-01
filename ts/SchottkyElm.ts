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

import { DiodeElm, diodeRatings } from "./DiodeElm";
import type { Rating } from "./Rating";
import { Graphics } from "./Graphics";
import { Locale } from "./Locale";
import { Point } from "./Point";
import { StringTokenizer } from "./StringTokenizer";

// a diode with a Schottky model, and its own symbol
export class SchottkyElm extends DiodeElm {
    static lastSchottkyModelName: string = "default-schottky";

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xa: number, ya: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined)
            super(xa, ya);
        else
            super(xa, ya, xb, yb!, f!, st!);
        this.modelName = SchottkyElm.lastSchottkyModelName;
        this.setup();
    }

    getDumpType(): number { return 0; }
    getXmlDumpType(): string { return "sch"; }

    // the ends of the cathode, bent into an S.  Each is the bend and then the tip
    private hooks: Point[][];

    setPoints(): void {
        super.setPoints();
        this.hooks = [0, 1].map(i => {
            const [end, other] = [this.cathode[i]!, this.cathode[1 - i]!];
            return [0, .1875].map(f => this.interpPoint(end, other, f, -6) as Point);
        });
    }

    drawDiode(g: Graphics): void {
        super.drawDiode(g);
        this.hooks.forEach(([bend, tip], i) => {
            DiodeElm.drawThickLine(g, this.cathode[i]!, bend!);
            DiodeElm.drawThickLine(g, bend!, tip!);
        });
    }

    getElmType(): string { return "Schottky diode"; }

    getRatings(): readonly Rating[] { return diodeRatings; }

    getInfo(arr: string[]): void {
        super.getInfo(arr);
        arr[0] = Locale.LS("Schottky diode") + " (" + this.modelName + ")";
    }

    getShortcut(): number { return 0; }

    setLastModelName(n: string): void { SchottkyElm.lastSchottkyModelName = n; }
}
