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

import { CirSim } from "./CirSim";
import { Locale } from "./Locale";
import { CommandPalette } from "./CommandPalette";
import { CommandPaletteRegistry, PaletteCommand } from "./CommandPaletteRegistry";
import { SearchScopeSetting, ScopeFilterButton } from "./SearchScope";
import type { SearchScope } from "./SearchScope";

// Always-visible search field in the menu bar. Typing filters the element
// list directly, so placing a part no longer requires walking through
// Draw -> submenu -> item. Enter or a click runs the selected entry.
//
// A filter button inside the field picks what is searched: everything
// (default), components only, menu actions, or the example circuits. The
// choice is shared with the command palette (see SearchScope). The
// entries come from CommandPaletteRegistry, i.e. the same ones the command
// palette uses, so labels, translations and keywords stay in sync with the
// menus automatically.
export class ComponentSearch {
    private app: CirSim;
    private root: HTMLDivElement;
    input: HTMLInputElement;
    private list: HTMLDivElement;
    private filter: ScopeFilterButton;
    private results: PaletteCommand[] = [];
    private selected = 0;

    private static readonly MAX_RESULTS = 12;
    // Per-section caps in "all" mode, so one group can't crowd out the others.
    private static readonly MAX_ALL_COMPONENTS = 8;
    private static readonly MAX_ALL_MENU = 5;
    private static readonly MAX_ALL_CIRCUITS = 5;

    constructor(app: CirSim, parent: HTMLElement) {
        this.app = app;

        this.root = document.createElement("div");
        this.root.className = "componentSearch";

        this.input = document.createElement("input");
        this.input.type = "text";
        this.input.className = "componentSearchInput";
        this.input.setAttribute("role", "combobox");
        this.input.setAttribute("aria-expanded", "false");
        this.input.autocomplete = "off";
        this.input.spellcheck = false;

        this.list = document.createElement("div");
        this.list.className = "componentSearchList";
        this.list.style.display = "none";

        this.filter = new ScopeFilterButton(this.root, () => {
            this.input.focus();
            this.refresh();
        });

        this.root.appendChild(this.input);
        this.root.appendChild(this.filter.button);
        this.root.appendChild(this.filter.menu);
        this.root.appendChild(this.list);
        parent.appendChild(this.root);

        this.applyScope(SearchScopeSetting.get());
        // The palette's funnel changes the same setting.
        SearchScopeSetting.subscribe((s) => this.applyScope(s));

        this.filter.button.addEventListener("click", () => {
            if (this.filter.isMenuShowing())
                this.hide();
        });

        this.input.addEventListener("input", () => this.refresh());
        this.input.addEventListener("focus", () => this.refresh());
        this.input.addEventListener("keydown", (e) => this.onKeyDown(e));
        this.input.addEventListener("blur", () => {
            // Delay so a click on a result still lands before the list is hidden.
            window.setTimeout(() => {
                if (document.activeElement !== this.input)
                    this.hide();
            }, 150);
        });
    }

    private applyScope(scope: SearchScope): void {
        let placeholder = Locale.LS(SearchScopeSetting.info(scope).placeholder);
        this.input.setAttribute("aria-label", placeholder);
        // Mention the "/" shortcut for the full search (command palette),
        // unless the user bound "/" to something else or there's no keyboard.
        const bound = this.app.shortcuts != null ? this.app.shortcuts.get(47) : null;
        const slashOpensPalette = bound == null || bound === CirSim.COMMAND_PALETTE_SHORTCUT_ACTION;
        const touchOnly = window.matchMedia != null && window.matchMedia("(pointer: coarse)").matches;
        if (slashOpensPalette && !touchOnly)
            placeholder += "  " + Locale.LS("(or press /)");
        this.input.placeholder = placeholder;
    }

    focus(): void {
        this.input.focus();
        this.input.select();
    }

    private onKeyDown(e: KeyboardEvent): void {
        // Keep the canvas/global shortcut handlers out of the way while typing.
        if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === "Escape") {
            e.stopPropagation();
            e.preventDefault();
        }
        if (e.key === "ArrowDown") {
            this.moveSelection(1);
        } else if (e.key === "ArrowUp") {
            this.moveSelection(-1);
        } else if (e.key === "Enter") {
            this.select(this.selected);
        } else if (e.key === "Escape") {
            this.filter.hideMenu();
            this.clear();
        }
    }

    private refresh(): void {
        const query = this.input.value.trim();
        if (query.length === 0) {
            this.hide();
            return;
        }
        this.filter.hideMenu();
        const max = ComponentSearch.MAX_RESULTS;
        const sections: { title: string | null; cmds: PaletteCommand[] }[] = [];
        switch (SearchScopeSetting.get()) {
            case "components":
                sections.push({ title: null, cmds: CommandPaletteRegistry.searchComponents(query, max) });
                break;
            case "menu":
                sections.push({ title: null, cmds: CommandPaletteRegistry.searchMenu(query, max) });
                break;
            case "circuits":
                sections.push({ title: null, cmds: CommandPaletteRegistry.searchCircuits(query, max) });
                break;
            default: {
                sections.push({ title: "Components",
                    cmds: CommandPaletteRegistry.searchComponents(query, ComponentSearch.MAX_ALL_COMPONENTS) });
                sections.push({ title: "Menu",
                    cmds: CommandPaletteRegistry.searchMenu(query, ComponentSearch.MAX_ALL_MENU) });
                // Hundreds of circuits: wait for a couple of characters, like the palette.
                const circuits = (query.length >= CommandPaletteRegistry.MIN_CIRCUIT_QUERY_LEN)
                    ? CommandPaletteRegistry.searchCircuits(query, ComponentSearch.MAX_ALL_CIRCUITS) : [];
                sections.push({ title: "Circuits", cmds: circuits });
                break;
            }
        }
        this.results = [];
        for (const sec of sections)
            this.results.push(...sec.cmds);
        this.selected = 0;
        this.render(query, sections);
    }

    private render(query: string, sections: { title: string | null; cmds: PaletteCommand[] }[]): void {
        this.list.innerHTML = "";
        this.list.style.display = "block";
        this.input.setAttribute("aria-expanded", "true");

        if (this.results.length === 0) {
            const empty = document.createElement("div");
            empty.className = "componentSearchEmpty";
            empty.textContent = Locale.LS(SearchScopeSetting.get() === "components" ? "No matching components" : "No matches");
            this.list.appendChild(empty);
            return;
        }

        let i = 0;
        for (const sec of sections) {
            if (sec.cmds.length === 0)
                continue;
            if (sec.title != null) {
                const head = document.createElement("div");
                head.className = "componentSearchSection";
                head.textContent = Locale.LS(sec.title);
                head.addEventListener("mousedown", (e) => e.preventDefault());
                this.list.appendChild(head);
            }
            for (const cmd of sec.cmds)
                this.addRow(cmd, i++, query);
        }
    }

    private addRow(cmd: PaletteCommand, i: number, query: string): void {
        const row = document.createElement("div");
        row.className = "componentSearchItem" + (i === this.selected ? " componentSearchItemSelected" : "");
        row.setAttribute("data-index", String(i));

        const label = document.createElement("span");
        label.className = "componentSearchLabel";
        // Component entries carry the plain element name ("Widerstand
        // einfügen"), no "Mode: " prefix like the command palette.
        const text = Locale.LS(cmd.label);
        label.innerHTML = CommandPaletteRegistry.highlightMatch(text, query);
        row.appendChild(label);

        if (cmd.hint != null && cmd.hint.length > 0) {
            const hint = document.createElement("span");
            hint.className = "componentSearchHint";
            hint.textContent = Locale.LS(cmd.hint);
            row.appendChild(hint);
        } else if (cmd.category !== "Mode" && cmd.category !== "Circuits") {
            // Menu actions: show which menu they live in.
            const hint = document.createElement("span");
            hint.className = "componentSearchHint";
            hint.textContent = Locale.LS(cmd.category);
            row.appendChild(hint);
        }

        // mousedown + preventDefault keeps focus in the input, so the blur
        // handler doesn't tear the list down before the click is delivered.
        row.addEventListener("mousedown", (e) => e.preventDefault());
        row.addEventListener("click", () => this.select(i));
        this.list.appendChild(row);
    }

    private moveSelection(delta: number): void {
        if (this.results.length === 0)
            return;
        this.selected += delta;
        if (this.selected < 0)
            this.selected = this.results.length - 1;
        if (this.selected >= this.results.length)
            this.selected = 0;
        const rows = this.list.querySelectorAll(".componentSearchItem");
        rows.forEach((row, i) => row.classList.toggle("componentSearchItemSelected", i === this.selected));
        const sel = rows[this.selected] as HTMLElement | undefined;
        if (sel != null)
            sel.scrollIntoView({ block: "nearest" });
    }

    private select(index: number): void {
        if (index < 0 || index >= this.results.length)
            return;
        const cmd = this.results[index];
        this.clear();
        CommandPalette.execute(cmd);
    }

    private clear(): void {
        this.input.value = "";
        this.hide();
        this.input.blur();
    }

    private hide(): void {
        this.list.style.display = "none";
        this.list.innerHTML = "";
        this.results = [];
        this.selected = 0;
        this.input.setAttribute("aria-expanded", "false");
    }
}
