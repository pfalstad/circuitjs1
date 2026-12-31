/*
    Copyright (C) Paul Falstad and Iain Sharp

    This file is part of CircuitJS1.

    CircuitJS1 is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 2 of the License, or
    (at your option) any later version.

    CircuitJS1 is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with CircuitJS1.  If not, see <http://www.gnu.org/licenses/>.
*/

// Plays an audio output's samples as the simulation makes them (see AudioOutputElm). The
// simulation runs in bursts, one per animation frame, so an audio worklet buffers about TARGET
// seconds of samples. It plays them at the speed they are arriving: normally real time (while
// audio is live, SimulationManager.runCircuit() runs the simulation at that speed), but if the
// simulation can't keep up, playback slows down with it, lowering the pitch, instead of breaking up.
//
// The audio context runs at the samples' own rate, so the browser converts them to the audio device's
// rate, which it does better than we would. Normally we pass the samples on unchanged. We only
// interpolate between them while changing the speed.

// (exported for testing)
export const workletSource = `
const TARGET = .12;                             // seconds of samples to keep buffered
registerProcessor("circuit-audio", class extends AudioWorkletProcessor {
    constructor(options) {
        super();
        this.rate = options.processorOptions.rate;
        this.buf = new Float32Array(this.rate * 2);     // ring buffer
        this.written = 0;                       // samples ever written
        this.pos = 0;                           // samples ever played (fractional)
        this.arrived = 0;                       // samples since the last block
        // seconds since any arrived.  (the first to arrive may have been piling up while the
        // audio device started, so they say nothing about the speed)
        this.idle = Infinity;
        this.speed = 1;                         // simulated seconds arriving per second...
        this.recent = 1;                        // ...and a quicker but less steady estimate
        this.fill = TARGET;                     // smoothed seconds buffered
        this.playing = false;
        this.correcting = false;                // changing the speed to get the buffer back to TARGET
        this.gain = 0;                          // for fading in and out
        this.last = 0;
        this.done = false;
        this.port.onmessage = e => {
            if (e.data === null) { this.done = true; return; }
            for (const s of e.data) this.buf[this.written++ % this.buf.length] = s;
            this.arrived += e.data.length;
        };
    }
    at(i) { return i < 0 ? 0 : this.buf[i % this.buf.length]; }
    process(inputs, outputs) {
        const out = outputs[0][0], dt = out.length / sampleRate;
        this.idle += dt;
        if (this.arrived) {
            if (this.idle < .25) {              // otherwise it was paused, so keep the old speed
                const now = this.arrived / this.rate / this.idle;
                this.speed += (now - this.speed) * (1 - Math.exp(-this.idle / 2));
                this.recent += (now - this.recent) * (1 - Math.exp(-this.idle / .4));
                if (Math.abs(this.recent - this.speed) > .15) this.speed = this.recent;
            }
            this.arrived = this.idle = 0;
        }

        let ahead = (this.written - this.pos) / this.rate;
        if (ahead > TARGET * 4) {               // too far behind: skip
            this.pos = this.written - Math.floor(TARGET * this.rate);
            ahead = TARGET;
        }
        if (!this.playing && ahead >= TARGET) {
            // skip any excess, rather than playing fast to work it off
            this.pos = this.written - Math.floor(TARGET * this.rate);
            this.playing = true;
            this.fill = TARGET;
        }
        this.fill += (ahead - this.fill) * dt / .2;
        // how far the buffer is from its target, -1 to 1
        const error = Math.max(-1, Math.min(1, (this.fill - TARGET) / TARGET));
        // (the simulation never runs faster than real time, though samples can arrive in a lump)
        let step = (this.speed > .97 ? 1 : this.speed) * this.rate / sampleRate;
        const exact = step === 1;               // can we play the samples unchanged?
        this.correcting = !exact || Math.abs(error) > (this.correcting ? .05 : .3);
        if (this.correcting)
            step *= 1 + error * .05;
        else if (!Number.isInteger(this.pos))
            step = 1.001;                       // until we're back on a sample
        const fade = 1 / (.005 * sampleRate);
        for (let i = 0; i < out.length; i++) {
            const k = Math.floor(this.pos);
            if (this.playing && k + 2 >= this.written) {        // ran out
                this.playing = false;
                this.speed = this.recent;
            }
            if (this.playing) {
                // cubic interpolation
                const f = this.pos - k;
                const a = this.at(k - 1), b = this.at(k), c = this.at(k + 1), d = this.at(k + 2);
                this.last = b + .5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
                this.pos += step;
                if (!this.correcting && step !== 1 && Math.floor(this.pos) !== k + 1) {
                    this.pos = Math.floor(this.pos);
                    step = 1;
                }
            }
            this.gain = this.playing && !this.done ? Math.min(1, this.gain + fade) : Math.max(0, this.gain - fade);
            out[i] = this.last * this.gain;
        }
        return !(this.done && this.gain === 0);
    }
});
`;

// an audio context for each sampling rate, with the worklet loaded
const contexts = new Map<number, { ctx: AudioContext, moduleLoaded: Promise<void> | null }>();

function getContext(rate: number) {
    let c = contexts.get(rate);
    if (!c) {
        let ctx: AudioContext;
        try {
            ctx = new AudioContext({ sampleRate: rate });
        } catch (e) {
            ctx = new AudioContext();           // rate not supported, so the worklet will convert it
        }
        contexts.set(rate, c = { ctx, moduleLoaded: null });
    }
    return c;
}

export class LiveAudio {
    private node: AudioWorkletNode | null = null;
    private volumeNode: GainNode | null = null;
    private stopped = false;
    private chunk: Float32Array<ArrayBuffer>;
    private chunkLen = 0;
    // for removing DC and setting the volume
    private lastIn = NaN;
    private lastOut = 0;
    private peak = 0;

    /** Starts playing, at `volume` (0 to 1). Must be called from a click, or the browser won't allow it.
     * `onError` is called if it can't play. */
    constructor(private rate: number, private volume: number, onError: (e: unknown) => void) {
        this.chunk = new Float32Array(Math.ceil(rate / 100));
        this.start().catch(e => { if (!this.stopped) onError(e); });
    }

    private async start(): Promise<void> {
        const c = getContext(this.rate);
        const ctx = c.ctx;
        if (!ctx.audioWorklet) throw new Error("no AudioWorklet");      // (needs https)
        if (!c.moduleLoaded) {
            const url = URL.createObjectURL(new Blob([workletSource], { type: "text/javascript" }));
            c.moduleLoaded = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
            c.moduleLoaded.catch(() => { c.moduleLoaded = null; });
        }
        await Promise.all([ctx.resume(), c.moduleLoaded]);
        if (this.stopped) return;
        this.node = new AudioWorkletNode(ctx, "circuit-audio",
            { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { rate: this.rate } });
        this.volumeNode = new GainNode(ctx, { gain: this.volume });
        this.node.connect(this.volumeNode).connect(ctx.destination);
    }

    setVolume(volume: number): void {
        this.volume = volume;
        // (gradually, to avoid clicks)
        this.volumeNode?.gain.setTargetAtTime(volume, this.volumeNode.context.currentTime, .02);
    }

    /** Plays the next sample, a voltage. */
    push(v: number): void {
        if (!this.node) return;
        // take out DC, with a 20 Hz high-pass filter
        if (Number.isNaN(this.lastIn)) this.lastIn = v;
        const x = this.lastOut = (this.lastOut + v - this.lastIn) * (1 - 2 * Math.PI * 20 / this.rate);
        this.lastIn = v;
        // scale to the recent peak level (falling over 5 seconds), but don't blow up tiny signals
        this.peak = Math.max(Math.abs(x), this.peak * (1 - 1 / (5 * this.rate)));
        this.chunk[this.chunkLen++] = .25 * x / Math.max(this.peak, .01);
        if (this.chunkLen === this.chunk.length) {
            this.node.port.postMessage(this.chunk);
            this.chunkLen = 0;
        }
    }

    stop(): void {
        this.stopped = true;
        this.node?.port.postMessage(null);      // fades out, then ends
        this.node = null;
    }
}
