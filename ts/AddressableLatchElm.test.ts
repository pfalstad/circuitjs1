import { describe, it, expect, beforeAll } from "vitest";
import { CircuitElm } from "./CircuitElm";
import { AddressableLatchElm } from "./AddressableLatchElm";

describe("AddressableLatchElm (74259)", () => {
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

    function set(e: any, addr: number, d: boolean, g: boolean, clr: boolean) {
        for (let i = 0; i < e.bits; i++) e.pins[e.addrPost(i)].value = ((addr >> i) & 1) !== 0;
        e.pins[e.dPost].value = d;
        e.pins[e.gPost].value = g;
        e.pins[e.clrPost].value = clr;
        e.execute();
    }
    const q = (e: any) => {
        let v = 0;
        for (let i = 0; i < e.outputCount(); i++) if (e.pins[e.qPost(i)].value) v |= 1 << i;
        return v;
    };

    it("has the 74259 pins", () => {
        const e: any = new AddressableLatchElm(0, 0);
        expect(e.bits).toBe(3);
        expect(e.getPostCount()).toBe(14);
        expect(e.getVoltageSourceCount()).toBe(8);
        expect(e.pins.slice(0, 6).map((p: any) => (p.lineOver ? "/" : "") + p.text))
            .toEqual(["A0", "A1", "A2", "D", "/G", "/CLR"]);
    });

    it("follows the 74259 function table", () => {
        const e: any = new AddressableLatchElm(0, 0);
        // addressable latch: writes only the addressed bit, transparent while /G is low
        set(e, 5, true, false, true);
        expect(q(e)).toBe(1 << 5);
        set(e, 2, true, false, true);
        expect(q(e)).toBe((1 << 5) | (1 << 2));
        set(e, 2, false, false, true);
        expect(q(e)).toBe(1 << 5);
        set(e, 2, true, false, true);
        // memory: /G high holds everything
        set(e, 2, true, true, true);
        set(e, 7, true, true, true);
        set(e, 2, false, true, true);
        expect(q(e)).toBe((1 << 5) | (1 << 2));
        // demultiplexer: addressed bit follows D, others 0
        set(e, 6, true, false, false);
        expect(q(e)).toBe(1 << 6);
        set(e, 6, false, false, false);
        expect(q(e)).toBe(0);
        // clear
        set(e, 3, true, false, true);
        expect(q(e)).toBe(1 << 3);
        set(e, 3, true, true, false);
        expect(q(e)).toBe(0);
    });

    it("works as the Apple II soft switches (A1-A3 address, A0 data)", () => {
        const e: any = new AddressableLatchElm(0, 0);
        const touch = (addr: number) => {
            set(e, (addr >> 1) & 7, (addr & 1) !== 0, false, true);
            set(e, (addr >> 1) & 7, (addr & 1) !== 0, true, true);
        };
        touch(0xc051); touch(0xc053); touch(0xc057);   // TEXT, MIXED, HIRES on
        expect(q(e)).toBe(0b1011);
        touch(0xc050);                                 // TEXT off
        expect(q(e)).toBe(0b1010);
    });

    it("resizes", () => {
        const e: any = new AddressableLatchElm(0, 0);
        e.bits = 2;
        e.setupPins();
        expect(e.getPostCount()).toBe(2 + 3 + 4);
        set(e, 3, true, false, true);
        expect(q(e)).toBe(8);
    });
});
