// This file is part of CircuitJS1, licensed under the GNU General Public License,
// version 2 or later (see COPYING.txt).

// Display-only checks on the visible circuit, using the last solved values at each
// repaint. No work in the solver and no warnings from intermediate iterations.

import { CircuitElm, type OverloadWarning } from "./CircuitElm";
import { Color } from "./Color";
import type { Graphics } from "./Graphics";
import type { UIManager } from "./UIManager";
import { Locale } from "./Locale";

export class OverloadWarnings {
    private panel = document.createElement("details");
    private title = document.createElement("summary");
    private list = document.createElement("ol");

    constructor(private ui: UIManager) {
        this.panel.className = "overloadWarnings";
        this.panel.open = true;
        this.panel.hidden = true;
        // Announce changes to the count without reading every changing measurement.
        this.title.setAttribute("aria-live", "polite");
        this.panel.append(this.title, this.list);
        // Keep panel interactions outside the canvas wrapper's touch handlers.
        ui.layoutPanel.appendChild(this.panel);
    }

    draw(g: Graphics): void {
        const ui = this.ui;
        if (!ui.menus.overloadWarningsCheckItem.getState() || ui.app.stopMessage != null) {
            if (!this.panel.hidden) this.panel.hidden = true;
            return;
        }

        let count = 0;
        g.save();
        g.context.font = "bold 12px sans-serif";
        g.context.textAlign = "center";
        g.context.textBaseline = "middle";
        for (const ce of ui.elmList) {
            const warning = ce.getOverloadWarning();
            if (!warning) continue;
            if (count === 0) {
                // Read layout before updating the rows, especially for changing signals.
                const top = ui.canvasWrapper.offsetTop + ui.subcircuitBar.getVisibleHeight() + 8;
                this.panel.style.top = top + "px";
            }
            this.updateRow(count, warning);
            this.drawMarker(g, ce, ++count);
        }
        g.restore();

        while (this.list.childElementCount > count)
            this.list.lastChild!.remove();
        if (this.panel.hidden !== (count === 0))
            this.panel.hidden = count === 0;
        if (!count) return;
        const title = Locale.LSF("Overload warnings (%1)", count);
        if (this.title.textContent !== title)
            this.title.textContent = title;
    }

    private updateRow(index: number, warning: OverloadWarning): void {
        let row = this.list.children[index];
        if (!row) {
            row = document.createElement("li");
            row.append(document.createTextNode(""), document.createElement("span"));
            this.list.appendChild(row);
        }
        const { label, value, limit, unit, hint } = warning;
        const text = label + " " + CircuitElm.getUnitText(value, unit) + " > " + CircuitElm.getUnitText(limit, unit);
        if (row.firstChild!.nodeValue !== text)
            row.firstChild!.nodeValue = text;
        if (row.lastChild!.textContent !== hint)
            row.lastChild!.textContent = hint;
    }

    // Number markers in list order, opposite the value labels, at a constant screen size.
    private drawMarker(g: Graphics, ce: CircuitElm, number: number): void {
        const gap = 12 * this.ui.app.transform[0] + 11;
        const x = this.ui.mouse.transformX((ce.x + ce.x2) / 2) - (ce.dy ? gap : 0);
        const y = this.ui.mouse.transformY((ce.y + ce.y2) / 2) + (ce.dy ? 0 : gap);
        const radius = Math.max(9, g.measureWidth(String(number)) / 2 + 3);
        g.setColor("#ffbc42");
        g.fillOval(x - radius, y - radius, radius * 2, radius * 2);
        g.setColor(Color.black);
        g.drawString(String(number), x, y);
    }
}
