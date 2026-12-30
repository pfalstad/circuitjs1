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
    it("can drive an npn transistor whose collector is held at a low voltage", () => {
        const [v, i] = run(app, "t 300 200 350 200 0 1 0 0 1000 default\n" +
                                "R 350 184 350 134 0 0 40 0.5 0 0 0.5\nr 350 216 350 266 0 0.01\ng 350 266 350 300 0 0\n");
        expect(i).toBeLessThan(-1000);
        expect(v).toBeGreaterThan(0.5);
        expect(v).toBeLessThan(5);
    });

    it("can drive a pnp transistor whose collector is held at a low voltage", () => {
        const [v, i] = run(app, "t 300 200 350 200 1 -1 0 0 1000 default\n" +
                                "R 350 184 350 134 0 0 40 -0.5 0 0 0.5\nr 350 216 350 266 0 0.01\ng 350 266 350 300 0 0\n", true);
        expect(i).toBeGreaterThan(1000);
        expect(v).toBeLessThan(-0.5);
        expect(v).toBeGreaterThan(-5);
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

// with its inputs swapped, a buffer's linear solution is an equilibrium, but not a stable one
// (sharpie7#1009)
describe("OpAmpElm stability", () => {
    let app: any;
    beforeEach(async () => { vi.useFakeTimers(); app = await makeApp(); });
    afterEach(() => { vi.useRealTimers(); });

    // the output voltage of a buffer with a 1V input
    function buffer(swap: boolean, gain: number, feedback = "w 300 300 200 300 0"): number[] {
        const [vin, fb] = swap ? [184, 216] : [216, 184];
        const timeStep = loadCircuit(`$ 1 0.000005 10 50 5 50
a 200 200 300 200 8 15 -15 1000000 0 0 ${gain}
R 200 ${vin} 150 ${vin} 0 0 40 1 0 0 0.5
w 300 200 300 300 0
${feedback}
w 200 300 200 ${fb} 0
`, app);
        startSimulator(app, timeStep);
        const op = app.elmList[0];
        return runSimulator(app, 1e-4, 10, () => [op.nodes[2].v]).map(r => r[1]);
    }

    for (const gain of [1000, 100000]) {
        it(`a buffer follows its input, gain ${gain}`, () => {
            for (const v of buffer(false, gain))
                expect(v).toBeCloseTo(1, 2);
        });

        it(`a buffer with its inputs swapped goes to a limit and stays there, gain ${gain}`, () => {
            // the output starts at 0, below the input, so it goes down
            for (const v of buffer(true, gain))
                expect(v).toBeCloseTo(-15, 1);
        });
    }

    it("positive feedback through a resistor is unstable too", () => {
        for (const v of buffer(true, 100000, "r 300 300 200 300 0 10000\nr 200 300 200 400 0 10000\ng 200 400 200 430 0 0"))
            expect(v).toBeCloseTo(-15, 1);
    });
});
