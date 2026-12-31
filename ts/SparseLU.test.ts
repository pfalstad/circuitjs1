import { describe, it, expect } from "vitest";
import { DMatrixSparseCSC } from "./matrix/DMatrixSparseCSC";
import { SparseLU } from "./matrix/SparseLU";
import { minimumDegreeOrder } from "./matrix/ColumnOrdering";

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
    expect(lu.setA(DMatrixSparseCSC.convertEntries(a, entriesOf(a), 0), q)).toBe(true);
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
        expect(new SparseLU().setA(DMatrixSparseCSC.convertEntries(a, entriesOf(a), 0), q)).toBe(false);
    });
});
