import { describe, it, expect, afterEach, vi } from "vitest";
import { makeApp, loadCircuit, startSimulator, runSimulator } from "./scripts/simHarness";
import { NoiseFilter } from "./NoiseFilter";
import { VoltageElm } from "./VoltageElm";
import { ScopePlot } from "./ScopePlot";
import { SimulationManager } from "./SimulationManager";
import { FFT } from "./FFT";
import { exportSpiceNetlist } from "./SpiceExporter";

// repeatable uniform values from 0 to 1
function lcg(seed = 1): () => number {
    return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

// power at f (cycles per sample) from the impulse response
function power(filter: NoiseFilter, f: number): number {
    filter.reset();
    let re = 0, im = 0;
    for (let i = 0; i !== 200000; i++) {
        const y = filter.step(i === 0 ? 1 : 0);
        re += y * Math.cos(2 * Math.PI * f * i);
        im += y * Math.sin(2 * Math.PI * f * i);
    }
    return re * re + im * im;
}

const circuit = (attrs: string) => `<cir f="1" ts="5e-6">
<R x="96 96 96 48" ${attrs.includes("f=") ? "" : `f="0"`} wf="6" fr="60" maxv="5" ${attrs}/>
<r x="96 96 96 160" f="0" r="1000"/>
<g x="96 160 96 192" f="0"/>
</cir>`;

async function build(attrs: string) {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const app = await makeApp();
    app.gridSize = 16;
    vi.useFakeTimers();
    loadCircuit(circuit(attrs), app);
    const next = lcg();
    app.random = { nextInt: () => Math.floor(next() * 2147483647), nextDouble: next };
    const elm: VoltageElm = app.elmList.find((e: any) => e instanceof VoltageElm);
    return { app, elm };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("NoiseFilter", () => {
    it.each([-2, -1, -.5, 1, 2])("has a spectral slope of %d", (slope) => {
        const filter = new NoiseFilter(slope);
        const freqs = [1e-4, 1e-3, 1e-2, 1e-1];
        const p = freqs.map(f => Math.log10(power(filter, f)));
        for (let i = 1; i !== p.length; i++)
            expect(Math.abs(p[i]! - p[i-1]! - slope)).toBeLessThan(.05);
    });

    it("has the rms given by its gain", () => {
        const filter = new NoiseFilter(-1), next = lcg();
        let sum = 0;
        const n = 1000000;
        for (let i = 0; i !== n; i++)
            sum += filter.step((next() * 2 - 1) * Math.sqrt(3)) ** 2;
        expect(Math.sqrt(sum / n) / filter.gain).toBeGreaterThan(.9);
        expect(Math.sqrt(sum / n) / filter.gain).toBeLessThan(1.1);
    });
});

describe("noise source", () => {
    it("steps less from sample to sample as the slope falls, within the max voltage", async () => {
        const steps: number[] = [];
        for (const slope of [0, -3, -6]) {
            const { app, elm } = await build(`noiseSlope="${slope}"`);
            startSimulator(app, 5e-6);
            const v = runSimulator(app, .02, 4000, () => [elm.getVoltageDiff()]).map((r: number[]) => r[1]!);
            expect(Math.max(...v.map(Math.abs))).toBeLessThanOrEqual(5.001);
            expect(Math.max(...v.map(Math.abs))).toBeGreaterThan(.1);
            steps.push(v.slice(1).reduce((a: number, x: number, i: number) => a + Math.abs(x - v[i]!), 0) / v.length);
        }
        expect(steps[1]!).toBeLessThan(steps[0]! / 2);
        expect(steps[2]!).toBeLessThan(steps[1]! / 2);
    });

    it("saves the slope, and leaves white noise as it was", async () => {
        const dump = (elm: VoltageElm) => {
            const attrs = new Map<string, string>();
            elm.dumpXml({} as Document, { getAttribute: (k: string) => attrs.get(k) ?? null,
                setAttribute: (k: string, v: any) => attrs.set(k, String(v)) } as any);
            return attrs;
        };
        expect(dump((await build(`noiseSlope="-3"`)).elm).get("noiseSlope")).toBe("-3");
        expect(dump((await build("")).elm).has("noiseSlope")).toBe(false);
    });

    it("edits the slope, with an error past +/-6 dB/octave", async () => {
        const { elm } = await build("");
        const ei = elm.getEditInfo(5)!;
        expect(ei.name.startsWith("Spectral Slope")).toBe(true);
        ei.value = -9;
        elm.setEditValue(5, ei);
        expect(ei.error).toBe("must be from -6 to 6");
        expect(elm.noiseSlope).toBe(0);
        ei.error = null;
        ei.value = -6;
        elm.setEditValue(5, ei);
        expect(ei.error).toBe(null);
        expect(elm.noiseSlope).toBe(-6);
        expect(elm.getNoiseExponent()).toBe(-2);
        expect(elm.frequency).toBe(60);
    });

    it("is gaussian if set, with 3 sigma at the max voltage", async () => {
        // fraction of samples within 1 sigma is .683 for gaussian; for uniform it's .577
        const stats = async (attrs: string) => {
            const { elm } = await build(attrs);
            const n = 200000;
            const v = Array.from({ length: n }, () => elm.nextNoise());
            expect(Math.max(...v.slice(0, 50000).map(Math.abs))).toBeLessThanOrEqual(1);
            const rms = Math.sqrt(v.reduce((a, x) => a + x * x, 0) / n);
            return { rms, mean: v.reduce((a, x) => a + x, 0) / n,
                within: v.filter(x => Math.abs(x) < rms).length / n };
        };
        const g = await stats(`f="128"`);
        expect(g.rms).toBeCloseTo(1 / 3, 2);
        expect(g.mean).toBeCloseTo(0, 2);
        expect(g.within).toBeCloseTo(.683, 2);
        const u = await stats("");
        expect(u.rms).toBeCloseTo(1 / Math.sqrt(3), 2);
        expect(u.within).toBeCloseTo(.577, 2);
    });

    it("bends smoothly toward the max voltage, instead of cutting peaks off flat", () => {
        const limit = (sigmas: number) => (VoltageElm as any).limitNoise(sigmas);
        expect(limit(1.5)).toBeCloseTo(.5, 10);
        expect(limit(-1.5)).toBeCloseTo(-.5, 10);
        const v = [1.9, 2, 2.1, 2.5, 3, 3.5, 4, 5].map(limit);
        for (let i = 1; i !== v.length; i++)
            expect(v[i]!).toBeGreaterThan(v[i-1]!);
        expect(v[v.length-1]!).toBeLessThan(1);
        expect(limit(-3)).toBe(-limit(3));
        expect(Math.abs(limit(100))).toBeLessThanOrEqual(1);
    });

    it("edits the gaussian setting, and exports its rms to SPICE", async () => {
        const { app, elm } = await build("");
        const ei = elm.getEditInfo(6)!;
        expect(ei.checkbox.getState()).toBe(false);
        ei.checkbox.setState(true);
        elm.setEditValue(6, ei);
        expect(elm.isGaussian()).toBe(true);
        expect(JSON.stringify(exportSpiceNetlist(app.elmList, { timeStep: 5e-6 }))).toMatch(/TRNOISE\(1\.66/);
    });

    it("exports to SPICE as 1/f noise", async () => {
        const { app } = await build(`noiseSlope="-3"`);
        expect(JSON.stringify(exportSpiceNetlist(app.elmList, { timeStep: 5e-6 }))).toMatch(/TRNOISE\(0 5u 1 [\d.]+/);
    });
});

describe("scope spectrum", () => {
    // each scope point covers many time steps, and high frequencies must not alias over the rest
    it.each([-1, 0, 1, 2])("shows a slope of %d", async (slope) => {
        await build("");
        const N = 1024, speed = 16, runs = 20;
        const saved = SimulationManager.theSim;
        const sim: any = { t: 0, maxTimeStep: 1 };
        SimulationManager.theSim = sim;
        try {
            const filter = new NoiseFilter(slope), next = lcg(), fft = new FFT(N);
            let v = 0;
            const plot = new ScopePlot({ getScopeValue: () => v } as any, 0, 0, 1);
            plot.reset(N, speed, true);
            const pow = new Array(N / 2).fill(0);
            for (let r = 0; r !== runs; r++) {
                for (let i = 0; i !== N * speed; i++) {
                    v = filter.step(next() * 2 - 1);
                    sim.t++;
                    plot.timeStep();
                }
                const re = Array.from({ length: N }, (_, i) => plot.meanValues[(plot.ptr - i + N) & (N - 1)]!);
                const im = new Array(N).fill(0);
                fft.fft(re, im, true);
                for (let i = 0; i !== N / 2; i++)
                    pow[i] += re[i]! ** 2 + im[i]! ** 2;
            }
            const band = (lo: number) => Math.log2(pow.slice(lo, 2 * lo).reduce((a, b) => a + b, 0) / lo);
            // slope per octave over 4 octaves
            expect(Math.abs((band(128) - band(8)) / 4 - slope)).toBeLessThan(.3);
        } finally {
            SimulationManager.theSim = saved;
        }
    });
});
