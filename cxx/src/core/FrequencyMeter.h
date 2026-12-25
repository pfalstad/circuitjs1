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

#pragma once

#include <algorithm>
#include <cmath>
#include <limits>
#include <optional>
#include <vector>

struct FrequencyMeasurement {
    double frequency;  // cycles per unit of time (Hz when times are in seconds)
    int cycles;        // number of whole periods the frequency was measured over
    double jitter;     // standard deviation of the single periods, relative to their mean
};

// Measures the frequency of a sampled waveform from its rising crossings of the middle of its
// range, (min + max) / 2.  (Not the mean: for narrow pulses the mean sits close to the low level.)
//
// A crossing counts only after the signal has gone below mid - hysteresis and then above
// mid + hysteresis (hysteresis = 10 % of peak-to-peak), so noise around the middle doesn't add
// crossings, and a step that never dips below that band (like the jump at a reset) doesn't
// either.  The crossing time is where the signal passes the middle itself, interpolated linearly
// between samples, so the result isn't limited to whole samples.
//
// dt is the (constant) time between samples.  Returns nothing when there are fewer than two
// crossings, i.e. not one whole period.  (FrequencyMeter.ts)
inline std::optional<FrequencyMeasurement> measureFrequency(const std::vector<double> &values, double dt = 1) {
    size_t n = values.size();
    if (n < 3)
        return std::nullopt;
    double mn = std::numeric_limits<double>::infinity(), mx = -mn;
    for (double v : values) {
        if (!std::isfinite(v))
            return std::nullopt;
        mn = std::min(mn, v);
        mx = std::max(mx, v);
    }
    double pp = mx - mn;
    if (!(pp > 1e-12 * std::max({std::abs(mx), std::abs(mn), 1e-300})))
        return std::nullopt;
    double mid = (mn + mx) / 2;
    double hyst = pp * 0.1;
    std::vector<double> crossings;
    bool armed = false;
    double cross = std::nan("");
    for (size_t i = 0; i < n; i++) {
        double v = values[i];
        if (i > 0 && values[i - 1] < mid && v >= mid) {
            double t0 = (i - 1) * dt;
            cross = t0 + (mid - values[i - 1]) / (v - values[i - 1]) * dt;
        }
        if (v < mid - hyst)
            armed = true;
        else if (armed && v > mid + hyst && !std::isnan(cross)) {
            crossings.push_back(cross);
            armed = false;
        }
    }
    int cycles = (int) crossings.size() - 1;
    if (cycles < 1)
        return std::nullopt;
    double period = (crossings[cycles] - crossings[0]) / cycles;
    if (!(period > 0))
        return std::nullopt;
    double sq = 0;
    for (int i = 1; i <= cycles; i++) {
        double d = crossings[i] - crossings[i - 1] - period;
        sq += d * d;
    }
    return FrequencyMeasurement{1 / period, cycles, std::sqrt(sq / cycles) / period};
}
