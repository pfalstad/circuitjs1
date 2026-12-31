import { describe, it, expect } from "vitest";
import { CircuitElm } from "./CircuitElm";
import { SimulationManager } from "./SimulationManager";
import { ResistorElm } from "./ResistorElm";
import { GroundElm } from "./GroundElm";
import { RailElm } from "./RailElm";
import { WireElm } from "./WireElm";

// Loops of wires make the current around the loop arbitrary.  calcWireInfo() used to stop
// the simulation with "wire loop detected"; now it cuts the loop (zero current in one segment)
// and the rest of the wire currents still satisfy KCL.

const off = { getState: () => false };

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
        scopeManager: { getCurrentPlotElms: () => new Set() },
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

const wire = (x1: number, y1: number, x2: number, y2: number) => place(new WireElm(0, 0), x1, y1, x2, y2);

function rail(x: number, y: number, v: number) {
    const r: any = place(new RailElm(0, 0), x, y, x, y - 32);
    r.waveform = 0;
    r.maxVoltage = v;
    return r;
}

function resistor(x1: number, y1: number, x2: number, y2: number, r: number) {
    const e: any = place(new ResistorElm(0, 0), x1, y1, x2, y2);
    e.resistance = r;
    return e;
}

// analyze, solve the (linear) circuit once, and compute the wire currents
function solve(elms: any[]) {
    const app = makeApp(elms);
    (CircuitElm as any).app = app;
    const sim = new SimulationManager(app as any);
    (CircuitElm as any).sim = sim;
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

describe("wire loops", () => {
    it("parallel wires, and a bridge between two loops, carry consistent currents", () => {
        // 10V rail at A; two parallel wires A-B; bridge B-C; two parallel wires C-D;
        // 1k from D to ground: 10mA flows through, all wires oriented the same way
        const a1 = wire(0, 0, 64, 0), a2 = wire(0, 0, 64, 0);
        const bridge = wire(64, 0, 128, 0);
        const c1 = wire(128, 0, 192, 0), c2 = wire(128, 0, 192, 0);
        const elms = [rail(0, 0, 10), a1, a2, bridge, c1, c2,
            resistor(192, 0, 192, 64, 1000), place(new GroundElm(0, 0), 192, 64, 192, 96)];
        solve(elms);
        const i = Math.abs(bridge.current);
        expect(i).toBeCloseTo(0.01, 9);
        expect(a1.current + a2.current).toBeCloseTo(bridge.current, 9);
        expect(c1.current + c2.current).toBeCloseTo(bridge.current, 9);
        // each loop was cut: one of the pair carries it all
        expect(Math.min(Math.abs(a1.current), Math.abs(a2.current))).toBeCloseTo(0, 9);
        expect(Math.min(Math.abs(c1.current), Math.abs(c2.current))).toBeCloseTo(0, 9);
    });

    it("a ring of wires with the source and load on opposite sides", () => {
        // square ring A(0,0) B(64,0) C(64,64) D(0,64); rail at A, 1k from C to ground
        const ab = wire(0, 0, 64, 0), bc = wire(64, 0, 64, 64);
        const ad = wire(0, 0, 0, 64), dc = wire(0, 64, 64, 64);
        const elms = [rail(0, 0, 10), ab, bc, ad, dc,
            resistor(64, 64, 128, 64, 1000), place(new GroundElm(0, 0), 128, 64, 128, 96)];
        solve(elms);
        // the two paths A->B->C and A->D->C carry 10mA between them, consistently
        expect(ab.current).toBeCloseTo(bc.current, 9);
        expect(ad.current).toBeCloseTo(dc.current, 9);
        expect(ab.current + ad.current).toBeCloseTo(0.01, 9);
    });

    it("two grounds joined by a wire", () => {
        // 10V rail, 1k to B; grounds at B and at C; wire B-C
        const g1 = place(new GroundElm(0, 0), 64, 0, 64, 32);
        const g2 = place(new GroundElm(0, 0), 128, 0, 128, 32);
        const bc = wire(64, 0, 128, 0);
        solve([rail(0, 0, 10), resistor(0, 0, 64, 0, 1000), g1, g2, bc]);
        // the loop goes through ground; it's the wire that gets cut
        expect(bc.current).toBeCloseTo(0, 9);
        expect(Math.abs((g1 as any).current)).toBeCloseTo(0.01, 9);
    });
});

describe("findWireSegmentsFor", () => {
    it("finds the wires a wire's current depends on, and no others", () => {
        // two separate branches, each a rail, two wires in series, and a resistor to ground
        const branch = (x: number, r: number) => {
            const w1 = wire(x, 0, x, 64), w2 = wire(x, 64, x, 128);
            return { w1, w2, elms: [rail(x, 0, 10), w1, w2, resistor(x, 128, x, 192, r),
                                    place(new GroundElm(0, 0), x, 192, x, 224)] };
        };
        const a = branch(0, 1000), b = branch(400, 2000);
        const { sim } = solve([...a.elms, ...b.elms]);
        const all = [a.w1, a.w2, b.w1, b.w2];

        for (const w of all) {
            const want = w.getCurrent();
            expect(Math.abs(want)).toBeGreaterThan(1e-3);
            // calculate just this one, with the rest unknown
            for (const x of all)
                x.setWireCurrent(0, NaN);
            const segs = sim.findWireSegmentsFor(new Set([w]));
            sim.calcWireCurrentsForList(segs);
            expect(w.getCurrent()).toBe(want);
            const other = a.elms.includes(w) ? b.elms : a.elms;
            expect(segs.some(s => other.includes(s.wire))).toBe(false);
            sim.calcWireCurrents();
        }

        // elements that aren't wires don't need any
        expect(sim.findWireSegmentsFor(new Set([a.elms[3]]))).toEqual([]);
        expect(sim.findWireSegmentsFor(new Set())).toEqual([]);
    });
});
