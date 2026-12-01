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

import { ChipElm, Pin } from "./ChipElm";
import { StringTokenizer } from "./StringTokenizer";
import { chipStart } from "./digital/chip_desc";
import type { DigitalSynthesis } from "./digital/DigitalGraphBuilder";

export class HalfAdderElm extends ChipElm {
    hasReset(): boolean { return false; }
    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xxOrXa: number, yyOrYa: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined) {
            super(xxOrXa, yyOrYa);
        } else {
            super(xxOrXa, yyOrYa, xb, yb!, f!, st!);
        }
    }
    getChipName(): string { return "Half Adder"; }

    setupPins(): void {
        this.sizeX = 2;
        this.sizeY = 2;
        this.pins = new Array(this.getPostCount());

        this.pins[0] = new Pin(this, 0, ChipElm.SIDE_E, "S");
        this.pins[0].output = true;
        this.pins[1] = new Pin(this, 1, ChipElm.SIDE_E, "C");
        this.pins[1].output = true;
        this.pins[2] = new Pin(this, 0, ChipElm.SIDE_W, "A");
        this.pins[3] = new Pin(this, 1, ChipElm.SIDE_W, "B");
    }
    getPostCount(): number {
        return 4;
    }
    getVoltageSourceCount(): number { return 2; }

    execute(): void {
        this.pins[0].value = this.pins[2].value !== this.pins[3].value;
        this.pins[1].value = this.pins[2].value && this.pins[3].value;
    }

    /** Purely combinational: S = A ^ B, C = A & B, one cell each, delays from dice-ts's 7486
     * (XOR) and 7408 (AND) (~/Projects/dice-ts/src/chips/).  Without this the digital engine
     * leaves the element out of the netlist and its outputs never change.  External pin
     * numbers are post index + 1 (posts: 0 S, 1 C, 2 A, 3 B), like FullAdderElm's. */
    digitalSynthesis(): DigitalSynthesis {
        const pinMap = new Map<number, number>();
        for (let i = 0; i < 4; i++) pinMap.set(i, i + 1);
        const S = 1, C = 2, A = 3, B = 4;
        return {
            desc: [
                chipStart((pin) => { pin[S] = pin[A] ^ pin[B]; }).inputPins(A, B).outputPin(S).outputDelayNs(15.0, 11.0),
                chipStart((pin) => { pin[C] = pin[A] & pin[B]; }).inputPins(A, B).outputPin(C).outputDelayNs(17.5, 12.0),
            ],
            pinMap,
        };
    }
    showPropertiesOnCreate(): boolean { return false; }
    getDumpType(): number { return 195; }
}
