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

import { CircuitElm } from "./CircuitElm";
import { SimulationManager } from "./SimulationManager";
import { CirSim } from "./CirSim";
import { Locale } from "./Locale";
import {
    UNITS_V, UNITS_A, UNITS_OHMS, UNITS_W, UNITS_C,
    V_POSITION_STEPS,
} from "./ScopeConstants";
import { ChipState } from "./digital/chip";
import type { HistoryWatcher } from "./digital/chip";
import type { EngineChip } from "./digital/engine";
import { digitalScopeSourceNew } from "./digital/DigitalGraphBuilder";

// plot of single value on a scope
export class ScopePlot implements HistoryWatcher {
    // The buffers timeStep()/fillFromDigitalHistory() record into. Everything outside this class
    // except ScopeTrigger's edge detection reads minValues/maxValues instead (see below).
    liveMin: number[];
    liveMax: number[];
    // average value over each point's time steps, for the FFT.  The midpoint of min and max
    // won't do: it lets frequencies above what the scope can show alias at full strength.
    private liveMean: number[] = [];
    private meanSum: number = 0;    // integral of the value over the current point so far
    private meanTime: number = 0;   // time it covers (seconds, or ticks for a digital plot)
    private lastSampleTime: number = 0;
    scopePointCount: number;
    ptr: number; // ptr is pointer to the current sample
    value: number; // Value - the property being shown - e.g. VAL_CURRENT
    // scopePlotSpeed is in sim timestep units per pixel
    scopePlotSpeed: number;
    units: number;
    lastUpdateTime: number;
    lastValue: number;
    color: string;
    elm: CircuitElm | null;
   // Has a manual scale in "/div" format been put in by the user (as opposed to being
   // inferred from a "MaxValue" format or from an automatically calculated scale)?
   // Manual scales should be kept to sane values anyway, but this shows if this is a user
   // intention we should respect, or if we should try and populate reasonable values from
   // the data we have
    manScaleSet: boolean = false;
    manScale: number = 1.0; // Units per division
    manVPosition: number = 0; // 0 is center of screen. +V_POSITION_STEPS/2 is top of screen
    gridMult: number = 0;
    gridStepY: number = 0; // units per vertical division, set by Scope.calcGridParams
    plotOffset: number = 0;
    acCoupled: boolean = false;
    acAlpha: number = 0.9999; // Filter coefficient for AC coupling
    acDc: number = 0; // DC level removed by AC coupling filter (the coupling capacitor's voltage)
    acCount: number = 0; // samples since filter was reset, for fast start

    // Snapshot of liveMin/liveMax taken by ScopeTrigger once a triggered sweep has been fully
    // captured. The live buffer has to keep recording (the next trigger needs pre-trigger
    // history), so without this the displayed sweep gets overwritten as soon as the write pointer
    // laps it - long before a rare trigger event comes around again. null means show live data.
    private frozenMin: number[] | null = null;
    private frozenMax: number[] | null = null;
    private frozenMean: number[] | null = null;
    // Earliest `history` tick ScopeTrigger still needs kept to build a pending snapshot from
    // (see freezeFromHistory()), or -1 if none - folded into historyFloor() below.
    triggerFloor: number = -1;

    // If this plot is showing a single-output digital element's voltage
    // (GateElm/InverterElm/DelayBufferElm, or a digital RailElm source) -
    // or a wire-equivalent node (LabeledNodeElm, ...) driven by one - this
    // is that actual driver's real Chip (dice-ts engine - see
    // digital/DigitalGraphBuilder.ts's digitalScopeSourceNew()) - see
    // fillFromDigitalHistory()'s docstring for why such a plot is filled
    // completely differently from a normal analog one. null for every other
    // plot (including current/other non-voltage plots on a digital
    // element - only the voltage trace goes through the digital fast path).
    // NOT readonly: see refreshDigitalSource().
    digitalChip: EngineChip | null;
    // Tick fillFromDigitalHistory() has folded `history` into liveMin/liveMax through so
    // far - so a redundant draw() within the same tick (e.g. no simulation progress between
    // frames) doesn't repeat the work, AND (once >= 0) the point at which the NEXT call resumes
    // incrementally rather than rebuilding the whole visible window from scratch - see that
    // method's own docstring. -1 means "no incremental state yet - do a from-scratch seed pass
    // next call" (set by setDigitalChip()/reset() below); also this watcher's own historyFloor().
    private lastDigitalFillTick: number = -1;
    // The tick at which the currently-open column (index `ptr`) closes and the next one opens -
    // the incremental counterpart of the seed loop's local `colEnd = windowStart + (col+1)*sp`.
    // Meaningless (overwritten) whenever lastDigitalFillTick is -1; see fillFromDigitalHistory().
    private colEnd: number = 0;
    // The raw 0/1 digital value in effect as of lastDigitalFillTick - the incremental
    // counterpart of the seed loop's local `curVal`, carried across calls instead of being
    // re-derived from `history` each time.
    private curDigitalVal: number = 0;
    // globalTime at the moment this plot most recently acquired digitalChip
    // (constructor, or refreshDigitalSource() resolving a new one) - a scope
    // has no use for whatever happened on the signal before it existed, so
    // fillFromDigitalHistory() never displays history older than this, and
    // setDigitalChip() below fast-forwards the chip's own backfill cursor
    // past it too (Chip.skipBackfillTo()) so it's never even walked/recorded
    // in the first place. See setDigitalChip()'s own docstring for the one
    // case (another Scope already watching the same chip) this doesn't fully
    // isolate against.
    private historyEpoch: number = 0;

    static readonly FLAG_AC = 1;

    constructor(e: CircuitElm | null, u: number);
    constructor(e: CircuitElm | null, u: number, v: number, manS: number);
    constructor(e: CircuitElm | null, u: number, v?: number, manS?: number) {
        this.elm = e;
        this.units = u;
        this.value = 0;
        this.scopePointCount = 0;
        this.ptr = 0;
        this.scopePlotSpeed = 0;
        this.lastUpdateTime = 0;
        this.lastValue = 0;
        this.color = "#FFFFFF";
        this.liveMin = [];
        this.liveMax = [];
        this.digitalChip = null;
        this.setDigitalChip((u === UNITS_V) ? digitalScopeSourceNew(e) : null);
        if (v !== undefined && manS !== undefined) {
            this.value = v;
            this.manScale = manS;
            // ohms can only be positive, so move the v position to the bottom.
            // power can be negative for caps and inductors, but still move to the bottom (for backward compatibility)
            if (u === UNITS_OHMS || u === UNITS_W || u === UNITS_C)
                this.manVPosition = -V_POSITION_STEPS / 2;
        }
    }

    /** Re-resolves digitalChip. Needed beyond the constructor's one-shot
     * digitalScopeSourceNew() call because a scope can be constructed before
     * the node graph/wire closure exists to resolve against - notably
     * ScopeSerializer.undumpXml(), which runs while a saved circuit's XML
     * is still being read element-by-element (see
     * CircuitXMLDeserializer.readElements()), well before
     * SimulationManager.makeNodeList() builds the wiring a wire-equivalent
     * passthrough like LabeledNodeElm needs digitalScopeSourceNew() to walk
     * (and before initDigitalCircuit() has even built a DigitalGraph to
     * resolve against at all). A scope added interactively via the "View in
     * Scope" menu doesn't hit this - the circuit is already fully wired by
     * then - which is why the bug only showed up after a save/reload round
     * trip. Called from Scope.draw() every frame (cheap - a couple of
     * property checks, or a short scan of one node's links) so a plot
     * self-heals as soon as wiring becomes available, without every other
     * digitalChip reader needing to know any of this. */
    refreshDigitalSource(): void {
        if (this.units !== UNITS_V) return;
        const resolved = digitalScopeSourceNew(this.elm);
        if (resolved !== this.digitalChip) this.setDigitalChip(resolved);
    }

    // Points this plot at `chip` (or at nothing) and, if it's a genuinely new signal, marks "now"
    // as the earliest time this plot will ever display for it - see historyEpoch's own docstring
    // for the display side of that (fillFromDigitalHistory()'s searchFloor clamp), which holds
    // regardless of whether `chip` was ASLEEP or already ACTIVE/PASSIVE (recording unconditionally
    // - see Chip's `output` setter) at the moment of attachment: either way, nothing timestamped
    // before historyEpoch is ever scanned into this plot's columns.
    //
    // Also fast-forwards the chip's own backfill cursor past that point (skipBackfillTo() - a
    // no-op if it's already there, e.g. another Scope is already watching this same chip and
    // keeping it caught up) so attaching to a chip that's been ASLEEP a long time with nobody
    // watching doesn't cost this first draw an expensive replay of history it's not going to show
    // anyway (see chip.ts's advanceBackfillPos()/skipBackfillTo() for why that replay can
    // otherwise be arbitrarily expensive - this is what actually avoids it).
    //
    // Known gap: that cursor is shared per-Chip, not per-Scope. If a SECOND, earlier-epoch Scope
    // is already attached to this same chip (wider/older window, still relying on the cursor to
    // keep recording from before this plot's own epoch), this skip can jump the shared cursor
    // past a stretch that Scope hasn't drawn (and thus recorded) yet, leaving a real gap on ITS
    // left edge - self-healing (it fills back in as time moves on), never wrong values, so not
    // worth a full per-Scope private history/cursor to close.
    private setDigitalChip(chip: EngineChip | null): void {
        // Stop counting against the OLD chip's Chip.trimHistory() floor before switching - it's
        // still alive (just no longer watching this signal), so nothing else will ever do this
        // for us (contrast detach() below, for when this plot itself is being discarded).
        if (this.digitalChip !== null) this.digitalChip.removeHistoryWatcher(this);
        this.digitalChip = chip;
        // The old arrays (if any) belonged to a different signal (or to no
        // signal at all) - don't let a stale lastDigitalFillTick suppress
        // the rebuild fillFromDigitalHistory() needs to do now.
        this.lastDigitalFillTick = -1;
        if (chip === null) return;
        this.historyEpoch = chip.circuit.globalTime;
        chip.skipBackfillTo(this.historyEpoch);
        // Marks this chip as needing a gapless `history` from now on - see Chip.historyWatched's
        // own comment for why waking it can no longer take the cheap modulo-only shortcut that's
        // fine for a chip nothing is scoping - and registers this plot so Chip.trimHistory() knows
        // not to discard anything this plot might still need (see historyFloor() below).
        chip.addHistoryWatcher(this);
    }

    // HistoryWatcher: the earliest `history` entry this plot might still look at on its next
    // fillFromDigitalHistory() call - see that interface's own comment. Once lastDigitalFillTick
    // is established, everything before it has already been folded into liveMin/liveMax and
    // will never be read again (the whole point of going incremental - see
    // fillFromDigitalHistory()'s docstring).
    historyFloor(): number {
        if (this.lastDigitalFillTick < 0) return -1;
        return this.triggerFloor >= 0 ? Math.min(this.triggerFloor, this.lastDigitalFillTick) : this.lastDigitalFillTick;
    }

    // Tick `history` has been folded into the live buffer through, or -1 if not yet
    get digitalFillTick(): number { return this.lastDigitalFillTick; }

    // Stops watching this plot's chip (if any) for good - called wherever a ScopePlot is
    // dropped rather than just re-pointed (see Scope.ts's various `this.plots = ...`/splice
    // sites). Distinct from setDigitalChip(null): this plot is being discarded, not reused, so
    // there's no reason to touch lastDigitalFillTick/historyEpoch/etc, only to stop pinning the
    // old chip's history to wherever this plot last happened to be.
    detach(): void {
        if (this.digitalChip !== null) {
            this.digitalChip.removeHistoryWatcher(this);
            this.digitalChip = null;
        }
    }

    // What the display shows: the frozen trigger snapshot if there is one, else live data.
    // Assigning replaces the live buffer (and drops any snapshot).
    get minValues(): number[] { return this.frozenMin ?? this.liveMin; }
    set minValues(a: number[]) { this.liveMin = a; this.thaw(); }
    get maxValues(): number[] { return this.frozenMax ?? this.liveMax; }
    set maxValues(a: number[]) { this.liveMax = a; this.thaw(); }
    get meanValues(): number[] { return this.frozenMean ?? this.liveMean; }

    // Builds the trigger snapshot straight from `history` rather than from the live buffer,
    // which may never have held these columns at all (a frame that jumps further than the whole
    // buffer cold-starts it - see fillFromDigitalHistory()). Columns [startIdx, startIdx + nCols)
    // (mod scopePointCount) get filled, the first one covering ticks [startTick, startTick + sp);
    // the rest are zero. The caller must not ask for columns past digitalFillTick.
    freezeFromHistory(startTick: number, startIdx: number, nCols: number): void {
        const spc = this.scopePointCount;
        this.frozenMin = new Array(spc).fill(0);
        this.frozenMax = new Array(spc).fill(0);
        this.frozenMean = new Array(spc).fill(0);
        if (this.digitalChip !== null)
            this.fillColumnsFromHistory(this.frozenMin, this.frozenMax, this.frozenMean, startIdx, nCols, startTick);
    }

    thaw(): void {
        this.frozenMin = this.frozenMax = this.frozenMean = null;
    }

    startIndex(w: number): number {
        return this.ptr + this.scopePointCount - w;
    }

    reset(spc: number, sp: number, full: boolean): void {
        let oldSpc = this.scopePointCount;
        this.scopePointCount = spc;
        if (this.scopePlotSpeed !== sp)
            oldSpc = 0; // throw away old data
        this.scopePlotSpeed = sp;
        // Adjust the time constant of the AC coupled filter in proportion to the number of samples
        // we are seeing on the scope (if my maths is right). The constant is empirically determined
        this.acAlpha = 1.0 - 1.0 / (1.15 * sp * spc);
        // restart AC coupling filter so we don't carry over stale state (e.g. after reset)
        this.acDc = 0;
        this.acCount = 0;
        const oldMin = this.liveMin;
        const oldMax = this.liveMax;
        const oldMean = this.liveMean;
        this.liveMin = new Array(spc).fill(0);
        this.liveMax = new Array(spc).fill(0);
        this.liveMean = new Array(spc).fill(0);
        this.meanSum = this.meanTime = 0;
        this.lastSampleTime = SimulationManager.theSim!.t;
        if (oldMin !== null && oldMin.length > 0 && !full) {
            // preserve old data if possible
            let i;
            for (i = 0; i !== spc && i !== oldSpc; i++) {
                const i1 = (-i) & (spc - 1);
                const i2 = (this.ptr - i) & (oldSpc - 1);
                this.liveMin[i1] = oldMin[i2];
                this.liveMax[i1] = oldMax[i2];
                this.liveMean[i1] = oldMean[i2] ?? 0;
            }
        } else
            this.lastUpdateTime = SimulationManager.theSim!.t;
        this.ptr = 0;
        this.thaw();
        this.triggerFloor = -1;
        // Array size/window just changed (or was thrown away above) - force
        // the next draw() to fully rebuild from history rather than trusting
        // whatever partial data the copy loop above preserved.
        this.lastDigitalFillTick = -1;
    }

    timeStep(): void {
        if (this.elm === null)
            return;
        if (this.digitalChip !== null)
            // Digital plots are never sampled per-timestep - see
            // fillFromDigitalHistory(). Scope.timeStep() already skips
            // calling this for digital plots; this guard is just so a
            // stray direct call can't corrupt the history-built arrays.
            return;
        let v = this.elm.getScopeValue(this.value);
         // AC coupling filter. 1st order IIR high pass, written as y[i] = x[i] - dc[i] where
         // dc[i] = dc[i-1] + k (x[i]-dc[i-1]).  With k = 1-alpha this is the same as
         // y[i] = alpha x (y[i-1]+x[i]-x[i-1]).  To avoid a long startup transient, k starts at 1
         // and decreases as 1/n, so dc is the running average of all samples so far, until it
         // reaches 1-alpha.
         // We calculate for all iterations (even DC coupled) to prime the data in case they switch to AC later
        this.acCount++;
        const k = Math.max(1 / this.acCount, 1 - this.acAlpha);
        this.acDc += (v - this.acDc) * k;
        this.lastValue = v;
        if (this.isAcCoupled())
            v -= this.acDc;
        if (v < this.liveMin[this.ptr])
            this.liveMin[this.ptr] = v;
        if (v > this.liveMax[this.ptr])
            this.liveMax[this.ptr] = v;
        // weight by the time step, which can vary
        const t = SimulationManager.theSim!.t;
        const dt = t > this.lastSampleTime ? t - this.lastSampleTime : SimulationManager.theSim!.maxTimeStep;
        this.lastSampleTime = t;
        this.meanSum += v * dt;
        this.meanTime += dt;
        this.liveMean[this.ptr] = this.meanSum / this.meanTime;
        // A while, not an if: on the digital path this runs once per frame rather than once per
        // tick, so one call can cover many columns - each gets this frame's sample (a staircase,
        // but on the right timebase). Under the per-tick analog solve it advances at most once.
        const colTime = SimulationManager.theSim!.maxTimeStep * this.scopePlotSpeed;
        // more than a whole window behind (e.g. a fresh plot): skip ahead instead of looping
        if (t - this.lastUpdateTime > colTime * this.scopePointCount)
            this.lastUpdateTime += Math.floor((t - this.lastUpdateTime) / colTime - this.scopePointCount) * colTime;
        while (t - this.lastUpdateTime >= colTime) {
            this.ptr = (this.ptr + 1) & (this.scopePointCount - 1);
            this.liveMin[this.ptr] = this.liveMax[this.ptr] = this.liveMean[this.ptr] = v;
            this.meanSum = this.meanTime = 0;
            this.lastUpdateTime += colTime;
        }
    }

    /** Folds digitalChip.history - the Chip's own append-only list of (tick, value) changes
     * (see digital/chip.ts) - into liveMin/liveMax, the same per-pixel-column min/max arrays
     * timeStep() accretes one simulation tick at a time for an analog plot. This is *not* called
     * once per simulation timestep the way timeStep() is: under the digital fast-path
     * optimization, a promoted/sleeping chip can skip real work for thousands of ticks at a
     * stretch (that's the whole point of the optimization), so sampling "the current value"
     * every tick would either force it to keep doing that work anyway (defeating the
     * optimization) or read a stale value that was never updated live while asleep. Instead this
     * runs once per draw() (see Scope.draw()), walking however many genuine transitions actually
     * happened since the LAST call - typically far fewer than the number of simulated ticks, and
     * (past the first call - see below) never more than that, however long the sim has been
     * running - and threads them into the display arrays exactly as if per-tick sampling had
     * produced them, so downstream drawing code (drawPlot(), calcMaxAndMin(), the FFT/trigger
     * machinery, etc.) sees an ordinary-looking analog-shaped plot and needs no digital-specific
     * cases of its own.
     *
     * Two modes, selected by lastDigitalFillTick:
     *  - Cold start (-1: just attached to a new chip, or reset() just threw away/resized the
     *    column buffers - see its own comment) - seeds the WHOLE visible window
     *    [now - scopePointCount*scopePlotSpeed, now) from `history` in one pass, exactly the way
     *    this method used to work on EVERY call. `ptr`/colEnd/curDigitalVal end up seeded to
     *    describe the just-filled last column, ready for the next call to continue from.
     *  - Steady state (lastDigitalFillTick >= 0): only the slice of `history` strictly newer than
     *    last time gets walked, advancing `ptr` through however many column boundaries that slice
     *    crosses - the same circular-buffer bookkeeping timeStep() does per tick, just driven by
     *    sparse transitions instead. A column, once closed, is never revisited - unlike the old
     *    every-call full rebuild, this never needs to look at `history` before its own
     *    lastDigitalFillTick again, which is exactly what makes Chip.trimHistory() safe (see
     *    historyFloor() above): there is no "zoom back out and re-derive" capability being relied
     *    on here to give up. */
    fillFromDigitalHistory(): void {
        const chip = this.digitalChip;
        if (chip === null || this.scopePlotSpeed === 0) return;
        const globalTime = chip.circuit.globalTime;
        const backfilledTo = chip.state === ChipState.ASLEEP ? chip.backfillHistory(globalTime) : globalTime;
        // Clamp to what backfillHistory() actually reached, same reasoning as
        // ScopePlot2d.fillDigitalRaster()'s own clamp - a chip with a large backlog may not
        // fully catch up in one call, and treating `now` as reached anyway would freeze this
        // plot's trailing edge at a stale value instead of genuinely lagging (and then catching
        // up over subsequent draws, as this method's incremental design allows).
        const now = Number(backfilledTo < globalTime ? backfilledTo : globalTime);
        if (this.lastDigitalFillTick === now) return;

        const spc = this.scopePointCount;
        const sp = this.scopePlotSpeed; // ticks per pixel column (1 tick = 1 maxTimeStep)
        const hist = chip.history; // ascending {time, value}
        // this.elm may be a wire-equivalent passthrough (e.g. LabeledNodeElm)
        // with no highVoltage of its own - the actual level lives on
        // whatever digital element really drives the node (this.elm and
        // whatever elm digitalChip actually came from may differ - see
        // digitalScopeSourceNew()).
        const hv = (this.elm as any)?.highVoltage ?? 5;

        // do cold-start the first time, or if the entire window has scrolled past (to avoid slowdown)
        if (this.lastDigitalFillTick < 0 || now - this.lastDigitalFillTick >= spc * sp) {
            // Cold start - seed every column from scratch, same algorithm this method used to
            // run every single call.
            //
            // Column boundaries sit on the ABSOLUTE tick grid (multiples of `sp` counted from sim
            // time 0 - digitalTickEpoch bridges this graph's own restarted clock, see its own
            // comment), rather than simply falling `spc` columns back from wherever this plot
            // happened to (re)attach. Every circuit edit rebuilds the digital graph, which hands
            // this plot a different Chip and forces exactly such a re-attach: anchoring the grid
            // on that instant slides the whole trace sideways by up to a column, in whichever
            // direction the edit happened to land, and the slides accumulate edit after edit.
            // On the absolute grid a stationary waveform stays put across edits.
            const epoch = (CircuitElm.sim as any)?.digitalTickEpoch ?? 0;
            // The first grid boundary AT or after `now`, so the newest column is the one still in
            // progress, exactly as before - just with its boundary taken from the shared grid
            // instead of from `now` itself. `now` already sitting on a boundary therefore
            // reproduces the old window exactly (the incremental branch below deliberately keeps
            // a column whose colEnd === now open, rather than opening an empty one past it).
            const colEndNow = Math.ceil((now + epoch) / sp) * sp - epoch;
            const windowStart = colEndNow - spc * sp;
            const curVal = this.fillColumnsFromHistory(this.liveMin, this.liveMax, this.liveMean, 0, spc, windowStart, now);
            // the last column is still open: the steady-state branch adds to its average
            this.meanTime = now - (colEndNow - sp);
            this.meanSum = this.liveMean[spc - 1] * this.meanTime;

            // See startIndex()/reset()'s (ptr - i) & (spc - 1) convention: ptr is the newest
            // column. liveMin/liveMax were just filled oldest-to-newest at indices
            // 0..spc-1, so ptr = spc - 1 makes index spc-1 (the last one written, i.e. newest)
            // resolve to offset 0 from ptr - exactly matching that convention without needing an
            // actual circular write. `colEnd` for that last column is `colEndNow` (windowStart
            // + spc*sp), the grid boundary at or after `now`, which is also where the incremental
            // branch below picks up next call - it holds that column open until the sim actually
            // reaches it.
            this.ptr = spc - 1;
            this.colEnd = colEndNow;
            this.curDigitalVal = curVal;
        } else {
            // Steady state - fold in only what's new since lastDigitalFillTick, advancing `ptr`/
            // colEnd exactly the way timeStep() advances its own ptr/lastUpdateTime per tick for
            // an analog plot, just driven by (fewer) sparse transitions instead of every tick.
            const searchFloor = this.lastDigitalFillTick;
            let lo = 0, hi = hist.length;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (Number(hist[mid].time) < searchFloor) lo = mid + 1; else hi = mid;
            }
            let hIdx = lo;
            let val = this.curDigitalVal;
            let cursor = searchFloor;
            let colEnd = this.colEnd;
            // Each iteration advances `cursor` to the sooner of: the next transition, or the
            // current column's own boundary (both capped at `now`) - applying whichever it hit.
            // A transition exactly AT a column boundary belongs to the column that STARTS there,
            // never the one that just closed (matches the seed loop's own `< colEnd` exclusion).
            while (cursor < now) {
                const nextHistTime = hIdx < hist.length ? Number(hist[hIdx].time) : Infinity;
                const boundary = Math.min(now, colEnd);
                const next = Math.min(nextHistTime, boundary);
                this.meanSum += (val ? hv : 0) * (next - cursor);
                this.meanTime += next - cursor;
                if (this.meanTime > 0)
                    this.liveMean[this.ptr] = this.meanSum / this.meanTime;
                if (nextHistTime < boundary) {
                    // A transition happens before the current column closes (and before `now`) -
                    // fold the new value into the still-open column. The value that was in effect
                    // BEFORE this transition is already reflected (from when this column opened,
                    // or from the previous transition within it), so only the new one needs adding.
                    val = hist[hIdx].value;
                    const v = val ? hv : 0;
                    if (v < this.liveMin[this.ptr]) this.liveMin[this.ptr] = v;
                    if (v > this.liveMax[this.ptr]) this.liveMax[this.ptr] = v;
                    cursor = nextHistTime;
                    hIdx++;
                } else {
                    // No transition before the column boundary (or `now`) - jump straight there.
                    cursor = boundary;
                    // Only close the column when its own boundary is what got us here - NOT when
                    // `now` simply happens to land exactly on it too (colEnd === now): that column
                    // still needs to end up fully populated through `now`, via `ptr` staying put
                    // (matching the seed loop's own last column, whose span ends exactly at `now`
                    // and which is very much NOT empty) - opening a fresh one here would leave
                    // `ptr` pointing at an empty column with nothing accumulated into it yet, one
                    // real column short of what a from-scratch rebuild at this same `now` produces.
                    if (cursor === colEnd && colEnd < now) {
                        // Column boundary reached with more time left before `now` - close it and
                        // open the next one flat at the currently-held value, same as timeStep()'s
                        // own ptr advance.
                        this.ptr = (this.ptr + 1) & (spc - 1);
                        const v = val ? hv : 0;
                        this.liveMin[this.ptr] = this.liveMax[this.ptr] = this.liveMean[this.ptr] = v;
                        this.meanSum = this.meanTime = 0;
                        colEnd += sp;
                    }
                }
            }
            this.colEnd = colEnd;
            this.curDigitalVal = val;
        }
        this.lastDigitalFillTick = now;
        this.lastValue = this.curDigitalVal ? hv : 0;
    }

    // Fills `n` columns of min/max/mean starting at index `start` (mod their length) from `history`,
    // column `start` covering ticks [tick0, tick0 + sp). Returns the value in effect at the end.
    // `now` is where history stops, if that's partway through the last column.
    private fillColumnsFromHistory(min: number[], max: number[], mean: number[], start: number, n: number,
            tick0: number, now: number = Infinity): number {
        const chip = this.digitalChip!;
        const hist = chip.history;
        const sp = this.scopePlotSpeed;
        const mask = min.length - 1;
        const hv = (this.elm as any)?.highVoltage ?? 5;
        // Never look further back than this plot's own historyEpoch - see its docstring.
        const searchFloor = Math.max(tick0, Number(this.historyEpoch));

        // Binary search: first history index with tick > searchFloor.
        let lo = 0, hi = hist.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (Number(hist[mid].time) <= searchFloor) lo = mid + 1; else hi = mid;
        }
        let hIdx = lo;
        // Before the first recorded transition (lo === 0, hist non-empty): `history` only
        // ever records real toggles (see Chip's `output` setter), so whatever value hist[0]
        // toggles TO is exactly the opposite of what was in effect immediately before it -
        // see ScopePlot2d.fillDigitalRaster()'s identical fix for the full reasoning and the
        // bug this produced (a scope's flat pre-first-transition segment retroactively
        // showing the WRONG level the moment the real first transition happens). Only when
        // `history` is still completely empty does chip.output - the chip's actual,
        // unchanging value so far - apply.
        let curVal = lo > 0 ? hist[lo - 1].value : (hist.length > 0 ? (hist[0].value ^ 1) : chip.output);

        for (let col = 0; col < n; col++) {
            const colEnd = tick0 + (col + 1) * sp;
            const v0 = curVal ? hv : 0;
            let mn = v0, mx = v0;
            let sum = 0;
            const colStart = colEnd - sp, meanEnd = Math.min(colEnd, now);
            let cursor = colStart;
            while (hIdx < hist.length && Number(hist[hIdx].time) < colEnd) {
                // (a transition before this column can only be one at the search floor)
                const time = Math.max(cursor, Math.min(meanEnd, Number(hist[hIdx].time)));
                sum += (curVal ? hv : 0) * (time - cursor);
                cursor = time;
                curVal = hist[hIdx].value;
                const v = curVal ? hv : 0;
                if (v < mn) mn = v;
                if (v > mx) mx = v;
                hIdx++;
            }
            min[(start + col) & mask] = mn;
            max[(start + col) & mask] = mx;
            const vEnd = curVal ? hv : 0;
            sum += vEnd * Math.max(0, meanEnd - cursor);
            mean[(start + col) & mask] = meanEnd > colStart ? sum / (meanEnd - colStart) : vEnd;
        }
        return curVal;
    }

    getUnitText(v: number): string {
        switch (this.units) {
        case UNITS_V:
            return CircuitElm.getVoltageText(v);
        case UNITS_A:
            return CircuitElm.getCurrentText(v);
        case UNITS_OHMS:
            return CircuitElm.getUnitText(v, Locale.ohmString);
        case UNITS_W:
            return CircuitElm.getUnitText(v, "W");
        case UNITS_C:
            return CircuitElm.getUnitText(v, "C");
        }
        return "";
    }

    static readonly colors: string[] = [
        "#FF0000", "#FF8000", "#FF00FF", "#7F00FF",
        "#0000FF", "#0080FF", "#FFFF00", "#00FFFF",
    ];

    assignColor(count: number): void {
        if (count > 0) {
            this.color = ScopePlot.colors[(count - 1) % 8];
            return;
        }
        switch (this.units) {
        case UNITS_V:
            this.color = CircuitElm.positiveColor.getHexValue();
            break;
        case UNITS_A:
            this.color = (CirSim.theApp.isPrintable()) ? "#A0A000" : "#FFFF00";
            break;
        default:
            this.color = (CirSim.theApp.isPrintable()) ? "#000000" : "#FFFFFF";
            break;
        }
    }

    setAcCoupled(b: boolean): void {
        if (this.canAcCouple()) {
            this.acCoupled = b;
        } else
            this.acCoupled = false;
    }

    canAcCouple(): boolean {
        // A digital plot's minValues/maxValues are rebuilt wholesale from
        // history on every draw (see fillFromDigitalHistory()), not
        // accreted sample-by-sample like acLastOut/lastValue assume - AC
        // coupling's IIR filter has no meaningful per-sample state to run
        // against here.
        return this.units === UNITS_V && this.digitalChip === null; // AC coupling is permitted if the plot is displaying volts
    }

    isAcCoupled(): boolean {
        return this.acCoupled;
    }

    getPlotFlags(): number {
        return (this.acCoupled ? ScopePlot.FLAG_AC : 0);
    }
}
