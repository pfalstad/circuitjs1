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

// Shapes white noise so its power spectrum goes as f^slope: 0 is white, -1 pink, -2 brown,
// 1 blue, 2 violet.  It takes one sample per time step, so the range it covers moves with the
// time step: about 4 decades, from just below half the sample rate down.  Below that the
// spectrum is flat, so the output stays bounded, even for brown noise.
//
// It's a chain of first-order sections with poles spaced evenly in log frequency.  Putting each
// zero a fraction -slope/2 of the way to the next pole up gives a staircase with the
// right average slope, with little ripple.
export class NoiseFilter {
    static readonly SECTIONS = 9;
    static readonly SPACING = 4;
    static readonly MAX_SLOPE = 2;

    // rms output for white input with an rms of 1
    readonly gain: number;
    private poles: number[] = [];
    private zeros: number[] = [];
    private state: number[] = [];

    constructor(readonly slope: number) {
	for (let i = 0; i != NoiseFilter.SECTIONS; i++) {
	    const w = Math.PI / Math.pow(NoiseFilter.SPACING, i);
	    this.poles.push(Math.exp(-w));
	    this.zeros.push(Math.exp(-w * Math.pow(NoiseFilter.SPACING, -slope/2)));
	}
	this.reset();

	// the gain is the root of the sum of squares of the impulse response, which has died out
	// after several time constants of the slowest pole
	const n = Math.ceil(-8 / Math.log(this.poles[NoiseFilter.SECTIONS-1]!));
	let sum = 0;
	for (let i = 0; i != n; i++) {
	    const y = this.step(i == 0 ? 1 : 0);
	    sum += y*y;
	}
	this.gain = Math.sqrt(sum);
	this.reset();
    }

    reset(): void { this.state = new Array(NoiseFilter.SECTIONS).fill(0); }

    step(x: number): number {
	for (let i = 0; i != NoiseFilter.SECTIONS; i++) {
	    const y = x + this.state[i]!;
	    this.state[i] = this.poles[i]!*y - this.zeros[i]!*x;
	    x = y;
	}
	return x;
    }
}
