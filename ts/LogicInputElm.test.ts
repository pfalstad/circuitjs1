import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeApp, startSimulator, runSimulator } from "./scripts/simHarness";
import { ElementFactory } from "./ElementFactory";
import { exportSpiceNetlist } from "./SpiceExporter";

const STEP = 5e-6;

let app: any;
beforeAll(async () => {
    vi.useFakeTimers();
    app = await makeApp();
});
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => { app.elmList.length = 0; app.stopMessage = null; app.sim.t = 0; });

function add(name: string, x: number, y: number, x2: number, y2: number, props: object = {}): any {
    const e = new ((ElementFactory as any).classMap.get(name))(0, 0);
    Object.assign(e, { x, y, x2, y2 }, props);
    e.allocNodes();
    e.setPoints();
    app.elmList.push(e);
    return e;
}

function run() {
    startSimulator(app, STEP);
    runSimulator(app, 20 * STEP, 4, () => [0]);
}

function check(e: any, label: string, state: boolean) {
    for (let n = 0, ei; (ei = e.getEditInfo(n)) !== null; n++)
        if (ei.checkbox?.name === label) {
            ei.checkbox.setState(state);
            e.setEditValue(n, ei);
            return;
        }
    throw new Error("no checkbox " + label);
}

const TRISTATE = "Tri-State";

describe("tri-state logic input", () => {
    it("cycles through L, H, and disconnected", () => {
        // a pull-up holds the node high when the input isn't driving it
        const li = add("LogicInputElm", 0, 0, -64, 0);
        check(li, TRISTATE, true);
        const other = add("LogicInputElm", 128, 128, 192, 128);
        add("RailElm", 128, 0, 192, 0, { waveform: 0, maxVoltage: 5, bias: 0 });
        add("ResistorElm", 0, 0, 128, 0);
        expect(other.toggleNeedsAnalyze()).toBe(false);
        expect(li.toggleNeedsAnalyze()).toBe(true);
        for (const [driving, v] of [[true, 0], [true, 5], [false, 5], [true, 0]]) {
            run();
            expect(li.nodes[0].v).toBeCloseTo(v as number, 3);
            expect(app.sim.digitalGraph.chipsByElm.has(li)).toBe(driving);
            li.toggle();
        }
    });

    it("leaves the node to another tri-state input when disconnected", () => {
        const a = add("LogicInputElm", 0, 0, -64, 0), b = add("LogicInputElm", 0, 0, 64, 0);
        for (const e of [a, b])
            check(e, TRISTATE, true);
        for (const [pa, pb, v] of [[2, 1, 5], [2, 0, 0], [1, 2, 5], [0, 2, 0], [2, 1, 5]]) {
            a.position = pa;
            b.position = pb;
            run();
            expect(a.nodes[0].v).toBeCloseTo(v);
        }
    });

    it("can share a node with an input driving it", () => {
        const a = add("LogicInputElm", 0, 0, -64, 0, { position: 1 });
        const b = add("LogicInputElm", 0, 0, 64, 0);
        check(b, TRISTATE, true);
        b.position = 2;
        run();
        expect(a.nodes[0].v).toBeCloseTo(5);
        b.position = 0;
        expect(() => run()).toThrow();
    });

    it("runs when nothing else is connected", () => {
        const li = add("LogicInputElm", 0, 0, -64, 0);
        check(li, TRISTATE, true);
        li.position = 2;
        add("ResistorElm", 0, 0, 128, 0);
        run();
        expect(li.nodes[0].v).toBeCloseTo(0);
        expect(exportSpiceNetlist(app.elmList).text).not.toMatch(/^V/m);
    });

    it("keeps its output until analyzed again, if changed in the middle of a run", () => {
        const li = add("LogicInputElm", 0, 0, -64, 0);
        check(li, TRISTATE, true);
        const more = () => runSimulator(app, app.sim.t + 20 * STEP, 1, () => [0]);
        for (const [from, to, v] of [[2, 1, 0], [1, 2, 5]]) {
            li.position = from;
            run();
            const needAnalyze = app.needAnalyze = vi.fn();
            li.setPositionJS(to);
            expect(needAnalyze).toHaveBeenCalled();
            more();
            expect(li.nodes[0].v).toBeCloseTo(v);
        }
    });

    it("saves the option and the position", () => {
        const li = add("LogicInputElm", 0, 0, -64, 0);
        check(li, TRISTATE, true);
        li.position = 2;
        const attrs: Record<string, string> = {};
        const elem: any = { setAttribute: (k: string, v: any) => { attrs[k] = String(v); }, getAttribute: (k: string) => attrs[k] ?? null };
        li.dumpXml(null, elem);
        expect([attrs.f, attrs.p]).toEqual(["8", "2"]);
    });

    it("is exclusive with ternary, and leaves no invalid position", () => {
        const li = add("LogicInputElm", 0, 0, -64, 0);
        check(li, "Ternary", true);
        check(li, TRISTATE, true);
        expect([li.isTernary(), li.isTriState(), li.posCount]).toEqual([false, true, 3]);
        li.position = 2;
        check(li, TRISTATE, false);
        expect([li.isTriState(), li.posCount, li.position]).toEqual([false, 2, 1]);
    });

    it("isn't momentary with three positions", () => {
        for (const label of ["Ternary", TRISTATE]) {
            const li = add("LogicInputElm", 0, 0, -64, 0);
            check(li, "Momentary Switch", true);
            check(li, label, true);
            expect([li.momentary, li.posCount]).toEqual([false, 3]);
            li.position = 2;
            check(li, "Momentary Switch", true);
            expect([li.momentary, li.isTernary(), li.isTriState(), li.posCount, li.position]).toEqual([true, false, false, 2, 1]);
        }
    });

    it("is always numeric when ternary", () => {
        const li = add("LogicInputElm", 0, 0, -64, 0);
        check(li, "Ternary", true);
        expect(li.isNumeric()).toBe(true);
        check(li, "Numeric", false);
        expect([li.isNumeric(), li.isTernary(), li.posCount]).toEqual([false, false, 2]);
        // but tri-state doesn't need to be
        check(li, TRISTATE, true);
        check(li, "Numeric", true);
        check(li, "Numeric", false);
        expect([li.isNumeric(), li.isTriState()]).toEqual([false, true]);
    });
});
