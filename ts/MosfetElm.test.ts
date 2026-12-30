import { describe, it, expect, afterEach, vi } from "vitest";
import { makeApp, loadCircuit, startSimulator, runSimulator } from "./scripts/simHarness";
import { MosfetElm } from "./MosfetElm";
import { MosfetModel } from "./MosfetModel";

const SUPPLY = 20;
// a MOSFET with 1k from its drain to the supply.  The gate gets a square wave of 1.5V, less than the
// threshold, so it stays off, and the drain only moves if it's coupled to the gate.
// p channel is the same circuit upside down, with every voltage negative
const circuit = (p: boolean, caps: string) => {
    const s = p ? -1 : 1;
    return `<cir f="1" ts="1e-8"><mm nm="M" f="0" vt="2" be="10" sb="1" bd="1" ${caps}/>
<f x="160 160 224 160" f="${p ? 1 : 0}" mo="M"/>
<g x="224 ${p ? 144 : 176} 224 208" f="0"/>
<r x="224 ${p ? 176 : 144} 224 64" f="0" r="1000"/>
<R x="224 64 224 32" f="0" wf="0" maxv="${s * SUPPLY}"/>
<R x="160 160 48 160" f="0" wf="2" fr="50000" maxv=".75" bias="${s * .75}" phaseShift="${p ? 0 : Math.PI}" dutyCycle="0.5"/>
</cir>`;
};

// how far the drain moves, and the most current into the source and drain
async function run(p: boolean, caps: string) {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const app = await makeApp();
    app.gridSize = 16;
    MosfetModel.registry.reset();
    vi.useFakeTimers();
    loadCircuit(circuit(p, caps), app);
    startSimulator(app, 1e-8);
    const m: MosfetElm = app.elmList.find((e: any) => e instanceof MosfetElm);
    const source = p ? 2 : 1, drain = p ? 1 : 2;
    const rows = runSimulator(app, 12e-6, 1200, () => [
        Math.abs(m.nodes[drain]!.v - m.nodes[source]!.v) - SUPPLY, m.getCurrentIntoNode(source), m.getCurrentIntoNode(drain),
        [0, 1, 2].reduce((sum, n) => sum + m.getCurrentIntoNode(n), 0)]);
    const most = (i: number) => Math.max(...rows.map(r => Math.abs(r[i]!)));
    return { swing: most(1), source: most(2), drain: most(3), sum: most(4) };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("MOSFET gate capacitances", () => {
    for (const p of [false, true]) {
        const type = p ? "p channel" : "n channel";
        it(`${type}: Cgs is at the source`, async () => {
            const r = await run(p, `cgs="1e-9"`);
            expect(r.swing).toBeLessThan(.01);
            expect(r.source).toBeGreaterThan(1e-3);
            expect(r.drain).toBeLessThan(1e-6);
            expect(r.sum).toBeLessThan(1e-9);
        });

        it(`${type}: Cgd is at the drain`, async () => {
            const r = await run(p, `cgd="1e-9"`);
            expect(r.swing).toBeGreaterThan(1);
            expect(r.drain).toBeGreaterThan(1e-3);
            expect(r.source).toBeLessThan(1e-6);
            expect(r.sum).toBeLessThan(1e-9);
        });
    }
});
