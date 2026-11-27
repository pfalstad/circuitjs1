import { describe, it, expect, beforeAll } from "vitest";
import { CircuitElm } from "./CircuitElm";
import { PisoShiftElm } from "./PisoShiftElm";

const F = PisoShiftElm;

function make(bits: number, flags: number): any {
    const e: any = new PisoShiftElm(0, 0);
    e.bits = bits;
    e.data = new Array(bits).fill(false);
    e.flags |= flags;
    e.setupPins();
    return e;
}

// D pins are stored MSB first (post dataPinIndex = D(bits-1))
function setD(e: any, v: number) {
    for (let i = 0; i < e.bits; i++)
        e.pins[e.dataPinIndex + i].value = ((v >> (e.bits - 1 - i)) & 1) !== 0;
}
function parOut(e: any): number {
    let v = 0;
    for (let k = 0; k < e.bits - 1; k++)
        if (e.pins[e.parOutPinIndex + k].value) v |= 1 << k;
    if (e.pins[2].value) v |= 1 << (e.bits - 1);   // Q(n-1) is post 2
    return v;
}
function clock(e: any) {
    e.pins[1].value = true; e.execute();
    e.pins[1].value = false; e.execute();
}

describe("PisoShiftElm options", () => {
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

    it("keeps the old post numbering and adds new pins after the D inputs", () => {
        const e = make(4, F.FLAG_SYNC_LOAD | F.FLAG_PAR_OUT | F.FLAG_INV_OUT | F.FLAG_CLEAR | F.FLAG_CLK_INHIBIT);
        expect(e.dataPinIndex).toBe(4);
        expect(e.parOutPinIndex).toBe(8);
        expect(e.invOutPinIndex).toBe(11);
        expect(e.inhibitPinIndex).toBe(12);
        expect(e.clearPinIndex).toBe(13);
        expect(e.getPostCount()).toBe(14);
        expect(e.getVoltageSourceCount()).toBe(5);
        // only one Q3
        expect(e.pins.filter((p: any) => p.text === "Q3" && !p.lineOver).length).toBe(1);
        expect(e.pins[0].text).toBe("LD");
        expect(e.pins[0].lineOver).toBe(true);
    });

    it("works like a 74195: synchronous load, shift toward Q3, /Q3, /CLR", () => {
        const e = make(4, F.FLAG_SYNC_LOAD | F.FLAG_PAR_OUT | F.FLAG_INV_OUT | F.FLAG_CLEAR);
        e.pins[e.clearPinIndex].value = true;
        setD(e, 0b1011);
        e.pins[0].value = false;   // /LD low: nothing happens until the clock edge
        e.execute();
        expect(parOut(e)).toBe(0);
        clock(e);
        expect(parOut(e)).toBe(0b1011);
        expect(e.pins[2].value).toBe(true);
        expect(e.pins[e.invOutPinIndex].value).toBe(false);
        e.pins[0].value = true;    // shift, SER=1 then 0
        e.pins[3].value = true;
        clock(e);
        expect(parOut(e)).toBe(0b0111);
        e.pins[3].value = false;
        clock(e);
        expect(parOut(e)).toBe(0b1110);
        clock(e);
        expect(parOut(e)).toBe(0b1100);
        expect(e.pins[2].value).toBe(true);
        clock(e);
        expect(parOut(e)).toBe(0b1000);
        clock(e);
        expect(parOut(e)).toBe(0);
        expect(e.pins[e.invOutPinIndex].value).toBe(true);
        setD(e, 0b1111);
        e.pins[0].value = false;
        clock(e);
        expect(parOut(e)).toBe(0b1111);
        e.pins[e.clearPinIndex].value = false;
        e.execute();
        expect(parOut(e)).toBe(0);
        clock(e);                  // clear overrides load
        expect(parOut(e)).toBe(0);
    });

    it("matches the Apple II C2 process from timing_generator.vhd (PE = Q3, J=/K=0)", () => {
        // if Q3='1' then (Q3,CAS_N,AX,RAS_N) <= (CAS_N,AX,RAS_N,'0')
        // else           (Q3,CAS_N,AX,RAS_N) <= (RAS_N,AX,COLOR_DELAY_N,AX)
        const e = make(4, F.FLAG_SYNC_LOAD | F.FLAG_PAR_OUT);
        let ref = 0;   // bit0 RAS_N, bit1 AX, bit2 CAS_N, bit3 Q3
        const bit = (v: number, n: number) => (v >> n) & 1;
        for (let i = 0; i < 70; i++) {
            const colorDelayN = (i % 5) !== 0 ? 1 : 0;
            const q = parOut(e);
            setD(e, (bit(q, 0) << 3) | (bit(q, 1) << 2) | (colorDelayN << 1) | bit(q, 1));
            e.pins[0].value = bit(q, 3) === 1;
            e.pins[3].value = false;
            clock(e);
            ref = bit(ref, 3) ? ((ref << 1) & 0xe)
                : (bit(ref, 0) << 3) | (bit(ref, 1) << 2) | (colorDelayN << 1) | bit(ref, 1);
            expect(parOut(e)).toBe(ref);
        }
    });

    it("works like a 74166: synchronous load, clock inhibit", () => {
        const e = make(8, F.FLAG_SYNC_LOAD | F.FLAG_CLK_INHIBIT | F.FLAG_CLEAR);
        e.pins[e.clearPinIndex].value = true;
        setD(e, 0xa5);
        e.pins[0].value = true;
        // INH may only change while CLK is high (INH rising with CLK low is itself an edge)
        e.pins[1].value = true; e.execute();   // shifts in a 0
        e.pins[e.inhibitPinIndex].value = true; e.execute();
        e.pins[0].value = false;
        e.pins[1].value = false; e.execute();
        e.pins[1].value = true; e.execute();   // inhibited
        expect(e.pins[2].value).toBe(false);
        e.pins[e.inhibitPinIndex].value = false; e.execute();
        e.pins[1].value = false; e.execute();
        clock(e);
        expect(e.pins[2].value).toBe(true);   // D7 of 0xa5
        e.pins[0].value = true;
        const out: number[] = [];
        for (let i = 0; i < 8; i++) {
            out.push(e.pins[2].value ? 1 : 0);
            clock(e);
        }
        expect(out).toEqual([1, 0, 1, 0, 0, 1, 0, 1]);
    });

    it("matches the original behavior when only an extra output is enabled", () => {
        let seed = 1;
        const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 1;
        const a = make(5, 0);
        const b = make(5, F.FLAG_PAR_OUT | F.FLAG_INV_OUT);
        for (let i = 0; i < 2000; i++) {
            const pin = [0, 1, 3, 4, 5, 6, 7, 8][Math.floor(i * 7.3) % 8];
            const v = rnd() === 1;
            a.pins[pin].value = v; b.pins[pin].value = v;
            a.execute(); b.execute();
            expect(b.pins[2].value).toBe(a.pins[2].value);
            expect(b.pins[b.invOutPinIndex].value).toBe(!a.pins[2].value);
        }
    });
});
