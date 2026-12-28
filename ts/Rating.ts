// This file is part of CircuitJS1, licensed under the GNU General Public License,
// version 2 or later (see COPYING.txt).

import type { CircuitElm } from "./CircuitElm";

// A rating describes a measurement, not an electrical model parameter. Each
// element class supplies a shared table. A missing field uses an existing limit.
export interface Rating<T extends CircuitElm = any> {
    key: string;
    label: string;
    field?: string;
    legacyKey?: string;
    unit: "V" | "A" | "W" | "K";
    initial: number | ((elm: T) => number);
    read: (elm: T) => number;
    hint: string;
    aggregation?: "rms" | "mean";
    stopsSimulation?: boolean; // an existing hard stop takes precedence
}

export interface Overload {
    rating: Rating;
    value: number;
    limit: number;
}

export const noRatings: readonly Rating[] = [];
export const nearLimit = .9;
export const windowSeconds = .1;

export function defaultLimit(elm: CircuitElm, rating: Rating): number {
    return typeof rating.initial === "number" ? rating.initial : rating.initial(elm);
}

// One sample per accepted time step, never a Newton iteration or wall-clock
// timer. Keep peaks between paints so a brief overload is visible even on AC.
export class RatingSample implements Overload {
    value = 0;
    private peak = 0;
    private elapsed = 0;
    private sum = 0;
    overTime = 0;
    private painted = true;

    constructor(readonly elm: CircuitElm, readonly rating: Rating, readonly limit: number) {}

    sample(dt: number, failures: boolean): boolean {
        const r = this.rating;
        let v = r.read(this.elm);
        if (!Number.isFinite(v)) return false;
        if (r.aggregation) {
            this.elapsed += dt;
            this.sum += (r.aggregation === "rms" ? v * v : v) * dt;
            if (this.elapsed < windowSeconds - 1e-12) return false;
            v = r.aggregation === "rms" ? Math.sqrt(this.sum / this.elapsed) : Math.abs(this.sum / this.elapsed);
            dt = this.elapsed;
            this.elapsed = this.sum = 0;
        }
        this.value = v;
        if (this.painted || v > this.peak) this.peak = v;
        this.painted = false;
        if (!failures) return false;
        this.overTime = v > this.limit ? this.overTime + dt : 0;
        return this.overTime >= windowSeconds - 1e-12 && this.elm.canFailOpen(r);
    }

    display(): number {
        this.painted = true;
        return this.peak;
    }
}

export class RatingMonitor {
    private samples: RatingSample[] = [];
    readonly byPart = new Map<CircuitElm, RatingSample[]>();

    configure(parts: readonly CircuitElm[], enabled: boolean): void {
        this.samples = [];
        this.byPart.clear();
        if (!enabled) return;
        for (const elm of parts) {
            for (const rating of elm.getRatings()) {
                const limit = elm.ratingLimit(rating);
                if (!(limit > 0) || !Number.isFinite(limit)) continue;
                const sample = new RatingSample(elm, rating, limit);
                if (!this.byPart.has(elm)) this.byPart.set(elm, []);
                this.byPart.get(elm)!.push(sample);
                this.samples.push(sample);
            }
        }
    }

    // Latch the original reading. Re-stamp once, even if several parts
    // fail together. No failed state is written to the user's circuit.
    step(dt: number, failures: boolean): boolean {
        let changed = false;
        for (const s of this.samples) {
            if (s.elm.failure || !s.sample(dt, failures)) continue;
            s.elm.failure = { rating: s.rating, value: s.value, limit: s.limit };
            changed = true;
        }
        return changed;
    }
}
