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

// The switch in the v2 models of the SCR and triac: a resistance that varies smoothly with a
// control state x.  x follows a drive the element gives us (gate current/trigger current +
// main current/holding current) with a short time constant, from 0 to xMax.  So once it's on, the main current
// can keep it on, and if neither on nor off is consistent it settles part way on.

import { SimulationManager } from "./SimulationManager";

export class ThyristorSwitch {
    static readonly onResistance = .0105;
    static readonly offResistance = 10e5;
    // the range of x where the resistance goes from one to the other
    static readonly xOff = .95;
    static readonly xOn = 1.1;
    static readonly xMax = 2;
    static readonly timeConstant = 1e-6;

    sim: SimulationManager;
    // x at the end of the last time step, and the value being tried
    state: number;
    trialState: number;
    resistance: number;
    // range the solution is known to be in, and whether to bisect it
    lowState: number = 0;
    highState: number = ThyristorSwitch.xMax;
    bisecting: boolean = false;
    lastDirection: number = 0;
    // subiterations since we changed trialState
    trialCount: number = 0;
    lastWant: number = 0;

    constructor(sim: SimulationManager, state: number) {
        this.sim = sim;
        this.setState(state);
    }

    setState(x: number): void {
        this.state = this.trialState = x;
        this.resistance = ThyristorSwitch.resistanceFor(x);
    }

    isOn(): boolean { return this.state > 1; }

    // smooth on a log scale
    static resistanceFor(x: number): number {
        const { xOff, xOn, onResistance, offResistance } = ThyristorSwitch;
        const u = Math.min(Math.max((x - xOff) / (xOn - xOff), 0), 1);
        return offResistance * Math.pow(onResistance / offResistance, u * u * (3 - 2 * u));
    }

    startIteration(): void {
        this.setState(this.state);
        this.lowState = 0;
        this.highState = ThyristorSwitch.xMax;
        this.bisecting = false;
        this.lastDirection = this.trialCount = 0;
    }

    stepFinished(): void { this.state = this.trialState; }

    // Solve for x at the end of this time step (backward Euler), by holding the resistance
    // still until the rest of the circuit settles, and then correcting x.  Solving for x in
    // the matrix, along with the voltages, often fails to converge when the switch turns on.
    // drive is for the last solution, and settled is false if the element's diodes were still
    // being limited in it.  Sets resistance, which the caller stamps.
    doStep(drive: number, settled: boolean): void {
        const k = this.sim.timeStep / ThyristorSwitch.timeConstant;
        // (limit x and not drive, so that a large, short pulse has the right effect)
        const want = Math.min(Math.max((this.state + k * drive) / (1 + k), 0), ThyristorSwitch.xMax);
        const error = want - this.trialState;

        // when we're far off, we only need to know which way to go
        const ready = ++this.trialCount >= 2 && settled &&
            Math.abs(want - this.lastWant) < Math.max(1e-4, .1 * Math.abs(error));
        this.lastWant = want;
        if (!ready)
            this.sim.converged = false;
        else if (Math.abs(error) > 1e-4 && this.highState - this.lowState > 1e-9) {
            this.trialState = this.nextTrialState(want);
            this.resistance = ThyristorSwitch.resistanceFor(this.trialState);
            this.trialCount = 0;
            this.sim.converged = false;
        }
    }

    nextTrialState(want: number): number {
        const x = this.trialState;
        const { xOff, xOn } = ThyristorSwitch;
        const direction = Math.sign(want - x);
        if (direction > 0)
            this.lowState = x;
        else
            this.highState = x;

        // Going straight to want can't skip over a solution while more x gives more drive.
        // If we pass one, there's one in between, so we can bisect.
        if (this.lastDirection !== 0 && direction !== this.lastDirection)
            this.bisecting = true;
        this.lastDirection = direction;

        // outside of xOff-xOn the resistance doesn't change, so want is right if it's out there too
        const exact = (x > xOn && want >= xOn) || (x < xOff && want <= xOff);
        if ((exact || !this.bisecting) && want > this.lowState && want < this.highState)
            return want;

        // go a little past xOff-xOn so we can get out of it
        const lo = Math.max(this.lowState, xOff - .001);
        const hi = Math.min(this.highState, xOn + .001);
        return (lo < hi) ? (lo + hi) / 2 : (this.lowState + this.highState) / 2;
    }
}
