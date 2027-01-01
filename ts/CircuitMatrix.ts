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
import { DMatrixSparseCSC } from "./matrix/DMatrixSparseCSC";
import { minimumDegreeOrder } from "./matrix/ColumnOrdering";

// thrown when an element stamps a linear matrix in doStep()
export class FrozenMatrixError extends Error {}

export class CircuitMatrix {
    private static readonly NOT_IN_STEP = 1;
    private static readonly IN_STEP = 2;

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
    // the elements connected to those nodes that have a calculateCurrent(), each listed once
    currentElms: any[] = [];  // CircuitElm[]
    voltageSourceList: VoltageSource[] = [];

    // the entries stamped since clear(), as col*size+row; every other entry of
    // matrix and origMatrix is zero, so the sparse solver resets and converts only these
    // instead of all size*size entries
    stamped: number[] = [];
    stampedSorted: boolean = true;
    // for each entry: 0 if not stamped, NOT_IN_STEP, or IN_STEP if stamped since saveOriginal()
    private stampedFlags: Uint8Array = new Uint8Array(0);
    private stampFlag: number = CircuitMatrix.NOT_IN_STEP;

    // for the sparse solver: the row of each entry in stamped (when sorted), where each column starts
    // in it, and the matrix we convert it to.  Kept until more entries are stamped
    private entryRows: Int32Array | null = null;
    private columnStarts: Int32Array = new Int32Array(0);
    private sparse: DMatrixSparseCSC | null = null;

    // for the sparse solver: the entries stamped by doStep(), as indexes in stamped (when sorted).  The
    // rest always have the same values as in origMatrix, and in sparse once we've converted them, so
    // we don't need to copy them each time.  Kept until doStep() stamps an entry it hasn't before
    private stepEntries: Int32Array | null = null;
    private stepCols: Int32Array = new Int32Array(0);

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
        this.entryRows = this.stepEntries = null;
        this.stampFlag = CircuitMatrix.NOT_IN_STEP;
        this.useSparse = this.solverChosen = this.frozen = false;
    }

    // save the matrix and right side as stamped by stamp(), to restore for each iteration
    saveOriginal(): void {
        const n = this.size;
        for (let i = 0; i !== n; i++) {
            this.origRightSide[i] = this.rightSide[i];
            for (let j = 0; j !== n; j++)
                this.origMatrix[i][j] = this.matrix[i][j];
        }
        this.stampFlag = CircuitMatrix.IN_STEP;
    }

    // list the entries stamped by doStep()
    private indexStepEntries(): void {
        const st = this.stamped, n = this.size;
        const list: number[] = [];
        for (let k = 0; k !== st.length; k++)
            if (this.stampedFlags[st[k]] === CircuitMatrix.IN_STEP)
                list.push(k);
        this.stepEntries = Int32Array.from(list);
        this.stepCols = Int32Array.from(list, k => Math.trunc(st[k] / n));
    }

    private indexEntries(): void {
        const n = this.size;
        const st = this.stamped;
        if (!this.stampedSorted) {
            st.sort((x, y) => x - y);
            this.stampedSorted = true;
        }
        const rows = this.entryRows = new Int32Array(st.length);
        const starts = this.columnStarts = new Int32Array(n + 1);
        for (let k = 0; k !== st.length; k++) {
            const row = rows[k] = st[k] % n;
            starts[(st[k] - row) / n + 1]++;
        }
        for (let col = 0; col !== n; col++)
            starts[col + 1] += starts[col];
        this.sparse = new DMatrixSparseCSC(n, n, st.length);
        this.sparse.nz_length = st.length;
        this.sparse.nz_rows.set(rows);
        this.sparse.col_idx.set(starts);
    }

    // convert matrix for the sparse solver.  This returns the same object each time, with new values,
    // until more entries are stamped.  All the stamped entries are included, even if they're zero
    // now, so the structure stays the same and SparseLU can reuse it
    toSparse(): DMatrixSparseCSC {
        if (this.entryRows === null)
            this.indexEntries();
        const rows = this.entryRows!, starts = this.columnStarts, a = this.matrix, dst = this.sparse!;
        const values = dst.nz_values;
        const step = this.stepEntries, stepCols = this.stepCols;
        if (step !== null) {
            for (let i = 0; i !== step.length; i++) {
                const k = step[i];
                values[k] = a[rows[k]][stepCols[i]];
            }
            return dst;
        }
        for (let col = 0; col !== this.size; col++)
            for (let k = starts[col]; k !== starts[col + 1]; k++)
                values[k] = a[rows[k]][col];
        if (this.stampFlag === CircuitMatrix.IN_STEP)
            this.indexStepEntries();
        return dst;
    }

    // set matrix back to origMatrix, to start a new iteration
    restore(): void {
        const n = this.size, a = this.matrix, orig = this.origMatrix;
        if (!this.useSparse) {
            for (let i = 0; i !== n; i++)
                for (let j = 0; j !== n; j++)
                    a[i][j] = orig[i][j];
            return;
        }
        // the sparse lu_factor leaves matrix alone, so only stamped entries can differ
        const rows = this.entryRows, step = this.stepEntries, stepCols = this.stepCols;
        if (rows !== null && step !== null) {
            for (let i = 0; i !== step.length; i++) {
                const row = rows[step[i]], col = stepCols[i];
                a[row][col] = orig[row][col];
            }
            return;
        }
        for (const e of this.stamped) {
            const row = e % n, col = (e - row) / n;
            a[row][col] = orig[row][col];
        }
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
        const flag = this.stampedFlags[k];
        if (flag < this.stampFlag) {
            this.stampedFlags[k] = this.stampFlag;
            this.stepEntries = null;
            if (flag === 0) {
                this.stamped.push(k);
                this.stampedSorted = false;
                this.entryRows = null;
            }
        }
    }
}
