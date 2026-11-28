import { describe, it, expect, beforeAll } from "vitest";
import { CircuitElm } from "./CircuitElm";
import { DeMultiplexerElm } from "./DeMultiplexerElm";

const D = DeMultiplexerElm;

describe("DeMultiplexerElm enable pins (74138)", () => {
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

    const make = (flags: number, selectBits = 3, outputMode = 0) => {
        const e: any = new DeMultiplexerElm(0, 0);
        e.selectBitCount = selectBits;
        e.outputMode = outputMode;
        e.flags |= flags;
        e.setupPins();
        return e;
    };
    const outs = (e: any) => {
        let v = 0;
        for (let i = 0; i < e.outputCount; i++) if (e.pins[e.outputPin + i].value) v |= 1 << i;
        return v;
    };

    it("adds G1, /G2A, /G2B after the existing pins", () => {
        const plain = make(0), e = make(D.FLAG_ENABLES);
        expect(e.getPostCount()).toBe(plain.getPostCount() + 3);
        expect(e.enablePin).toBe(plain.getPostCount());
        expect(e.inputPin).toBe(plain.inputPin);
        expect(e.selectPin).toBe(plain.selectPin);
        expect([0, 1, 2].map(k => (e.pins[e.enablePin + k].lineOver ? "/" : "") + e.pins[e.enablePin + k].text))
            .toEqual(["G1", "G2A", "G2B"].map((t, k) => (k ? "/" : "") + t));
        expect(plain.enablePin).toBe(-1);
        for (const mode of [1, 2]) {
            const p = make(0, 3, mode), q = make(D.FLAG_ENABLES, 3, mode);
            expect(q.getPostCount()).toBe(p.getPostCount() + 3);
        }
    });

    it("works like a 74138", () => {
        const e = make(D.FLAG_ENABLES | D.FLAG_INVERT_OUTPUTS);
        e.pins[e.inputPin].value = false;              // data input low: selected output goes low
        for (let en = 0; en < 8; en++) {
            const g1 = (en & 1) !== 0, g2a = (en & 2) !== 0, g2b = (en & 4) !== 0;
            for (let sel = 0; sel < 8; sel++) {
                for (let i = 0; i < 3; i++) e.pins[e.selectPin + i].value = ((sel >> i) & 1) !== 0;
                e.pins[e.enablePin].value = g1;
                e.pins[e.enablePin + 1].value = g2a;
                e.pins[e.enablePin + 2].value = g2b;
                e.execute();
                const enabled = g1 && !g2a && !g2b;
                expect(outs(e)).toBe(enabled ? 0xff & ~(1 << sel) : 0xff);
            }
        }
    });

    it("is unchanged without the option", () => {
        const e = make(0);
        for (let i = 0; i < 3; i++) e.pins[e.selectPin + i].value = i === 1;
        e.pins[e.inputPin].value = true;
        e.execute();
        expect(outs(e)).toBe(1 << 2);
    });
});
