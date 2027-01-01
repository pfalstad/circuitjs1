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

import { CircuitNode } from "./CircuitNode";
import type { Rating } from "./Rating";
import { CircuitElm } from "./CircuitElm";
import { Graphics } from "./Graphics";
import { Color } from "./Color";
import { Point } from "./Point";
import { StringTokenizer } from "./StringTokenizer";
import { CircuitXMLSerializer } from "./CircuitXMLSerializer";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { EditInfo } from "./EditInfo";
import { Choice } from "./Choice";
import { Locale } from "./Locale";
import { LiveAudio } from "./LiveAudio";
import { parseIntStrict, parseFloatStrict } from "./NumberParse";

const speakerRatings: readonly Rating<AudioOutputElm>[] = [
    { key: "wp", label: "Speaker mean power", field: "Speaker Power Warning (W)", unit: "W",
      initial: .5, aggregation: "mean", read: e => e.getPower(),
      hint: "Reduce the drive level or use a higher power speaker." },
    { key: "wd", label: "Speaker DC offset", field: "Speaker DC Warning (V)", unit: "V",
      initial: .1, aggregation: "mean", read: e => e.getVoltageDiff(),
      hint: "Check the output bias or add a series coupling capacitor." },
];

export class AudioOutputElm extends CircuitElm {
    // play live, as the simulation runs, if it's fast enough.  Otherwise, play what was recorded
    static readonly FLAG_LIVE = 1;
    static readonly LIVE_CHECK_TIME = 3;    // seconds

    // The usual audio probe draws no current. A nonzero resistance explicitly
    // connects a simple voice-coil load between the output and ground.
    speakerResistance = 0;
    getRatings(): readonly Rating[] { return this.speakerResistance > 0 ? speakerRatings : super.getRatings(); }
    canFailOpen(rating: Rating): boolean { return rating.key === "wp"; }
    hasGroundConnection(n: number): boolean { return this.speakerResistance > 0; }
    private load(): number { return this.failure ? CircuitElm.openResistance : this.speakerResistance; }
    stamp(): void {
        if (this.speakerResistance > 0)
            CircuitElm.sim.stampResistor(this.nodes[0], CircuitNode.ground, this.load());
    }
    calculateCurrent(): void {
        this.current = this.speakerResistance > 0 ? this.getVoltageDiff() / this.load() : 0;
    }
    getCurrentIntoNode(n: number): number { return -this.current; }

    dataCount: number = 0;
    dataPtr: number = 0;
    data: number[] = [];
    dataFull: boolean = false;
    button: HTMLButtonElement | null = null;
    controls: HTMLElement | null = null;    // the button and volume slider, in the sidebar
    volumeSlider: HTMLInputElement | null = null;
    volume: number = .5;                // slider position, 0 to 1
    playing: HTMLAudioElement | null = null;    // last recording played
    live: LiveAudio | null = null;      // while playing live
    canGoLive: boolean = false;         // in live mode, and running fast enough
    // for noticing that the simulation is too slow for live audio: when to check (0 to start
    // timing), the simulated seconds since it started, and when the last sample was
    liveCheckAt: number = 0;
    liveTime: number = 0;
    liveLast: number = 0;
    samplingRate: number = 0;
    labelNum: number = 0;
    duration: number = 0;
    sampleStep: number = 0;
    dataStart: number = 0;
    static lastSamplingRate: number = 8000;
    static okToChangeTimeStep: boolean = false;

    constructor(xx: number, yy: number);
    constructor(xa: number, ya: number, xb: number, yb: number, f: number, st: StringTokenizer);
    constructor(xxOrXa: number, yyOrYa: number, xb?: number, yb?: number, f?: number, st?: StringTokenizer) {
        if (xb === undefined) {
            super(xxOrXa, yyOrYa);
            this.duration = 1;
            this.samplingRate = AudioOutputElm.lastSamplingRate;
            this.labelNum = this.getNextLabelNum();
            this.setDataCount();
            this.createButton();
        } else {
            super(xxOrXa, yyOrYa, xb, yb!, f!);
            this.duration = parseFloatStrict(st!.nextToken());
            this.samplingRate = parseIntStrict(st!.nextToken());
            this.labelNum = parseIntStrict(st!.nextToken());
            this.setDataCount();
            this.createButton();
        }
    }

    dumpXml(doc: Document, elem: Element): void {
        super.dumpXml(doc, elem);
        CircuitXMLSerializer.dumpAttr(elem, "du", this.duration);
        CircuitXMLSerializer.dumpAttr(elem, "sa", this.samplingRate);
        CircuitXMLSerializer.dumpAttr(elem, "la", this.labelNum);
        if (this.speakerResistance > 0)
            CircuitXMLSerializer.dumpAttr(elem, "speaker", this.speakerResistance);
        CircuitXMLSerializer.dumpAttr(elem, "vo", this.volume);
    }

    undumpXml(xml: CircuitXMLDeserializer): void {
        const load = xml.parseDoubleAttr("speaker", 0);
        this.speakerResistance = Number.isFinite(load) && load > 0 ? load : 0;
        super.undumpXml(xml);
        this.duration = xml.parseDoubleAttr("du", this.duration);
        this.samplingRate = xml.parseIntAttr("sa", this.samplingRate);
        this.labelNum = xml.parseIntAttr("la", this.labelNum);
        this.volume = Math.max(0, Math.min(1, xml.parseDoubleAttr("vo", this.volume)));
        if (this.volumeSlider)
            this.volumeSlider.value = String(this.volume);
        this.setDataCount();
        this.setButtonLabel();
    }

    draggingDone(): void {
        this.setTimeStep();
    }

    // get next unused labelNum value
    getNextLabelNum(): number {
        let num = 1;
        if (CircuitElm.sim.elmList == null)
            return 0;
        for (const ce of CircuitElm.sim.elmList) {
            if (!(ce instanceof AudioOutputElm))
                continue;
            const ln = (ce as AudioOutputElm).labelNum;
            if (ln >= num)
                num = ln + 1;
        }
        return num;
    }

    getDumpType(): number { return 211; }
    getXmlDumpType(): string { return "aout"; }
    isAudioOutputElm(): boolean { return true; }
    getPostCount(): number { return 1; }

    reset(): void {
        this.dataPtr = 0;
        this.dataFull = false;
        this.dataStart = 0;
        this.partialSum = this.partialTime = 0;
    }
    setPoints(): void {
        super.setPoints();
        this.lead1 = new Point();
    }
    draw(g: Graphics): void {
        g.save();
        const selected = (this.needsHighlight());
        const fontSize = 14;
        const s = this.labelNum > 1 ? "Audio " + this.labelNum : "Audio Out";
        g.context.font = (selected ? "bold " : "") + fontSize + "px SansSerif";
        const textWidth = Math.floor(g.context.measureText(s).width);
        g.setColor(Color.darkGray);
        const pct = this.dataFull ? textWidth : Math.floor(textWidth * this.dataPtr / this.dataCount);
        g.fillRect(this.x2 - Math.floor(textWidth / 2), this.y2 - 10, pct, 20);
        g.setColor(selected ? CircuitElm.selectColor : CircuitElm.whiteColor);
        this.interpPoint(this.point1, this.point2, this.lead1, 1 - (textWidth / 2. + 8) / this.dn);
        this.setBbox(this.point1, this.lead1, 0);
        this.drawCenteredText(g, s, this.x2, this.y2, true);
        this.setVoltageColor(g, this.nodes[0].v);
        if (selected)
            g.setColor(CircuitElm.selectColor);
        CircuitElm.drawThickLine(g, this.point1, this.lead1!);
        this.drawPosts(g);
        g.restore();
    }
    getVoltageDiff(): number { return this.nodes[0].v; }
    getInfo(arr: string[]): void {
        arr[0] = "audio output";
        arr[1] = "V = " + CircuitElm.getVoltageText(this.nodes[0].v);
        const ct = this.dataFull ? this.dataCount : this.dataPtr;
        const dur = this.sampleStep * ct;
        arr[2] = "start = " + CircuitElm.getUnitText(this.dataFull ? CircuitElm.sim.t - this.duration : this.dataStart, "s");
        arr[3] = "dur = " + CircuitElm.getUnitText(dur, "s");
        arr[4] = "samples = " + ct + (this.dataFull ? "" : "/" + this.dataCount);
        if (this.speakerResistance > 0)
            arr[5] = "P = " + CircuitElm.getUnitText(this.getPower(), "W");
    }

    // the sample being recorded: voltage * time so far, and the time it covers
    partialSum: number = 0;
    partialTime: number = 0;

    /** Records the input being at `v` for the next `dt` seconds. Each sample is the exact average
     * over its period, so how long the time step is, and whether the sampling rate is a multiple
     * of it, don't matter. */
    addLevel(v: number, dt: number): void {
        while (dt > 0) {
            const need = this.sampleStep - this.partialTime;
            if (dt < need) {
                this.partialSum += v * dt;
                this.partialTime += dt;
                return;
            }
            const sample = (this.partialSum + v * need) / this.sampleStep;
            this.data[this.dataPtr++] = sample;
            if (this.live)
                this.playLive(sample);
            this.partialSum = this.partialTime = 0;
            dt -= need;
            if (this.dataPtr >= this.dataCount) {
                this.dataPtr = 0;
                this.dataFull = true;
            }
        }
    }

    stepFinished(): void { this.addLevel(this.failure ? 0 : this.nodes[0].v, CircuitElm.sim.timeStep); }

    setDataCount(): void {
        this.dataCount = Math.floor(this.samplingRate * this.duration);
        this.data = new Array(this.dataCount).fill(0);
        this.dataStart = CircuitElm.sim.t;
        this.dataPtr = 0;
        this.dataFull = false;
        this.sampleStep = 1. / this.samplingRate;
        this.partialSum = this.partialTime = 0;
    }

    readonly samplingRateChoices = [8000, 11025, 16000, 22050, 44100, 48000];

    showPropertiesOnCreate(): boolean { return false; }
    getEditInfo(n: number): EditInfo | null {
        if (n === 0) {
            return new EditInfo("Duration (s)", this.duration, 0, 5).setPositive();
        }
        if (n === 1) {
            const ei = new EditInfo("Sampling Rate", 0, -1, -1);
            ei.choice = new Choice();
            for (let i = 0; i !== this.samplingRateChoices.length; i++) {
                ei.choice.add(this.samplingRateChoices[i] + "");
                if (this.samplingRateChoices[i] === this.samplingRate)
                    ei.choice.select(i);
            }
            return ei;
        }
        if (n === 2)
            return EditInfo.createCheckbox("Live", this.isLiveMode());
        if (n === 3)
            return new EditInfo("Speaker Load (ohms, 0 = probe)", this.speakerResistance).setNonNegative().disallowSliders();
        if (n === 4) {
            const ei = new EditInfo("", 0, -1, -1);
            const url = AudioOutputElm.getLastBlob();
            if (url === null)
                return null;
            const now = new Date();
            const pad = (x: number) => x.toString().padStart(2, "0");
            const fname = "audio-" + now.getFullYear() +
                pad(now.getMonth() + 1) + pad(now.getDate()) + "-" +
                pad(now.getHours()) + pad(now.getMinutes()) + ".circuitjs.wav";
            const a = document.createElement("a");
            a.textContent = Locale.LS("Download last played audio");
            a.href = url;
            a.setAttribute("download", fname);
            ei.widget = a;
            return ei;
        }

        return null;
    }
    setEditValue(n: number, ei: EditInfo): void {
        if (n === 3 && ei.value !== this.speakerResistance) {
            if (!Number.isFinite(ei.value) || ei.value < 0) {
                ei.setError("Invalid value");
                return;
            }
            this.speakerResistance = ei.value;
            ei.newDialog = true;
        }
        if (n === 0 && ei.value > 0) {
            this.duration = ei.value;
            this.setDataCount();
        }
        if (n === 1) {
            const nsr = this.samplingRateChoices[ei.choice!.getSelectedIndex()];
            if (nsr !== this.samplingRate) {
                this.samplingRate = nsr;
                AudioOutputElm.lastSamplingRate = nsr;
                this.setDataCount();
                this.setTimeStep();
                if (this.live) {
                    this.stopLive();
                    this.startLive();
                }
            }
        }
        if (n === 2) {
            this.flags = ei.changeFlag(this.flags, AudioOutputElm.FLAG_LIVE);
            if (!this.isLiveMode())
                this.stopLive();
            this.setButtonLabel();
        }
    }

    // time steps per sample.  Accuracy depends on the time step, not on how many there are per sample,
    // so higher sampling rates need fewer.  (moog-envelope's spectrum is off by about 4% with 64000
    // steps per second, and 10% with half that)
    getStepsPerSample(): number {
        return [2, 4].find(n => n * this.samplingRate >= 64000) ?? 8;
    }

    setTimeStep(): void {
        const target = this.sampleStep / this.getStepsPerSample();
        if (CircuitElm.sim.maxTimeStep !== target) {
            if (AudioOutputElm.okToChangeTimeStep || window.confirm(Locale.LS("Adjust timestep for best audio quality and performance?"))) {
                CircuitElm.sim.maxTimeStep = target;
                AudioOutputElm.okToChangeTimeStep = true;
            }
        }
    }

    createButton(): void {
        const row = document.createElement("div");
        row.className = "audioControls";

        const btn = document.createElement("button");
        btn.className = "topButton";
        btn.addEventListener("click", () => {
            if (this.live)
                this.stopLive();
            else if (this.canGoLive)
                this.startLive();
            else
                this.play();
        });
        row.appendChild(btn);

        const vol = document.createElement("input");
        vol.type = "range";
        vol.min = "0";
        vol.max = "1";
        vol.step = "0.01";
        vol.value = String(this.volume);
        vol.title = Locale.LS("Volume");
        vol.setAttribute("aria-label", vol.title);
        vol.addEventListener("input", () => {
            this.volume = Number(vol.value);
            this.live?.setVolume(this.getGain());
            if (this.playing)
                this.playing.volume = this.getGain();
        });
        row.appendChild(vol);

        CircuitElm.app.addWidgetToVerticalPanel(row);
        this.controls = row;
        this.button = btn;
        this.volumeSlider = vol;
        this.setButtonLabel();
    }

    // loudness is roughly logarithmic, so squaring makes the slider feel more even
    getGain(): number { return this.volume * this.volume; }

    isLiveMode(): boolean { return (this.flags & AudioOutputElm.FLAG_LIVE) !== 0; }

    /** Whether it's playing live now. While it is, the simulation runs no faster than real time (see SimulationManager.getStepRate()). */
    isLive(): boolean { return this.live !== null; }

    /** Called every frame with the speed the speed bar is asking for, and the actual speed (or 0 if
     * stopped), in simulated seconds per second. */
    updateLive(speedWanted: number, speed: number): void {
        if (this.live && speedWanted < 1)
            this.stopLive();
        const can = this.isLiveMode() && speedWanted >= 1 && speed >= .97;
        if (can !== this.canGoLive) {
            this.canGoLive = can;
            this.setButtonLabel();
        }
    }

    startLive(): void {
        this.playing?.pause();
        this.liveCheckAt = 0;
        this.live = new LiveAudio(this.samplingRate, this.getGain(), e => {
            console.log("live audio: " + e);
            this.stopLive();
            window.alert(Locale.LS("Live audio is not available in this browser."));
        });
        this.setButtonLabel();
    }

    stopLive(): void {
        this.live?.stop();
        this.live = null;
        this.setButtonLabel();
    }

    private playLive(sample: number): void {
        this.live!.push(sample);
        // compare simulated to real time every few seconds, starting over if there's a pause
        const now = performance.now();
        if (this.liveCheckAt === 0 || now - this.liveLast > 250) {
            this.liveCheckAt = now + AudioOutputElm.LIVE_CHECK_TIME * 1000;
            this.liveTime = 0;
        }
        this.liveLast = now;
        this.liveTime += this.sampleStep;
        if (now >= this.liveCheckAt) {
            this.liveCheckAt = 0;
            if (this.liveTime < AudioOutputElm.LIVE_CHECK_TIME * .95)
                this.liveTooSlow();
        }
    }

    // the CPU can't keep up, so go back to playing what was recorded
    private liveTooSlow(): void {
        this.canGoLive = false;
        this.stopLive();
        CircuitElm.app.ui.showToast(Locale.LS("The simulation can't run in real time, so live audio was turned off.  Try a larger time step."), 6000);
    }

    setButtonLabel(): void {
        if (!this.button)
            return;
        let label = this.live ? "\u25a0 " + Locale.LS("Stop Audio") :
            "\u25b6 " + Locale.LS(this.canGoLive ? "Live Audio" : "Play Audio");
        if (this.labelNum > 1)
            label += " " + this.labelNum;
        this.button.textContent = label;
    }

    delete(): void {
        if (this.controls)
            CircuitElm.app.removeWidgetFromVerticalPanel(this.controls);
        this.stopLive();
        super.delete();
    }

    static playAudio(samples: number[], sampleRate: number, volume: number): HTMLAudioElement {
        // build a WAV file from PCM int16 samples and play it
        const intSamples = new Int16Array(samples);
        const numSamples = intSamples.length;
        const buffer = new ArrayBuffer(44 + numSamples * 2);
        const view = new DataView(buffer);
        const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
        writeStr(0, "RIFF");
        view.setUint32(4, 36 + numSamples * 2, true);
        writeStr(8, "WAVE");
        writeStr(12, "fmt ");
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);  // PCM
        view.setUint16(22, 1, true);  // mono
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeStr(36, "data");
        view.setUint32(40, numSamples * 2, true);
        for (let i = 0; i < numSamples; i++)
            view.setInt16(44 + i * 2, intSamples[i], true);

        const d = document as any;
        if (d.audioBlob) {
            if (d.audioObject) d.audioObject.parentNode?.removeChild(d.audioObject);
            URL.revokeObjectURL(d.audioBlob);
        }
        const blob = new Blob([buffer], { type: "audio/wav" });
        const url = URL.createObjectURL(blob);
        d.audioBlob = url;
        const audio = document.createElement("audio");
        d.audioObject = audio;
        audio.src = url;
        audio.volume = volume;
        document.body.appendChild(audio);
        audio.play();
        return audio;
    }

    static getLastBlob(): string | null {
        return (document as any).audioBlob ?? null;
    }

    play(): void {
        let ct = this.dataPtr;
        let base = 0;
        if (this.dataFull) {
            ct = this.dataCount;
            base = this.dataPtr;
        }
        if (ct * this.sampleStep < .05) {
            window.alert(Locale.LS("Audio data is not ready yet.  Increase simulation speed to make data ready sooner."));
            return;
        }

        // rescale data to maximize
        let max = -1e8;
        let min = 1e8;
        for (let i = 0; i !== ct; i++) {
            if (this.data[i] > max) max = this.data[i];
            if (this.data[i] < min) min = this.data[i];
        }

        const adj = -(max + min) / 2;
        const mult = (.25 * 32766) / (max + adj);

        // fade in over 1/20 sec
        const fadeLen = Math.floor(this.samplingRate / 20);
        const fadeOut = ct - fadeLen;

        const fadeMult = mult / fadeLen;
        const arr: number[] = [];
        for (let i = 0; i !== ct; i++) {
            const fade = (i < fadeLen) ? i * fadeMult : (i > fadeOut) ? (ct - i) * fadeMult : mult;
            const s = Math.floor((this.data[(i + base) % this.dataCount] + adj) * fade);
            arr.push(s);
        }
        this.playing = AudioOutputElm.playAudio(arr, this.samplingRate, this.getGain());
    }
}
