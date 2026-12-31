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

import { CircuitNode } from "./CircuitNode";
import { VoltageSource } from "./VoltageSource";
import { SparseLU } from "./matrix/SparseLU";
import { minimumDegreeOrder } from "./matrix/ColumnOrdering";

// thrown when an element stamps a linear matrix in doStep()
export class FrozenMatrixError extends Error {}

export class CircuitMatrix {
    matrix: number[][] = [];
    rightSide: number[] = [];
    origRightSide: number[] = [];
    origMatrix: number[][] = [];
    permute: number[] = [];
    size: number = 0;
    nodeCount: number = 0;   // number of node rows (vs rows come after)
    nonLinear: boolean = false;
    nodeVoltages: number[] = [];
    lastNodeVoltages: number[] | null = null;
    sparseLU: SparseLU | null = null;
    // which solver this matrix uses; chosen the first time it's factored after clear()
    useSparse: boolean = false;
    solverChosen: boolean = false;
    // set once a linear matrix has been factored.  It's not factored again, so changes to it
    // would be ignored
    frozen: boolean = false;
    nodeList: CircuitNode[] = [];
    voltageSourceList: VoltageSource[] = [];

    // the entries stamped since clear(), as col*size+row; every other entry of
    // matrix and origMatrix is zero, so the sparse solver resets and converts only these
    // instead of all size*size entries
    stamped: number[] = [];
    stampedSorted: boolean = true;
    private stampedFlags: Uint8Array = new Uint8Array(0);

    // order for the sparse solver to eliminate columns in, and how many entries were stamped
    // when we found it
    private columnOrder: Int32Array | null = null;
    private columnOrderEntries: number = 0;

    clear(): void {
        const sz = this.size;
        this.matrix = Array.from({length: sz}, () => new Array(sz).fill(0));
        this.origMatrix = Array.from({length: sz}, () => new Array(sz).fill(0));
        this.stampedFlags = new Uint8Array(sz * sz);
        this.stamped = [];
        this.stampedSorted = true;
        this.useSparse = this.solverChosen = this.frozen = false;
    }

    // get the order for the sparse solver to eliminate columns in.  Any order gives the right answer,
    // so keep using the same one, even after clear() (which is called whenever the time step
    // changes), unless enough entries have been added since that there may be a much better one
    getColumnOrder(): Int32Array {
        if (this.columnOrder === null || this.columnOrder.length !== this.size ||
                this.stamped.length > this.columnOrderEntries * 1.1) {
            this.columnOrder = minimumDegreeOrder(this.size, this.stamped);
            this.columnOrderEntries = this.stamped.length;
        }
        return this.columnOrder;
    }

    stamp(row: number, col: number, x: number): void {
        if (this.frozen)
            throw new FrozenMatrixError();
        this.matrix[row][col] += x;
        const k = col * this.size + row;
        if (!this.stampedFlags[k]) {
            this.stampedFlags[k] = 1;
            this.stamped.push(k);
            this.stampedSorted = false;
        }
    }
}
