import { expect, it, vi } from "vitest";
import type { CircuitElm } from "./CircuitElm";
import { CircuitNode } from "./CircuitNode";
import { DiodeElm } from "./DiodeElm";
import { LEDElm } from "./LEDElm";
import { SchottkyElm } from "./SchottkyElm";
import { ZenerElm } from "./ZenerElm";
import { TransistorElm } from "./TransistorElm";
import { MosfetElm } from "./MosfetElm";
import { JfetElm } from "./JfetElm";
import { VaractorElm } from "./VaractorElm";
import { ResistorElm } from "./ResistorElm";
import { makeApp, loadCircuit, startSimulator, runSimulator } from "./scripts/simHarness";

function bias(e: CircuitElm, ...voltages: number[]) {
    voltages.forEach((v, i) => {
        e.setNode(i, new CircuitNode());
        e.nodes[i]!.v = v;
    });
}

function read(e: CircuitElm, key: string) {
    return e.getRatings().find(r => r.key === key)!.read(e);
}

it("distinguishes reverse bias from forward current and normal Zener breakdown", () => {
    for (const e of [new DiodeElm(0, 0), new LEDElm(0, 0)]) {
        bias(e, 3, 10);
        e.current = -.1;
        expect(read(e, "wr")).toBe(7);
        expect(read(e, "wi")).toBeLessThanOrEqual(0);
    }
    const z = new ZenerElm(0, 0);
    bias(z, 0, 5.6);
    z.current = -.125;
    expect(z.getRatings().map(r => r.key)).toEqual(["wp"]);
    expect(read(z, "wp")).toBeCloseTo(.7);
});

it.each([1, -1])("measures BJT dissipation and reverse base drive for polarity %i", sign => {
    const e = new TransistorElm(0, 0, sign < 0);
    bias(e, .7 * sign, 10 * sign, 0);
    e.ic = .1 * sign;
    e.ib = .001 * sign;
    expect(read(e, "wi")).toBe(.1);
    expect(read(e, "wv")).toBe(10);
    expect(read(e, "wp")).toBeCloseTo(1.0007, 5);
    expect(read(e, "wr")).toBeLessThanOrEqual(0);
    e.nodes[0]!.v = -7 * sign;
    expect(read(e, "wr")).toBe(7);
});

it.each([1, -1])("uses the marked MOSFET source and counts body diode current for polarity %i", sign => {
    const e = new MosfetElm(0, 0, sign < 0);
    bias(e, sign > 0 ? 2 : 32, 5, 29);
    expect(read(e, "wg")).toBe(3);
    expect(read(e, "wv")).toBe(24);
    e.ids = .1;
    expect(read(e, "wp")).toBeCloseTo(2.4);
    e.ids = 0;
    if (sign > 0) e.diodeCurrent2 = .3;
    else e.diodeCurrent1 = -.3;
    expect(read(e, "wi")).toBeCloseTo(.3);
});

it("rates a Schottky diode like other diodes, and lets it fail", () => {
    const e = new SchottkyElm(0, 0);
    bias(e, 3, 10);
    e.current = .3;
    expect(read(e, "wr")).toBe(7);
    expect(read(e, "wi")).toBe(.3);
    expect(e.canFailOpen()).toBe(true);
    expect(e.ratingLimit(e.getRatings().find(r => r.key === "wr")!)).toBe(e.model.breakdownVoltage || 50);
});

it("does not apply semiconductor ratings to unrelated subclasses", () => {
    expect(new JfetElm(0, 0, false).getRatings()).toHaveLength(0);
    expect(new VaractorElm(0, 0).getRatings()).toHaveLength(0);
});

it("opens and restores conducting branches with internal nodes, stored charge and a body terminal", async () => {
    const app = await makeApp();
    const on = { getState: () => true };
    app.menus = Object.assign(Object.create(app.menus), {
        overloadWarningsCheckItem: on, componentFailuresCheckItem: on
    });
    // Independent LED, BJT and MOSFET branches. Each draws current through a 1k load.
    loadCircuit(`<cir>
        <tm nm="charged-bjt" is="1e-14" tf="1e-8"/>
        <mm nm="charged-mos" vt="1.5" be=".02" cgs="1e-9" sb="1" bd="1" bt="1"/>
        <LED x="224 144 224 176" mo="default-led" limit-wi=".001"/>
        <t x="400 160 464 160" pn="1" be="100" mo="charged-bjt" limit-wi=".001"/>
        <f x="560 160 624 160" mo="charged-mos" limit-wi=".001"/>
        <r x="400 160 336 160" r="100000"/>
        <R x="336 160 288 160" maxv="5"/>
        <R x="560 160 512 160" maxv="5"/>
        <g x="624 160 672 160"/>
        ${[224, 464, 624].map(x => `
            <g x="${x} 176 ${x} 208"/>
            <r x="${x} 64 ${x} 144" r="1000"/>
            <R x="${x} 64 ${x} 32" maxv="5"/>`).join("")}
    </cir>`, app);
    const parts: CircuitElm[] = app.elmList.slice(0, 3);
    const loads: ResistorElm[] = app.elmList.filter((e: CircuitElm) => e instanceof ResistorElm && e.resistance === 1000);
    expect(loads).toHaveLength(3);
    vi.useFakeTimers();
    try {
        const currents = () => loads.map(r => r.current);
        startSimulator(app, 5e-5);
        const [before, after] = runSimulator(app, .2, 2, currents);
        for (const i of before.slice(1)) expect(i).toBeGreaterThan(.001);
        for (const i of after.slice(1)) expect(Math.abs(i)).toBeLessThan(1e-8);
        for (const e of parts) {
            expect(e.failure?.rating.key).toBe("wi");
            for (let n = 0; n < e.getPostCount(); n++)
                expect(Math.abs(e.getCurrentIntoNode(n))).toBeLessThan(1e-8);
        }
        app.sim.resetTime();
        app.sim.resetNodes();
        startSimulator(app, 5e-5);
        const [restored] = runSimulator(app, .001, 1, currents);
        for (const i of restored.slice(1)) expect(i).toBeGreaterThan(.001);
    } finally {
        vi.useRealTimers();
    }
});
