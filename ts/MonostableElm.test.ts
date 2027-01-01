import { it, expect, beforeEach } from "vitest";
import { MonostableElm } from "./MonostableElm";
import { CircuitElm } from "./CircuitElm";

beforeEach(() => {
    CircuitElm.sim = { t: 0, maxTimeStep: 1e-6 } as any;
    CircuitElm.app = { menus: { smallGridCheckItem: { getState: () => false } } } as any;
});

// check or uncheck the "Reset Pin" box in the properties
function setResetPin(mono: any, on: boolean) {
    const ei = mono.getChipEditInfo(3);
    ei.checkbox.setState(on);
    mono.setChipEditValue(3, ei);
}

it("reset ends the pulse and blocks triggers", () => {
    const mono = new MonostableElm(0, 0) as any;
    expect(mono.getPostCount()).toBe(3);
    setResetPin(mono, true);
    expect(mono.getPostCount()).toBe(4);
    const step = (t: number, trig: boolean, r: boolean) => {
        CircuitElm.sim.t = t;
        mono.pins[0].value = trig;
        mono.pins[3].value = r;
        mono.execute();
        expect(mono.pins[2].value).toBe(!mono.pins[1].value);
        return mono.pins[1].value;
    };
    expect(step(0, false, true)).toBe(false);
    expect(step(0, true, true)).toBe(true);
    expect(step(.001, true, false)).toBe(false);
    expect(step(.002, false, false)).toBe(false);
    expect(step(.003, true, false)).toBe(false);
    expect(step(.004, true, true)).toBe(false); // releasing reset doesn't trigger
    expect(step(.005, false, true)).toBe(false);
    expect(step(.006, true, true)).toBe(true);
    expect(step(.015, true, true)).toBe(true); // past the first pulse's end
    expect(step(.017, true, true)).toBe(false);
});

it("adding or removing the reset pin keeps the outputs", () => {
    const mono = new MonostableElm(0, 0) as any;
    const outputs = () => [mono.pins[1].value, mono.pins[2].value];
    setResetPin(mono, true);
    expect(outputs()).toEqual([false, true]);
    mono.pins[0].value = mono.pins[3].value = true;
    mono.execute();
    setResetPin(mono, false);
    expect(mono.getPostCount()).toBe(3);
    expect(outputs()).toEqual([true, false]);
});
