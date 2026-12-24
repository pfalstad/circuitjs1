import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { makeApp, loadCircuit, startSimulator, runSimulator } from "./scripts/simHarness";

// an op-amp with its inputs at 1V and 0V, so its output is saturated at 5V, or -5V if swapped
function run(app: any, load: string, swap = false): number[] {
    const [minus, plus] = swap ? [1, 0] : [0, 1];
    const timeStep = loadCircuit(`$ 1 0.000005 10 50 5 50
a 200 200 300 200 8 5 -5 1000000 0 0 100000
R 200 184 150 184 0 0 40 ${minus} 0 0 0.5
R 200 216 150 216 0 0 40 ${plus} 0 0 0.5
${load}`, app);
    startSimulator(app, timeStep);
    const op = app.elmList[0];
    const rows = runSimulator(app, 1e-4, 5, () => [op.nodes[2].v, op.current]);
    return rows[rows.length - 1].slice(1);
}

describe("OpAmpElm output", () => {
    let app: any;
    beforeEach(async () => { vi.useFakeTimers(); app = await makeApp(); });
    afterEach(() => { vi.useRealTimers(); });

    it("is ideal with an ordinary load", () => {
        const [v, i] = run(app, "r 300 200 400 200 0 1\ng 400 200 400 250 0 0\n");
        expect(v).toBeCloseTo(5, 3);
        expect(i).toBeCloseTo(-5, 3);
    });

    // this was a singular matrix (sharpie7#1014)
    it("can drive a transistor whose collector is held at a low voltage", () => {
        const [v, i] = run(app, "t 300 200 350 200 0 1 0 0 1000 default\n" +
                                "R 350 184 350 134 0 0 40 0.5 0 0 0.5\nr 350 216 350 266 0 0.01\ng 350 266 350 300 0 0\n");
        expect(i).toBeLessThan(-1000);
        expect(v).toBeGreaterThan(0.5);
        expect(v).toBeLessThan(5);
    });

    // these stopped with "max current exceeded"
    it("can drive a diode into an ideal source", () => {
        const [v, i] = run(app, "d 300 200 400 200 2 default\nR 400 200 450 200 0 0 40 0.5 0 0 0.5\n");
        expect(i).toBeLessThan(-1000);
        expect(v).toBeGreaterThan(0.5);
        expect(v).toBeLessThan(5);
    });

    it("can sink current from an ideal source through a diode", () => {
        const [v, i] = run(app, "d 400 200 300 200 2 default\nR 400 200 450 200 0 0 40 -0.5 0 0 0.5\n", true);
        expect(i).toBeGreaterThan(1000);
        expect(v).toBeLessThan(-0.5);
        expect(v).toBeGreaterThan(-5);
    });
});
