import { describe, it, expect } from "vitest";
import { InverterElm } from "./InverterElm";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";

// An inverter keeps the output it was saved with ("o"), as GateElm does, so a loop of
// inverters and switches (a latch) starts up where it was saved instead of from 0.

function fakeElement(attrs: Record<string, string>): any {
    return {
        getAttribute: (k: string) => (k in attrs ? attrs[k] : null),
        hasAttribute: (k: string) => k in attrs,
        setAttribute: (k: string, v: string) => { attrs[k] = String(v); },
        attrs,
    };
}

function load(attrs: Record<string, string>): InverterElm {
    const inv = new InverterElm(0, 0, 64, 0, 0, undefined as any);
    const xml = new CircuitXMLDeserializer({} as any);
    (xml as any).currentXmlElement = fakeElement(attrs);
    inv.undumpXml(xml);
    return inv;
}

describe("InverterElm saved output", () => {
    it("gives the loaded output high to a digital build, once", () => {
        const inv = load({ f: "0", sl: "0.5", hi: "5", o: "5" });
        expect(inv.takeDigitalLoadedState()).toEqual({ chips: [1] });
        expect(inv.takeDigitalLoadedState()).toBeNull();
    });

    it("gives a low output with o=\"0\"", () => {
        const inv = load({ f: "0", sl: "0.5", hi: "5", o: "0" });
        expect(inv.takeDigitalLoadedState()).toEqual({ chips: [0] });
    });

    it("has no loaded output without \"o\", as before", () => {
        const inv = load({ f: "0", sl: "0.5", hi: "5" });
        expect(inv.justLoaded).toBe(false);
        expect(inv.takeDigitalLoadedState()).toBeNull();
    });

    it("reads \"o\" on a subcircuit's state restore (\"ix\", no \"hi\")", () => {
        const inv = load({ f: "0", hi: "5" });
        inv.takeDigitalLoadedState();
        const xml = new CircuitXMLDeserializer({} as any);
        (xml as any).currentXmlElement = fakeElement({ ix: "3", o: "5" });
        inv.undumpXml(xml);
        expect(inv.takeDigitalLoadedState()).toEqual({ chips: [1] });
    });

    it("forgets the loaded output on a reset", () => {
        const inv = load({ f: "0", hi: "5", o: "5" });
        inv.reset();
        expect(inv.takeDigitalLoadedState()).toBeNull();
    });

    it("saves the loaded output until it has stepped, 0 included", () => {
        for (const o of ["5", "0"]) {
            const inv = load({ f: "0", hi: "5", o });
            const out = fakeElement({});
            inv.dumpXmlState(null as any, out);
            expect(Number(out.attrs.o)).toBe(Number(o));
        }
    });
});
