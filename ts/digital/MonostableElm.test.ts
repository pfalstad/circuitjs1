// MonostableElm's active-low reset pin on the digital path: it ends a pulse early, holds off
// triggers, and must cancel the running countdown so the next pulse gets its full length.
import { it, expect, beforeEach } from "vitest";
import { buildDigitalCircuit, seedInitialDigitalState } from "./DigitalGraphBuilder";
import { sourceCell, pushSourceValue } from "./nativeKinds";
import { MonostableElm } from "../MonostableElm";
import { CircuitElm } from "../CircuitElm";
import { TIMESCALE } from "./constants";
import { connect } from "./testWiring";

beforeEach(() => { CircuitElm.sim = { t: 0, maxTimeStep: 1e-6 } as any; });

function source(high: boolean) {
    return { nodes: [] as any[], digitalSynthesis: () => ({ desc: [sourceCell(() => high).outputPin(1)], pinMap: new Map([[0, 1]]) }) };
}

it("reset ends the pulse, blocks triggers and cancels the countdown", () => {
    const mono = Object.create(MonostableElm.prototype) as any;
    mono.flags = MonostableElm.FLAG_RESET;
    mono.retriggerable = false;
    mono.nodes = [];
    mono.pins = [0, 1, 2, 3].map(() => ({ value: false }));
    const t = source(false), r = source(true);
    connect({ elm: t, num: 0 }, { elm: mono, num: 0 });
    connect({ elm: r, num: 0 }, { elm: mono, num: 3 });
    mono.delay = 1e-6; // until the timescale is known
    const elms = [t, r, mono];
    const { circuit, chipsByElm } = buildDigitalCircuit(elms);
    mono.delay = 100 * TIMESCALE; // the build sets the timescale
    seedInitialDigitalState(elms, chipsByElm);
    const set = (e: any, v: boolean) => { pushSourceValue(chipsByElm.get(e)![0], v); circuit.runWithDeadline(10); };
    const q = () => chipsByElm.get(mono)![0].output;
    circuit.runWithDeadline(10);
    expect(q()).toBe(0);

    set(t, true);
    expect(q()).toBe(1);
    set(r, false);
    expect(q()).toBe(0);
    set(t, false);
    set(t, true); // ignored
    expect(q()).toBe(0);
    set(r, true); // releasing reset with the trigger high doesn't trigger
    expect(q()).toBe(0);

    // well past the first pulse's end: a countdown left running would have expired by now
    circuit.runWithDeadline(200);
    set(t, false);
    set(t, true);
    expect(q()).toBe(1);
    circuit.runWithDeadline(70);
    expect(q()).toBe(1);
    circuit.runWithDeadline(40);
    expect(q()).toBe(0);

    // reset and retrigger within one period: the old countdown must not end the new pulse
    set(t, false);
    set(t, true);
    set(r, false);
    set(t, false);
    set(r, true);
    set(t, true); // about 50 ticks into the old countdown
    expect(q()).toBe(1);
    circuit.runWithDeadline(70);
    expect(q()).toBe(1);
    circuit.runWithDeadline(40);
    expect(q()).toBe(0);
});

it("reset does the same on the analog path", () => {
    CircuitElm.app = { menus: { smallGridCheckItem: { getState: () => false } } } as any;
    const mono = new MonostableElm(0, 0) as any;
    mono.flags |= MonostableElm.FLAG_RESET;
    mono.setupPins();
    mono.allocNodes();
    mono.reset();
    const step = (t: number, trig: boolean, r: boolean) => {
        CircuitElm.sim.t = t;
        mono.pins[0].value = trig;
        mono.pins[3].value = r;
        mono.execute();
        expect(mono.pins[2].value).toBe(!mono.pins[1].value);
        return mono.pins[1].value;
    };
    expect(step(0, true, true)).toBe(true);
    expect(step(.001, true, false)).toBe(false);
    expect(step(.002, false, false)).toBe(false);
    expect(step(.003, true, false)).toBe(false);
    expect(step(.004, true, true)).toBe(false);
    expect(step(.005, false, true)).toBe(false);
    expect(step(.006, true, true)).toBe(true);
    expect(step(.015, true, true)).toBe(true); // past the first pulse's end
    expect(step(.017, true, true)).toBe(false);
});
