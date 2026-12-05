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
import { Graphics } from "./Graphics";
import { Locale } from "./Locale";
import { ScopeDataIterator } from "./ScopeDataIterator";
import { ScopePlot } from "./ScopePlot";
import type { Scope } from "./Scope";
import { UNITS_V, UNITS_A } from "./ScopeConstants";

export class ScopeOverlays {
    scope: Scope;
    textY: number = 0;
    // the plot that max/min/rms/etc. describe, and its max and min, set in draw()
    plot!: ScopePlot;
    plotMax: number = 0;
    plotMin: number = 0;
    // color of the bullet drawn next to measurements (a square, as in the legend) to show which plot they're for, or null
    bulletColor: string | null = null;

    constructor(scope: Scope) {
        this.scope = scope;
    }

    // true if `lines` more lines of text fit in the scope
    hasRoomForText(lines: number): boolean {
        return this.textY + 15 * (lines - 1) <= (this.scope.rect.height*3/4);
    }

    drawInfoText(g: Graphics, text: string): void {
        if (this.scope.rect.height <= this.textY + 5)
            return;
        g.drawString(text, 0, this.textY);
        this.textY += 15;
    }

    // draw a measurement of this.plot, with a bullet in the plot's color if there's more than one plot
    drawMeasurement(g: Graphics, text: string, y: number = this.textY): void {
        if (this.scope.rect.height <= y + 5)
            return;
        let x = 0;
        if (this.bulletColor !== null) {
            g.setColor(this.bulletColor);
            g.fillRect(0, y - 9, 10, 10);
            g.setColor(CircuitElm.whiteColor);
            x = 16;
        }
        g.drawString(text, x, y);
        if (y === this.textY)
            this.textY += 15;
    }

    drawScale(g: Graphics): void {
        if (this.scope.rect.height <= this.textY + 5)
            return;
        const plots = this.scope.visiblePlots;
        const hs = "H=" + CircuitElm.getUnitText(this.scope.gridStepX, "s") + "/div";

        // if every plot has the same vertical scale, just show it once
        const vs = plots[0].getUnitText(plots[0].gridStepY);
        if (plots.every(p => p.getUnitText(p.gridStepY) === vs)) {
            this.drawInfoText(g, hs + " V=" + vs + "/div");
            return;
        }
        // in auto mode, plots of different units have no common grid, so just show the time scale
        if (!this.scope.isManualScale()) {
            this.drawInfoText(g, hs);
            return;
        }

        // otherwise show the scale of each plot next to a bullet in its color
        let x = 0;
        g.drawString(hs, 0, this.textY);
        x += g.measureWidth(hs);
        const bulletWidth = 22;
        for (const p of plots) {
            const vScaleText = "=" + p.getUnitText(p.gridStepY) + "/div";
            const vScaleWidth = g.measureWidth(vScaleText);
            if (x + bulletWidth + vScaleWidth > this.scope.rect.width) {
                x = 0;
                this.textY += 15;
                if (this.scope.rect.height <= this.textY + 5)
                    return;
            }
            g.setColor(p.color);
            g.fillRect(x + 6, this.textY - 9, 10, 10);
            x += bulletWidth;
            g.setColor(CircuitElm.whiteColor);
            g.drawString(vScaleText, x, this.textY);
            x += vScaleWidth;
        }
        this.textY += 15;
    }

    // shared cycle-detection loop for drawAverage, drawRMS, drawDutyCycle.
    // calls onCycleStart at first rising edge, onSample each sample thereafter,
    // onCycleEnd at each subsequent rising edge.  returns end-start span, or 0.
    iterateCycles(sdi: ScopeDataIterator, mid: number,
                  onCycleStart: () => void, onSample: () => void, onCycleEnd: () => void): number {
        const fnz = sdi.skipNonzeroValues();
        let state = (fnz > mid) ? 1 : -1;
        let waveCount = 0;
        let start = 0, end = 0;
        for (const i of sdi) {
            let sw = false;
            if (state === 1) {
                if (sdi.getMax() < mid) sw = true;
            } else if (sdi.getMin() > mid) sw = true;
            if (sw) {
                state = -state;
                if (state === 1) {
                    if (waveCount === 0) {
                        start = i;
                        onCycleStart();
                    } else {
                        end = i;
                        onCycleEnd();
                    }
                    waveCount++;
                }
            }
            if (waveCount > 0)
                onSample();
        }
        return end - start;
    }

    makeSdi(plot: ScopePlot): ScopeDataIterator {
        const ipa = this.scope.displayStartIndex(plot, this.scope.rect.width);
        const validCount = this.scope.validDataCount(plot, ipa, this.scope.rect.width);
        return new ScopeDataIterator(this.scope.scopePointCount, ipa, validCount, plot);
    }

    drawRMS(g: Graphics): void {
        if (!this.scope.canShowRMS()) {
            // backward compatibility: fall back to average
            this.scope.showRMS = false;
            this.scope.showAverage = true;
            this.drawAverage(g);
            return;
        }
        const plot = this.plot;
        if (plot.units !== UNITS_V && plot.units !== UNITS_A)
            return;
        const mid = (this.plotMax + this.plotMin) / 2;
        const sdi = this.makeSdi(plot);
        let avg = 0, endAvg = 0;
        const span = this.iterateCycles(sdi, mid,
            () => { avg = 0; },
            () => { const m = (sdi.getMax() + sdi.getMin()) * .5; avg += m * m; },
            () => { endAvg = avg; });
        if (span > 0)
            this.drawMeasurement(g, plot.getUnitText(Math.sqrt(endAvg / span)) + "rms");
    }

    drawAverage(g: Graphics): void {
        const plot = this.plot;
        const mid = (this.plotMax + this.plotMin) / 2;
        const sdi = this.makeSdi(plot);
        let avg = 0, endAvg = 0;
        const span = this.iterateCycles(sdi, mid,
            () => { avg = 0; },
            () => { avg += (sdi.getMax() + sdi.getMin()) * .5; },
            () => { endAvg = avg; });
        if (span > 0)
            this.drawMeasurement(g, plot.getUnitText(endAvg / span) + Locale.LS(" average"));
    }

    drawDutyCycle(g: Graphics): void {
        const plot = this.plot;
        const mid = (this.plotMax + this.plotMin) / 2;
        const sdi = this.makeSdi(plot);
        let dutyLen = 0, prevDuty = 0;
        const span = this.iterateCycles(sdi, mid,
            () => { dutyLen = 0; },
            () => { if (sdi.getMax() > mid) dutyLen++; },
            () => { prevDuty = dutyLen; });
        if (span > 0)
            this.drawMeasurement(g, Locale.LS("Duty cycle ") + Math.trunc(100 * prevDuty / span) + "%");
    }

    drawFrequency(g: Graphics): void {
        const plot = this.plot;
        const sdi = this.makeSdi(plot);
        let avg = 0;
        for (const i of sdi)
            avg += sdi.getMin() + sdi.getMax();
        avg /= sdi.validCount * 2;
        let state = 0;
        const thresh = avg * .05;
        let oi = 0;
        let avperiod = 0;
        let periodct = -1;
        let avperiod2 = 0;
        for (const i of sdi) {
            const q = sdi.getMax() - avg;
            const os = state;
            if (q < thresh)
                state = 1;
            else if (q > -thresh)
                state = 2;
            if (state === 2 && os === 1) {
                const pd = i - oi;
                oi = i;
                if (pd < 12)
                    continue;
                if (periodct >= 0) {
                    avperiod  += pd;
                    avperiod2 += pd * pd;
                }
                periodct++;
            }
        }
        avperiod  /= periodct;
        avperiod2 /= periodct;
        const periodstd = Math.sqrt(avperiod2 - avperiod * avperiod);
        const freq = 1 / (avperiod * this.scope.sim.maxTimeStep * this.scope.speed);
        if (periodct < 1 || periodstd > 2 || !isFinite(freq))
            return;
        this.drawMeasurement(g, CircuitElm.getUnitText(freq, "Hz"));
    }

    drawElmInfo(g: Graphics): void {
        const info: string[] = [null!];
        this.scope.getElm()!.getInfo(info);
        for (let i = 0; info[i] != null; i++)
            this.drawInfoText(g, info[i]);
    }

    // legend showing each plot's color and description, used when multiple plots are combined
    // in one scope (so a plain text label can't identify which trace is which)
    drawLegend(g: Graphics): void {
        const plots = this.scope.visiblePlots;
        const order = plots.map((_, i) => i);
        // in manual mode, plots may be vertically displaced; list them top to bottom
        // in the order they appear (stable sort keeps original order for ties)
        if (this.scope.manualScale)
            order.sort((a, b) => plots[b].manVPosition - plots[a].manVPosition);
        for (const i of order) {
            if (this.scope.rect.height <= this.textY + 5)
                return;
            const plot = plots[i];
            const label = (plot.elm !== null) ? Locale.LS(plot.elm.getScopeText(plot.value)) : ("Plot " + (i + 1));
            g.setColor(plot.color);
            g.fillRect(0, this.textY - 9, 10, 10);
            g.setColor(CircuitElm.whiteColor);
            g.drawString(label, 16, this.textY);
            this.textY += 15;
        }
    }

    // true if this scope is stacked under another scope with the same label, so we
    // don't repeat it (e.g. several stacked "logic output" scopes)
    sameLabelAsScopeAbove(t: string): boolean {
        const scope = this.scope;
        if (scope.position < 0 || scope.exporting)
            return false;
        const mgr = scope.app.scopeManager;
        const i = mgr.scopes.indexOf(scope);
        if (i <= 0 || i >= mgr.scopeCount)
            return false;
        const above = mgr.scopes[i - 1];
        return above.position === scope.position && above.getScopeLabelOrText(true) === t;
    }

    draw(g: Graphics): void {
        g.setColor(CircuitElm.whiteColor);
        this.textY = 10;
        if (this.scope.visiblePlots.length === 0) {
            if (this.scope.showElmInfo)
                this.drawElmInfo(g);
            return;
        }
        // measurements describe a single plot: the selected one, or else the first.
        // with more than one plot, a bullet in the plot's color shows which one.
        const plots = this.scope.visiblePlots;
        const sel = this.scope.selectedPlot;
        const plot = this.plot = (sel >= 0 && sel < plots.length) ? plots[sel] : plots[0];
        [this.plotMax, this.plotMin] = this.scope.calcPlotMaxAndMin(plot);
        this.bulletColor = (plots.length > 1) ? plot.color : null;
        if (this.scope.showScale)
            this.drawScale(g);
        if (this.scope.showMax)
            this.drawMeasurement(g, "Max=" + plot.getUnitText(this.plotMax));
        if (this.scope.showMin)
            this.drawMeasurement(g, "Min=" + plot.getUnitText(this.plotMin), this.scope.rect.height - 5);
        if (this.scope.showP2P)
            this.drawMeasurement(g, "P-P=" + plot.getUnitText(this.plotMax - this.plotMin));
        if (this.scope.showRMS)
            this.drawRMS(g);
        if (this.scope.showAverage)
            this.drawAverage(g);
        if (this.scope.showDutyCycle)
            this.drawDutyCycle(g);
        // embedded (ScopeElm) scopes only show a user-set label, not the elm text or legend
        const embedded = this.scope.position < 0;
        const t = embedded ? this.scope.text : this.scope.getScopeLabelOrText(true);
        if (t != null && t !== "") {
            if (!this.sameLabelAsScopeAbove(t) && (this.scope.text !== null || this.hasRoomForText(1)))
                this.drawInfoText(g, t);
        } else if (!embedded && this.scope.visiblePlots.length > 1 && this.hasRoomForText(this.scope.visiblePlots.length))
            this.drawLegend(g);
        if (this.scope.showFreq)
            this.drawFrequency(g);
        if (this.scope.showElmInfo)
            this.drawElmInfo(g);
        if (this.scope.fftPlot.showPhaseAngle)
            this.scope.fftPlot.drawPhaseAngle(g);
    }
}
