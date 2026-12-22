// A chip that's loaded with saved state should keep it until its next real clock edge, even
// if its clock is high when the simulation starts.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeApp, startSimulator, runSimulator } from "./scripts/simHarness";
import { ElementFactory } from "./ElementFactory";

const STEP = 5e-6, FREQ = 1000;

type Chip = {
    name: string;              // class
    about?: string;
    flags?: number;            // added to the flags of a new one
    clock: string | number;    // clock pin, or the field that has its number
    high?: (string | number)[]; // other inputs that are high (the rest are low)
    state: number[];           // output pins that were high when saved
    setup?: (e: any) => void;  // restores state that isn't in the pins
};

const chips: Chip[] = [
    { name: "DFlipFlopElm", clock: 3, state: [1] },
    { name: "TFlipFlopElm", clock: 3, high: [0], state: [1] },
    { name: "JKFlipFlopElm", flags: 4, about: "positive edge", clock: 1, high: [2], state: [3] },
    { name: "JKFlipFlopElm", about: "negative edge", clock: 1, high: [2], state: [3] },
    { name: "CounterElm", clock: 0, state: [3, 5] },
    { name: "CounterElm", flags: 8, about: "negative edge", clock: 0, state: [3, 5] },
    { name: "Counter2Elm", clock: "clk", high: ["clr", "enp", "ent", "load"], state: [1, 3] },
    { name: "RingCounterElm", clock: 0, high: [1], state: [5] },
    { name: "UniversalShiftElm", clock: "clkPost", high: ["clrPost", "s0Post"], state: [],
        setup: e => { e.pins[e.qPost(1)].value = true; } },
    { name: "Counter193Elm", about: "up", clock: "cpuPost", high: ["cpdPost", "loadPost"], state: [1, 3] },
    { name: "Counter193Elm", about: "down", clock: "cpdPost", high: ["cpuPost", "loadPost"], state: [1, 3] },
    { name: "Counter74177Elm", clock: "clk1Post", high: ["loadPost", "clrPost"], state: [],
        setup: e => { e.pins[e.qPost(1)].value = true; } },
    { name: "LatchElm", clock: "loadPin", state: [],
        setup: e => { e.pins[e.bits + 1].value = true; e.restoreOutputValues(); } },
    // (its outputs aren't always driven, so what it remembers is in outputValues)
    { name: "LatchElm", flags: 32 | 8 | 128, about: "output enable, active-low reset", clock: "loadPin", high: ["resetPin"], state: [],
        setup: e => { e.lastOutputValues()[1] = true; } },
    { name: "SipoShiftElm", clock: 1, state: [3] },
    { name: "PisoShiftElm", clock: 1, state: [], setup: e => { e.data[2] = true; } },
    { name: "PisoShiftElm", about: "load high", clock: 1, high: [0], state: [], setup: e => { e.data[2] = true; } },
];

let app: any;
beforeAll(async () => {
    vi.useFakeTimers();
    process.env.RESET = "0"; // run from the loaded state
    app = await makeApp();
});
afterAll(() => {
    delete process.env.RESET;
    vi.useRealTimers();
});
beforeEach(() => { app.elmList.length = 0; app.stopMessage = null; app.sim.t = 0; });

const make = (name: string): any => new ((ElementFactory as any).classMap.get(name))(0, 0);

function rail(p: { x: number, y: number }, volts: number, square: boolean): void {
    const r = make("RailElm");
    r.x = p.x; r.y = p.y; r.x2 = p.x - 16; r.y2 = p.y;
    if (square) {
        r.waveform = 2; r.frequency = FREQ; r.maxVoltage = r.bias = volts / 2;
    } else {
        r.waveform = 0; r.maxVoltage = volts; r.bias = 0;
    }
    r.setPoints();
    app.elmList.push(r);
}


describe("a clocked chip loaded with saved state", () => {
    it.each(chips.map(c => [c.name + (c.about ? ` (${c.about})` : ""), c] as const))("%s", (_, c) => {
        const e = make(c.name);
        e.flags |= c.flags ?? 0;
        e.setupPins(); e.allocNodes(); e.setPoints();
        const pin = (p: string | number): number => typeof p === "string" ? e[p] : p;
        for (const p of c.state)
            e.pins[p].value = true;
        c.setup?.(e);
        e.justLoaded = true;
        app.elmList.push(e);
        const clock = pin(c.clock), high = (c.high ?? []).map(pin);
        e.pins.forEach((p: any, i: number) => {
            if (!p.output && !(c.name === "LatchElm" && i >= e.bits && i < 2 * e.bits))
                rail(p.post, i === clock || high.includes(i) ? 5 : 0, i === clock);
        });

        const seen: { t: number, m: string }[] = [];
        const pins = [...e.pins.keys()].filter(i => e.pins[i].output && (e.pins[i].state || c.state.includes(i)));
        const state = () => JSON.stringify([pins.map(i => +e.pins[i].value), e.outputValues, e.data, e.dataIndex]);
        const saved = state();
        startSimulator(app, STEP);
        runSimulator(app, 2.2 / FREQ, 440, () => { seen.push({ t: app.sim.t, m: state() }); return [0]; });

        // the clock is high for the first half cycle, falls, then rises after a whole one
        const early = seen.filter(s => s.t < .45 / FREQ);
        expect(early.length).toBeGreaterThan(50);
        expect(early.find(s => s.m !== saved)).toBeUndefined();
        expect(seen.some(s => s.t > .5 / FREQ && s.m !== saved)).toBe(true);
    });
});
