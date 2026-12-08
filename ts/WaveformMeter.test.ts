import { describe, it, expect } from "vitest";
import { WaveformMeter } from "./WaveformMeter";

const dt = 1e-6;

function run(f: (t: number) => number, duration: number, m = new WaveformMeter()): WaveformMeter {
    const n = Math.round(duration / dt);
    for (let i = 0; i <= n; i++)
        m.step(f(i * dt), i * dt);
    return m;
}

describe("WaveformMeter", () => {
    it("measures a sine", () => {
        const m = run(t => 2 + 3 * Math.sin(2 * Math.PI * 1000 * t), 10e-3);
        expect(m.period).toBeCloseTo(1e-3, 7);
        expect(m.frequency).toBeCloseTo(1000, 0);
        expect(m.max).toBeCloseTo(5, 3);
        expect(m.min).toBeCloseTo(-1, 3);
        expect(m.avg).toBeCloseTo(2, 2);
        expect(m.rms).toBeCloseTo(Math.sqrt(4 + 4.5), 2);
        expect(m.dutyCycle).toBeCloseTo(0.5, 2);
    });

    it("ignores extra local peaks within a cycle", () => {
        // fundamental plus a strong 5th harmonic: several local maxima and minima per period
        const f = (t: number) => Math.sin(2 * Math.PI * 500 * t) + 0.3 * Math.sin(2 * Math.PI * 2500 * t);
        const m = run(f, 20e-3);
        expect(m.period).toBeCloseTo(2e-3, 7);
        let max = -Infinity, min = Infinity;
        for (let t = 0; t < 2e-3; t += dt) { max = Math.max(max, f(t)); min = Math.min(min, f(t)); }
        expect(m.max).toBeCloseTo(max, 3);
        expect(m.min).toBeCloseTo(min, 3);
        expect(m.avg).toBeCloseTo(0, 2);
    });

    it("measures a square wave with ringing", () => {
        // 25% duty cycle, 0..5V, with decaying ringing after each edge
        const per = 1e-3;
        const f = (t: number) => {
            const ph = (t % per) / per;
            const base = ph < 0.25 ? 5 : 0;
            const since = ph < 0.25 ? ph * per : (ph - 0.25) * per;
            return base + 0.8 * Math.exp(-since / 20e-6) * Math.sin(2 * Math.PI * 100e3 * since);
        };
        const m = run(f, 10e-3);
        expect(m.period).toBeCloseTo(per, 5);  // within a sample
        expect(m.dutyCycle).toBeCloseTo(0.25, 2);
        expect(m.pulseWidth).toBeCloseTo(0.25e-3, 5);
    });

    it("handles DC", () => {
        const m = run(() => 3.3, 1e-3);
        expect(m.period).toBe(0);
        expect(m.max).toBeCloseTo(3.3, 9);
        expect(m.min).toBeCloseTo(3.3, 9);
        expect(m.avg).toBeCloseTo(3.3, 9);
        expect(m.rms).toBeCloseTo(3.3, 9);
    });

    it("finds a small oscillation after a large startup transient", () => {
        // charges to 5V, then oscillates +-0.1V around it
        const f = (t: number) => t < 1e-3 ? 5 * t / 1e-3 : 5 + 0.1 * Math.sin(2 * Math.PI * 10e3 * (t - 1e-3));
        const m = run(f, 10e-3);
        expect(m.period).toBeCloseTo(1e-4, 7);
        expect(m.max - m.min).toBeCloseTo(0.2, 3);
    });

    it("adapts when the amplitude drops", () => {
        const f = (t: number) => (t < 5e-3 ? 1 : 0.05) * Math.sin(2 * Math.PI * 1000 * t);
        const m = run(f, 20e-3);
        expect(m.period).toBeCloseTo(1e-3, 6);
        expect(m.max).toBeCloseTo(0.05, 3);
    });

    it("stops reporting a period when the signal stops", () => {
        const f = (t: number) => t < 5e-3 ? Math.sin(2 * Math.PI * 1000 * t) : 0;
        const m = run(f, 10e-3);
        expect(m.period).toBe(0);
        expect(m.rms).toBe(0);
    });
});
