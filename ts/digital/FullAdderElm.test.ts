// FullAdderElm.digitalSynthesis() splits the word into 4-bit groups chained by internal carry
// pins (one cell over a whole 16-bit word would need a 2^33-entry truth table). This evaluates
// the synthesized cells directly, in order (each group's carry is computed before the next group
// reads it), and checks the sum and carry-out against real addition.
import { describe, it, expect, beforeAll } from "vitest";
import { CircuitElm } from "../CircuitElm";
import { FullAdderElm } from "../FullAdderElm";
import { lutPinArraySize } from "./chip_desc";

beforeAll(() => {
    const off = { getState: () => false };
    (CircuitElm as any).app = (CircuitElm as any).app ?? {
        menus: { showValuesCheckItem: off, powerCheckItem: off, euroResistorCheckItem: off,
                 showOhmCheckItem: off, smallGridCheckItem: off },
    };
});

function adder(bits: number): FullAdderElm {
    const e = new FullAdderElm(0, 0);
    e.flags |= FullAdderElm.FLAG_BITS;
    e.bits = bits;
    e.setupPins();
    return e;
}

describe("FullAdderElm.digitalSynthesis", () => {
    for (const bits of [1, 4, 5, 16]) {
        it(`${bits}-bit adder adds`, () => {
            const e = adder(bits);
            const { desc, pinMap } = e.digitalSynthesis();
            for (const d of desc) expect(d.inPins.length).toBeLessThanOrEqual(9);
            const size = Math.max(...desc.map(lutPinArraySize));
            const post = (i: number) => pinMap.get(i)!;
            const mask = 2 ** bits - 1;
            let seed = 12345;
            const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
            for (let n = 0; n < 300; n++) {
                const a = Math.floor(rand() * (mask + 1)), b = Math.floor(rand() * (mask + 1)), c = rand() < 0.5 ? 1 : 0;
                const pin = new Int32Array(size);
                for (let i = 0; i < bits; i++) {
                    pin[post(i)] = (a >> i) & 1;
                    pin[post(bits + i)] = (b >> i) & 1;
                }
                pin[post(e.carryIn)] = c;
                const empty = new Int32Array(size);
                for (const d of desc) d.logic!(pin, empty, empty, null);
                let s = 0;
                for (let i = 0; i < bits; i++) s += pin[post(2 * bits + i)] * 2 ** i;
                const sum = a + b + c;
                expect(s).toBe(sum % 2 ** bits);
                expect(pin[post(e.carryOut)]).toBe(sum > mask ? 1 : 0);
            }
        });
    }
});
