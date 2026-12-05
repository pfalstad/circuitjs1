/*
    Copyright (C) 2026 the DuplexLab authors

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

export interface FrequencyMeasurement {
    /** cycles per unit of time (Hz when times are in seconds) */
    frequency: number;
    /** number of whole periods the frequency was measured over */
    cycles: number;
    /** standard deviation of the single periods, relative to their mean (0 = perfectly regular) */
    jitter: number;
}

/**
 * Measures the frequency of a sampled waveform from its rising crossings of the middle
 * of its range, (min + max) / 2. (Not the mean: for narrow pulses the mean sits close to
 * the low level.)
 *
 * A crossing counts only after the signal has gone below mid - hysteresis and then
 * above mid + hysteresis (hysteresis = 10 % of peak-to-peak), so noise around the middle
 * doesn't add crossings, and a step that never dips below that band (like the jump at a
 * reset) doesn't either. The crossing time is where the signal passes the middle itself,
 * interpolated linearly between samples, so the result isn't limited to whole samples.
 *
 * @param values the samples
 * @param times  the sample times, or the (constant) time between samples
 * @returns null when there are fewer than two crossings, i.e. not one whole period
 */
export function measureFrequency(values: ArrayLike<number>, times: ArrayLike<number> | number = 1): FrequencyMeasurement | null {
    const n = values.length;
    if (n < 3)
        return null;
    const timeAt = typeof times === "number" ? (i: number) => i * times : (i: number) => times[i];
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < n; i++) {
        const v = values[i];
        if (!isFinite(v))
            return null;
        if (v < min) min = v;
        if (v > max) max = v;
    }
    const pp = max - min;
    if (!(pp > 1e-12 * Math.max(Math.abs(max), Math.abs(min), 1e-300)))
        return null;
    const mid = (min + max) / 2;
    const hyst = pp * 0.1;
    const crossings: number[] = [];
    let armed = false;
    let cross = NaN;
    for (let i = 0; i < n; i++) {
        const v = values[i];
        if (i > 0 && values[i - 1] < mid && v >= mid) {
            const t0 = timeAt(i - 1);
            cross = t0 + (mid - values[i - 1]) / (v - values[i - 1]) * (timeAt(i) - t0);
        }
        if (v < mid - hyst)
            armed = true;
        else if (armed && v > mid + hyst && !isNaN(cross)) {
            crossings.push(cross);
            armed = false;
        }
    }
    const cycles = crossings.length - 1;
    if (cycles < 1)
        return null;
    const period = (crossings[cycles] - crossings[0]) / cycles;
    if (!(period > 0))
        return null;
    let sq = 0;
    for (let i = 1; i <= cycles; i++) {
        const d = crossings[i] - crossings[i - 1] - period;
        sq += d * d;
    }
    return { frequency: 1 / period, cycles, jitter: Math.sqrt(sq / cycles) / period };
}
