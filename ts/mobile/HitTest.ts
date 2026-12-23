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

import type { CirSim } from "../CirSim";
import type { CircuitElm } from "../CircuitElm";

export interface HitResult {
    elm: CircuitElm | null;
    // index of the docked scope (at the bottom of the canvas) that was hit, or -1
    scope: number;
}

export interface GridPoint { x: number; y: number; }

// "Fat finger" hit testing. Coordinates are canvas pixels (relative to the canvas'
// top left corner); the circuit is drawn with app.transform, so grid = (px - t4) / t0.
export class HitTest {
    // how far from an element a touch still counts as touching it, in screen px
    static readonly RADIUS = 22;

    constructor(private app: CirSim) {}

    toGridX(sx: number): number { return (sx - this.app.transform[4]) / this.app.transform[0]; }
    toGridY(sy: number): number { return (sy - this.app.transform[5]) / this.app.transform[3]; }
    toScreenX(gx: number): number { return gx * this.app.transform[0] + this.app.transform[4]; }
    toScreenY(gy: number): number { return gy * this.app.transform[3] + this.app.transform[5]; }

    private elmList(): CircuitElm[] {
        return this.app.ui.elmList;
    }

    find(sx: number, sy: number): HitResult {
        const app = this.app;
        if (!app.circuitArea.contains(sx, sy)) {
            const sm = app.scopeManager;
            for (let i = 0; i < sm.scopeCount; i++)
                if (sm.scopes[i].rect.contains(sx, sy))
                    return { elm: null, scope: i };
            return { elm: null, scope: -1 };
        }
        const gx = this.toGridX(sx);
        const gy = this.toGridY(sy);
        const exact = this.exactPick(gx, gy);
        if (exact != null)
            return { elm: exact, scope: -1 };

        // nothing under the finger: the nearest element within RADIUS
        const r = HitTest.RADIUS / app.transform[0];
        let best: CircuitElm | null = null;
        let bestD = r * r;
        for (const ce of this.elmList()) {
            let d = HitTest.segDistSq(gx, gy, ce.x, ce.y, ce.x2, ce.y2);
            const bb = ce.boundingBox;
            if (bb != null)
                d = Math.min(d, HitTest.rectDistSq(gx, gy, bb.x, bb.y, bb.width, bb.height));
            if (d < bestD) {
                bestD = d;
                best = ce;
            }
        }
        return { elm: best, scope: -1 };
    }

    // the same choice MouseManager.mouseSelect() makes for a point (in grid coordinates)
    exactPick(gx: number, gy: number): CircuitElm | null {
        const ix = Math.floor(gx), iy = Math.floor(gy);
        let best: CircuitElm | null = null;
        let bestDist = 100000000;
        for (const ce of this.elmList()) {
            if (ce.boundingBox != null && ce.boundingBox.contains(ix, iy)) {
                const dist = ce.getMouseDistance(ix, iy);
                if (dist >= 0 && dist < bestDist) {
                    bestDist = dist;
                    best = ce;
                }
            }
        }
        return best;
    }

    // a point on elm (grid coordinates) where a mouse press selects elm and doesn't grab
    // one of its handles, so dragging from there moves the whole element
    grabPoint(elm: CircuitElm, fingerGx: number, fingerGy: number): GridPoint {
        const cands: GridPoint[] = [{ x: Math.round(fingerGx), y: Math.round(fingerGy) },
                                    { x: Math.round((elm.x + elm.x2) / 2), y: Math.round((elm.y + elm.y2) / 2) }];
        const bb = elm.boundingBox;
        if (bb != null)
            cands.push({ x: Math.round(bb.x + bb.width / 2), y: Math.round(bb.y + bb.height / 2) });
        for (const c of cands) {
            if (this.exactPick(c.x, c.y) === elm && elm.getHandleGrabbedClose(c.x, c.y, 25, 256) < 0)
                return c;
        }
        return cands[1];
    }

    // the post nearest to a screen point within RADIUS, in grid coordinates
    nearestPost(sx: number, sy: number, radius: number = HitTest.RADIUS): GridPoint | null {
        let best: GridPoint | null = null;
        let bestD = radius * radius;
        for (const ce of this.elmList()) {
            const n = ce.getPostCount();
            for (let j = 0; j < n; j++) {
                const p = ce.getPost(j);
                if (p == null)
                    continue;
                const dx = this.toScreenX(p.x) - sx, dy = this.toScreenY(p.y) - sy;
                const d = dx * dx + dy * dy;
                if (d < bestD) {
                    bestD = d;
                    best = { x: p.x, y: p.y };
                }
            }
        }
        return best;
    }

    // index of elm's handle (post) near a screen point, or -1
    handleNear(elm: CircuitElm, sx: number, sy: number, radius: number): number {
        const n = elm.getPostCount();
        let best = -1;
        let bestD = radius * radius;
        for (let j = 0; j < n; j++) {
            const p = elm.getPost(j);
            if (p == null)
                continue;
            const dx = this.toScreenX(p.x) - sx, dy = this.toScreenY(p.y) - sy;
            const d = dx * dx + dy * dy;
            if (d < bestD) {
                bestD = d;
                best = j;
            }
        }
        return best;
    }

    static segDistSq(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
        const dx = x2 - x1, dy = y2 - y1;
        const len2 = dx * dx + dy * dy;
        let tt = len2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / len2;
        tt = Math.max(0, Math.min(1, tt));
        const qx = x1 + tt * dx - px, qy = y1 + tt * dy - py;
        return qx * qx + qy * qy;
    }

    static rectDistSq(px: number, py: number, x: number, y: number, w: number, h: number): number {
        const dx = Math.max(x - px, 0, px - (x + w));
        const dy = Math.max(y - py, 0, py - (y + h));
        return dx * dx + dy * dy;
    }
}
