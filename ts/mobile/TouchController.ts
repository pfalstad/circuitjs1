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
import type { CircuitElm } from "../CircuitElm";
import { HitTest, type HitResult, type GridPoint } from "./HitTest";

export type TouchMode = "view" | "edit" | "place" | "wire";

// what TouchController needs from MobileShell
export interface TouchHost {
    mode: TouchMode;
    placeClass: string | null;
    placeVertical: boolean;
    openElement(elm: CircuitElm): void;
    openScope(index: number): void;
    closeSheet(): void;
    onPlaced(elm: CircuitElm | null): void;
    onElementMoved(elm: CircuitElm): void;
}

type Gesture = "none" | "pending" | "pan" | "pinch" | "elmDrag" | "wire" | "place" | "splitter" | "momentary";

// Touch gestures on the canvas. Listens on the canvas wrapper in the capture phase and
// stops the events there, so MouseManager's own touch handlers (on the canvas) never
// see them. Editing is done by sending MouseManager synthetic mouse events, so it does
// the actual work (snapping, splitting wires, undo) exactly as with a mouse.
export class TouchController {
    static readonly DEAD_ZONE = 9;
    static readonly LONG_PRESS_MS = 500;

    private app: CirSim;
    private host: TouchHost;
    private cv: HTMLCanvasElement;
    readonly hit: HitTest;

    private gesture: Gesture = "none";
    private primaryId = -1;
    private startX = 0;          // client coordinates of the first finger at touchstart
    private startY = 0;
    private lastX = 0;           // client coordinates of the first finger, last seen
    private lastY = 0;
    private startHit: HitResult = { elm: null, scope: -1 };
    // offset from the finger to the point the synthetic mouse is at (client px)
    private offX = 0;
    private offY = 0;
    private longPressTimer: ReturnType<typeof setTimeout> | null = null;
    private dragElm: CircuitElm | null = null;
    private placeCount = 0;

    // pinch state
    private pinchS0 = 1;
    private pinchTx0 = 0;
    private pinchTy0 = 0;
    private pinchD0 = 1;
    private pinchMx0 = 0;
    private pinchMy0 = 0;

    constructor(app: CirSim, host: TouchHost, wrapper: HTMLElement) {
        this.app = app;
        this.host = host;
        this.cv = app.ui.cv;
        this.hit = new HitTest(app);
        const opts = { capture: true, passive: false };
        wrapper.addEventListener("touchstart", e => this.onTouchStart(e), opts);
        wrapper.addEventListener("touchmove", e => this.onTouchMove(e), opts);
        wrapper.addEventListener("touchend", e => this.onTouchEnd(e, false), opts);
        wrapper.addEventListener("touchcancel", e => this.onTouchEnd(e, true), opts);
        // no long-press callout or context menu on the canvas
        wrapper.addEventListener("contextmenu", e => { e.preventDefault(); e.stopPropagation(); }, true);
    }

    // ---- coordinates ----

    private canvasX(clientX: number): number { return clientX - this.cv.getBoundingClientRect().left; }
    private canvasY(clientY: number): number { return clientY - this.cv.getBoundingClientRect().top; }
    // client coordinates of a grid point, nudged inwards so MouseManager's floor() lands on it
    private gridToClientX(gx: number): number { return this.cv.getBoundingClientRect().left + this.hit.toScreenX(gx + 0.3); }
    private gridToClientY(gy: number): number { return this.cv.getBoundingClientRect().top + this.hit.toScreenY(gy + 0.3); }

    private sendMouse(type: string, clientX: number, clientY: number): void {
        const ev = new MouseEvent(type, {
            clientX, clientY, button: 0, buttons: type === "mouseup" ? 0 : 1,
            bubbles: false, cancelable: true, view: window,
        });
        this.cv.dispatchEvent(ev);
    }

    private findTouch(list: TouchList, id: number): Touch | null {
        for (let i = 0; i < list.length; i++)
            if (list[i].identifier === id)
                return list[i];
        return null;
    }

    private clearLongPress(): void {
        if (this.longPressTimer != null) {
            clearTimeout(this.longPressTimer);
            this.longPressTimer = null;
        }
    }

    private isReadOnly(): boolean {
        return this.app.ui.isReadOnly();
    }

    // ---- touch events ----

    private onTouchStart(e: TouchEvent): void {
        e.preventDefault();
        e.stopPropagation();
        if (e.touches.length >= 2) {
            this.clearLongPress();
            this.abortGesture();
            this.startPinch(e.touches[0], e.touches[1]);
            return;
        }
        const tch = e.changedTouches[0];
        this.primaryId = tch.identifier;
        this.startX = this.lastX = tch.clientX;
        this.startY = this.lastY = tch.clientY;
        const sx = this.canvasX(tch.clientX), sy = this.canvasY(tch.clientY);
        const mode = this.host.mode;

        if (mode === "place") {
            this.beginPlace(tch.clientX, tch.clientY);
            return;
        }
        if (mode === "wire") {
            this.beginWire(sx, sy);
            return;
        }

        // the divider between the circuit and the scopes
        const sm = this.app.scopeManager;
        if (sm.scopeCount > 0 && Math.abs(sy - this.app.circuitArea.height) < 14) {
            this.gesture = "splitter";
            const y = this.app.circuitArea.height - 2;
            this.offX = 0;
            this.offY = (this.cv.getBoundingClientRect().top + y) - tch.clientY;
            this.sendMouse("mousedown", tch.clientX, tch.clientY + this.offY);
            return;
        }

        this.startHit = this.hit.find(sx, sy);
        const elm = this.startHit.elm;
        if (elm != null && elm.isSwitchElm() && (elm as any).momentary && mode === "view") {
            // push buttons are held down while the finger stays on them
            this.app.mouse.setMouseElm(elm);
            this.toggleSwitch(elm);
            this.app.mouse.heldSwitchElm = elm;
            this.gesture = "momentary";
            return;
        }
        this.gesture = "pending";
        if (elm != null || this.startHit.scope >= 0) {
            this.longPressTimer = setTimeout(() => {
                this.longPressTimer = null;
                if (this.gesture !== "pending")
                    return;
                this.gesture = "none";
                if (this.startHit.elm != null)
                    this.host.openElement(this.startHit.elm);
                else if (this.startHit.scope >= 0)
                    this.host.openScope(this.startHit.scope);
                navigator.vibrate?.(10);
            }, TouchController.LONG_PRESS_MS);
        }
    }

    private onTouchMove(e: TouchEvent): void {
        e.preventDefault();
        e.stopPropagation();
        if (this.gesture === "pinch") {
            if (e.touches.length >= 2)
                this.movePinch(e.touches[0], e.touches[1]);
            return;
        }
        const tch = this.findTouch(e.touches, this.primaryId);
        if (tch == null)
            return;
        const x = tch.clientX, y = tch.clientY;
        const px = this.lastX, py = this.lastY;
        this.lastX = x;
        this.lastY = y;

        switch (this.gesture) {
        case "pending": {
            if (Math.hypot(x - this.startX, y - this.startY) <= TouchController.DEAD_ZONE)
                return;
            this.clearLongPress();
            const elm = this.startHit.elm;
            if (this.host.mode === "edit" && elm != null && !this.isReadOnly())
                this.beginElmDrag(elm, x, y);
            else {
                this.gesture = "pan";
                this.pan(x - this.startX, y - this.startY);
            }
            break;
        }
        case "pan":
            this.pan(x - px, y - py);
            break;
        case "elmDrag":
        case "splitter":
            this.sendMouse("mousemove", x + this.offX, y + this.offY);
            break;
        case "wire": {
            const p = this.wireTarget(this.canvasX(x), this.canvasY(y));
            this.sendMouse("mousemove", p[0], p[1]);
            break;
        }
        case "place":
            this.app.mouse.toolbarDragMove(x, y, this.host.placeVertical);
            break;
        }
    }

    private onTouchEnd(e: TouchEvent, cancelled: boolean): void {
        e.preventDefault();
        e.stopPropagation();
        this.clearLongPress();
        if (this.gesture === "pinch") {
            if (e.touches.length === 1) {
                // keep panning with the finger that's left
                const tch = e.touches[0];
                this.primaryId = tch.identifier;
                this.lastX = tch.clientX;
                this.lastY = tch.clientY;
                this.gesture = "pan";
            } else if (e.touches.length === 0)
                this.gesture = "none";
            else
                this.startPinch(e.touches[0], e.touches[1]);
            return;
        }
        if (this.findTouch(e.changedTouches, this.primaryId) == null)
            return;
        const x = this.lastX, y = this.lastY;
        const g = this.gesture;
        this.gesture = "none";
        switch (g) {
        case "pending":
            if (!cancelled)
                this.tap(this.startHit);
            break;
        case "elmDrag":
            this.sendMouse("mouseup", x + this.offX, y + this.offY);
            if (this.dragElm != null) {
                this.app.mouse.clearSelection();
                this.app.mouse.setMouseElm(this.dragElm);
                this.host.onElementMoved(this.dragElm);
            }
            this.dragElm = null;
            break;
        case "splitter":
            this.sendMouse("mouseup", x + this.offX, y + this.offY);
            break;
        case "wire":
            if (cancelled)
                this.dropDragElm();
            else {
                const p = this.wireTarget(this.canvasX(x), this.canvasY(y));
                this.sendMouse("mousemove", p[0], p[1]);
            }
            this.sendMouse("mouseup", x, y);
            this.app.mouse.setMouseElm(null);
            break;
        case "place":
            if (cancelled)
                this.app.mouse.cancelToolbarDrag();
            else
                this.endPlace(x, y);
            break;
        case "momentary":
            this.releaseHeldSwitch();
            break;
        }
        this.app.repaint();
    }

    // a second finger came down: stop what the first one was doing
    private abortGesture(): void {
        switch (this.gesture) {
        case "elmDrag":
        case "splitter":
            this.sendMouse("mouseup", this.lastX + this.offX, this.lastY + this.offY);
            this.dragElm = null;
            break;
        case "wire":
            this.dropDragElm();
            this.sendMouse("mouseup", this.lastX, this.lastY);
            break;
        case "place":
            this.app.mouse.cancelToolbarDrag();
            break;
        case "momentary":
            this.releaseHeldSwitch();
            break;
        }
        this.gesture = "none";
    }

    // ---- view: pan, pinch, tap ----

    private pan(dx: number, dy: number): void {
        this.app.transform[4] += dx;
        this.app.transform[5] += dy;
        this.app.repaint();
    }

    private startPinch(a: Touch, b: Touch): void {
        this.gesture = "pinch";
        const tr = this.app.transform;
        this.pinchS0 = tr[0];
        this.pinchTx0 = tr[4];
        this.pinchTy0 = tr[5];
        this.pinchD0 = Math.max(Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), 1);
        this.pinchMx0 = this.canvasX((a.clientX + b.clientX) / 2);
        this.pinchMy0 = this.canvasY((a.clientY + b.clientY) / 2);
    }

    private movePinch(a: Touch, b: Touch): void {
        const d = Math.max(Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), 1);
        const mx = this.canvasX((a.clientX + b.clientX) / 2);
        const my = this.canvasY((a.clientY + b.clientY) / 2);
        const s = Math.max(0.2, Math.min(2.5, this.pinchS0 * d / this.pinchD0));
        // keep the grid point that was under the fingers' midpoint under it
        const gx = (this.pinchMx0 - this.pinchTx0) / this.pinchS0;
        const gy = (this.pinchMy0 - this.pinchTy0) / this.pinchS0;
        const tr = this.app.transform;
        tr[0] = tr[3] = s;
        tr[4] = mx - gx * s;
        tr[5] = my - gy * s;
        this.app.repaint();
    }

    private tap(hit: HitResult): void {
        if (hit.scope >= 0) {
            this.host.openScope(hit.scope);
            return;
        }
        const elm = hit.elm;
        if (elm == null) {
            this.app.mouse.clearSelection();
            this.app.mouse.setMouseElm(null);
            this.host.closeSheet();
            // the (non-modal) property editor closes too, like a click on empty space
            CirSim.editDialog?.closeDialog();
            this.app.repaint();
            return;
        }
        if (this.host.mode === "view" && elm.isSwitchElm()) {
            this.app.mouse.setMouseElm(elm);
            this.toggleSwitch(elm);
            if ((elm as any).momentary)
                this.releaseSwitch(elm);
            return;
        }
        this.host.openElement(elm);
    }

    // the same as MouseManager.doSwitch(), without needing the press to land in the
    // switch's (small) switch rectangle
    private toggleSwitch(elm: CircuitElm): void {
        const se = elm as any;
        se.toggle();
        if (se.toggleNeedsAnalyze())
            this.app.needAnalyze();
        else
            this.app.repaint();
        this.app.jsInterface?.callSwitchHook(se);
    }

    private releaseSwitch(elm: CircuitElm): void {
        const se = elm as any;
        se.mouseUp();
        this.app.jsInterface?.callSwitchHook(se);
        this.app.needAnalyze();
    }

    private releaseHeldSwitch(): void {
        const held = this.app.mouse.heldSwitchElm;
        this.app.mouse.heldSwitchElm = null;
        if (held != null)
            this.releaseSwitch(held);
    }

    // ---- edit: moving elements ----

    private beginElmDrag(elm: CircuitElm, x: number, y: number): void {
        const mouse = this.app.mouse;
        mouse.clearSelection();
        const ssx = this.canvasX(this.startX), ssy = this.canvasY(this.startY);
        // a wire grabbed near one of its ends is stretched; anything else is moved
        let grab: GridPoint;
        const handle = elm.isWireElm() ? this.hit.handleNear(elm, ssx, ssy, 16) : -1;
        if (handle >= 0) {
            const p = elm.getPost(handle);
            grab = { x: p.x, y: p.y };
        } else
            grab = this.hit.grabPoint(elm, this.hit.toGridX(ssx), this.hit.toGridY(ssy));
        const gcx = handle >= 0 ? this.cv.getBoundingClientRect().left + this.hit.toScreenX(grab.x)
                                : this.gridToClientX(grab.x);
        const gcy = handle >= 0 ? this.cv.getBoundingClientRect().top + this.hit.toScreenY(grab.y)
                                : this.gridToClientY(grab.y);
        this.offX = gcx - this.startX;
        this.offY = gcy - this.startY;
        // MouseManager.mouseSelect() keeps the current mouse element if the press is on
        // one of its handles, so this makes it stretch this wire and not another one
        // sharing the same post
        mouse.setMouseElm(elm);
        this.dragElm = elm;
        this.gesture = "elmDrag";
        // (dragging a switch moves it, without toggling it)
        mouse.noSwitchToggle = true;
        this.sendMouse("mousedown", this.startX + this.offX, this.startY + this.offY);
        mouse.noSwitchToggle = false;
        this.sendMouse("mousemove", x + this.offX, y + this.offY);
    }

    // ---- wire mode ----

    // where the wire's end goes for a finger at (sx, sy) in canvas px: the nearest post, if
    // there is one close by, else the finger itself (MouseManager snaps it to the grid)
    private wireTarget(sx: number, sy: number): [number, number] {
        const r = this.cv.getBoundingClientRect();
        const p = this.hit.nearestPost(sx, sy, HitTest.RADIUS);
        if (p != null)
            return [r.left + this.hit.toScreenX(p.x), r.top + this.hit.toScreenY(p.y)];
        return [r.left + sx, r.top + sy];
    }

    private beginWire(sx: number, sy: number): void {
        if (this.isReadOnly())
            return;
        this.gesture = "wire";
        const p = this.wireTarget(sx, sy);
        this.sendMouse("mousedown", p[0], p[1]);
    }

    private dropDragElm(): void {
        const m = this.app.mouse;
        if (m.dragElm != null) {
            m.dragElm.delete();
            m.dragElm = null;
        }
    }

    // ---- place mode ----

    private beginPlace(clientX: number, clientY: number): void {
        const cls = this.host.placeClass;
        if (cls == null || this.isReadOnly())
            return;
        this.gesture = "place";
        this.placeCount = this.app.ui.elmList.length;
        const m = this.app.mouse;
        // start "off" the finger, so the first move is past MouseManager's drag threshold
        m.beginToolbarDrag(cls, clientX - 10, clientY - 10);
        m.toolbarDragMove(clientX, clientY, this.host.placeVertical);
    }

    private endPlace(clientX: number, clientY: number): void {
        const m = this.app.mouse;
        // the class may still have been loading at touchstart
        if (m.dragElm == null)
            m.toolbarDragMove(clientX, clientY, this.host.placeVertical);
        m.toolbarDragEnd(clientX, clientY);
        const list = this.app.ui.elmList;
        const created = list.length > this.placeCount ? list[list.length - 1] : null;
        this.host.onPlaced(created);
    }
}
