import { describe, it, expect, beforeAll } from "vitest";
import { CircuitElm } from "./CircuitElm";
import { DigitalComparatorElm } from "./DigitalComparatorElm";

describe("DigitalComparatorElm (7485)", () => {
    beforeAll(() => {
        const off = { getState: () => false };
        (CircuitElm as any).app = (CircuitElm as any).app ?? {
            menus: {
                showValuesCheckItem: off, powerCheckItem: off,
                euroResistorCheckItem: off, showOhmCheckItem: off,
                smallGridCheckItem: off,
            },
        };
    });

    // returns [A<B, A=B, A>B]
    const run = (e: any, a: number, b: number, iLt = 0, iEq = 1, iGt = 0) => {
        for (let i = 0; i < e.bits; i++) {
            e.pins[e.aPost(i)].value = ((a >> i) & 1) !== 0;
            e.pins[e.bPost(i)].value = ((b >> i) & 1) !== 0;
        }
        if (e.hasCascade()) {
            e.pins[e.cascadePost].value = !!iLt;
            e.pins[e.cascadePost + 1].value = !!iEq;
            e.pins[e.cascadePost + 2].value = !!iGt;
        }
        e.execute();
        return [0, 1, 2].map(k => e.pins[e.outPost + k].value ? 1 : 0);
    };

    // a 7485: with cascade inputs
    const make85 = () => {
        const e: any = new DigitalComparatorElm(0, 0);
        e.flags |= DigitalComparatorElm.FLAG_CASCADE;
        e.setupPins();
        return e;
    };

    it("has no cascade inputs by default, and is smaller without them", () => {
        const e: any = new DigitalComparatorElm(0, 0);
        expect(e.hasCascade()).toBe(false);
        expect(e.getPostCount()).toBe(11);
        expect([e.sizeX, e.sizeY]).toEqual([2, 8]);
        expect([make85().sizeX, make85().sizeY]).toEqual([3, 11]);
    });

    it("has the 7485 pins", () => {
        const e = make85();
        expect(e.getPostCount()).toBe(14);
        expect(e.getVoltageSourceCount()).toBe(3);
    });

    it("compares every pair of 4-bit values", () => {
        const e: any = new DigitalComparatorElm(0, 0);
        for (let a = 0; a < 16; a++)
            for (let b = 0; b < 16; b++)
                expect(run(e, a, b)).toEqual([a < b ? 1 : 0, a === b ? 1 : 0, a > b ? 1 : 0]);
    });

    it("follows the 74LS85 cascade table when A = B", () => {
        const e = make85();
        // [IA<B, IA=B, IA>B] -> [A<B, A=B, A>B]
        const table: [number[], number[]][] = [
            [[0, 1, 0], [0, 1, 0]], [[1, 1, 1], [0, 1, 0]],
            [[0, 0, 1], [0, 0, 1]], [[1, 0, 0], [1, 0, 0]],
            [[1, 0, 1], [0, 0, 0]], [[0, 0, 0], [1, 0, 1]],
        ];
        for (const [inp, out] of table)
            expect(run(e, 9, 9, inp[0], inp[1], inp[2])).toEqual(out);
        // unequal inputs ignore the cascade inputs
        expect(run(e, 3, 9, 0, 0, 1)).toEqual([1, 0, 0]);
    });

    it("cascades two stages into an 8-bit comparator", () => {
        const lo = make85(), hi = make85();
        for (const [a, b] of [[0x37, 0x37], [0x37, 0x38], [0x48, 0x37], [0x30, 0x3f], [0xff, 0x00]]) {
            const [lt, eq, gt] = run(lo, a & 15, b & 15);
            expect(run(hi, a >> 4, b >> 4, lt, eq, gt)).toEqual([a < b ? 1 : 0, a === b ? 1 : 0, a > b ? 1 : 0]);
        }
    });

    it("works without cascade inputs and at other widths", () => {
        const e: any = new DigitalComparatorElm(0, 0);
        e.bits = 10;
        e.setupPins();
        expect(e.getPostCount()).toBe(23);
        expect(run(e, 700, 700)).toEqual([0, 1, 0]);
        expect(run(e, 513, 700)).toEqual([1, 0, 0]);
        expect(run(e, 1023, 1022)).toEqual([0, 0, 1]);
    });
});
