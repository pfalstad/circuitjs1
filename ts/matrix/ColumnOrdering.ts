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

// Find an order to eliminate the columns of an n*n matrix in, to keep the LU factors sparse.
// Uses the minimum degree algorithm: treat the matrix as a graph, and repeatedly remove the
// node with the fewest neighbors, connecting those neighbors to each other (that's the
// fill-in that eliminating it causes).  entries are the nonzero entries, as col*n+row.
// Returns q, where q[k] is the column to eliminate at step k.
export function minimumDegreeOrder(n: number, entries: number[]): Int32Array {
    const adj: Set<number>[] = Array.from({length: n}, () => new Set<number>());
    for (const e of entries) {
        const row = e % n, col = (e - row) / n;
        if (row !== col) {
            adj[row].add(col);
            adj[col].add(row);
        }
    }

    // nodes by degree.  a node is added again whenever its degree changes, so skip
    // any that have been eliminated or have a different degree now
    const buckets: number[][] = Array.from({length: n}, (): number[] => []);
    for (let i = n - 1; i >= 0; i--)
        buckets[adj[i].size].push(i);

    const q = new Int32Array(n);
    const done = new Uint8Array(n);
    let degree = 0;
    for (let k = 0; k < n; ) {
        if (buckets[degree].length === 0) {
            degree++;
            continue;
        }
        const node = buckets[degree].pop()!;
        if (done[node] || adj[node].size !== degree)
            continue;
        done[node] = 1;
        q[k++] = node;
        const neighbors = [...adj[node]];
        for (const a of neighbors) {
            const s = adj[a];
            s.delete(node);
            for (const b of neighbors)
                if (a !== b)
                    s.add(b);
        }
        for (const a of neighbors) {
            const d = adj[a].size;
            buckets[d].push(a);
            if (d < degree)
                degree = d;
        }
        adj[node].clear();
    }
    return q;
}
