import { describe, it, expect } from "vitest";
import { DMatrixSparseCSC } from "./matrix/DMatrixSparseCSC";
import { SparseLU } from "./matrix/SparseLU";
import { minimumDegreeOrder } from "./matrix/ColumnOrdering";
import { CircuitMatrix } from "./CircuitMatrix";

// a repeatable random number generator
function rng(seed: number): () => number {
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

function zeros(n: number): number[][] {
    return Array.from({length: n}, () => new Array(n).fill(0));
}

function entriesOf(a: number[][]): number[] {
    const n = a.length, e: number[] = [];
    for (let col = 0; col < n; col++)
        for (let row = 0; row < n; row++)
            if (a[row][col] !== 0)
                e.push(col * n + row);
    return e;
}

function factor(a: number[][], q: Int32Array | null): SparseLU {
    const lu = new SparseLU();
    expect(lu.setA(DMatrixSparseCSC.convert(a, 0), q)).toBe(true);
    return lu;
}

const fill = (lu: SparseLU) => (lu as any).L.nz_length + (lu as any).U.nz_length;

// like a circuit's matrix: conductances between random nodes, then rows for voltage
// sources, which have zeros on the diagonal
function circuitMatrix(nodes: number, sources: number, seed: number): number[][] {
    const rand = rng(seed);
    const n = nodes + sources;
    const a = zeros(n);
    for (let i = 0; i < nodes; i++)
        a[i][i] = 1e-3;
    for (let k = 0; k < nodes * 2; k++) {
        const i = Math.floor(rand() * nodes), j = Math.floor(rand() * nodes), g = Math.pow(10, -6 * rand());
        if (i === j)
            continue;
        a[i][i] += g; a[j][j] += g; a[i][j] -= g; a[j][i] -= g;
    }
    for (let k = 0; k < sources; k++) {
        a[nodes + k][k * 2] = 1;
        a[k * 2][nodes + k] = 1;
    }
    return a;
}

describe("sparse solver column ordering", () => {
    it("orders every column exactly once", () => {
        for (const [nodes, sources] of [[1, 0], [2, 1], [30, 5], [200, 20]]) {
            const a = circuitMatrix(nodes, sources, 7);
            const q = minimumDegreeOrder(a.length, entriesOf(a));
            expect([...q].sort((x, y) => x - y)).toEqual(a.map((_, i) => i));
        }
        expect([...minimumDegreeOrder(3, [])].sort()).toEqual([0, 1, 2]);
        expect(minimumDegreeOrder(0, []).length).toBe(0);
    });

    it("solves for the right answer", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const a = circuitMatrix(40, 6, seed);
            const n = a.length;
            const want = Array.from({length: n}, (_, i) => Math.sin(i + seed));
            const b = a.map(row => row.reduce((s, x, j) => s + x * want[j], 0));
            // solved in place, the way lu_solve does it
            factor(a, minimumDegreeOrder(n, entriesOf(a))).solve(b, b);
            for (let i = 0; i < n; i++)
                expect(b[i]).toBeCloseTo(want[i], 8);
        }
    });

    it("avoids fill-in when the first node connects to all the others", () => {
        // in the natural order, eliminating the first node fills in the whole matrix
        const n = 50, a = zeros(n);
        for (let i = 0; i < n; i++) {
            a[i][i] = n;
            a[0][i] = a[i][0] = i === 0 ? n : 1;
        }
        expect(fill(factor(a, null))).toBe(n * (n + 1));
        expect(fill(factor(a, minimumDegreeOrder(n, entriesOf(a))))).toBe(4 * n - 2);
    });

    it("still finds singular matrices", () => {
        const a = circuitMatrix(20, 0, 3);
        for (let i = 0; i < 20; i++)
            a[i][5] = 0;
        const q = minimumDegreeOrder(20, entriesOf(a));
        expect(new SparseLU().setA(DMatrixSparseCSC.convert(a, 0), q)).toBe(false);
    });
});

describe("reusing the structure of the last factorization", () => {
    // factor a, then b (which has entries in the same places) using the same structure
    function refactor(a: number[][], b: number[][]): { lu: SparseLU, ok: boolean, full: number } {
        const e = entriesOf(a), n = a.length;
        const A = DMatrixSparseCSC.convert(a, 0);
        const q = minimumDegreeOrder(n, e);
        const lu = new SparseLU();
        let full = 0;
        const decompose = lu.decompose;
        lu.decompose = m => { full++; return decompose.call(lu, m); };
        expect(lu.setA(A, q)).toBe(true);
        e.forEach((k, i) => A.nz_values[i] = b[k % n][Math.floor(k / n)]);
        const ok = lu.setA(A, q);
        return { lu, ok, full };
    }

    function check(lu: SparseLU, b: number[][]) {
        const want = b.map((_, i) => Math.cos(i));
        const x = b.map(row => row.reduce((s, v, j) => s + v * want[j], 0));
        lu.solve(x, x);
        want.forEach((v, i) => expect(x[i]).toBeCloseTo(v, 8));
    }

    it("gets the right answer without starting over", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const a = circuitMatrix(40, 6, seed), rand = rng(seed + 100);
            // change the values a little, and make one zero
            const b = a.map(row => row.map(v => v * (0.8 + 0.4 * rand())));
            const row = b[3], col = a[3].findIndex((v, j) => v !== 0 && j !== 3);
            row[col] = 0;
            const { lu, ok, full } = refactor(a, b);
            expect(ok).toBe(true);
            expect(full).toBe(1);
            check(lu, b);
        }
    });

    it("starts over if a pivot is too small now", () => {
        const a = [[5, 1, 0], [1, 5, 1], [0, 1, 5]];
        const b = [[1e-9, 1, 0], [1, 1e-9, 1], [0, 1, 5]];
        const { lu, ok, full } = refactor(a, b);
        expect(ok).toBe(true);
        expect(full).toBe(2);
        check(lu, b);
    });

    it("notices if the matrix is singular now", () => {
        const a = [[5, 1, 0], [1, 5, 1], [0, 1, 5]];
        expect(refactor(a, [[1, 1, 0], [1, 1, 0], [0, 0, 5]]).ok).toBe(false);
        expect(refactor(a, a.map(r => r.map(() => 0))).ok).toBe(false);
    });
});

describe("CircuitMatrix.toSparse", () => {
    it("keeps tiny entries, which can be all that sets a node's voltage", () => {
        // node 1 at 5 V, and a divider with tiny conductances from there to node 2 to ground
        const m = new CircuitMatrix();
        m.size = 2;
        m.clear();
        m.stamp(0, 0, 1);
        m.stamp(1, 0, -1e-16);
        m.stamp(1, 1, 1e-16 + 3e-17);
        const lu = new SparseLU();
        expect(lu.setA(m.toSparse(), m.getColumnOrder())).toBe(true);
        const x = [5, 0];
        lu.solve(x, x);
        expect(x[1]).toBeCloseTo(5 / 1.3, 9);
    });

    it("returns a new matrix only when there are new entries", () => {
        const m = new CircuitMatrix();
        m.size = 2;
        m.clear();
        m.stamp(0, 0, 1);
        m.stamp(1, 1, 1);
        const a = m.toSparse();
        m.stamp(0, 0, 1);
        expect(m.toSparse()).toBe(a);
        expect(a.nz_values[0]).toBe(2);
        m.stamp(0, 1, 1);
        expect(m.toSparse()).not.toBe(a);
    });
});

describe("SparseLU, when only some of the values change", () => {
    // it skips the columns that can't be different, so it has to find all those that can
    it("gives exactly the same answer as calculating every column", () => {
        let seed = 5;
        const rand = () => (seed = seed * 48271 % 2147483647) / 2147483647;
        const n = 25;
        const a = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) =>
            i === j ? 10 + rand() : rand() < .12 ? rand() - .5 : 0));
        const at: [number, number][] = [];
        const A = new DMatrixSparseCSC(n, n, n * n);
        for (let j = 0; j < n; j++) {
            A.col_idx[j] = at.length;
            for (let i = 0; i < n; i++)
                if (a[i][j] !== 0) {
                    A.nz_rows[at.length] = i;
                    A.nz_values[at.length] = a[i][j];
                    at.push([i, j]);
                }
        }
        A.nz_length = A.col_idx[n] = at.length;
        const b = Array.from({ length: n }, rand);
        const some = new SparseLU(), all = new SparseLU();
        const solve = (lu: SparseLU) => { const x = new Array(n).fill(0); lu.solve(b, x); return x; };
        expect(some.setA(A) && all.setA(A)).toBe(true);
        for (let k = 0; k < 200; k++) {
            // change up to 3 entries (sometimes none)
            for (let c = Math.floor(rand() * 4); c > 0; c--)
                A.nz_values[Math.floor(rand() * at.length)] *= .9 + rand() * .2;
            expect(some.setA(A)).toBe(true);
            // make this one think everything has changed
            (all as any).lastValues.fill(NaN);
            expect(all.setA(A)).toBe(true);
            const x = solve(some);
            expect(x).toEqual(solve(all));
            const residual = [...b];
            at.forEach(([i, j], p) => { residual[i] -= A.nz_values[p] * x[j]; });
            expect(Math.max(...residual.map(Math.abs))).toBeLessThan(1e-12);
        }
    });
});
