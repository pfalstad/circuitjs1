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

#include "NoiseFilter.h"

#include <algorithm>
#include <cmath>

#include "../core/JsMath.h"

NoiseFilter::NoiseFilter(double s) : slope(s) {
    const double pi = 3.14159265358979323846;
    for (int i = 0; i != SECTIONS; i++) {
        double w = pi / jsmath::pow(SPACING, i);
        poles[i] = jsmath::exp(-w);
        zeros[i] = jsmath::exp(-w * jsmath::pow(SPACING, -slope / 2));
    }
    reset();

    // the gain is the root of the sum of squares of the impulse response, which has died out
    // after several time constants of the slowest pole
    int n = (int) std::ceil(-8 / jsmath::log(poles[SECTIONS - 1]));
    double sum = 0;
    for (int i = 0; i != n; i++) {
        double y = step(i == 0 ? 1 : 0);
        sum += y * y;
    }
    gain = std::sqrt(sum);
    reset();
}

void NoiseFilter::reset() { std::fill(state, state + SECTIONS, 0.0); }

double NoiseFilter::step(double x) {
    for (int i = 0; i != SECTIONS; i++) {
        double y = x + state[i];
        state[i] = poles[i] * y - zeros[i] * x;
        x = y;
    }
    return x;
}
