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

// Measures how fast the simulation is running compared to real time.  The result is updated every
// INTERVAL ms, and averaged over the last WINDOW ms to keep it steady, or less if the speed
// settings changed since then, so it responds quickly while they're being adjusted.
export class SpeedMeter {
    static readonly INTERVAL = 200;     // ms
    static readonly WINDOW = 1000;      // ms

    // simulated seconds per real second, or 0 if not known yet
    speed = 0;

    // real time (ms) and simulated time at each update in the window, oldest first
    private samples: { wall: number, t: number }[] = [];
    private lastT = 0;
    private settings = "";
    private changed = false;            // settings changed since the last sample

    reset(): void {
        this.speed = 0;
        this.samples = [];
        this.changed = false;
    }

    // call once per frame with the real time in ms, the simulated time in seconds, and a string
    // that changes when the speed settings do
    update(running: boolean, wall: number, t: number, settings = ""): void {
        if (!running) {
            this.reset();
            return;
        }
        // start over if the circuit was reset or another one was loaded
        if (t < this.lastT)
            this.reset();
        this.lastT = t;
        if (settings !== this.settings) {
            this.settings = settings;
            this.changed = true;
        }
        const n = this.samples.length;
        if (n > 0 && wall - this.samples[n - 1].wall < SpeedMeter.INTERVAL)
            return;
        // after a change, ignore everything before the last sample
        if (this.changed)
            this.samples = this.samples.slice(-1);
        while (this.samples.length > 1 && wall - this.samples[1].wall >= SpeedMeter.WINDOW)
            this.samples.shift();
        if (this.samples.length > 0)
            this.speed = (t - this.samples[0].t) * 1000 / (wall - this.samples[0].wall);
        // the interval with the change in it is a mix of old and new speeds, so don't use it again
        if (this.changed)
            this.samples = [];
        this.changed = false;
        this.samples.push({ wall, t });
    }
}
