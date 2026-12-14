import { describe, it, expect, beforeAll } from "vitest";
import { CircuitElm } from "./CircuitElm";
import { LatchElm } from "./LatchElm";
import { EditInfo } from "./EditInfo";

describe("LatchElm with 1 bit", () => {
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

    function oneBit(edge: boolean): any {
        const e: any = new LatchElm(0, 0);
        e.setChipEditValue(0, new EditInfo("", 1));
        if (!edge) e.flags |= LatchElm.FLAG_NO_EDGE;
        e.setupPins();
        return e;
    }
    const step = (e: any, d: boolean, ld: boolean) => {
        e.pins[0].value = d;
        e.pins[e.loadPin].value = ld;
        e.execute();
        return e.pins[1].value;
    };

    it("can be set to 1 bit, but not 0", () => {
        const e: any = oneBit(false);
        expect(e.bits).toBe(1);
        expect(e.getPostCount()).toBe(3);
        expect(e.pins.map((p: any) => p.text)).toEqual(["D", "Q", "Ld"]);
        const ei = new EditInfo("", 0);
        e.setChipEditValue(0, ei);
        expect(e.bits).toBe(1);
    });

    it("is transparent while Ld is high (latch)", () => {
        const e = oneBit(false);
        expect(step(e, true, true)).toBe(true);
        expect(step(e, false, true)).toBe(false);
        expect(step(e, true, true)).toBe(true);
        expect(step(e, false, false)).toBe(true);
        expect(step(e, false, false)).toBe(true);
    });

    it("loads on Ld's rising edge (register)", () => {
        const e = oneBit(true);
        expect(step(e, true, false)).toBe(false);
        expect(step(e, true, true)).toBe(true);
        expect(step(e, false, true)).toBe(true);
        expect(step(e, false, false)).toBe(true);
        expect(step(e, false, true)).toBe(false);
    });
});
