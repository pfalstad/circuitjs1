import { describe, it, expect, beforeAll } from "vitest";
import { CircuitElm } from "./CircuitElm";
import { UniversalShiftElm } from "./UniversalShiftElm";

describe("UniversalShiftElm (74194)", () => {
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

    const q = (e: any) => {
        let v = 0;
        for (let k = 0; k < e.bits; k++) if (e.pins[e.qPost(k)].value) v |= 1 << k;
        return v;
    };
    const setD = (e: any, v: number) => {
        for (let k = 0; k < e.bits; k++) e.pins[e.dPost(k)].value = ((v >> k) & 1) !== 0;
    };
    // mode = S1S0
    const clock = (e: any, mode: number, sr = false, sl = false) => {
        e.pins[e.s0Post].value = (mode & 1) !== 0;
        e.pins[e.s1Post].value = (mode & 2) !== 0;
        e.pins[e.srPost].value = sr;
        e.pins[e.slPost].value = sl;
        e.pins[e.clkPost].value = true; e.execute();
        e.pins[e.clkPost].value = false; e.execute();
    };
    const make = (bits = 4) => {
        const e: any = new UniversalShiftElm(0, 0);
        if (bits !== 4) { e.bits = bits; e.setupPins(); }
        e.pins[e.clrPost].value = true;
        return e;
    };

    it("has the 74194 pins", () => {
        const e: any = new UniversalShiftElm(0, 0);
        expect(e.getPostCount()).toBe(14);
        expect(e.getVoltageSourceCount()).toBe(4);
        expect(e.pins[e.clrPost].lineOver).toBe(true);
        expect(e.pins[e.clkPost].clock).toBe(true);
    });

    it("follows the 74194 function table", () => {
        const e = make();
        setD(e, 0b1001);
        clock(e, 0b11);                       // load
        expect(q(e)).toBe(0b1001);
        clock(e, 0b00);                       // hold
        expect(q(e)).toBe(0b1001);
        clock(e, 0b01, true);                 // shift right (Q0 toward Q3), SR=1
        expect(q(e)).toBe(0b0011);
        clock(e, 0b01, false);
        expect(q(e)).toBe(0b0110);
        clock(e, 0b10, false, true);          // shift left, SL=1 into Q3
        expect(q(e)).toBe(0b1011);
        clock(e, 0b10, false, false);
        expect(q(e)).toBe(0b0101);
        // nothing happens without a rising edge
        e.pins[e.s0Post].value = true; e.pins[e.s1Post].value = true; setD(e, 0b1111);
        e.execute();
        expect(q(e)).toBe(0b0101);
        // async clear
        e.pins[e.clrPost].value = false; e.execute();
        expect(q(e)).toBe(0);
        clock(e, 0b11);                       // clear overrides load
        expect(q(e)).toBe(0);
    });

    it("matches the Apple II B4/B9 pair from video_generator.vhd", () => {
        // two 194s as one 8-bit register: hi = VHDL bits 7..4, lo = bits 3..0.  The VHDL
        // shifts toward bit 0; the chip's shift right moves Q0 toward Q3, so VHDL bit b of
        // each nibble is Q(3 - (b & 3)) and SR feeds the nibble's top bit.  (This checks the
        // VHDL's behavior, not the real board's wiring.)
        const hi = make(), lo = make();
        const vhdlToQ = (b: number) => 3 - (b & 3);
        const get = () => {
            let v = 0;
            for (let b = 0; b < 8; b++) {
                const e = b >= 4 ? hi : lo;
                if (e.pins[e.qPost(vhdlToQ(b))].value) v |= 1 << b;
            }
            return v;
        };
        const load = (v: number) => {
            for (const [e, base] of [[hi, 4], [lo, 0]] as const)
                for (let b = 0; b < 4; b++)
                    e.pins[e.dPost(vhdlToQ(base + b))].value = ((v >> (base + b)) & 1) !== 0;
        };
        let ref = 0;
        let seed = 7;
        const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8;
        for (let i = 0; i < 200; i++) {
            const ld = rnd() % 5 === 0, lores = rnd() % 3 === 0, clk7 = rnd() & 1;
            const dl = rnd() & 0xff;
            const bit = (v: number, b: number) => ((v >> b) & 1) !== 0;
            if (ld) {
                load(dl);
                clock(hi, 0b11); clock(lo, 0b11);
                ref = dl;
            } else if (lores) {
                // each nibble rotates: VHDL bit 4 -> 7 (hi), bit 0 -> 3 (lo)
                const h = get();
                clock(hi, 0b01, bit(h, 4)); clock(lo, 0b01, bit(h, 0));
                ref = ((ref & 0x10) << 3) | ((ref >> 1) & 0x70) | ((ref & 1) << 3) | ((ref >> 1) & 0x07);
            } else if (!clk7) {
                // hires: whole byte shifts toward bit 0, bit 4 recirculates into bit 7
                const h = get();
                clock(hi, 0b01, bit(h, 4)); clock(lo, 0b01, bit(h, 4));
                ref = ((ref & 0x10) << 3) | (ref >> 1);
            } else {
                clock(hi, 0b00); clock(lo, 0b00);
            }
            expect(get()).toBe(ref);
        }
    });

    it("resizes", () => {
        const e = make(6);
        expect(e.getPostCount()).toBe(18);
        setD(e, 0b100001);
        clock(e, 0b11);
        clock(e, 0b10, false, true);
        expect(q(e)).toBe(0b110000);
    });
});
