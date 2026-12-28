import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CapacitorElm } from "./CapacitorElm";
import { CircuitElm } from "./CircuitElm";
import { CircuitNode } from "./CircuitNode";
import { OpAmpRealElm } from "./OpAmpRealElm";
import { PolarCapacitorElm } from "./PolarCapacitorElm";
import { TimerElm } from "./TimerElm";
import { loadCircuit, makeApp, runSimulator, startSimulator } from "./scripts/simHarness";

let app: any;
beforeEach(async () => { app = await makeApp(); });
afterEach(() => { vi.useRealTimers(); });

it("checks capacitor voltage in both directions and keeps the existing polarized reverse limit", () => {
    const cap = new CapacitorElm(0, 0);
    cap.setNode(1, new CircuitNode());
    cap.nodes[1].v = 19;
    expect(cap.getRatings()[0].read(cap)).toBe(19);

    const polar = new PolarCapacitorElm(0, 0);
    polar.setNode(0, new CircuitNode());
    const [forward, reverse] = polar.getRatings();
    polar.maxNegativeVoltage = .5;
    expect(reverse.field).toBeUndefined();
    expect(polar.canFailOpen(reverse)).toBe(false);
    expect(polar.ratingLimit(reverse)).toBe(.5);
    polar.nodes[0].v = -.4;
    expect([forward.read(polar), reverse.read(polar)]).toEqual([0, .4]);
    polar.nodes[0].v = 19;
    expect([forward.read(polar), reverse.read(polar)]).toEqual([19, 0]);
});

it.each(["c 0 80 0 160 0 0.00001 0 0", "209 0 80 0 160 4 0.00001 0 0 1 1"])(
    "opens the failed capacitor without leaving a floating ESR node and can restore it (%s)", part => {
        vi.useFakeTimers();
        const on = { getState: () => true };
        app.menus = Object.assign(Object.create(app.menus), {
            overloadWarningsCheckItem: on, componentFailuresCheckItem: on
        });
        const dt = loadCircuit(`$ 1 0.0001 10 50 5 50
R 0 0 64 0 0 0 40 20 0 0 0.5
r 0 0 0 80 0 2000
${part}
g 0 160 0 200 0`, app);
        startSimulator(app, dt);
        const cap: CapacitorElm = app.elmList[2];
        const [charging, open] = runSimulator(app, .2, 2, () => [cap.voltdiff, cap.current]);
        expect(charging[1]).toBeGreaterThan(16);
        expect(cap.isIdealCapacitor()).toBe(false);
        expect(cap.failure?.rating.key).toBe("wv");
        expect(open[1]).toBe(0);
        expect(open[2]).toBeCloseTo(20 / (CircuitElm.openResistance + 2000), 12);
        // Repair by disabling failures without resetting the rest of the circuit.
        app.menus.componentFailuresCheckItem = { getState: () => false };
        app.needAnalyze = vi.fn();
        app.sim.configureRatings();
        expect(app.needAnalyze).toHaveBeenCalled();
        app.sim.analyzeCircuit();
        app.sim.preStampAndStampCircuit();
        expect(cap.failure).toBeUndefined();
        const [restored] = runSimulator(app, 2 * app.sim.t + .001, 1, () => [cap.current]);
        expect(restored[1]).toBeGreaterThan(.009);
    });

it("keeps the existing hard stop for reverse polarity on an intact polarized capacitor", () => {
    const polar = new PolarCapacitorElm(0, 0);
    polar.setNode(0, new CircuitNode());
    polar.nodes[0].v = -2;
    expect(() => polar.stepFinished()).toThrow("capacitor exceeded max reverse voltage");
});

it("measures 555 supply against the selected ground and output current in either direction", () => {
    const timer = new TimerElm(0, 0);
    const [supply, reverse, output] = timer.getRatings();
    timer.setNode(TimerElm.N_GND, new CircuitNode());
    timer.setNode(TimerElm.N_VCC, new CircuitNode());
    timer.nodes[TimerElm.N_GND].v = 8;
    timer.nodes[TimerElm.N_VCC].v = 5;
    expect([supply.read(timer), reverse.read(timer)]).toEqual([0, 3]);
    timer.flags &= ~TimerElm.FLAG_GROUND;
    timer.allocNodes();
    timer.setNode(TimerElm.N_VCC, new CircuitNode());
    timer.nodes[TimerElm.N_VCC].v = 17;
    expect([supply.read(timer), reverse.read(timer)]).toEqual([17, 0]);
    for (const i of [.25, -.25]) {
        timer.pins[TimerElm.N_OUT].current = i;
        expect(output.read(timer)).toBe(.25);
    }
});

it("checks the full rail span on the real op-amp, including reversed split supplies", () => {
    const op = new OpAmpRealElm(0, 0);
    const [supply, reverse] = op.getRatings();
    op.setNode(3, new CircuitNode());
    op.setNode(4, new CircuitNode());
    for (const v of [19, -19]) {
        op.nodes[3].v = v;
        op.nodes[4].v = -v;
        expect([supply.read(op), reverse.read(op)]).toEqual(v > 0 ? [38, 0] : [0, 38]);
    }
    expect(op.ratingLimit(supply)).toBe(36);
    op.modelType = OpAmpRealElm.MODEL_324v2;
    expect(op.ratingLimit(supply)).toBe(30);
});
