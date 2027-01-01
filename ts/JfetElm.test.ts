import { describe, it, expect, afterEach, vi } from "vitest";
import { makeApp, loadCircuit, startSimulator, runSimulator } from "./scripts/simHarness";
import { JfetElm } from "./JfetElm";

// a JFET with its source grounded and 1k from its drain to a 10V supply.
// p channel is the same circuit upside down, with every voltage negative
const circuit = (p: boolean, vg: number) => {
    const s = p ? -1 : 1;
    return `<cir f="1" ts="1e-6">
<j x="160 160 224 160" f="${p ? 1 : 0}"/>
<g x="224 ${p ? 144 : 176} 224 208" f="0"/>
<r x="224 ${p ? 176 : 144} 224 64" f="0" r="1000"/>
<R x="224 64 224 32" f="0" wf="0" maxv="${s * 10}"/>
<R x="64 160 48 160" f="0" wf="0" maxv="${s * vg}"/>
<r x="64 160 160 160" f="0" r="1000"/>
</cir>`;
};

// gate voltage, and the currents into the gate, source and drain, with the signs flipped for p channel
async function run(p: boolean, vg: number) {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.useFakeTimers();
    const app = await makeApp();
    app.gridSize = 16;
    loadCircuit(circuit(p, vg), app);
    startSimulator(app, 1e-6);
    const j: JfetElm = app.elmList.find((e: any) => e instanceof JfetElm);
    runSimulator(app, 1e-4, 100, () => []);
    const s = p ? -1 : 1;
    const [source, drain] = p ? [2, 1] : [1, 2];
    return { vg: s * j.nodes[0]!.v, gate: s * j.getCurrentIntoNode(0), source: s * j.getCurrentIntoNode(source),
             drain: s * j.getCurrentIntoNode(drain) };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("JFET gate diode", () => {
    for (const p of [false, true]) {
        const type = p ? "p channel" : "n channel";
        it(`${type}: conducts from gate to source when forward biased`, async () => {
            const r = await run(p, 5);
            expect(r.vg).toBeGreaterThan(.4);
            expect(r.vg).toBeLessThan(1);
            expect(r.gate).toBeCloseTo(-(5 - r.vg) / 1000, 6);
            expect(r.source + r.drain + r.gate).toBeCloseTo(0, 9);
            expect(r.source).toBeGreaterThan(-r.drain + 3e-3);
        });
    }

    it("p channel mirrors n channel", async () => {
        for (const vg of [5, .8, 0, -1, -6]) {
            const n = await run(false, vg), p = await run(true, vg);
            for (const k of ["vg", "gate", "source", "drain"] as const)
                expect(p[k], `${k} at ${vg}V`).toBeCloseTo(n[k], 8);
        }
    });
});
