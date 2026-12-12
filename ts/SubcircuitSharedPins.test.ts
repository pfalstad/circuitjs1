import { describe, it, expect, beforeAll } from "vitest";
import { CircuitElm } from "./CircuitElm";
import { CompositeElm } from "./CompositeElm";
import { CirSim } from "./CirSim";
import { ElementFactory } from "./ElementFactory";
import { SimulationManager } from "./SimulationManager";
import { ResistorElm } from "./ResistorElm";
import { GroundElm } from "./GroundElm";
import { RailElm } from "./RailElm";
import { WireElm } from "./WireElm";
import { Point } from "./Point";
import { LabeledNodeElm } from "./LabeledNodeElm";

// A subcircuit with two pins on the same node inside: the outer posts get merged into one node
// (through the composite's internal wire segment), and the current through each pin is worked
// out like a wire's, so the displayed currents satisfy KCL.

const off = { getState: () => false };

beforeAll(() => {
    ElementFactory.registerClass("ResistorElm", ResistorElm as any);
    (CirSim as any).xmlDumpTypeMap = new Map<string, string>([["r", "ResistorElm"]]);
});

function makeApp(elmList: any[]): any {
    const app: any = {
        elmList, postDrawList: [], badConnectionList: [],
        showResistanceInVoltageSources: true, dumpMatrix: false, stopMessage: null,
        dcAnalysisFlag: false, simRunning: true, minFrameRate: 10,
        menus: {
            showValuesCheckItem: off, powerCheckItem: off, euroResistorCheckItem: off,
            showOhmCheckItem: off, smallGridCheckItem: off,
        },
        ui: { elmList, steps: 0, lastFrameTime: 0 },
        scopeManager: { canDelayWireProcessing: () => false },
        setStopElm: () => {}, getIterCount: () => 1, isPrintable: () => false,
        onTimeStep: () => {},
        stop: (s: string) => { app.stopMessage = s; },
    };
    return app;
}

function place(e: any, x1: number, y1: number, x2: number, y2: number) {
    e.x = x1; e.y = y1; e.x2 = x2; e.y2 = y2;
    e.setPoints();
    return e;
}

const wire = (x1: number, y1: number, x2: number, y2: number): any => place(new WireElm(0, 0), x1, y1, x2, y2);
const ground = (x: number, y: number) => place(new GroundElm(0, 0), x, y, x, y + 32);

function rail(x: number, y: number, v: number) {
    const r: any = place(new RailElm(0, 0), x, y, x - 32, y);
    r.waveform = 0;
    r.maxVoltage = v;
    return r;
}

function resistor(x1: number, y1: number, x2: number, y2: number, r: number) {
    const e: any = place(new ResistorElm(0, 0), x1, y1, x2, y2);
    e.resistance = r;
    return e;
}

function elmEntries(spec: [string, string, Record<string, string>][]): Element[] {
    return spec.map(([tag, nn, attrs]) => {
        const map: Record<string, string> = { nn, ...attrs };
        return { tagName: tag, getAttribute: (k: string) => (k in map ? map[k] : null) } as unknown as Element;
    });
}

// like ~/Downloads/sub-connected.txt: pins "label" and "label2" both on node 1, "x" on node 2,
// a 1k resistor from 1 to 2.  posts: label (0,0), label2 (64,0), x (32,64)
const P = [new Point(0, 0), new Point(64, 0), new Point(32, 64)];
function chip(): any {
    const c: any = new (CompositeElm as any)(0, 0);
    c.loadCompositeXml(elmEntries([["r", "1 2", { r: "1000" }]]), [1, 1, 2]);
    for (let i = 0; i < 3; i++) c.setPost(i, P[i]);
    return c;
}

function solve(elms: any[], view?: { chip: any, inside: any[] }) {
    const app = makeApp(elms);
    if (view != null) {
        app.ui.elmList = view.inside;
        app.ui.subcircuitStack = [view.chip];
    }
    (CircuitElm as any).app = app;
    const sim = new SimulationManager(app as any);
    (CircuitElm as any).sim = sim;
    sim.maxTimeStep = 5e-6;  // the digital engine's timescale (stampCircuit() sets it up)
    sim.analyzeCircuit();
    sim.preStampCircuit(false);
    expect(app.stopMessage).toBeNull();
    sim.stampCircuit();
    expect(app.stopMessage).toBeNull();
    const s: any = sim;
    for (const m of sim.matrices!) {
        for (let i = 0; i < m.size; i++) m.rightSide[i] = m.origRightSide[i];
        (SimulationManager as any).lu_solve(m.matrix, m.size, m.permute, m.rightSide, m);
        s.applySolvedRightSide(m);
    }
    s.calcWireCurrents();
    return { sim, app };
}

// current into the chip at post n
const into = (c: any, n: number) => -c.getCurrentIntoNode(n);

describe("subcircuit with pins connected inside", () => {
    it("merges the connected pins into one node", () => {
        const c = chip();
        // 10V on "label" only; "label2" goes through 1k to ground, "x" to ground
        solve([c, rail(-64, 0, 10), wire(-64, 0, 0, 0),
            wire(64, 0, 128, 0), resistor(128, 0, 128, 64, 1000), ground(128, 64),
            wire(32, 64, 32, 128), ground(32, 128)]);
        expect(c.nodes[0]).toBe(c.nodes[1]);
        expect(c.nodes[0].v).toBeCloseTo(10, 9);
        expect(c.nodes[2].v).toBeCloseTo(0, 9);
        // the inner resistor sees the whole 10V
        expect(c.compElmList[0].getCurrent()).toBeCloseTo(0.01, 9);
    });

    it("shows current in one pin and out the other", () => {
        const c = chip();
        const w0 = wire(-64, 0, 0, 0), w1 = wire(64, 0, 128, 0), w2 = wire(32, 64, 32, 128);
        solve([c, rail(-64, 0, 10), w0, w1, resistor(128, 0, 128, 64, 1000), ground(128, 64),
            w2, ground(32, 128)]);
        // 20mA in at "label": 10mA through the inner resistor and out "x", 10mA out "label2"
        expect(into(c, 0)).toBeCloseTo(0.02, 9);
        expect(into(c, 1)).toBeCloseTo(-0.01, 9);
        expect(into(c, 2)).toBeCloseTo(-0.01, 9);
        // and the wires agree
        expect(w0.current).toBeCloseTo(0.02, 9);
        expect(w1.current).toBeCloseTo(0.01, 9);
        expect(w2.current).toBeCloseTo(0.01, 9);
    });

    it("an unconnected pin carries nothing", () => {
        const c = chip();
        solve([c, rail(-64, 0, 10), wire(-64, 0, 0, 0), wire(32, 64, 32, 128), ground(32, 128)]);
        expect(into(c, 0)).toBeCloseTo(0.01, 9);
        expect(into(c, 1)).toBeCloseTo(0, 9);
        expect(into(c, 2)).toBeCloseTo(-0.01, 9);
    });

    it("the connected pins can be shorted outside too", () => {
        const c = chip();
        // a wire from "label" to "label2" makes a loop with the internal connection
        const w0 = wire(-64, 0, 0, 0), short = wire(0, 0, 64, 0);
        solve([c, rail(-64, 0, 10), w0, short, wire(32, 64, 32, 128), ground(32, 128)]);
        expect(w0.current).toBeCloseTo(0.01, 9);
        expect(into(c, 0) + into(c, 1)).toBeCloseTo(0.01, 9);
        expect(into(c, 2)).toBeCloseTo(-0.01, 9);
    });

    it("shows the pin currents when viewing inside", () => {
        const c = chip();
        c.model = { extList: [{ name: "label", busWidth: 1, busZ: 0 },
            { name: "label2", busWidth: 1, busZ: 0 }, { name: "x", busWidth: 1, busZ: 0 }] };
        // the insides, laid out like sub-connected.txt
        place(c.compElmList[0], 768, 496, 768, 624);
        const label = (text: string, x1: number, y1: number, x2: number, y2: number) => {
            const l: any = new LabeledNodeElm(0, 0);
            l.text = text;
            return place(l, x1, y1, x2, y2);
        };
        const lLabel2 = label("label2", 768, 496, 864, 496);
        const lLabel = label("label", 768, 496, 688, 496);
        const lx = label("x", 768, 624, 768, 672);
        solve([c, rail(-64, 0, 10), wire(-64, 0, 0, 0),
            wire(64, 0, 128, 0), resistor(128, 0, 128, 64, 1000), ground(128, 64),
            wire(32, 64, 32, 128), ground(32, 128)],
            { chip: c, inside: [c.compElmList[0], lLabel2, lLabel, lx] });
        // a label's current flows from its post toward its name: negative means in from outside
        expect(lLabel.current).toBeCloseTo(-0.02, 9);
        expect(lLabel2.current).toBeCloseTo(0.01, 9);
        expect(lx.current).toBeCloseTo(0.01, 9);
        // and the outside is still worked out
        expect(into(c, 0)).toBeCloseTo(0.02, 9);
        expect(into(c, 1)).toBeCloseTo(-0.01, 9);
    });
});
