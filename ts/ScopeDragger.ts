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

import type { CirSim } from "./CirSim";
import { CircuitElm } from "./CircuitElm";
import { Graphics } from "./Graphics";
import { Locale } from "./Locale";
import { Rectangle } from "./Rectangle";
import { Scope } from "./Scope";
import type { ScopeElm } from "./ScopeElm";
import { ScopeLayout, type DockTarget } from "./ScopeLayout";

type DropTarget = DockTarget<Scope> | { kind: "undock", x: number, y: number };

// Dragging scopes to rearrange, combine, dock and undock them.
//
// Dragging inside a docked scope measures time.  Once the mouse gets far enough outside it, the
// drag moves the scope instead, until the mouse goes back in.  An undocked scope is an element,
// which is moved by MouseManager as usual, but it's docked if the mouse is over the docked scopes
// (or the strip at the bottom, if there aren't any) when it's dropped.
export class ScopeDragger {
    // how far outside the scope to go before it's a move, so overshooting the end of a
    // measurement doesn't rearrange the scopes
    static readonly THRESHOLD = 16;
    // height of the place to dock a scope, when there are no docked scopes
    static readonly STRIP_HEIGHT = 50;
    // size of a new undocked scope, in grid coordinates (the default size of a ScopeElm)
    static readonly UNDOCK_WIDTH = 128;
    static readonly UNDOCK_HEIGHT = 64;

    private app: CirSim;
    private scope: Scope | null = null;
    // the element being dragged, if the scope is undocked, and where it started
    private elm: ScopeElm | null = null;
    private elmX = 0;
    private elmY = 0;
    // the drag is moving the scope into, within, or out of the docked scopes
    private active = false;
    // escape was pressed.  Ignore the mouse until the button is released
    private cancelled = false;
    private target: DropTarget | null = null;
    private mouseX = 0;
    private mouseY = 0;

    constructor(app: CirSim) {
        this.app = app;
    }

    isActive(): boolean { return this.active; }
    isCancelled(): boolean { return this.cancelled; }

    reset(): void {
        this.scope = this.elm = this.target = null;
        this.active = this.cancelled = false;
    }

    // mouse was pressed in a docked scope
    pressDocked(s: Scope): void {
        this.reset();
        this.scope = s;
    }

    // mouse was pressed on an undocked scope
    pressUndocked(e: ScopeElm): void {
        this.reset();
        this.scope = e.elmScope;
        this.elm = e;
        this.elmX = e.x;
        this.elmY = e.y;
    }

    // Returns true if the mouse is moving the scope around (or not doing anything because the drag
    // was cancelled), so the caller should ignore it.
    mouseMoved(x: number, y: number): boolean {
        if (this.cancelled)
            return true;
        if (this.scope === null)
            return false;
        // it could have been deleted from the keyboard
        if (!this.exists() || this.app.stopMessage !== null) {
            this.reset();
            return false;
        }
        this.mouseX = x;
        this.mouseY = y;
        if (this.elm !== null)
            this.active = this.dockArea().contains(x, y);
        else {
            const r = this.scope.rect;
            if (r.contains(x, y))
                this.active = false;
            else if (Math.max(r.x - x, x - (r.x + r.width), r.y - y, y - (r.y + r.height)) >= ScopeDragger.THRESHOLD)
                this.active = true;
        }
        this.target = this.active ? this.findTarget(x, y) : null;
        return this.active;
    }

    // Finish the drag.  Returns true if the scopes were changed.
    drop(): boolean {
        const { scope, elm, target } = this;
        const ok = this.active && scope !== null && target !== null && this.exists() &&
            (target.kind === "undock" || target.kind === "column" || this.docked().includes(target.scope));
        this.reset();
        if (!ok)
            return false;
        // (MouseManager saved the state for undo when the mouse was pressed)
        const cols = ScopeLayout.columns(this.docked());
        if (target.kind === "undock") {
            // (importing the class here would be circular)
            const se: ScopeElm = this.app.constructElement("ScopeElm", target.x, target.y);
            se.setElmScope(scope);
            se.setPoints();
            this.app.elmList.push(se);
            this.app.scopeManager.setColumns(cols.map(c => c.filter(s => s !== scope)));
        } else {
            if (elm !== null)
                this.app.scopeManager.removeScopeElm(elm);
            // scopes in a column all have the same speed.  Change the one that was moved
            if (target.kind === "stack" && scope.speed !== target.scope.speed)
                scope.setSpeed(target.scope.speed);
            const newCols = ScopeLayout.arrange(cols, scope, target);
            if (target.kind === "combine")
                target.scope.combine(scope);
            this.app.scopeManager.setColumns(newCols);
        }
        this.app.savedFlag = false;
        this.app.unsavedChanges = true;
        this.app.needAnalyze();      // need to rebuild scopeElmArr
        return true;
    }

    // Returns true if there was a drag to cancel.
    cancel(): boolean {
        if (!this.active)
            return false;
        // put an undocked scope back where it was
        if (this.elm !== null && this.exists())
            this.elm.move(this.elmX - this.elm.x, this.elmY - this.elm.y);
        this.reset();
        this.cancelled = true;
        return true;
    }

    private docked(): Scope[] {
        const sm = this.app.scopeManager;
        return sm.scopes.slice(0, sm.scopeCount);
    }

    private exists(): boolean {
        return this.elm !== null ? this.app.elmList.includes(this.elm) : this.docked().includes(this.scope!);
    }

    // where an undocked scope can be dropped to dock it
    private dockArea(): Rectangle {
        const ui = this.app.ui;
        const h = this.app.scopeManager.scopeCount === 0 ? ScopeDragger.STRIP_HEIGHT :
            ui.canvasHeight - this.app.circuitArea.height;
        return new Rectangle(0, ui.canvasHeight - h, ui.canvasWidth, h);
    }

    private findTarget(x: number, y: number): DropTarget | null {
        const mouse = this.app.mouse;
        if (this.elm === null && this.app.circuitArea.contains(x, y))
            return {
                kind: "undock",
                x: this.app.snapGrid(mouse.inverseTransformX(x) - ScopeDragger.UNDOCK_WIDTH / 2),
                y: this.app.snapGrid(mouse.inverseTransformY(y) - ScopeDragger.UNDOCK_HEIGHT / 2),
            };
        if (!this.dockArea().contains(x, y))
            return null;
        const target = ScopeLayout.targetAt(ScopeLayout.columns(this.docked()), this.scope!, x, y);
        if (target === null)
            return null;
        if (target.kind === "combine") {
            // an X/Y plot has its own pair of plots, and would show the others' wrong
            if (this.scope!.plot2d.enabled || target.scope.plot2d.enabled)
                return null;
        } else if (this.elm !== null && this.app.scopeManager.isFull())
            return null;
        return target;
    }

    // Show where the scope can be dropped, and what will happen.  (In screen coordinates)
    draw(g: Graphics): void {
        if (this.scope === null || this.cancelled || !this.exists())
            return;
        const noneDocked = this.app.scopeManager.scopeCount === 0;
        // show where to dock an undocked scope as soon as it's moved
        const showStrip = this.elm !== null && noneDocked && (this.elm.x !== this.elmX || this.elm.y !== this.elmY);
        if (!this.active && !showStrip)
            return;
        const ctx = g.context;
        ctx.save();
        g.setFont(CircuitElm.unitsFont);

        const area = this.dockArea();
        if (noneDocked)
            this.drawZone(g, area.x + 2, area.y + 2, area.width - 4, area.height - 4, this.target !== null);
        if (this.active) {
            // dim the scope being moved
            const r = this.scope.rect;
            g.setColor(this.app.isPrintable() ? "#fff" : "#000");
            ctx.globalAlpha = 0.6;
            g.fillRect(r.x, r.y, r.width, r.height);
        }
        if (this.active && !noneDocked)
            this.drawDockZones(g, area);
        if (this.target?.kind === "undock") {
            const { x, y } = this.target, m = this.app.mouse;
            const x1 = m.transformX(x), y1 = m.transformY(y);
            this.drawZone(g, x1, y1, m.transformX(x + ScopeDragger.UNDOCK_WIDTH) - x1,
                m.transformY(y + ScopeDragger.UNDOCK_HEIGHT) - y1, true);
        }
        // the others are clear from what's highlighted
        if (this.target?.kind === "combine")
            this.drawLabel(g, Locale.LS("Combine"), this.mouseX, this.mouseY - 24);
        ctx.restore();
    }

    private drawDockZones(g: Graphics, area: Rectangle): void {
        const cols = ScopeLayout.columns(this.docked());
        const last = cols[cols.length - 1][0].rect;
        const right = last.x + last.width + 4;
        const full = this.elm !== null && this.app.scopeManager.isFull();
        // the space to the right of the scopes, unless this is already the last column
        if (!full && area.width - right > 20 && !(cols[cols.length - 1].length === 1 && cols[cols.length - 1][0] === this.scope))
            this.drawZone(g, right, area.y + 2, area.width - right - 2, area.height - 4, false);

        const over = area.contains(this.mouseX, this.mouseY) ? ScopeLayout.scopeAt(cols, this.mouseX, this.mouseY) : null;
        if (over !== null && over !== this.scope) {
            const r = over.rect, ew = ScopeLayout.edgeWidth(over), eh = ScopeLayout.edgeHeight(over);
            this.drawZone(g, r.x, r.y, ew, r.height, false);
            this.drawZone(g, r.x + r.width - ew, r.y, ew, r.height, false);
            this.drawZone(g, r.x + ew, r.y, r.width - ew * 2, eh, false);
            this.drawZone(g, r.x + ew, r.y + r.height - eh, r.width - ew * 2, eh, false);
        }

        // show the result, rather than the zone the mouse is in
        const t = this.target;
        if (t?.kind === "column") {
            const x = t.index < cols.length ? Math.max(cols[t.index][0].rect.x - 8, 0) : right - 2;
            this.drawZone(g, x, area.y, 6, area.height, true);
        } else if (t?.kind === "stack") {
            const r = t.scope.rect;
            this.drawZone(g, r.x, t.below ? r.y + r.height / 2 : r.y, r.width, r.height / 2, true);
        } else if (t?.kind === "combine") {
            const r = t.scope.rect;
            this.drawZone(g, r.x, r.y, r.width, r.height, true);
        }
    }

    // faint outline for a place to drop, or filled in if it's where the scope will go
    private drawZone(g: Graphics, x: number, y: number, w: number, h: number, on: boolean): void {
        g.setColor(CircuitElm.selectColor);
        if (on) {
            g.context.globalAlpha = 0.35;
            g.fillRect(x, y, w, h);
        }
        g.context.globalAlpha = on ? 1 : 0.35;
        g.drawRect(x + 0.5, y + 0.5, w - 1, h - 1);
        g.context.globalAlpha = 1;
    }

    private drawLabel(g: Graphics, s: string, cx: number, cy: number): void {
        const w = g.measureWidth(s) + 12, h = 20;
        const x = Math.max(2, Math.min(cx - w / 2, this.app.ui.canvasWidth - w - 2));
        const y = Math.max(2, Math.min(cy - h / 2, this.app.ui.canvasHeight - h - 2));
        g.setColor(this.app.isPrintable() ? "#fff" : "#000");
        g.fillRect(x, y, w, h);
        g.setColor(CircuitElm.selectColor);
        g.drawRect(x + 0.5, y + 0.5, w - 1, h - 1);
        g.setColor(CircuitElm.whiteColor);
        g.drawString(s, x + 6, y + 14);
    }
}
