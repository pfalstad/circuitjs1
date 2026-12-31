// Runs the audio worklet without a browser, with samples arriving in bursts as they do from the simulation
import { describe, it, expect } from "vitest";
import { workletSource } from "./LiveAudio";

const RATE = 16000, BLOCK = 128;

// Plays for some seconds, sending samples 1, 2, 3... at speed(t) times real time, once per frame.
// Returns the output
function play(seconds: number, speed: (t: number) => number, frame = 1 / 60, deviceRate = RATE): number[] {
    let Processor: any;
    class Base { port: any = { onmessage: null }; }
    new Function("registerProcessor", "AudioWorkletProcessor", "sampleRate", workletSource)(
        (_: string, c: any) => { Processor = c; }, Base, deviceRate);
    const p = new Processor({ processorOptions: { rate: RATE } });
    const out: number[] = [];
    let made = 0, sent = 0, nextFrame = 0;
    for (let t = 0; t < seconds; t += BLOCK / deviceRate) {
        made += speed(t) * RATE * BLOCK / deviceRate;
        if (t >= nextFrame) {
            nextFrame += frame;
            const chunk: number[] = [];
            while (sent + 1 <= made) chunk.push(++sent);
            p.port.onmessage({ data: new Float32Array(chunk) });
        }
        const block = new Float32Array(BLOCK);
        p.process([], [[block]]);
        out.push(...block);
    }
    return out;
}

// steps between output samples after the first second
const steps = (out: number[]) => out.slice(RATE).map((v, i, a) => i === 0 ? 1 : v - a[i - 1]).slice(1);

describe("live audio worklet", () => {
    it("passes samples on unchanged at real time", () => {
        for (const frame of [1 / 60, 1 / 25])
            expect(steps(play(10, () => 1, frame)).every(s => s === 1)).toBe(true);
    });

    it("goes back to passing them on unchanged after correcting for clock drift", () => {
        const s = steps(play(120, () => 1.001));
        const changed = s.filter(x => x !== 1).length / s.length;
        expect(changed).toBeGreaterThan(0);
        expect(changed).toBeLessThan(.3);
        // no gaps or jumps (within the precision of a Float32)
        expect(Math.min(...s.slice(0, 1e5))).toBeGreaterThan(.9);
        expect(s.reduce((a, b) => Math.max(a, b), 0)).toBeLessThan(1.2);
        expect(s.reduce((a, b) => Math.min(a, b), 1)).toBeGreaterThan(.8);
    });

    it("slows down with the simulation instead of breaking up", () => {
        const s = steps(play(20, () => .8)).slice(-5 * RATE);
        expect(s.reduce((a, b) => a + b, 0) / s.length).toBeCloseTo(.8, 1);
        expect(s.reduce((a, b) => Math.min(a, b), 1)).toBeGreaterThan(.6);
    });

    it("converts the rate if the audio context can't", () => {
        const s = steps(play(5, () => 1, 1 / 60, 48000)).slice(48000);
        expect(s.reduce((a, b) => a + b, 0) / s.length).toBeCloseTo(1 / 3, 2);
    });
});
