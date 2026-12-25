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

import { Locale } from "../Locale";

export type SheetSize = "peek" | "half" | "full";

export interface SheetContent {
    title: string;
    body: HTMLElement;
    size?: SheetSize;
    // extra element(s) shown in the header, right of the title
    headerExtra?: HTMLElement;
    onClose?: () => void;
}

// One reusable bottom sheet with three heights. Drag the handle (or the header) up or
// down to change the height; dragging below the lowest height closes it.
export class BottomSheet {
    // a phone held sideways, where the sheet is a panel at the side (see mobile.css)
    static readonly SIDE_QUERY = "(orientation: landscape) and (max-height: 500px) and (min-width: 540px)";

    readonly el: HTMLDivElement;
    private header: HTMLDivElement;
    private titleEl: HTMLDivElement;
    private extraEl: HTMLDivElement;
    private body: HTMLDivElement;
    private size: SheetSize = "half";
    private content: SheetContent | null = null;
    private dragStartY = 0;
    private dragStartH = 0;
    private dragging = false;
    private dragMoved = false;
    // called after the sheet opens, closes or changes height
    onChange: (() => void) | null = null;

    constructor(parent: HTMLElement) {
        this.el = document.createElement("div");
        this.el.className = "mSheet";
        this.el.setAttribute("role", "dialog");
        this.el.hidden = true;

        this.header = document.createElement("div");
        this.header.className = "mSheetHeader";
        const handle = document.createElement("div");
        handle.className = "mSheetHandle";
        this.header.appendChild(handle);

        const row = document.createElement("div");
        row.className = "mSheetTitleRow";
        this.titleEl = document.createElement("div");
        this.titleEl.className = "mSheetTitle";
        this.extraEl = document.createElement("div");
        this.extraEl.className = "mSheetExtra";
        const close = document.createElement("button");
        close.className = "mIconBtn mSheetClose";
        close.textContent = "✕";
        close.setAttribute("aria-label", Locale.LS("Close"));
        close.addEventListener("click", () => this.close());
        row.appendChild(this.titleEl);
        row.appendChild(this.extraEl);
        row.appendChild(close);
        this.header.appendChild(row);
        this.el.appendChild(this.header);

        this.body = document.createElement("div");
        this.body.className = "mSheetBody";
        this.el.appendChild(this.body);
        parent.appendChild(this.el);

        this.header.addEventListener("touchstart", e => this.dragStart(e), { passive: false });
        this.header.addEventListener("touchmove", e => this.dragMove(e), { passive: false });
        this.header.addEventListener("touchend", () => this.dragEnd());
        this.header.addEventListener("touchcancel", () => this.dragEnd());
    }

    isOpen(): boolean { return !this.el.hidden; }
    isAtSide(): boolean { return window.matchMedia(BottomSheet.SIDE_QUERY).matches; }
    getContent(): SheetContent | null { return this.isOpen() ? this.content : null; }

    open(content: SheetContent): void {
        const old = this.content;
        this.content = null;
        if (old != null && old !== content)
            old.onClose?.();
        this.content = content;
        this.titleEl.textContent = content.title;
        this.extraEl.replaceChildren();
        if (content.headerExtra)
            this.extraEl.appendChild(content.headerExtra);
        this.body.replaceChildren(content.body);
        this.body.scrollTop = 0;
        this.el.hidden = false;
        this.setSize(content.size ?? "half");
    }

    setTitle(s: string): void { this.titleEl.textContent = s; }

    close(): void {
        if (!this.isOpen())
            return;
        this.el.hidden = true;
        const c = this.content;
        this.content = null;
        this.body.replaceChildren();
        // blur a focused field so the iOS keyboard goes away
        (document.activeElement as HTMLElement | null)?.blur?.();
        c?.onClose?.();
        this.onChange?.();
    }

    setSize(s: SheetSize): void {
        this.size = s;
        this.el.dataset.size = s;
        this.el.style.height = "";
        this.onChange?.();
    }

    getSize(): SheetSize { return this.size; }

    // the height the sheet covers, in px (0 when closed)
    coveredHeight(): number {
        return this.isOpen() ? this.el.getBoundingClientRect().height : 0;
    }

    private dragStart(e: TouchEvent): void {
        if (e.touches.length !== 1 || this.isAtSide())
            return;
        // let the close button and header widgets work normally
        if ((e.target as HTMLElement).closest("button, input, select"))
            return;
        e.preventDefault();
        this.dragging = true;
        this.dragMoved = false;
        this.dragStartY = e.touches[0].clientY;
        this.dragStartH = this.el.getBoundingClientRect().height;
        this.el.classList.add("mSheetDragging");
    }

    private dragMove(e: TouchEvent): void {
        if (!this.dragging)
            return;
        e.preventDefault();
        const dy = e.touches[0].clientY - this.dragStartY;
        if (Math.abs(dy) > 6)
            this.dragMoved = true;
        const h = Math.max(40, Math.min(window.innerHeight - 40, this.dragStartH - dy));
        this.el.style.height = h + "px";
    }

    private dragEnd(): void {
        if (!this.dragging)
            return;
        this.dragging = false;
        this.el.classList.remove("mSheetDragging");
        if (!this.dragMoved) {
            // a tap on the handle cycles the height
            this.el.style.height = "";
            this.setSize(this.size === "full" ? "half" : "full");
            return;
        }
        const h = this.el.getBoundingClientRect().height;
        // the heights mobile.css gives each size
        const sizes: [SheetSize, number][] = [];
        const dragged = this.el.style.height;
        this.el.style.height = "";
        for (const sz of ["peek", "half", "full"] as SheetSize[]) {
            this.el.dataset.size = sz;
            sizes.push([sz, this.el.getBoundingClientRect().height]);
        }
        this.el.dataset.size = this.size;
        this.el.style.height = dragged;
        if (h < sizes[0][1] * 0.6) {
            this.el.style.height = "";
            this.close();
            return;
        }
        let best = sizes[0];
        for (const s of sizes)
            if (Math.abs(s[1] - h) < Math.abs(best[1] - h))
                best = s;
        this.setSize(best[0]);
    }
}
