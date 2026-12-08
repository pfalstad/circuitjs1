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

// Measures a periodic waveform one sample at a time (used by the voltmeter, test point and ammeter).
//
// A period runs from one rising crossing of the midpoint to the next, where the midpoint is halfway
// between the max and min of the previous period.  The crossing has to clear the midpoint by a
// hysteresis band (a fraction of peak-to-peak) to count, so ripple, ringing, noise or extra local
// peaks within a cycle don't start a new period.  Max, min, RMS and average are taken over whole
// periods.  If the signal isn't periodic (DC, or it stops crossing the midpoint), the results
// describe a window of recent samples instead, and period, pulse width, duty cycle and frequency are 0.
export class WaveformMeter {
    static readonly HYSTERESIS = 0.1;   // fraction of peak-to-peak a crossing must clear
    static readonly MIN_TIMEOUT = 16;   // samples

    // results
    max = 0;
    min = 0;
    rms = 0;
    avg = 0;
    period = 0;
    pulseWidth = 0;
    dutyCycle = 0;
    frequency = 0;

    private started = false;
    // range used to set the midpoint and hysteresis band: the extremes of the last period,
    // widened by any sample outside them
    private refMax = 0;
    private refMin = 0;
    private high = false;           // past the upper hysteresis threshold (and not yet below the lower one)
    private aboveMid = false;
    private prevV = 0;
    private prevT = 0;
    private midUpTime = 0;          // when the signal last went up through the midpoint
    private midDownTime = 0;
    private periodStart = -1;       // time the current period started, or -1 if not in one
    private fallTime = -1;          // time of the falling crossing in the current period
    // stats over the current window (since the last rising crossing or rebaseline)
    private winMax = 0;
    private winMin = 0;
    private sum = 0;
    private sumSq = 0;
    private count = 0;
    private sinceCrossing = 0;      // samples since the signal last crossed the hysteresis band
    private timeout = WaveformMeter.MIN_TIMEOUT;

    reset(): void {
        this.max = this.min = this.rms = this.avg = 0;
        this.period = this.pulseWidth = this.dutyCycle = this.frequency = 0;
        this.started = false;
        this.periodStart = this.fallTime = -1;
        this.timeout = WaveformMeter.MIN_TIMEOUT;
    }

    step(v: number, t: number): void {
        if (!this.started) {
            this.started = true;
            this.refMax = this.refMin = v;
            this.prevV = v;
            this.prevT = t;
            this.high = this.aboveMid = false;
            this.periodStart = this.fallTime = -1;
            this.sinceCrossing = 0;
            this.startWindow();
        }
        if (v > this.refMax) this.refMax = v;
        if (v < this.refMin) this.refMin = v;
        const mid = (this.refMax + this.refMin) / 2;
        const h = (this.refMax - this.refMin) * WaveformMeter.HYSTERESIS;

        // note when the signal crosses the midpoint, interpolating between samples
        const above = v > mid;
        if (above !== this.aboveMid) {
            const dv = v - this.prevV;
            let tc = (dv !== 0) ? this.prevT + (t - this.prevT) * (mid - this.prevV) / dv : t;
            tc = Math.min(Math.max(tc, this.prevT), t);
            if (above)
                this.midUpTime = tc;
            else
                this.midDownTime = tc;
            this.aboveMid = above;
        }
        this.prevV = v;
        this.prevT = t;

        this.sinceCrossing++;
        if (h > 0) {
            if (this.high && v < mid - h) {
                this.high = false;
                this.fallTime = this.midDownTime;
                this.sinceCrossing = 0;
            } else if (!this.high && v > mid + h) {
                this.high = true;
                this.sinceCrossing = 0;
                this.risingCrossing(this.midUpTime);
            }
        }
        if (this.sinceCrossing > this.timeout)
            this.rebaseline(v);

        this.count++;
        this.sum += v;
        this.sumSq += v * v;
        if (v > this.winMax) this.winMax = v;
        if (v < this.winMin) this.winMin = v;

        // until we have a full period, show stats for the samples so far
        if (this.period === 0)
            this.publishWindow();
    }

    private startWindow(): void {
        this.winMax = -Infinity;
        this.winMin = Infinity;
        this.sum = this.sumSq = this.count = 0;
    }

    private publishWindow(): void {
        if (this.count === 0)
            return;
        this.max = this.winMax;
        this.min = this.winMin;
        this.rms = Math.sqrt(this.sumSq / this.count);
        this.avg = this.sum / this.count;
    }

    private risingCrossing(tc: number): void {
        if (this.periodStart >= 0 && tc > this.periodStart && this.count > 0) {
            // completed a full period
            this.period = tc - this.periodStart;
            this.frequency = 1 / this.period;
            this.pulseWidth = (this.fallTime > this.periodStart) ? this.fallTime - this.periodStart : 0;
            this.dutyCycle = this.pulseWidth / this.period;
            this.publishWindow();
            this.refMax = this.winMax;
            this.refMin = this.winMin;
            // if no crossings happen for a few periods, the signal has changed
            this.timeout = Math.max(WaveformMeter.MIN_TIMEOUT, 3 * this.count);
        }
        this.periodStart = tc;
        this.startWindow();
    }

    // the signal hasn't crossed the hysteresis band in a while: it's DC, too slow to have
    // shown a full period yet, or it changed so it no longer crosses the old band.  Reset the
    // reference range to what we've seen recently, and wait longer next time in case it's slow.
    private rebaseline(v: number): void {
        if (this.count > 0) {
            this.refMax = Math.max(this.winMax, v);
            this.refMin = Math.min(this.winMin, v);
        }
        const mid = (this.refMax + this.refMin) / 2;
        this.high = this.aboveMid = v > mid;
        this.periodStart = this.fallTime = -1;
        this.timeout = (this.period > 0) ? Math.max(WaveformMeter.MIN_TIMEOUT, this.timeout / 3) : this.timeout * 2;
        this.period = this.frequency = this.pulseWidth = this.dutyCycle = 0;
        this.sinceCrossing = 0;
        this.startWindow();
    }
}
