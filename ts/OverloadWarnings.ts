// This file is part of CircuitJS1, licensed under the GNU General Public License,
// version 2 or later (see COPYING.txt).

import { CircuitElm } from "./CircuitElm";
import { Color } from "./Color";
import type { Graphics } from "./Graphics";
import type { UIManager } from "./UIManager";
import { Locale } from "./Locale";
import { nearLimit, windowSeconds, type Overload, type RatingMonitor } from "./Rating";

const levels = ["Warning", "Overload", "Component failure"];
const colors = ["#ffbc42", "#ff6868", "#ddacff"];

export class OverloadWarnings {
    private panel = document.createElement("details");
    private title = document.createElement("summary");
    private list = document.createElement("ol");

    constructor(private ui: UIManager) {
        this.panel.className = "overloadWarnings";
        this.panel.open = true;
        this.panel.hidden = true;
        this.title.setAttribute("aria-live", "polite");
        this.panel.append(this.title, this.list);
        ui.layoutPanel.appendChild(this.panel);
    }

    draw(g: Graphics): void {
        const ui = this.ui;
        if (!ui.menus.overloadWarningsCheckItem.getState()) {
            if (!this.panel.hidden) this.panel.hidden = true;
            return;
        }

        let count = 0, parts = 0, worst = 0;
        const byPart: RatingMonitor["byPart"] = ui.app.sim.ratings.byPart;
        const top = ui.canvasWrapper.offsetTop + ui.subcircuitBar.getVisibleHeight() + 8;
        g.save();
        g.context.font = "bold 12px sans-serif";
        g.context.textAlign = "center";
        g.context.textBaseline = "middle";
        for (const ce of ui.elmList) {
            let level = -1;
            // Keep the existing polarized capacitor stop and explain the cause.
            if (ui.app.stopMessage != null) {
                if (ce !== ui.app.stopElm) continue;
                const stop = byPart.get(ce)?.find(s => s.rating.stopsSimulation);
                if (!stop) continue;
                const v = stop.rating.read(ce);
                if (v <= stop.limit) continue;
                this.updateRow(count++, parts + 1, stop, v, 1, ce);
                level = 1;
            } else if (ce.failure) {
                this.updateRow(count++, parts + 1, ce.failure, ce.failure.value, 2, ce);
                level = 2;
            } else {
                const samples = byPart.get(ce);
                if (!samples) continue;
                for (const s of samples) {
                    const value = s.display();
                    if (value < nearLimit * s.limit) continue;
                    const severity = value > s.limit ? 1 : 0;
                    this.updateRow(count++, parts + 1, s, value, severity, ce, s.overTime);
                    level = Math.max(level, severity);
                }
            }
            if (level >= 0) {
                this.drawMarker(g, ce, ++parts, level);
                worst = Math.max(worst, level);
            }
        }
        g.restore();

        while (this.list.childElementCount > count)
            this.list.lastChild!.remove();
        if (this.panel.hidden !== (count === 0))
            this.panel.hidden = count === 0;
        if (!count) return;
        this.panel.style.top = top + "px";
        this.panel.style.borderLeftColor = colors[worst];
        const title = Locale.LSF("Overload warnings (%1)", count);
        if (this.title.textContent !== title)
            this.title.textContent = title;
    }

    private updateRow(index: number, part: number, reading: Overload, value: number,
                      level: number, ce: CircuitElm, overTime = 0): void {
        let row = this.list.children[index] as HTMLLIElement;
        if (!row) {
            row = document.createElement("li");
            row.append(document.createElement("b"), document.createTextNode(""),
                       document.createElement("div"), document.createElement("span"));
            this.list.appendChild(row);
        }
        const { rating, limit } = reading;
        const status = Locale.LS(levels[level]);
        if (row.value !== part) row.value = part;
        if (row.firstChild!.textContent !== status) {
            row.firstChild!.textContent = status;
            row.dataset.level = String(level);
        }
        const percent = Math.round((value / limit - 1) * 100);
        const label = " " + Locale.LS(rating.label);
        if (row.childNodes[1].nodeValue !== label) row.childNodes[1].nodeValue = label;
        const text = CircuitElm.getUnitText(value, rating.unit)
            + (level === 0 ? " / " : " > ") + CircuitElm.getUnitText(limit, rating.unit)
            + (percent > 0 ? " (+" + percent + "%)" : "");
        if (row.children[1].textContent !== text) row.children[1].textContent = text;
        let hint = Locale.LS(rating.hint);
        if (level === 2)
            hint += " " + Locale.LS("Failed open. Fix the circuit, then press Reset.");
        else if (this.ui.menus.componentFailuresCheckItem.getState() && !this.ui.app.stopMessage) {
            if (!ce.canFailOpen(rating))
                hint += " " + Locale.LS("Warning only for this limit.");
            else if (overTime > 0)
                hint += " " + Locale.LSF("Over limit for %1 of %2 ms.", Math.floor(overTime * 1000), windowSeconds * 1000);
        }
        if (row.lastChild!.textContent !== hint) row.lastChild!.textContent = hint;
    }

    // One number per part, even if several of its limits are exceeded.
    private drawMarker(g: Graphics, ce: CircuitElm, number: number, level: number): void {
        const gap = 12 * this.ui.app.transform[0] + 11;
        const x = this.ui.mouse.transformX((ce.x + ce.x2) / 2) - (ce.dy ? gap : 0);
        const y = this.ui.mouse.transformY((ce.y + ce.y2) / 2) + (ce.dy ? 0 : gap);
        const radius = Math.max(9, g.measureWidth(String(number)) / 2 + 3);
        g.setColor(colors[level]);
        g.fillOval(x - radius, y - radius, radius * 2, radius * 2);
        g.setColor(Color.black);
        g.drawString(String(number), x, y);
    }
}
