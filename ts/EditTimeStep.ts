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

import type { CirSim } from "./CirSim";
import type { SimulationManager } from "./SimulationManager";
import type { Rectangle } from "./Rectangle";
import { EditInfo } from "./EditInfo";
import { EditOptions } from "./EditOptions";

// just the time step from Other Options, for clicking on the time step in the info box
export class EditTimeStep extends EditOptions {
    private anchor: Rectangle | null;

    constructor(a: CirSim, s: SimulationManager) {
        super(a, s);
        this.anchor = a.ui.timeStepRect;
    }

    getEditTitle(): string { return "Edit Time Step"; }

    getEditAnchor(): Rectangle | null { return this.anchor; }

    getEditInfo(n: number): EditInfo | null {
        return n === 0 ? super.getEditInfo(0) : null;
    }
}
