import { describe, it, expect, afterEach, vi } from "vitest";
import { makeApp, loadCircuit, startSimulator, runSimulator } from "./scripts/simHarness";
import { TransistorElm } from "./TransistorElm";

// common emitter, 1k from the collector to 5V, base driven through 100k by a 5V, 20kHz square
// wave, high for the first half of each cycle
// (models are global, so each circuit needs its own name for its model)
let modelCount = 0;
// (pnp is the same circuit upside down, with every voltage negative)
const circuit = (pnp: boolean, model: string, name = "tq" + modelCount++) => `<cir f="1" ts="2e-8">
<tm nm="${name}" f="0" is="1e-14" ${model}/>
<t x="400 160 464 160" f="${pnp ? 1 : 0}" pn="${pnp ? -1 : 1}" be="100" mo="${name}"/>
<g x="464 176 464 208" f="0"/>
<r x="464 144 464 64" f="0" r="1000"/>
<R x="464 64 464 32" f="0" wf="0" maxv="${pnp ? -5 : 5}"/>
<r x="400 160 336 160" f="0" r="100000"/>
<R x="336 160 288 160" f="0" wf="2" fr="20000" maxv="${pnp ? -2.5 : 2.5}" bias="${pnp ? -2.5 : 2.5}" dutyCycle="0.5"/>
</cir>`;

async function build(pnp: boolean, model: string) {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const app = await makeApp();
    app.gridSize = 16;
    vi.useFakeTimers();
    loadCircuit(circuit(pnp, model), app);
    app.sim.minTimeStep = 50e-12;
    app.sim.adjustTimeStep = true;
    startSimulator(app, 2e-8);
    const q: TransistorElm = app.elmList.find((e: any) => e instanceof TransistorElm);
    // [t, vc, vb] at n samples, with the signs flipped for pnp
    const s = pnp ? -1 : 1;
    return { app, q, s, run: (stop: number, n: number) => runSimulator(app, stop, n, () => [s * q.nodes[1]!.v, s * q.nodes[0]!.v]) };
}
const at = (rows: number[][], t: number) => rows.find(r => r[0]! >= t)!;

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("transistor junction charge", () => {
    it("matches the integral of the capacitance", () => {
        for (const mj of [.33, .5, 1])
            for (const [a, b] of [[-5, .2], [.2, .8]] as const) {
                let q = 0;
                const n = 20000, h = (b - a) / n;
                for (let i = 0; i !== n; i++)
                    q += h * TransistorElm.calcJunctionCap(a + (i + .5) * h, 1, .75, mj);
                expect(TransistorElm.calcJunctionCharge(b, 1, .75, mj) - TransistorElm.calcJunctionCharge(a, 1, .75, mj))
                    .toBeCloseTo(q, 4);
            }
        expect(TransistorElm.calcJunctionCharge(0, 1, .75, .33)).toBe(0);
    });

    for (const pnp of [false, true]) {
        const type = pnp ? "pnp" : "npn";
        // there used to be no charge at all without CJE, since the capacitance started at 0
        it(`${type}: stores charge from the transit time alone, like ngspice`, async () => {
            const rows = (await build(pnp, `tf="1e-7"`)).run(40e-6, 2000);
            // ngspice's collector voltages
            for (const [t, vc] of [[.26e-6, 4.888], [4.76e-6, 3.353], [13.8e-6, 1.767], [22.8e-6, 1.127], [27.3e-6, 1.975], [36.3e-6, 4.165]])
                expect(Math.abs(at(rows, t!)[1]! - vc!)).toBeLessThan(.03);
        });

        it(`${type}: doesn't jump when the model changes`, async () => {
            const b = await build(pnp, "");
            const { q, app } = b;
            expect(q.model.transitTimeF).toBe(0);
            const rows = runSimulator(app, 22e-6, 1100, () => {
                if (app.sim.t >= 20e-6 && q.model.transitTimeF === 0) {
                    q.model.transitTimeF = 1e-7;
                    q.setup();
                }
                return [b.s * q.nodes[1]!.v, b.s * q.nodes[0]!.v];
            });
            expect(q.model.transitTimeF).toBe(1e-7);
            for (const t of [20.1e-6, 21e-6, 21.9e-6]) {
                expect(Math.abs(at(rows, t)[1]! - at(rows, 19.9e-6)[1]!)).toBeLessThan(1e-4);
                expect(Math.abs(at(rows, t)[2]! - at(rows, 19.9e-6)[2]!)).toBeLessThan(1e-4);
            }
        });

        it(`${type}: starts with the charge for the voltages that were loaded`, async () => {
            const b = await build(pnp, `tf="1e-7" cje="1e-11"`);
            const q: any = b.q;
            q.lastvbe = b.s * .69; q.lastvbc = b.s * -3; q.justLoaded = true; q.chargeValid = false;
            q.doStep();
            expect(b.s * q.chargeBE).toBeGreaterThan(1e-7 * 1e-14 * Math.exp(.69 / TransistorElm.vt) * .99);
            expect(q.capCurBE).toBe(0);
        });
    }
});
