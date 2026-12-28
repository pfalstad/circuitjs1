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
import type { Rating } from "../Rating";
import type { EditInfo } from "../EditInfo";
import { EditDialog } from "../EditDialog";
import { Locale } from "../Locale";
import { capitalize } from "./capitalize";

// what ElementSheet needs from MobileShell
export interface ElementSheetHost {
    mode: "view" | "edit" | "place" | "wire";
    closeSheet(): void;
    openElement(elm: CircuitElm): void;
    toast(msg: string): void;
}

const SLIDER_STEPS = 1000;

// the part of the side panel's Scrollbar that's used here
interface PanelSlider { getValue(): number; setValue(v: number): void; }

// how a slider maps to a value: logarithmic for positive quantities with units
// (resistance, capacitance, frequency...), linear otherwise
interface SliderRange { lo: number; hi: number; log: boolean; integer: boolean; }

// The sheet shown for a tapped element: its live readings (getInfo()), its numeric
// properties as sliders with E12 -/+ steppers and a text field, its checkboxes and
// choices, and actions (scope, all properties, and in edit mode rotate, duplicate...).
export class ElementSheet {
    private app: CirSim;
    private host: ElementSheetHost;
    elm: CircuitElm | null = null;
    private infoEl: HTMLElement | null = null;
    private timer: ReturnType<typeof setInterval> | null = null;
    // undo is pushed once per slider drag, not on every value
    private sliderUndoPushed = false;
    // refreshers of the fields, run after something else changed the element (undo is
    // not one of those: it rebuilds the circuit, and the sheet closes)
    private fieldRefreshers: (() => void)[] = [];

    constructor(app: CirSim, host: ElementSheetHost) {
        this.app = app;
        this.host = host;
    }

    static titleFor(elm: CircuitElm): string {
        let name: string | undefined;
        try {
            name = elm.getElmType();
        } catch (e) { /* some elements need state for getInfo() */ }
        if (!name) {
            const info: string[] = new Array(10);
            try { elm.getInfo(info); } catch (e) { /* ignore */ }
            name = info[0] ?? elm.constructor.name;
        }
        return capitalize(Locale.LS(name));
    }

    // the sheet body for elm
    build(elm: CircuitElm): HTMLElement {
        this.stop();
        this.elm = elm;
        this.fieldRefreshers = [];
        const body = document.createElement("div");
        body.className = "mElm";

        this.infoEl = document.createElement("div");
        this.infoEl.className = "mInfo";
        this.infoEl.setAttribute("aria-live", "off");
        body.appendChild(this.infoEl);
        this.updateInfo();

        const fields = document.createElement("div");
        fields.className = "mFields";
        body.appendChild(fields);
        this.buildFields(fields, elm);

        body.appendChild(this.buildActions(elm));
        this.timer = setInterval(() => this.tick(), 250);
        return body;
    }

    stop(): void {
        if (this.timer != null) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.elm = null;
        this.infoEl = null;
    }

    private tick(): void {
        const elm = this.elm;
        if (elm == null)
            return;
        // deleted, or the circuit was replaced (undo, loading another circuit)
        if (!this.app.ui.elmList.includes(elm)) {
            this.host.closeSheet();
            return;
        }
        this.updateInfo();
    }

    private updateInfo(): void {
        const elm = this.elm;
        if (elm == null || this.infoEl == null)
            return;
        const info: (string | null)[] = new Array(12).fill(null);
        try {
            elm.getInfo(info as string[]);
        } catch (e) {
            return;
        }
        const lines: string[] = [];
        for (let i = 1; i < info.length && info[i] != null; i++)
            lines.push(Locale.LS(info[i]!));
        const text = lines.join("\n");
        if (this.infoEl.textContent !== text)
            this.infoEl.textContent = text;
        this.infoEl.hidden = lines.length === 0;
    }

    // ---- fields ----

    private buildFields(parent: HTMLElement, elm: CircuitElm): void {
        const readOnly = !this.app.ui.canEditProperties(elm);
        const stateOnly = this.app.ui.isViewingSubcircuit();
        // potentiometers, variable rails, photoresistors and thermistors have a slider in the
        // desktop side panel, which isn't shown here
        const slider = (elm as any).slider;
        if (typeof slider?.setValue === "function")
            parent.appendChild(this.panelSliderField(elm, slider));
        for (let i = 0; i < 64; i++) {
            let ei: EditInfo | null;
            try {
                ei = elm.getEditInfo(i);
            } catch (e) {
                break;
            }
            if (ei == null)
                break;
            if (ei.disabled || (readOnly && !(stateOnly && ei.isState)))
                continue;
            if (ei.choice != null)
                parent.appendChild(this.choiceField(elm, i, ei));
            else if (ei.checkbox != null)
                parent.appendChild(this.checkboxField(elm, i, ei));
            else if (ei.button != null || ei.textArea != null || ei.widget != null)
                continue;   // in "All properties"
            else if (ei.text != null)
                parent.appendChild(this.textField(elm, i, ei));
            else
                parent.appendChild(this.numberField(elm, i, ei));
        }
        if (!readOnly && !stateOnly) {
            const ratings = elm.ratingFields();
            if (ratings.length) {
                const note = document.createElement("small");
                note.textContent = Locale.LS("Example limits. Check the datasheet. Zero disables a check.");
                parent.appendChild(note);
                for (const rating of ratings)
                    parent.appendChild(this.numberField(elm, -1, elm.ratingEditInfo(rating), rating));
            }
        }
    }

    private rebuild(): void {
        const elm = this.elm;
        if (elm != null)
            this.host.openElement(elm);
    }

    private afterEdit(elm: CircuitElm, ei: EditInfo): void {
        this.app.needAnalyze();
        this.app.undoManager?.writeRecoveryToStorage();
        this.app.unsavedChanges = true;
        if (ei.newDialog)
            this.rebuild();
        else
            for (const r of this.fieldRefreshers)
                r();
    }

    private label(ei: EditInfo): HTMLElement {
        const l = document.createElement("div");
        l.className = "mFieldLabel";
        const name = Locale.LS(ei.name);
        if (ei.name.startsWith("<"))
            l.innerHTML = name;
        else
            l.textContent = name;
        return l;
    }

    private choiceField(elm: CircuitElm, i: number, ei: EditInfo): HTMLElement {
        const row = document.createElement("label");
        row.className = "mField mFieldInline";
        row.appendChild(this.label(ei));
        const sel = document.createElement("select");
        sel.className = "mSelect";
        for (const item of ei.choice!.items) {
            const o = document.createElement("option");
            o.textContent = item;
            sel.appendChild(o);
        }
        sel.selectedIndex = ei.choice!.selectedIndex;
        sel.addEventListener("change", () => {
            this.app.undoManager?.pushUndo();
            const fresh = elm.getEditInfo(i);
            if (fresh?.choice == null)
                return;
            fresh.choice.select(sel.selectedIndex);
            elm.setEditValue(i, fresh);
            this.afterEdit(elm, fresh);
        });
        row.appendChild(sel);
        return row;
    }

    private checkboxField(elm: CircuitElm, i: number, ei: EditInfo): HTMLElement {
        const row = document.createElement("label");
        row.className = "mField mCheck";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = ei.checkbox!.state;
        const span = document.createElement("span");
        span.textContent = ei.checkbox!.name;
        row.appendChild(cb);
        row.appendChild(span);
        cb.addEventListener("change", () => {
            this.app.undoManager?.pushUndo();
            const fresh = elm.getEditInfo(i);
            if (fresh?.checkbox == null)
                return;
            fresh.checkbox.setState(cb.checked);
            elm.setEditValue(i, fresh);
            this.afterEdit(elm, fresh);
        });
        return row;
    }

    private textField(elm: CircuitElm, i: number, ei: EditInfo): HTMLElement {
        const row = document.createElement("label");
        row.className = "mField";
        row.appendChild(this.label(ei));
        const inp = document.createElement("input");
        inp.type = ei.isColor ? "color" : "text";
        inp.className = "mText";
        inp.value = ei.text ?? "";
        inp.autocomplete = "off";
        inp.addEventListener("change", () => {
            this.app.undoManager?.pushUndo();
            const fresh = elm.getEditInfo(i);
            if (fresh == null)
                return;
            // elements read text fields from ei.textf, as EditDialog sets it up
            fresh.textf = inp;
            elm.setEditValue(i, fresh);
            this.afterEdit(elm, fresh);
        });
        inp.addEventListener("keydown", e => { if (e.key === "Enter") inp.blur(); });
        row.appendChild(inp);
        return row;
    }

    // a copy of the slider that elm has in the desktop side panel (0-100)
    private panelSliderField(elm: CircuitElm, slider: PanelSlider): HTMLElement {
        const name = Locale.LS((elm as any).sliderText || "Position");
        const box = document.createElement("div");
        box.className = "mField mPanelSlider";
        const head = document.createElement("div");
        head.className = "mFieldHead";
        const label = document.createElement("div");
        label.className = "mFieldLabel";
        label.textContent = name;
        const percent = document.createElement("div");
        percent.className = "mFieldLabel";
        head.append(label, percent);
        const ctl = document.createElement("div");
        ctl.className = "mFieldCtl";
        const range = document.createElement("input");
        range.type = "range";
        range.className = "mSlider";
        range.min = "0";
        range.max = "100";
        range.step = "1";
        range.setAttribute("aria-label", name);
        const show = () => {
            range.value = String(slider.getValue());
            percent.textContent = slider.getValue() + "%";
        };
        // the scrollbar's change handler updates the element (and any pots linked to it)
        const set = (v: number) => {
            slider.setValue(v);
            show();
            this.app.needAnalyze();
            this.app.unsavedChanges = true;
            this.app.repaint();
        };
        range.addEventListener("input", () => {
            if (!this.sliderUndoPushed) {
                this.app.undoManager?.pushUndo();
                this.sliderUndoPushed = true;
            }
            set(Number(range.value));
        });
        range.addEventListener("change", () => {
            this.sliderUndoPushed = false;
            this.app.undoManager?.writeRecoveryToStorage();
        });
        const step = (text: string, dir: number) => {
            const b = document.createElement("button");
            b.className = "mStep";
            b.textContent = text;
            b.setAttribute("aria-label", text);
            b.addEventListener("click", () => {
                this.app.undoManager?.pushUndo();
                set(slider.getValue() + dir);
                this.app.undoManager?.writeRecoveryToStorage();
            });
            return b;
        };
        ctl.append(step("−", -1), range, step("+", 1));
        box.append(head, ctl);
        show();
        this.fieldRefreshers.push(show);
        return box;
    }

    private static rangeFor(ei: EditInfo, v: number): SliderRange {
        const integer = ei.integer;
        const linear = ei.dimensionless || ei.unitStep || integer;
        if (ei.maxVal > ei.minVal && !(ei.minVal === 0 && ei.maxVal === 0)) {
            const lo = Math.min(ei.minVal, v), hi = Math.max(ei.maxVal, v);
            return { lo, hi, log: !linear && lo > 0, integer };
        }
        if (!linear && v > 0)
            return { lo: v / 100, hi: v * 100, log: true, integer };
        const span = Math.max(Math.abs(v), 1) * 2;
        if (v > 0 || ei.positive || ei.nonNegative)
            return { lo: 0, hi: Math.max(span, v), log: false, integer };
        if (v < 0)
            return { lo: -span, hi: 0, log: false, integer };
        return { lo: -10, hi: 10, log: false, integer };
    }

    private static toPos(r: SliderRange, v: number): number {
        let f: number;
        if (r.log)
            f = Math.log(v / r.lo) / Math.log(r.hi / r.lo);
        else
            f = (v - r.lo) / (r.hi - r.lo);
        return Math.round(Math.max(0, Math.min(1, isFinite(f) ? f : 0)) * SLIDER_STEPS);
    }

    private static fromPos(r: SliderRange, pos: number): number {
        const f = pos / SLIDER_STEPS;
        const v = r.log ? r.lo * Math.pow(r.hi / r.lo, f) : r.lo + f * (r.hi - r.lo);
        if (r.integer)
            return Math.round(v);
        // keep 3 significant digits, so values read like 4.7k rather than 4.71234k
        return v === 0 ? 0 : parseFloat(v.toPrecision(3));
    }

    private numberField(elm: CircuitElm, i: number, ei: EditInfo, rating?: Rating): HTMLElement {
        const getField = () => rating ? elm.ratingEditInfo(rating) : elm.getEditInfo(i);
        const box = document.createElement("div");
        box.className = "mField";
        const head = document.createElement("div");
        head.className = "mFieldHead";
        head.appendChild(this.label(ei));
        const text = document.createElement("input");
        text.type = "text";
        text.className = "mValue";
        text.inputMode = "decimal";
        text.autocomplete = "off";
        text.spellcheck = false;
        text.setAttribute("aria-label", Locale.LS(ei.name));
        head.appendChild(text);
        box.appendChild(head);

        let value = ei.value;
        let range = ElementSheet.rangeFor(ei, value);
        const showText = (v: number) => { text.value = EditDialog.unitStringVal(ei, v); };
        showText(value);

        const ctl = document.createElement("div");
        ctl.className = "mFieldCtl";
        const minus = document.createElement("button");
        minus.className = "mStep";
        minus.textContent = "−";
        minus.setAttribute("aria-label", "−");
        const plus = document.createElement("button");
        plus.className = "mStep";
        plus.textContent = "+";
        plus.setAttribute("aria-label", "+");
        let slider: HTMLInputElement | null = null;
        if (ei.canCreateAdjustable()) {
            slider = document.createElement("input");
            slider.type = "range";
            slider.className = "mSlider";
            slider.min = "0";
            slider.max = String(SLIDER_STEPS);
            slider.step = "1";
            slider.value = String(ElementSheet.toPos(range, value));
            slider.setAttribute("aria-label", Locale.LS(ei.name));
        }
        ctl.appendChild(minus);
        if (slider != null)
            ctl.appendChild(slider);
        else {
            const sp = document.createElement("div");
            sp.className = "mSpacer";
            ctl.appendChild(sp);
        }
        ctl.appendChild(plus);
        box.appendChild(ctl);

        // apply v to the element; returns false (and shows why) if it isn't allowed
        const apply = (v: number, continuous: boolean): boolean => {
            const fresh = getField();
            if (fresh == null)
                return false;
            if (fresh.integer)
                v = Math.round(v);
            if ((fresh.positive && v <= 0) || (fresh.nonNegative && v < 0) || !isFinite(v)) {
                this.host.toast(Locale.LS("Invalid value"));
                return false;
            }
            fresh.value = v;
            fresh.continuous = continuous;
            fresh.error = null;
            if (rating) elm.setRatingLimit(rating, v);
            else elm.setEditValue(i, fresh);
            if (fresh.error != null) {
                this.host.toast(Locale.LS(fresh.error));
                return false;
            }
            value = v;
            if (!rating) this.app.findAdjustable(elm, i)?.setSliderValue(v);
            this.afterEdit(elm, fresh);
            return true;
        };
        // after a change from the text field or a stepper, re-center a slider whose
        // range the value has left
        const syncSlider = () => {
            if (slider == null)
                return;
            if (value < range.lo || value > range.hi || (range.log && value <= 0))
                range = ElementSheet.rangeFor(ei, value);
            slider.value = String(ElementSheet.toPos(range, value));
        };

        if (slider != null) {
            const s = slider;
            s.addEventListener("input", () => {
                if (!this.sliderUndoPushed) {
                    this.app.undoManager?.pushUndo();
                    this.sliderUndoPushed = true;
                }
                const v = ElementSheet.fromPos(range, Number(s.value));
                if (apply(v, true))
                    showText(v);
            });
            s.addEventListener("change", () => { this.sliderUndoPushed = false; });
        }
        const step = (dir: number) => {
            const linear = ei.dimensionless || ei.unitStep;
            const v = linear ? value + dir : EditDialog.stepE12(value, dir);
            this.app.undoManager?.pushUndo();
            if (apply(v, false)) {
                showText(v);
                syncSlider();
            }
        };
        minus.addEventListener("click", () => step(-1));
        plus.addEventListener("click", () => step(1));
        text.addEventListener("change", () => {
            let v: number;
            try {
                v = EditDialog.parseUnits(text.value);
            } catch (e) {
                this.host.toast(Locale.LS("Invalid value"));
                showText(value);
                return;
            }
            this.app.undoManager?.pushUndo();
            if (apply(v, false))
                syncSlider();
            showText(value);
        });
        text.addEventListener("keydown", e => { if (e.key === "Enter") text.blur(); });
        text.addEventListener("focus", () => setTimeout(() => text.select(), 0));

        // something else changed the field (another field's change, say)
        this.fieldRefreshers.push(() => {
            if (document.activeElement === text)
                return;
            const cur = getField();
            if (cur == null || cur.value === value)
                return;
            value = cur.value;
            showText(value);
            syncSlider();
        });
        return box;
    }

    // ---- actions ----

    private button(label: string, action: () => void, cls = ""): HTMLButtonElement {
        const b = document.createElement("button");
        b.className = "mAction " + cls;
        b.textContent = label;
        b.addEventListener("click", action);
        return b;
    }

    private buildActions(elm: CircuitElm): HTMLElement {
        const row = document.createElement("div");
        row.className = "mActions";
        const app = this.app;
        const mouse = app.mouse;
        const commands = app.commands;

        if (elm.canViewInScope() && !elm.isScopeElm()) {
            row.appendChild(this.button(Locale.LS("View in Scope"), () => {
                mouse.menuElm = elm;
                commands.menuPerformed("elm", "viewInScope");
                this.host.toast(Locale.LS("View in Scope") + " ✓");
            }));
        }
        if (elm.hasProperties() && app.ui.canEditProperties(elm)) {
            row.appendChild(this.button(Locale.LS("Properties..."), () => {
                this.host.closeSheet();
                commands.doEdit(elm);
            }));
        }

        if (this.host.mode === "edit" && !app.ui.isReadOnly()) {
            const select = () => {
                mouse.clearSelection();
                mouse.menuElm = elm;
            };
            const after = () => {
                mouse.clearSelection();
                mouse.setMouseElm(elm);
                app.needAnalyze();
                app.undoManager?.writeRecoveryToStorage();
            };
            if (elm.canFlipXY() && elm.canFlipY()) {
                row.appendChild(this.button("⟳ " + Locale.LS("Rotate"), () => {
                    select();
                    commands.menuPerformed("elm", "rotateCW");
                    after();
                }));
            }
            if (elm.getPostCount() === 2) {
                row.appendChild(this.button("⇄ " + Locale.LS("Swap Terminals"), () => {
                    select();
                    // "flip" doesn't push an undo state itself
                    app.undoManager?.pushUndo();
                    commands.menuPerformed("elm", "flip");
                    after();
                }));
            }
            row.appendChild(this.button("⧉ " + Locale.LS("Duplicate"), async () => {
                select();
                const before = app.elmList.length;
                // the pasted copy goes near mouseCursorX/Y if that's inside the circuit area;
                // put it just below the original
                const bb = elm.boundingBox;
                if (bb != null) {
                    mouse.mouseCursorX = mouse.transformX(bb.x + bb.width / 2);
                    mouse.mouseCursorY = mouse.transformY(bb.y + bb.height + bb.height / 2 + 2 * app.gridSize);
                }
                commands.doDuplicate();
                await new Promise(r => setTimeout(r, 0));
                // doPaste() is async; wait for the copy to show up
                for (let k = 0; k < 50 && app.elmList.length === before; k++)
                    await new Promise(r => setTimeout(r, 20));
                mouse.menuElm = null;
                const copy = app.elmList.length > before ? app.elmList[app.elmList.length - 1] : null;
                mouse.clearSelection();
                app.repaint();
                if (copy != null) {
                    mouse.setMouseElm(copy);
                    this.host.openElement(copy);
                }
            }));
            row.appendChild(this.button("🗑 " + Locale.LS("Delete"), () => {
                mouse.clearSelection();
                mouse.menuElm = elm;
                commands.menuPerformed("elm", "delete");
                mouse.menuElm = null;
                mouse.setMouseElm(null);
                this.host.closeSheet();
            }, "mDanger"));
        }
        return row;
    }
}
