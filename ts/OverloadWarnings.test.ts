import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AudioOutputElm } from "./AudioOutputElm";
import { CircuitNode } from "./CircuitNode";
import { LEDElm } from "./LEDElm";
import { RatingMonitor, RatingSample } from "./Rating";
import { ResistorElm } from "./ResistorElm";
import { RailElm } from "./RailElm";
import { makeHeadlessApp } from "./scripts/headlessApp";
import { runSimulator, startSimulator } from "./scripts/simHarness";

beforeEach(() => { makeHeadlessApp(); });
afterEach(() => { vi.useRealTimers(); });

it("keeps warning thresholds independent of brightness and remembers peaks between paints", () => {
    const led = new LEDElm(0, 0);
    led.maxBrightnessCurrent = .005;
    const monitor = new RatingMonitor();
    monitor.configure([led], true);
    const sample = monitor.byPart.get(led)![0];
    expect(sample.limit).toBe(.02);
    led.current = .03;
    monitor.step(.2, false);
    led.current = .001;
    monitor.step(.001, false);
    expect(sample.display()).toBe(.03);
    monitor.step(.001, false);
    expect(sample.display()).toBe(.001);
    expect(led.failure).toBeUndefined();
    led.setRatingLimit(sample.rating, 0);
    monitor.configure([led], true);
    expect(monitor.byPart.get(led)!.map(s => s.rating.key)).toEqual(["wr"]);
    monitor.configure([led], false);
    expect(monitor.byPart.size).toBe(0);
});

it("requires a continuous overload and latches the cause until reset", () => {
    const r = new ResistorElm(0, 0);
    r.resistance = 100;
    r.setNode(0, new CircuitNode());
    const monitor = new RatingMonitor();
    monitor.configure([r], true);
    function sample(v: number, seconds: number) {
        r.nodes[0].v = v;
        r.calculateCurrent();
        return monitor.step(seconds, true);
    }
    expect(sample(6, .08)).toBe(false);
    expect(sample(5, .2)).toBe(false);
    expect(sample(-6, .06)).toBe(false);
    expect(sample(-6, .04)).toBe(true);
    expect(sample(0, 1)).toBe(false);
    expect(r.failure).toMatchObject({ value: .36, limit: .25 });
});

it("weights RMS by simulated time", () => {
    const elm = new LEDElm(0, 0);
    const s = new RatingSample(elm, { ...elm.getRatings()[0], aggregation: "rms" }, .02);
    elm.current = .04;
    s.sample(.025, false);
    elm.current = 0;
    s.sample(.075, false);
    expect(s.display()).toBeCloseTo(.02);
});

it("distinguishes mean speaker power from DC and leaves an ordinary audio probe unloaded", () => {
    const out = new AudioOutputElm(0, 0);
    out.setNode(0, new CircuitNode());
    out.nodes[0].v = 4;
    out.calculateCurrent();
    expect(out.current).toBe(0);
    expect(out.getRatings()).toHaveLength(0);
    out.speakerResistance = 8;
    const monitor = new RatingMonitor();
    monitor.configure([out], true);
    for (const v of [-4, 4]) {
        out.nodes[0].v = v;
        out.calculateCurrent();
        monitor.step(.05, false);
    }
    expect(monitor.byPart.get(out)!.map(s => s.display())).toEqual([2, 0]);
    monitor.step(.1, false);
    expect(monitor.byPart.get(out)!.map(s => s.display())).toEqual([2, 4]);
});

it("removes the speaker load electrically after a simulated failure", () => {
    vi.useFakeTimers();
    const app = makeHeadlessApp();
    const on = { getState: () => true };
    app.menus = Object.assign(Object.create(app.menus), {
        overloadWarningsCheckItem: on, componentFailuresCheckItem: on,
    });
    const out = new AudioOutputElm(0, 0);
    out.speakerResistance = 8;
    const rail = new RailElm(0, 0);
    rail.maxVoltage = 5;
    for (const e of [out, rail]) {
        e.x = 128; e.x2 = e === rail ? 32 : 256; e.y = e.y2 = 96;
        e.setPoints();
        app.elmList.push(e);
    }
    startSimulator(app, .0001);
    const [before, after] = runSimulator(app, .2, 2, () => [out.current]);
    expect(before[1]).toBeCloseTo(.625);
    expect(after[1]).toBeLessThan(1e-7);
    expect(out.failure?.rating.key).toBe("wp");
});
