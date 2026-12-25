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

#include <algorithm>
#include <cmath>

#include "../core/JsMath.h"
#include "../core/SimulationManager.h"

// The switch in the v2 models of the SCR and triac: a resistance that varies smoothly with a
// control state x.  x follows a drive the element gives us (gate current/trigger current +
// main current/holding current) with a short time constant, from 0 to xMax.  So once it's on, the main current
// can keep it on, and if neither on nor off is consistent it settles part way on.
class ThyristorSwitch {
public:
    static constexpr double onResistance = .0105;
    static constexpr double offResistance = 10e5;
    // the range of x where the resistance goes from one to the other
    static constexpr double xOff = .95;
    static constexpr double xOn = 1.1;
    static constexpr double xMax = 2;
    static constexpr double timeConstant = 1e-6;

    SimulationManager *sim;
    // x at the end of the last time step, and the value being tried
    double state = 0;
    double trialState = 0;
    double resistance = 0;
    // range the solution is known to be in, and whether to bisect it
    double lowState = 0;
    double highState = xMax;
    bool bisecting = false;
    int lastDirection = 0;
    // subiterations since we changed trialState
    int trialCount = 0;
    double lastWant = 0;

    ThyristorSwitch(SimulationManager *s, double state) : sim(s) { setState(state); }

    void setState(double x) {
        state = trialState = x;
        resistance = resistanceFor(x);
    }

    bool isOn() const { return state > 1; }

    // smooth on a log scale
    static double resistanceFor(double x) {
        double u = std::min(std::max((x - xOff) / (xOn - xOff), 0.), 1.);
        return offResistance * jsmath::pow(onResistance / offResistance, u * u * (3 - 2 * u));
    }

    void startIteration() {
        setState(state);
        lowState = 0;
        highState = xMax;
        bisecting = false;
        lastDirection = trialCount = 0;
    }

    void stepFinished() { state = trialState; }

    // Solve for x at the end of this time step (backward Euler), by holding the resistance
    // still until the rest of the circuit settles, and then correcting x.  Solving for x in
    // the matrix, along with the voltages, often fails to converge when the switch turns on.
    // drive is for the last solution, and settled is false if the element's diodes were still
    // being limited in it.  Sets resistance, which the caller stamps.
    void doStep(double drive, bool settled) {
        double k = sim->timeStep / timeConstant;
        // (limit x and not drive, so that a large, short pulse has the right effect)
        double want = std::min(std::max((state + k * drive) / (1 + k), 0.), xMax);
        double error = want - trialState;

        // when we're far off, we only need to know which way to go
        bool ready = ++trialCount >= 2 && settled &&
            std::abs(want - lastWant) < std::max(1e-4, .1 * std::abs(error));
        lastWant = want;
        if (!ready)
            sim->converged = false;
        else if (std::abs(error) > 1e-4 && highState - lowState > 1e-9) {
            trialState = nextTrialState(want);
            resistance = resistanceFor(trialState);
            trialCount = 0;
            sim->converged = false;
        }
    }

    double nextTrialState(double want) {
        double x = trialState;
        int direction = (want > x) ? 1 : (want < x) ? -1 : 0;
        if (direction > 0)
            lowState = x;
        else
            highState = x;

        // Going straight to want can't skip over a solution while more x gives more drive.
        // If we pass one, there's one in between, so we can bisect.
        if (lastDirection != 0 && direction != lastDirection)
            bisecting = true;
        lastDirection = direction;

        // outside of xOff-xOn the resistance doesn't change, so want is right if it's out there too
        bool exact = (x > xOn && want >= xOn) || (x < xOff && want <= xOff);
        if ((exact || !bisecting) && want > lowState && want < highState)
            return want;

        // go a little past xOff-xOn so we can get out of it
        double lo = std::max(lowState, xOff - .001);
        double hi = std::min(highState, xOn + .001);
        return (lo < hi) ? (lo + hi) / 2 : (lowState + highState) / 2;
    }
};
