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

// Where a dragged scope would go in the docked scopes, and how they're arranged after it's
// dropped.  (Kept apart from ScopeDragger, and from Scope itself, so it can be tested alone.)

export interface ScopeBox {
    position: number;       // column
    rect: { x: number, y: number, width: number, height: number };
}

export type DockTarget<T> =
    { kind: "column", index: number } |                 // new column before this one
    { kind: "stack", scope: T, below: boolean } |
    { kind: "combine", scope: T };

export class ScopeLayout {

    // the scopes in each column, top to bottom
    static columns<T extends ScopeBox>(scopes: T[]): T[][] {
        const cols: T[][] = [];
        let pos = -1;
        for (const s of scopes) {
            if (cols.length === 0 || s.position !== pos)
                cols.push([]);
            pos = s.position;
            cols[cols.length - 1].push(s);
        }
        return cols;
    }

    // sizes of the zones along a scope's edges.  What's left in the middle is for combining
    static edgeWidth(s: ScopeBox): number { return Math.min(60, s.rect.width / 4); }
    static edgeHeight(s: ScopeBox): number { return Math.min(40, s.rect.height / 4); }

    // the scope at this point, not counting gaps between columns
    static scopeAt<T extends ScopeBox>(cols: T[][], x: number, y: number): T | null {
        const col = cols.find(c => x >= c[0].rect.x && x < c[0].rect.x + c[0].rect.width);
        if (col === undefined)
            return null;
        // (rounding can leave a few pixels below the last one)
        return col.find(s => y < s.rect.y + s.rect.height) ?? col[col.length - 1];
    }

    // what dropping src at this point (somewhere in the docked scopes' area) would do, or null
    // if nothing.  src may be one of the docked scopes or not.
    static targetAt<T extends ScopeBox>(cols: T[][], src: T, x: number, y: number): DockTarget<T> | null {
        const s = ScopeLayout.scopeAt(cols, x, y);
        let target: DockTarget<T>;
        if (s === null) {
            // between columns, or to the right of them all
            target = { kind: "column", index: cols.filter(c => c[0].rect.x + c[0].rect.width <= x).length };
        } else if (s === src) {
            return null;
        } else {
            const col = cols.findIndex(c => c.includes(s));
            const ew = ScopeLayout.edgeWidth(s), eh = ScopeLayout.edgeHeight(s);
            const r = s.rect;
            if (x < r.x + ew)
                target = { kind: "column", index: col };
            else if (x >= r.x + r.width - ew)
                target = { kind: "column", index: col + 1 };
            else if (y < r.y + eh)
                target = { kind: "stack", scope: s, below: false };
            else if (y >= r.y + r.height - eh)
                target = { kind: "stack", scope: s, below: true };
            else
                return { kind: "combine", scope: s };
        }
        return ScopeLayout.same(cols, ScopeLayout.arrange(cols, src, target)) ? null : target;
    }

    // the columns after dropping src.  (When combining, src just goes away.)
    static arrange<T extends ScopeBox>(cols: T[][], src: T, target: DockTarget<T>): T[][] {
        const result = cols.map(c => c.filter(s => s !== src));
        if (target.kind === "column")
            result.splice(target.index, 0, [src]);
        else if (target.kind === "stack") {
            const col = result.find(c => c.includes(target.scope))!;
            col.splice(col.indexOf(target.scope) + (target.below ? 1 : 0), 0, src);
        }
        return result.filter(c => c.length > 0);
    }

    private static same<T>(a: T[][], b: T[][]): boolean {
        return a.length === b.length &&
            a.every((c, i) => c.length === b[i].length && c.every((s, j) => s === b[i][j]));
    }
}
