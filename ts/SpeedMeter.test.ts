import { describe, it, expect } from "vitest";
import { SpeedMeter } from "./SpeedMeter";

// run frames from wall time w0 (ms) for dur ms, at the given speed; returns the final sim time
function run(m: SpeedMeter, w0: number, dur: number, speed: number, t0 = 0, frame = 16): number {
    let t = t0;
    for (let w = 0; w <= dur; w += frame) {
        t = t0 + w * speed / 1000;
        m.update(true, w0 + w, t);
    }
    return t;
}

describe("SpeedMeter", () => {
    it("measures simulated time per real time", () => {
        const m = new SpeedMeter();
        run(m, 5000, 1100, .612);
        expect(m.speed).toBeCloseTo(.612, 9);
    });

    it("isn't thrown off by a slow frame rate", () => {
        const m = new SpeedMeter();
        run(m, 5000, 3000, 2, 0, 300);
        expect(m.speed).toBeCloseTo(2, 9);
    });

    it("knows nothing until the first interval has passed", () => {
        const m = new SpeedMeter();
        run(m, 5000, 190, 1);
        expect(m.speed).toBe(0);
    });

    it("doesn't count time spent stopped", () => {
        const m = new SpeedMeter();
        const t = run(m, 5000, 1100, 1);
        m.update(false, 6200, t);
        expect(m.speed).toBe(0);
        run(m, 60000, 1100, 1, t);
        expect(m.speed).toBeCloseTo(1, 9);
    });

    it("starts over when simulated time goes back", () => {
        const m = new SpeedMeter();
        run(m, 5000, 1500, 1);
        m.update(true, 6516, 0);
        expect(m.speed).toBe(0);
        run(m, 6532, 1100, .5);
        expect(m.speed).toBeCloseTo(.5, 1);
    });

    it("shows only the new speed soon after the settings change", () => {
        const m = new SpeedMeter();
        let t = 0, w = 5000;
        const go = (dur: number, speed: number, settings: string) => {
            for (const end = w + dur; w < end; w += 16) {
                t += 16 * speed / 1000;
                m.update(true, w, t, settings);
            }
        };
        go(3000, 1, "a");
        expect(m.speed).toBeCloseTo(1, 9);
        go(450, 3, "b");
        expect(m.speed).toBeCloseTo(3, 9);
    });

    it("keeps updating while the settings are changing", () => {
        const m = new SpeedMeter();
        let t = 0;
        for (let i = 0; i < 100; i++) {
            const speed = 1 + i / 100;
            t += 16 * speed / 1000;
            m.update(true, 5000 + i * 16, t, "" + i);
        }
        expect(m.speed).toBeGreaterThan(1.7);
    });
});
