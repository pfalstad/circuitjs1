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

#pragma once

// Shapes white noise so its power spectrum goes as f^slope: 0 is white, -1 pink, -2 brown,
// 1 blue, 2 violet.  It takes one sample per time step, so the range it covers moves with the
// time step: about 4 decades, from just below half the sample rate down.  Below that the
// spectrum is flat, so the output stays bounded, even for brown noise.
//
// It's a chain of first-order sections with poles spaced evenly in log frequency.  Putting each
// zero a fraction -slope/2 of the way to the next pole up gives a staircase with the
// right average slope, with little ripple.
class NoiseFilter {
public:
    static constexpr int SECTIONS = 9;
    static constexpr int SPACING = 4;
    static constexpr int MAX_SLOPE = 2;

    const double slope;
    // rms output for white input with an rms of 1
    double gain;

    explicit NoiseFilter(double slope);
    void reset();
    double step(double x);

private:
    double poles[SECTIONS];
    double zeros[SECTIONS];
    double state[SECTIONS];
};
