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

// Junction capacitance in the v2 models of the SCR and triac, from the anode (or MT2) to the
// gate junction.  If the anode voltage changes quickly, the current through it can trigger
// them (dV/dt triggering).  Does nothing if capacitance is 0, the default.

import { CircuitNode } from "./CircuitNode";
import { SimulationManager } from "./SimulationManager";

export class JunctionCapacitor {
    sim: SimulationManager;
    // 0 by default, like the junctions in our diodes and transistors.  100pF or so is realistic
    // for an SCR with a 10mA trigger current (it triggers at about 100V/us)
    capacitance: number = 0;
    // voltage at the end of the last time step.  We keep track of this even if there's no
    // capacitance, so setting it doesn't cause a jump.  null if we haven't had a time step yet; then we
    // start with whatever voltage there is, so that starting a circuit doesn't trigger it
    voltage: number | null = null;
    current: number = 0;

    constructor(sim: SimulationManager) { this.sim = sim; }

    reset(): void { this.voltage = null; this.current = 0; }

    // backward Euler
    stamp(n0: CircuitNode, n1: CircuitNode): void {
        if (this.capacitance > 0)
            this.sim.stampConductance(n0, n1, this.capacitance / this.sim.timeStep);
    }

    doStep(n0: CircuitNode, n1: CircuitNode): void {
        if (this.capacitance > 0)
            this.sim.stampCurrentSource(n0, n1, -(this.voltage ?? n0.v - n1.v) * this.capacitance / this.sim.timeStep);
    }

    calculateCurrent(voltdiff: number): void {
        this.current = (voltdiff - (this.voltage ?? voltdiff)) * this.capacitance / this.sim.timeStep;
    }

    stepFinished(voltdiff: number): void { this.voltage = voltdiff; }
}
