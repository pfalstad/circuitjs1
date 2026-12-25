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

#include <optional>

#include "../core/CircuitNode.h"
#include "../core/SimulationManager.h"

// Junction capacitance in the v2 models of the SCR and triac, from the anode (or MT2) to the
// gate junction.  If the anode voltage changes quickly, the current through it can trigger
// them (dV/dt triggering).  Does nothing if capacitance is 0, the default.
class JunctionCapacitor {
public:
    SimulationManager *sim;
    // 0 by default, like the junctions in our diodes and transistors.  100pF or so is realistic
    // for an SCR with a 10mA trigger current (it triggers at about 100V/us)
    double capacitance = 0;
    // voltage at the end of the last time step.  We keep track of this even if there's no
    // capacitance, so setting it doesn't cause a jump.  Empty if we haven't had a time step yet; then we
    // start with whatever voltage there is, so that starting a circuit doesn't trigger it
    std::optional<double> voltage;
    double current = 0;

    explicit JunctionCapacitor(SimulationManager *s) : sim(s) {}

    void reset() { voltage.reset(); current = 0; }

    // backward Euler
    void stamp(const NodeRef &n0, const NodeRef &n1) {
        if (capacitance > 0)
            sim->stampConductance(n0, n1, capacitance / sim->timeStep);
    }

    void doStep(const NodeRef &n0, const NodeRef &n1) {
        if (capacitance > 0)
            sim->stampCurrentSource(n0, n1, -voltage.value_or(n0->v - n1->v) * capacitance / sim->timeStep);
    }

    void calculateCurrent(double voltdiff) {
        current = (voltdiff - voltage.value_or(voltdiff)) * capacitance / sim->timeStep;
    }

    void stepFinished(double voltdiff) { voltage = voltdiff; }
};
