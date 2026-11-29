/*
    Elements whose output is an analog voltage computed from digital inputs (DACElm, via
    digitalAnalogUpdate()), on the digital path. They have no chip of their own - nothing digital
    reads them - but a Scope can, and so can another such element (a DAC fed by another DAC's
    output on V+).

    Node voltages are only synced once per frame, so on its own a DAC's trace would be one sample
    per frame. Instead, while a scope shows a sampled (non-digital) plot, this watches the history
    of every chip driving a DAC input (the same Chip.history digital scope traces are drawn from)
    and, after each frame's run, replays the transitions inside the scope window in order,
    recomputing the DACs and sampling the scopes just before and at each one. That gives the exact
    per-tick output at a cost proportional to transitions, not ticks, so the engine still runs the
    frame in one batch.
*/

import { ChipState } from "./chip";
import type { HistoryWatcher } from "./chip";
import type { EngineChip } from "./engine";
import { findDigitalDriver, digitalOutputChipResolved } from "./DigitalGraphBuilder";
import type { DigitalGraph } from "./DigitalGraphBuilder";

export class AnalogOutputs implements HistoryWatcher {
    /** The elements, ordered so one feeding another's V+ comes first. */
    readonly elms: any[];
    /** Distinct chips driving an element's input, and which (element, bit) each one feeds. */
    private chips: EngineChip[] = [];
    private feeds: { elm: any; bit: number }[][] = [];
    private watching = false;
    /** Graph tick the history has been replayed through. */
    private processedTo = 0;

    constructor(elmList: any[], graph: DigitalGraph) {
        const elms = elmList.filter(e => typeof e?.digitalAnalogUpdate === "function");
        this.elms = orderByVref(elms);
        const index = new Map<EngineChip, number>();
        for (const e of this.elms) {
            e.digitalBits = new Int8Array(e.bits).fill(-1);
            for (let i = 0; i < e.bits; i++) {
                const driver = findDigitalDriver(e, i);
                const chip = driver ? digitalOutputChipResolved(driver.elm, driver.postIndex, graph) : null;
                if (!chip) continue;
                let k = index.get(chip);
                if (k === undefined) {
                    k = this.chips.length;
                    index.set(chip, k);
                    this.chips.push(chip);
                    this.feeds.push([]);
                }
                this.feeds[k].push({ elm: e, bit: i });
            }
        }
    }

    historyFloor(): number { return this.processedTo; }

    /** Sets every input from its chip's current value and updates the outputs. */
    syncNow(): void {
        for (let k = 0; k < this.chips.length; k++) this.setChip(k, this.chips[k].currentValue());
        this.update();
    }

    /** Starts or stops watching the input chips' history. Call before running the engine, so the
     * run's transitions are recorded. */
    watch(on: boolean, now: number): void {
        if (on === this.watching || this.chips.length === 0) return;
        this.watching = on;
        for (const c of this.chips) {
            if (on) { c.skipBackfillTo(now); c.addHistoryWatcher(this); }
            else c.removeHistoryWatcher(this);
        }
        this.processedTo = now;
    }

    /** Replays the input transitions in the last `window` ticks up to `now` (or since the last
     * replay, if later), calling sample(tick) with the outputs as they stood at each tick just
     * before a change and at the change itself. */
    replay(now: number, window: number, sample: (tick: number) => void): void {
        if (!this.watching) return;
        const lo = Math.max(this.processedTo, now - window);
        // an asleep chip's history only exists once backfilled; skip what's outside the window
        let hi = now;
        for (const c of this.chips) {
            if (c.state !== ChipState.ASLEEP) continue;
            c.skipBackfillTo(lo);
            hi = Math.min(hi, c.backfillHistory(now));
        }

        // each chip's value at `lo`, and its transitions in (lo, hi]. History entries are changes
        // of a 1-bit output, so the value just before the first one after `lo` is its opposite.
        const events: { t: number; k: number; v: number }[] = [];
        for (let k = 0; k < this.chips.length; k++) {
            const h = this.chips[k].history;
            let a = 0, b = h.length;
            while (a < b) {
                const m = (a + b) >> 1;
                if (h[m].time <= lo) a = m + 1; else b = m;
            }
            this.setChip(k, a < h.length ? 1 - h[a].value : this.chips[k].currentValue());
            for (let j = a; j < h.length && h[j].time <= hi; j++) events.push({ t: h[j].time, k, v: h[j].value });
        }
        this.update();
        events.sort((x, y) => x.t - y.t);

        const outs = this.elms.map(e => e.nodes[e.bits]);
        const before = new Float64Array(outs.length);
        for (let j = 0; j < events.length; ) {
            const t = events[j].t;
            for (let i = 0; i < outs.length; i++) before[i] = outs[i].v;
            for (; j < events.length && events[j].t === t; j++) this.setChip(events[j].k, events[j].v);
            if (!this.update()) continue;
            const after = outs.map(n => n.v);
            for (let i = 0; i < outs.length; i++) outs[i].v = before[i];
            sample(t - 1);
            for (let i = 0; i < outs.length; i++) outs[i].v = after[i];
            sample(t);
        }
        this.processedTo = hi;
    }

    private setChip(k: number, v: number): void {
        for (const f of this.feeds[k]) f.elm.digitalBits[f.bit] = v;
    }

    /** Recomputes every output, in V+ order; true if any changed. */
    private update(): boolean {
        let changed = false;
        for (const e of this.elms) if (e.digitalAnalogUpdate()) changed = true;
        return changed;
    }
}

/** `elms` ordered so an element whose output drives another's V+ (its last post) comes before
 * it. A loop can't be ordered; its elements keep their original order. */
function orderByVref(elms: any[]): any[] {
    const byOut = new Map<any, any>();
    for (const e of elms) byOut.set(e.nodes[e.bits], e);
    const out: any[] = [];
    const state = new Map<any, number>(); // 1 visiting, 2 done
    const visit = (e: any) => {
        if (state.get(e)) return;
        state.set(e, 1);
        const src = byOut.get(e.nodes[e.bits + 1]);
        if (src && src !== e) visit(src);
        state.set(e, 2);
        out.push(e);
    };
    for (const e of elms) visit(e);
    return out;
}
