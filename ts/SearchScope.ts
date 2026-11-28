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

import { Locale } from "./Locale";
import { CommandPaletteRegistry, PaletteCommand } from "./CommandPaletteRegistry";

// What the search UIs (menu-bar field and command palette) look through.
// One setting shared by both, remembered across sessions.
export type SearchScope = "all" | "components" | "menu" | "circuits";

export interface ScopeInfo {
    scope: SearchScope;
    label: string;        // entry in the filter popup
    placeholder: string;  // input placeholder while this scope is active
}

export const SCOPES: ScopeInfo[] = [
    { scope: "all", label: "Search All", placeholder: "Search..." },
    { scope: "components", label: "Search Components", placeholder: "Search components..." },
    { scope: "menu", label: "Search Menu", placeholder: "Search menu..." },
    { scope: "circuits", label: "Search Circuits Menu", placeholder: "Search circuits..." },
];

export class SearchScopeSetting {
    private static readonly KEY = "componentSearchScope";
    private static current: SearchScope | null = null;
    private static listeners: ((scope: SearchScope) => void)[] = [];

    static get(): SearchScope {
        if (SearchScopeSetting.current == null)
            SearchScopeSetting.current = SearchScopeSetting.load();
        return SearchScopeSetting.current;
    }

    static set(scope: SearchScope): void {
        SearchScopeSetting.current = scope;
        try {
            localStorage.setItem(SearchScopeSetting.KEY, scope);
        } catch (e) {
            // storage blocked; keep the in-memory value
        }
        for (const l of SearchScopeSetting.listeners.slice())
            l(scope);
    }

    // Returns a function that removes the listener.
    static subscribe(listener: (scope: SearchScope) => void): () => void {
        SearchScopeSetting.listeners.push(listener);
        return () => {
            const i = SearchScopeSetting.listeners.indexOf(listener);
            if (i >= 0)
                SearchScopeSetting.listeners.splice(i, 1);
        };
    }

    static info(scope: SearchScope): ScopeInfo {
        return SCOPES.find(s => s.scope === scope)!;
    }

    // Storage can be missing or throw (private mode, blocked site data);
    // fall back to "all".
    private static load(): SearchScope {
        try {
            const s = localStorage.getItem(SearchScopeSetting.KEY);
            if (s != null && SCOPES.some(info => info.scope === s))
                return s as SearchScope;
        } catch (e) {
            // ignore
        }
        return "all";
    }

    // Whether a command belongs to a scope (used to filter the palette's
    // Recent list).
    static matches(scope: SearchScope, cmd: PaletteCommand): boolean {
        switch (scope) {
            case "components": return CommandPaletteRegistry.componentCommands.includes(cmd);
            case "circuits": return cmd.category === "Circuits";
            case "menu": return cmd.category !== "Circuits" && !CommandPaletteRegistry.componentCommands.includes(cmd);
            default: return true;
        }
    }
}

// Funnel button plus its scope popup. The owner places `button` and `menu`
// (both absolutely positioned via CSS) inside a positioned container.
export class ScopeFilterButton {
    readonly button: HTMLButtonElement;
    readonly menu: HTMLDivElement;
    private unsubscribe: () => void;
    private onDocMouseDown: (e: MouseEvent) => void;

    // onPicked runs after the user picks a scope from the popup.
    constructor(private container: HTMLElement, onPicked: () => void, extraClass = "") {
        this.button = document.createElement("button");
        this.button.type = "button";
        this.button.className = "scopeFilter" + (extraClass ? " " + extraClass : "");
        this.button.setAttribute("aria-haspopup", "true");
        this.button.setAttribute("aria-expanded", "false");
        // Funnel icon
        this.button.innerHTML =
            '<svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">' +
            '<path d="M1.5 2h13l-5 6v5l-3 1.5V8z" fill="none" stroke="currentColor" ' +
            'stroke-width="1.5" stroke-linejoin="round"/></svg>';

        this.menu = document.createElement("div");
        this.menu.className = "scopeFilterMenu" + (extraClass ? " " + extraClass + "Menu" : "");
        this.menu.setAttribute("role", "menu");
        this.menu.style.display = "none";
        for (const info of SCOPES) {
            const item = document.createElement("div");
            item.className = "scopeFilterItem";
            item.setAttribute("role", "menuitemradio");
            item.setAttribute("data-scope", info.scope);
            item.textContent = Locale.LS(info.label);
            item.addEventListener("mousedown", (e) => e.preventDefault());
            item.addEventListener("click", (e) => {
                e.stopPropagation();
                this.hideMenu();
                SearchScopeSetting.set(info.scope);
                onPicked();
            });
            this.menu.appendChild(item);
        }

        // mousedown + preventDefault keeps focus in the owner's input.
        this.button.addEventListener("mousedown", (e) => e.preventDefault());
        this.button.addEventListener("click", (e) => {
            e.stopPropagation();
            if (this.isMenuShowing())
                this.hideMenu();
            else
                this.showMenu();
        });
        this.onDocMouseDown = (e: MouseEvent) => {
            if (!this.container.contains(e.target as Node))
                this.hideMenu();
        };
        document.addEventListener("mousedown", this.onDocMouseDown);

        this.update(SearchScopeSetting.get());
        this.unsubscribe = SearchScopeSetting.subscribe((s) => this.update(s));
    }

    private update(scope: SearchScope): void {
        const label = Locale.LS(SearchScopeSetting.info(scope).label);
        this.button.title = label;
        this.button.setAttribute("aria-label", label);
        // Highlight the button when the search is narrowed.
        this.button.classList.toggle("scopeFilterActive", scope !== "all");
        this.menu.querySelectorAll(".scopeFilterItem").forEach(el => {
            const on = el.getAttribute("data-scope") === scope;
            el.classList.toggle("scopeFilterItemChecked", on);
            el.setAttribute("aria-checked", on ? "true" : "false");
        });
    }

    isMenuShowing(): boolean {
        return this.menu.style.display !== "none";
    }

    showMenu(): void {
        this.menu.style.display = "block";
        this.button.setAttribute("aria-expanded", "true");
    }

    hideMenu(): void {
        this.menu.style.display = "none";
        this.button.setAttribute("aria-expanded", "false");
    }

    dispose(): void {
        this.unsubscribe();
        document.removeEventListener("mousedown", this.onDocMouseDown);
    }
}
