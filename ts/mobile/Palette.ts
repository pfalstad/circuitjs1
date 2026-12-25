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

import { CirSim } from "../CirSim";
import { Locale } from "../Locale";
import { CommandPaletteRegistry } from "../CommandPaletteRegistry";
import { capitalize } from "./capitalize";

// the common elements: class name, name (for Locale.LS()), and the name of the Toolbar
// icon field to draw it with (or a short text when the toolbar has no icon for it)
// (in lower case where there is such a name: "Capacitor", say, is the title of a circuit)
const COMMON: [string, string, string][] = [
    ["ResistorElm", "resistor", "resistorIcon"],
    ["CapacitorElm", "capacitor", "capacitorIcon"],
    ["InductorElm", "inductor", "inductIcon"],
    ["DCVoltageElm", "DC source", "voltage2Icon"],
    ["ACVoltageElm", "A/C source", "acSrcIcon"],
    ["GroundElm", "ground", "groundIcon"],
    ["RailElm", "Rail (+V)", "railIcon"],
    ["DiodeElm", "diode", "diodeIcon"],
    ["LEDElm", "LED", "text:LED"],
    ["NTransistorElm", "NPN", "transistorIcon"],
    ["PTransistorElm", "PNP", "pnpTransistorIcon"],
    ["NMosfetElm", "n-MOSFET", "fetIcon"],
    ["OpAmpElm", "op-amp", "opAmpBotIcon"],
    ["SwitchElm", "Switch", "switchIcon"],
    ["PushSwitchElm", "push switch (SPST)", "text:⏺"],
    ["PotElm", "potentiometer", "text:POT"],
    ["LampElm", "lamp", "text:💡"],
    ["ProbeElm", "voltmeter", "text:V"],
    ["AmmeterElm", "Ammeter", "text:A"],
    ["LabeledNodeElm", "Label~", "text:abc"],
];

export interface PaletteHost {
    startPlace(cls: string, label: string): void;
    startWire(): void;
}

// The element palette: tiles with the common elements, and a search over every
// element the Draw menu has.
export class Palette {
    constructor(private app: CirSim, private host: PaletteHost) {}

    private icon(spec: string): HTMLElement {
        const span = document.createElement("span");
        span.className = "mTileIcon";
        if (spec.startsWith("text:")) {
            span.textContent = spec.substring(5);
            span.classList.add("mTileIconText");
            return span;
        }
        const tb = this.app.ui.toolbar as any;
        const svg: string | undefined = spec === "resistorIcon" && this.app.menus.euroResistorCheckItem.getState()
            ? tb?.euroResistorIcon : tb?.[spec];
        if (svg && typeof tb.makeSvg === "function")
            span.innerHTML = tb.makeSvg(svg, 32);
        return span;
    }

    build(): HTMLElement {
        const body = document.createElement("div");
        body.className = "mPalette";

        const search = document.createElement("input");
        search.type = "search";
        search.className = "mSearch";
        search.placeholder = Locale.LS("Search components...");
        search.setAttribute("aria-label", Locale.LS("Search components..."));
        search.autocomplete = "off";
        search.spellcheck = false;
        body.appendChild(search);

        const grid = document.createElement("div");
        grid.className = "mTiles";
        const wire = this.tile(capitalize(Locale.LS("wire")), "wireIcon", () => this.host.startWire());
        grid.appendChild(wire);
        for (const [cls, label, icon] of COMMON) {
            const name = capitalize(Locale.LS(label));
            CirSim.preloadClass(cls);
            grid.appendChild(this.tile(name, icon, () => this.host.startPlace(cls, name)));
        }
        body.appendChild(grid);

        const results = document.createElement("div");
        results.className = "mList";
        body.appendChild(results);

        search.addEventListener("input", () => {
            const q = search.value.trim();
            grid.hidden = q.length > 0;
            results.replaceChildren();
            if (q.length === 0)
                return;
            const hits = CommandPaletteRegistry.searchComponents(q, 60);
            if (hits.length === 0) {
                const e = document.createElement("div");
                e.className = "mEmpty";
                e.textContent = Locale.LS("No matches");
                results.appendChild(e);
            }
            for (const cmd of hits) {
                if (cmd.item == null)
                    continue;
                const label = Locale.LS(cmd.label);
                const b = document.createElement("button");
                b.className = "mRow";
                const title = document.createElement("span");
                title.className = "mRowTitle";
                title.textContent = label;
                b.appendChild(title);
                if (cmd.hint) {
                    const h = document.createElement("span");
                    h.className = "mRowHint";
                    h.textContent = Locale.LS(cmd.hint);
                    b.appendChild(h);
                }
                const cls = cmd.item;
                b.addEventListener("click", () => {
                    if (cls === "WireElm")
                        this.host.startWire();
                    else
                        this.host.startPlace(cls, label);
                });
                results.appendChild(b);
            }
        });
        return body;
    }

    private tile(label: string, icon: string, action: () => void): HTMLElement {
        const b = document.createElement("button");
        b.className = "mTile";
        b.setAttribute("aria-label", label);
        b.appendChild(this.icon(icon));
        const l = document.createElement("span");
        l.className = "mTileLabel";
        l.textContent = label;
        b.appendChild(l);
        b.addEventListener("click", action);
        return b;
    }
}
