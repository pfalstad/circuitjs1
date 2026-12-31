// An audio output's button plays live audio only if the simulation is running fast enough
import { describe, it, expect } from "vitest";
import { AudioOutputElm } from "./AudioOutputElm";
import { CircuitElm } from "./CircuitElm";

function make(live: boolean): any {
    (CircuitElm as any).sim = { elmList: [], t: 0 };
    (CircuitElm as any).app = { addWidgetToVerticalPanel: () => {}, ui: { showToast: () => {} } };
    // skip the constructor's button
    const e: any = Object.create(AudioOutputElm.prototype);
    Object.assign(e, { flags: live ? AudioOutputElm.FLAG_LIVE : 0, live: null, canGoLive: false, button: { textContent: "" }, labelNum: 1,
        samplingRate: 1000, duration: 1 });
    e.setDataCount();
    return e;
}

describe("audio output", () => {
    it("offers live audio only at real time or faster", () => {
        const e = make(true);
        for (const [wanted, speed, can] of [[.5, .5, false], [2, 2, true], [2, .5, false], [1, 1, true], [2, 0, false]] as const) {
            e.updateLive(wanted, speed);
            expect(e.canGoLive).toBe(can);
        }
        const plain = make(false);
        plain.updateLive(2, 2);
        expect(plain.canGoLive).toBe(false);
    });

    it("stops live audio if the speed bar is turned down, but not if the simulation is paused", () => {
        const e = make(true);
        let stopped = 0;
        e.live = { stop: () => { stopped++; } };
        e.updateLive(2, 0);
        expect(stopped).toBe(0);
        e.updateLive(.9, .9);
        expect(stopped).toBe(1);
        expect(e.isLive()).toBe(false);
    });

    it("averages the voltage over each sample, whatever the time step", () => {
        const e = make(false);
        e.addLevel(1, .0005);
        e.addLevel(3, .001);
        e.addLevel(5, .0005);
        expect(e.dataPtr).toBe(2);
        expect(e.data[0]).toBeCloseTo(2, 9);
        expect(e.data[1]).toBeCloseTo(4, 9);
    });

    it("uses enough time steps per sample", () => {
        const e = make(false);
        const rates = [8000, 11025, 16000, 22050, 44100, 48000];
        expect(rates.map((r: number) => { e.samplingRate = r; return e.getStepsPerSample(); })).toEqual([8, 8, 4, 4, 2, 2]);
    });
});
