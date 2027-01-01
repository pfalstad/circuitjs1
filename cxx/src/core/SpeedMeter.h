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

#include <string>
#include <vector>

// Measures how fast the simulation is running compared to real time.  The result is updated every
// INTERVAL ms, and averaged over the last WINDOW ms to keep it steady, or less if the speed
// settings changed since then, so it responds quickly while they're being adjusted.
class SpeedMeter {
public:
    static constexpr double INTERVAL = 200;  // ms
    static constexpr double WINDOW = 1000;   // ms

    // simulated seconds per real second, or 0 if not known yet
    double speed = 0;

    // true if we're not keeping up with the speed that was asked for, so this is as fast as it goes
    bool maxed = false;

    void reset() {
        speed = 0;
        maxed = false;
        samples.clear();
        changed = false;
    }

    // call once per frame with the real time in ms, the simulated time in seconds, and a string
    // that changes when the speed settings do.  target is the speed asked for
    void update(bool running, double wall, double t, const std::string &newSettings = "", double target = 0) {
        if (!running) {
            reset();
            return;
        }
        // start over if the circuit was reset or another one was loaded
        if (t < lastT)
            reset();
        lastT = t;
        if (newSettings != settings) {
            settings = newSettings;
            changed = true;
        }
        if (!samples.empty() && wall - samples.back().wall < INTERVAL)
            return;
        // after a change, ignore everything before the last sample
        if (changed && samples.size() > 1)
            samples.erase(samples.begin(), samples.end() - 1);
        while (samples.size() > 1 && wall - samples[1].wall >= WINDOW)
            samples.erase(samples.begin());
        if (!samples.empty()) {
            speed = (t - samples[0].t) * 1000 / (wall - samples[0].wall);
            // (two thresholds, so it doesn't flicker)
            maxed = speed < target * (maxed ? 0.95 : 0.9);
        }
        // the interval with the change in it is a mix of old and new speeds, so don't use it again
        if (changed)
            samples.clear();
        changed = false;
        samples.push_back({wall, t});
    }

private:
    // real time (ms) and simulated time at each update in the window, oldest first
    struct Sample {
        double wall, t;
    };
    std::vector<Sample> samples;
    double lastT = 0;
    std::string settings;
    bool changed = false;  // settings changed since the last sample
};
