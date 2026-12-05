import { describe, it, expect } from "vitest";
import { measureFrequency } from "./FrequencyMeter";

const sample = (f: (t: number) => number, dt: number, n: number) => Array.from({ length: n }, (_, i) => f(i * dt));

describe("measureFrequency", () => {
    it("measures a sine to well below one sample", () => {
        // 503.29 Hz at 64 µs per sample: about 31 samples per period, as in a scope column
        const f = 503.29, dt = 64e-6;
        const m = measureFrequency(sample((t) => Math.sin(2 * Math.PI * f * t + 0.3), dt, 1070), dt)!;
        expect(Math.abs(m.frequency / f - 1)).toBeLessThan(1e-3);
        expect(m.cycles).toBeGreaterThanOrEqual(33);
        expect(m.jitter).toBeLessThan(0.01);
    });

    it("ignores the step at a reset: flat zero, then a decaying cosine starting at its peak", () => {
        // the scope after resetting an LC tank: the window still shows the flat line from before
        const f = 503.29, dt = 64e-6, tau = 0.02, reset = 0.04;
        const v = sample((t) => (t < reset ? 0 : 5 * Math.exp(-(t - reset) / tau) * Math.cos(2 * Math.PI * f * (t - reset))), dt, 1070);
        // the old readout counted the jump as a rising edge and saw a period 3/4 too short
        for (let k = 1; k <= 30; k++) {     // as the ringing scrolls in, every frame must agree
            const shown = v.slice(k * 31, k * 31 + 1070 - 31 * 30);
            const m = measureFrequency(shown, dt);
            if (m == null) continue;
            expect(m.jitter).toBeLessThan(0.05);
            expect(Math.abs(m.frequency / f - 1)).toBeLessThan(0.01);
        }
    });

    it("uses sample times when given, and an offset doesn't matter", () => {
        const t = sample((x) => x * x, 1, 400).map((x) => x * 1e-7);   // uneven steps
        const v = t.map((x) => 2.5 + Math.sin(2 * Math.PI * 1000 * x));
        expect(Math.abs(measureFrequency(v, t)!.frequency / 1000 - 1)).toBeLessThan(2e-3);
    });

    it("does not count noise around the mean as crossings", () => {
        let seed = 1;
        const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.05;
        const v = sample((t) => Math.sin(2 * Math.PI * 50 * t) + noise(), 1e-4, 2000);
        expect(Math.abs(measureFrequency(v, 1e-4)!.frequency / 50 - 1)).toBeLessThan(2e-3);
    });

    it("measures narrow pulses: a low duty cycle puts the mean close to the low level", () => {
        // like the 555 low-duty-cycle oscillator; the mean is within 10 % of the low level
        for (const duty of [0.02, 0.06, 0.5, 0.94, 0.98]) {
            const f = 640, dt = 2e-5;
            const v = sample((t) => ((t * f + 0.3) % 1 < duty ? 10 : 0), dt, 2000);
            const m = measureFrequency(v, dt)!;
            expect(m, `duty ${duty}`).not.toBeNull();
            expect(Math.abs(m.frequency / f - 1)).toBeLessThan(2e-3);
            expect(m.jitter).toBeLessThan(0.05);
        }
    });

    it("returns null for less than one period or a flat line", () => {
        expect(measureFrequency(sample((t) => Math.sin(t), 0.01, 300), 0.01)).toBeNull();
        expect(measureFrequency([1, 1, 1, 1, 1], 1)).toBeNull();
        expect(measureFrequency([0, 1], 1)).toBeNull();
    });
});
