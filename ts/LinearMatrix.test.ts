// Only the matrices that nonlinear elements are connected to should be factored every iteration
import { describe, it, expect } from "vitest";
import { CircuitElm } from "./CircuitElm";
import { SimulationManager } from "./SimulationManager";
import { DiodeElm } from "./DiodeElm";
import { GroundElm } from "./GroundElm";
import { RailElm } from "./RailElm";
import { ResistorElm } from "./ResistorElm";

const off = { getState: () => false };

function place(e: any, x1: number, y1: number, x2: number, y2: number) {
    e.x = x1; e.y = y1; e.x2 = x2; e.y2 = y2;
    e.setPoints();
    return e;
}

// a 5 V rail, then a resistor, then "last" to ground
function branch(x: number, last: any): any[] {
    const rail: any = place(new RailElm(0, 0), x, 0, x, -32);
    rail.waveform = 0;
    rail.maxVoltage = 5;
    return [rail, place(new ResistorElm(0, 0), x, 0, x, 64), place(last, x, 64, x, 128),
            place(new GroundElm(0, 0), x, 128, x, 160)];
}

// make the elements after the simulator, since diodes save a reference to it
function makeSim(makeElms: () => any[]) {
    const elmList: any[] = [];
    const app: any = {
        elmList, postDrawList: [], badConnectionList: [],
        showResistanceInVoltageSources: true, dumpMatrix: false, stopMessage: null, stopElm: null,
        dcAnalysisFlag: false, simRunning: true, minFrameRate: 10,
        menus: {
            showValuesCheckItem: off, powerCheckItem: off, euroResistorCheckItem: off,
            showOhmCheckItem: off, smallGridCheckItem: off,
        },
        ui: { elmList, steps: 0, lastFrameTime: 0 },
        scopeManager: { getCurrentPlotElms: () => new Set() },
        setStopElm: (ce: any, s: string) => { app.stopElm = ce; app.stopMessage = s; },
        setSimRunning: (r: boolean) => { app.simRunning = r; },
        getIterCount: () => 1, isPrintable: () => false, onTimeStep: () => {},
    };
    (CircuitElm as any).app = app;
    const sim = new SimulationManager(app);
    (CircuitElm as any).sim = sim;
    elmList.push(...makeElms());
    sim.analyzeCircuit();
    sim.preStampAndStampCircuit();
    sim.lastIterTime = 1;
    return { app, sim, elms: elmList };
}

describe("nonlinear flag for each matrix", () => {
    const linear = () => branch(0, new ResistorElm(0, 0));
    const nonlinear = () => branch(400, new DiodeElm(0, 0));

    it("is only set where there's a nonlinear element", () => {
        const { app, sim, elms } = makeSim(() => [...linear(), ...nonlinear()]);
        const a = elms.slice(0, 4), b = elms.slice(4);
        const ma = a[1].nodes[1].matrix, mb = b[1].nodes[1].matrix;
        expect(ma).not.toBe(mb);
        expect(ma.nonLinear).toBe(false);
        expect(mb.nonLinear).toBe(true);

        sim.runCircuit(true);
        expect(app.stopMessage).toBe(null);
        expect(a[1].nodes[1].v).toBeCloseTo(2.5, 6);
        expect(b[1].nodes[1].v).toBeGreaterThan(0.4);
        expect(b[1].nodes[1].v).toBeLessThan(1);
    });

    it("stops with an error if an element changes a linear matrix in doStep()", () => {
        for (const others of [(): any[] => [], nonlinear]) {
            const { app, sim, elms } = makeSim(() => [...linear(), ...others()]);
            const r = elms[1];
            r.doStep = () => sim.stampResistor(r.nodes[0], r.nodes[1], 100);
            sim.stampCircuit();
            expect(() => sim.runCircuit(true)).toThrow();
            expect(app.stopMessage).toMatch(/changed the matrix/);
            expect(app.stopElm).toBe(r);
            expect(app.simRunning).toBe(false);
        }
    });
});
