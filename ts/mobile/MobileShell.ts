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

import type { CirSim } from "../CirSim";
import type { CircuitElm } from "../CircuitElm";
import type { UIManager } from "../UIManager";
import type { CheckItem } from "../Menus";
import { CirSim as CirSimClass } from "../CirSim";
import { Locale } from "../Locale";
import { BottomSheet } from "./BottomSheet";
import { TouchController, type TouchMode, type TouchHost } from "./TouchController";
import { CircuitBrowser } from "./CircuitBrowser";
import { ElementSheet, type ElementSheetHost } from "./ElementSheet";
import { Palette, type PaletteHost } from "./Palette";
import { ExportAsLocalFileDialog } from "../ExportAsLocalFileDialog";
import { capitalize } from "./capitalize";

const SCOPE_HEIGHTS = [0.2, 0.35, 0.5];

// The touch UI of mobile.html: a top bar (title, run/pause, reset, menu), a bottom bar
// whose buttons depend on the mode (view or edit), a small bar for placing elements and
// drawing wires, and one bottom sheet for the circuit list, elements, scopes, the
// palette and the menu. All of it is HTML over the canvas.
export class MobileShell implements TouchHost, ElementSheetHost, PaletteHost {
    mode: TouchMode = "view";
    placeClass: string | null = null;
    placeVertical = false;

    private app: CirSim;
    private ui: UIManager;
    private root: HTMLDivElement;
    private titleBtn: HTMLButtonElement;
    private runBtn: HTMLButtonElement;
    private viewBar: HTMLDivElement;
    private editBar: HTMLDivElement;
    private modeBar: HTMLDivElement;
    private modeLabel: HTMLSpanElement;
    private verticalBtn: HTMLButtonElement;
    private undoBtn: HTMLButtonElement;
    private redoBtn: HTMLButtonElement;
    readonly sheet: BottomSheet;
    readonly touch: TouchController;
    private browser: CircuitBrowser;
    private palette: Palette;
    private elementSheet: ElementSheet | null = null;
    private wasRunningBeforeHide = false;
    private lastTitle: string | null = null;
    private editHintShown = false;

    constructor(app: CirSim, ui: UIManager) {
        this.app = app;
        this.ui = ui;
        document.body.classList.add("mBody");

        this.root = document.createElement("div");
        this.root.className = "mShell";
        document.body.appendChild(this.root);

        // ---- top bar ----
        const top = this.div("mTopBar");
        this.titleBtn = this.btn("mTitle", "CircuitJS", () => this.openBrowser());
        this.titleBtn.setAttribute("aria-label", Locale.LS("Circuits"));
        top.appendChild(this.titleBtn);
        this.runBtn = this.iconBtn("⏸\uFE0E", Locale.LS("Pause"), () => this.app.setSimRunning(!this.app.simIsRunning()));
        top.appendChild(this.runBtn);
        top.appendChild(this.iconBtn("⟲", Locale.LS("Reset"), () => this.app.resetAction()));
        top.appendChild(this.iconBtn("⋯", Locale.LS("Menu"), () => this.openMenu()));
        this.root.appendChild(top);

        // ---- bottom bars ----
        this.viewBar = this.div("mBottomBar");
        this.viewBar.appendChild(this.barBtn("☰", Locale.LS("Circuits"), () => this.openBrowser()));
        this.viewBar.appendChild(this.barBtn("⌖", Locale.LS("Center~"), () => this.center()));
        this.viewBar.appendChild(this.barBtn("∿", Locale.LS("Scopes"), () => this.cycleScopeHeight()));
        this.viewBar.appendChild(this.barBtn("✎", Locale.LS("Edit"), () => this.setMode("edit")));
        this.root.appendChild(this.viewBar);

        this.editBar = this.div("mBottomBar mEditBar");
        this.editBar.appendChild(this.barBtn("＋", Locale.LS("Add"), () => this.openPalette()));
        this.editBar.appendChild(this.barBtn("╱", capitalize(Locale.LS("wire")), () => this.startWire()));
        this.undoBtn = this.barBtn("↶", Locale.LS("Undo"), () => this.undoRedo("undo"));
        this.redoBtn = this.barBtn("↷", Locale.LS("Redo"), () => this.undoRedo("redo"));
        this.editBar.appendChild(this.undoBtn);
        this.editBar.appendChild(this.redoBtn);
        this.editBar.appendChild(this.barBtn("✓", Locale.LS("Done"), () => this.setMode("view"), "mPrimary"));
        this.editBar.hidden = true;
        this.root.appendChild(this.editBar);

        // ---- mode bar (placing an element / drawing wires) ----
        this.modeBar = this.div("mModeBar");
        this.modeLabel = document.createElement("span");
        this.modeLabel.className = "mModeLabel";
        this.modeBar.appendChild(this.modeLabel);
        this.verticalBtn = this.btn("mChip", Locale.LS("Vertical"), () => {
            this.placeVertical = !this.placeVertical;
            this.verticalBtn.setAttribute("aria-pressed", String(this.placeVertical));
        });
        this.verticalBtn.setAttribute("aria-pressed", "false");
        this.modeBar.appendChild(this.verticalBtn);
        this.modeBar.appendChild(this.btn("mChip mChipStrong", Locale.LS("Done"), () => this.setMode("edit")));
        this.modeBar.hidden = true;
        this.root.appendChild(this.modeBar);

        this.sheet = new BottomSheet(this.root);
        this.browser = new CircuitBrowser(app);
        this.browser.onLoaded = () => this.sheet.close();
        this.palette = new Palette(app, this);
        this.touch = new TouchController(app, this, ui.canvasWrapper);

        document.addEventListener("visibilitychange", () => this.onVisibilityChange());
        window.visualViewport?.addEventListener("resize", () => this.app.repaint());
        // keep undo/redo buttons in step with the undo stacks
        setInterval(() => this.updateUndoButtons(), 500);
    }

    // ---- small DOM helpers ----

    private div(cls: string): HTMLDivElement {
        const d = document.createElement("div");
        d.className = cls;
        return d;
    }

    private btn(cls: string, text: string, action: () => void): HTMLButtonElement {
        const b = document.createElement("button");
        b.className = cls;
        b.textContent = text;
        b.addEventListener("click", action);
        return b;
    }

    private iconBtn(icon: string, label: string, action: () => void): HTMLButtonElement {
        const b = this.btn("mIconBtn", icon, action);
        b.setAttribute("aria-label", label);
        b.title = label;
        return b;
    }

    private barBtn(icon: string, label: string, action: () => void, extra = ""): HTMLButtonElement {
        const b = document.createElement("button");
        b.className = "mBarBtn " + extra;
        const i = document.createElement("span");
        i.className = "mBarIcon";
        i.textContent = icon;
        i.setAttribute("aria-hidden", "true");
        const l = document.createElement("span");
        l.className = "mBarLabel";
        l.textContent = label;
        b.appendChild(i);
        b.appendChild(l);
        b.addEventListener("click", action);
        return b;
    }

    toast(msg: string): void {
        this.ui.showToast(msg, 2000);
    }

    // ---- state shown in the bars ----

    setTitle(s: string | null): void {
        this.lastTitle = s;
        this.titleBtn.textContent = (s && s.length > 0 ? s : "CircuitJS") + " ▾";
    }

    updateRunState(): void {
        const running = this.app.simIsRunning();
        this.runBtn.textContent = running ? "⏸\uFE0E" : "▶\uFE0E";
        const label = running ? Locale.LS("Pause") : Locale.LS("Run");
        this.runBtn.setAttribute("aria-label", label);
        this.runBtn.title = label;
        this.runBtn.classList.toggle("mStopped", !running);
    }

    private updateUndoButtons(): void {
        if (this.mode === "view")
            return;
        const um = this.app.undoManager as any;
        if (um == null)
            return;
        this.undoBtn.disabled = !(um.undoStack?.length > 0);
        this.redoBtn.disabled = !(um.redoStack?.length > 0);
    }

    layoutChanged(): void {}

    // ---- modes ----

    setMode(m: TouchMode): void {
        const prev = this.mode;
        if (prev === "place" && m !== "place")
            this.app.mouse.cancelToolbarDrag();
        if ((prev === "wire") !== (m === "wire") || m === "view")
            this.app.commands.menuPerformed("main", m === "wire" ? "WireElm" : "Select");
        this.mode = m;
        if (m !== "place")
            this.placeClass = null;
        this.viewBar.hidden = m !== "view";
        this.editBar.hidden = m === "view";
        this.modeBar.hidden = m !== "place" && m !== "wire";
        this.verticalBtn.hidden = m !== "place";
        document.body.dataset.mode = m;
        if (m === "view" || m === "edit") {
            this.app.mouse.clearSelection();
            // show the element sheet's actions for the new mode
            const content = this.sheet.getContent();
            const elm = this.elementSheet?.elm;
            if (content != null && elm != null)
                this.openElement(elm);
        }
        if (prev === "view" && m === "edit" && !this.editHintShown) {
            this.editHintShown = true;
            this.toast(Locale.LS("Drag an element to move it"));
        }
        this.updateUndoButtons();
        this.app.repaint();
    }

    startPlace(cls: string, label: string): void {
        if (this.app.ui.isReadOnly())
            return;
        CirSimClass.preloadClass(cls);
        this.sheet.close();
        this.setMode("place");
        this.placeClass = cls;
        this.modeLabel.textContent = Locale.LS("Tap the circuit to place: ") + label;
    }

    startWire(): void {
        if (this.app.ui.isReadOnly())
            return;
        this.sheet.close();
        this.setMode("wire");
        this.modeLabel.textContent = Locale.LS("Draw wires with your finger");
    }

    onPlaced(elm: CircuitElm | null): void {
        this.setMode("edit");
        if (elm != null)
            this.openElement(elm);
    }

    onElementMoved(elm: CircuitElm): void {
        if (this.elementSheet?.elm === elm && this.sheet.isOpen())
            return;
        this.app.mouse.setMouseElm(elm);
    }

    private undoRedo(which: "undo" | "redo"): void {
        // undo rebuilds the whole circuit, so the element sheet's element goes away; show
        // the sheet again for the element in the same place in the list, if there is one
        const elm = this.sheet.isOpen() ? this.elementSheet?.elm ?? null : null;
        const index = elm != null ? this.app.elmList.indexOf(elm) : -1;
        const cls = elm?.constructor;
        this.sheet.close();
        this.app.commands.menuPerformed("edit", which);
        this.updateUndoButtons();
        if (index >= 0) {
            const list = this.app.elmList;
            const again = list[index];
            if (again != null && again !== elm && again.constructor === cls)
                this.openElement(again);
        }
    }

    // ---- sheets ----

    closeSheet(): void {
        this.sheet.close();
    }

    openBrowser(): void {
        this.sheet.open({ title: Locale.LS("Circuits"), body: this.browser.build(), size: "full" });
    }

    openPalette(): void {
        this.sheet.open({ title: Locale.LS("Add"), body: this.palette.build(), size: "half" });
    }

    openElement(elm: CircuitElm): void {
        const es = new ElementSheet(this.app, this);
        const body = es.build(elm);
        this.sheet.open({
            title: ElementSheet.titleFor(elm), body, size: this.sheet.isOpen() ? this.sheet.getSize() : "half",
            onClose: () => {
                es.stop();
                if (this.elementSheet === es) {
                    this.elementSheet = null;
                    this.app.mouse.setMouseElm(null);
                    this.undoAutoPan();
                    this.app.repaint();
                }
            },
        });
        this.elementSheet = es;
        this.app.mouse.setMouseElm(elm);
        this.ensureVisible(elm);
        this.app.repaint();
    }

    // how far ensureVisible() moved the circuit, and where that left it, so closing the
    // sheet can move it back (unless the user has panned or zoomed since)
    private autoPan: { dx: number, dy: number, transform: number[] } | null = null;

    private undoAutoPan(): void {
        this.checkAutoPan();
        const p = this.autoPan;
        this.autoPan = null;
        if (p != null) {
            this.app.transform[4] += p.dx;
            this.app.transform[5] += p.dy;
        }
    }

    private checkAutoPan(): void {
        if (this.autoPan != null && this.autoPan.transform.some((v, i) => v !== this.app.transform[i]))
            this.autoPan = null;
    }

    // pan the circuit so elm isn't hidden behind the sheet
    private ensureVisible(elm: CircuitElm): void {
        const bb = elm.boundingBox;
        if (bb == null || !this.sheet.isOpen())
            return;
        this.checkAutoPan();
        const tr = this.app.transform;
        const cv = this.ui.cv.getBoundingClientRect();
        const sheet = this.sheet.el.getBoundingClientRect();
        // how far to move something from start..end so it ends before limit, but still starts
        // on the screen
        const shift = (start: number, end: number, limit: number) =>
            limit > 80 ? Math.max(0, Math.min(end - limit, start - 16)) : 0;
        let dx = 0, dy = 0;
        if (this.sheet.isAtSide()) {
            const x = bb.x * tr[0] + tr[4];
            dx = shift(x, x + bb.width * tr[0], sheet.left - cv.left - 16);
        } else {
            const y = bb.y * tr[3] + tr[5];
            dy = shift(y, y + bb.height * tr[3], Math.min(sheet.top - cv.top, this.app.circuitArea.height) - 16);
        }
        if (dx > 0 || dy > 0) {
            tr[4] -= dx;
            tr[5] -= dy;
            this.autoPan = { dx: dx + (this.autoPan?.dx ?? 0), dy: dy + (this.autoPan?.dy ?? 0), transform: tr.slice() };
        }
    }

    openScope(index: number): void {
        const sm = this.app.scopeManager;
        if (index < 0 || index >= sm.scopeCount)
            return;
        const body = this.div("mScopeSheet");
        const run = (item: string, close: boolean) => {
            sm.menuScope = index;
            sm.menuPlot = -1;
            this.app.commands.menuPerformed("scopepop", item);
            if (close)
                this.sheet.close();
            this.app.repaint();
        };
        const row = this.div("mActions");
        row.appendChild(this.btn("mAction", Locale.LS("Properties..."), () => run("properties", true)));
        row.appendChild(this.btn("mAction", "½× " + Locale.LS("Slower"), () => run("speed1/2", false)));
        row.appendChild(this.btn("mAction", "2× " + Locale.LS("Faster"), () => run("speed2", false)));
        row.appendChild(this.btn("mAction", Locale.LS("Clear"), () => run("reset", false)));
        row.appendChild(this.btn("mAction mDanger", Locale.LS("Remove"), () => run("remove", true)));
        body.appendChild(row);

        const h = this.div("mField");
        const hl = this.div("mFieldLabel");
        hl.textContent = Locale.LS("Scope height");
        h.appendChild(hl);
        const seg = this.div("mSegmented");
        for (const f of SCOPE_HEIGHTS) {
            const b = this.btn("mChip", Math.round(f * 100) + "%", () => this.setScopeHeight(f));
            seg.appendChild(b);
        }
        h.appendChild(seg);
        body.appendChild(h);

        const elm = sm.scopes[index].getElm();
        const title = Locale.LS("Scope") + (elm != null ? ": " + ElementSheet.titleFor(elm) : "");
        this.sheet.open({ title, body, size: "peek" });
    }

    private setScopeHeight(f: number): void {
        this.app.scopeManager.scopeHeightFraction = f;
        this.ui.setCircuitArea();
        this.app.repaint();
    }

    private cycleScopeHeight(): void {
        const sm = this.app.scopeManager;
        if (sm.scopeCount === 0) {
            this.toast(Locale.LS("No scopes. Tap an element and choose View in Scope."));
            return;
        }
        const cur = sm.scopeHeightFraction;
        let i = SCOPE_HEIGHTS.findIndex(f => f > cur + 0.01);
        if (i < 0)
            i = 0;
        this.setScopeHeight(SCOPE_HEIGHTS[i]);
    }

    private center(): void {
        this.app.centerCircuit();
        this.app.repaint();
    }

    // ---- the ⋯ menu ----

    private openMenu(): void {
        const app = this.app;
        const menus = app.menus;
        const body = this.div("mMenu");

        body.appendChild(this.sliderRow(Locale.LS("Simulation Speed"), 0, 259, app.ui.speedBar.getValue(),
            v => app.ui.speedBar.setValue(v)));
        body.appendChild(this.sliderRow(Locale.LS("Current Speed"), 1, 99, app.ui.currentBar.getValue(),
            v => app.ui.currentBar.setValue(v)));

        const toggles: [string, CheckItem][] = [
            [Locale.LS("Show Current"), menus.dotsCheckItem],
            [Locale.LS("Show Voltage"), menus.voltsCheckItem],
            [Locale.LS("Show Values"), menus.showValuesCheckItem],
            [Locale.LS("Show Overload Warnings"), menus.overloadWarningsCheckItem],
            [Locale.LS("Simulate Component Failures"), menus.componentFailuresCheckItem],
            [Locale.LS("European Resistors"), menus.euroResistorCheckItem],
            [Locale.LS("White Background"), menus.printableCheckItem],
        ];
        const boxes: [HTMLInputElement, CheckItem][] = [];
        for (const [label, item] of toggles) {
            const row = document.createElement("label");
            row.className = "mField mCheck";
            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = item.getState();
            const s = document.createElement("span");
            s.textContent = label;
            row.appendChild(cb);
            row.appendChild(s);
            cb.addEventListener("change", () => {
                if (item.getState() !== cb.checked)
                    item.toggle();
                // some toggles turn others off (voltage colors vs. power)
                for (const [b, it] of boxes)
                    b.checked = it.getState();
                app.repaint();
            });
            boxes.push([cb, item]);
            body.appendChild(row);
        }

        const list = this.div("mMenuList");
        list.appendChild(this.btn("mRow", "🔗 " + Locale.LS("Export As Link..."), () => this.shareLink()));
        list.appendChild(this.btn("mRow", "💾 " + Locale.LS("Save As..."), () => this.saveFile()));
        list.appendChild(this.btn("mRow", "📋 " + Locale.LS("Import From Text..."), () => {
            this.sheet.close();
            app.commands.menuPerformed("file", "importfromtext");
        }));
        list.appendChild(this.btn("mRow", "🖥 " + Locale.LS("Open full version"), () => {
            window.location.href = "circuitjs.html?ctz=" + this.compressedCircuit();
        }));
        list.appendChild(this.btn("mRow", "ⓘ " + Locale.LS("About / license"), () => this.openAbout()));
        body.appendChild(list);

        this.sheet.open({ title: Locale.LS("Menu"), body, size: "full" });
    }

    private sliderRow(label: string, min: number, max: number, value: number, set: (v: number) => void): HTMLElement {
        const row = this.div("mField");
        const l = this.div("mFieldLabel");
        l.textContent = label;
        row.appendChild(l);
        const s = document.createElement("input");
        s.type = "range";
        s.className = "mSlider";
        s.min = String(min);
        s.max = String(max);
        s.value = String(value);
        s.setAttribute("aria-label", label);
        s.addEventListener("input", () => set(Number(s.value)));
        row.appendChild(s);
        return row;
    }

    private compressedCircuit(): string {
        return (window as any).LZString.compressToEncodedURIComponent(this.app.dumpCircuit());
    }

    // save the circuit with the system's share sheet (on iOS that has "Save to Files"), or
    // if it doesn't take files, download it
    private async saveFile(): Promise<void> {
        let name = ExportAsLocalFileDialog.lastFileName;
        if (name == null) {
            const title = (this.lastTitle ?? "").replace(/[\\/:*?"<>|]/g, " ").trim();
            name = (title === "" || title === Locale.LS("Blank Circuit") ? "circuit" : title) + ".txt";
        }
        const files = [new File([this.app.dumpCircuit()], name, { type: "text/plain" })];
        if (navigator.canShare?.({ files })) {
            try {
                await navigator.share({ files });
                this.app.unsavedChanges = false;
                this.sheet.close();
                return;
            } catch (e) {
                if ((e as any)?.name === "AbortError")
                    return;     // cancelled
            }
        }
        this.sheet.close();
        this.app.commands.menuPerformed("file", "exportaslocalfile");
    }

    private async shareLink(): Promise<void> {
        const url = new URL(window.location.href);
        url.search = "?ctz=" + this.compressedCircuit();
        url.hash = "";
        const link = url.toString();
        const title = this.lastTitle ?? "CircuitJS";
        try {
            if (navigator.share) {
                await navigator.share({ title, url: link });
                return;
            }
        } catch (e) {
            // cancelled, or not allowed: fall back to the clipboard
            if ((e as any)?.name === "AbortError")
                return;
        }
        try {
            await navigator.clipboard.writeText(link);
            this.toast(Locale.LS("Link copied"));
        } catch (e) {
            window.prompt(Locale.LS("Export As Link..."), link);
        }
    }

    private openAbout(): void {
        const body = this.div("mAbout");
        const p1 = document.createElement("p");
        p1.textContent = "CircuitJS1 " + CirSimClass.versionString + " — " + Locale.LS("Mobile UI for CircuitJS1") + ".";
        const p2 = document.createElement("p");
        p2.textContent = "© Paul Falstad, Iain Sharp et al. " +
            "GNU General Public License v2 (or later).";
        const p3 = document.createElement("p");
        const a = document.createElement("a");
        a.href = "https://github.com/pfalstad/circuitjs1";
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = Locale.LS("Source code") + ": github.com/pfalstad/circuitjs1";
        p3.appendChild(a);
        body.appendChild(p1);
        body.appendChild(p2);
        body.appendChild(p3);
        const row = this.div("mActions");
        row.appendChild(this.btn("mAction", Locale.LS("About..."), () => {
            this.sheet.close();
            this.app.commands.menuPerformed("file", "about");
        }));
        row.appendChild(this.btn("mAction", Locale.LS("Open full version"), () => {
            window.location.href = "circuitjs.html?ctz=" + this.compressedCircuit();
        }));
        body.appendChild(row);
        this.sheet.open({ title: Locale.LS("About / license"), body, size: "half" });
    }

    // ---- battery ----

    private onVisibilityChange(): void {
        if (document.hidden) {
            this.wasRunningBeforeHide = this.app.simIsRunning();
            if (this.wasRunningBeforeHide)
                this.app.setSimRunning(false);
        } else if (this.wasRunningBeforeHide) {
            this.wasRunningBeforeHide = false;
            this.app.setSimRunning(true);
        }
    }
}
