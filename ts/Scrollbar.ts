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
import { CircuitElm } from "./CircuitElm";
import { UIManager } from "./UIManager";
import { ScrollValuePopup } from "./ScrollValuePopup";

// the Scrollbar drawn on each slider canvas, so redrawAll() can repaint them after a theme change
const scrollbarOfCanvas = new WeakMap<HTMLCanvasElement, Scrollbar>();

export class Scrollbar {
    static readonly HORIZONTAL = 1;
    private static readonly HMARGIN    = 2;
    private static readonly SCROLLHEIGHT = 16;
    private static readonly BARMARGIN  = 3;

    element: HTMLCanvasElement;
    private g: CanvasRenderingContext2D;
    private min: number;
    private max: number;
    private val: number;
    private stepSize: number = 0;
    private dragging: boolean = false;
    private enabled: boolean = true;
    private command: (() => void) | null = null;
    attachedElm: any = null;
    private vpw: number;
    private retriedDetached = false;
    // the step button (-1 left, +1 right, 0 none) under the mouse, and whether it's pressed
    private hoverButton = 0;
    private pressedButton = 0;

    constructor(orientation: number, value: number, visible: number, min: number, max: number,
                cmd?: () => void, elm?: any) {
        this.vpw = UIManager.VERTICALPANELWIDTH;
        this.min = min;
        this.max = max - 1;
        this.val = value;
        if (cmd) this.command = cmd;
        if (elm)  this.attachedElm = elm;

        const can = document.createElement('canvas');
        can.className = 'sliderBar';
        scrollbarOfCanvas.set(can, this);
        can.width  = this.vpw;
        can.height = Scrollbar.SCROLLHEIGHT;
        // as wide as the sidebar's content (see draw(), which then measures it)
        can.style.width   = '100%';
        can.style.height  = Scrollbar.SCROLLHEIGHT + 'px';
        can.style.display = 'block';
        can.style.cursor  = 'default';
        // A finger that lands on a slider while trying to scroll the sidebar used to drag the
        // slider instead: the touch handlers cancelled every gesture. With pan-y the browser
        // keeps vertical drags (scrolling the panel) and only horizontal drags reach the slider.
        can.style.touchAction = 'pan-y';
        this.element = can;
        this.g = can.getContext('2d')!;

        // Once a drag starts, follow the mouse over the whole window (not just the canvas),
        // until the button is released. The listeners are on window in the capture phase
        // and stop propagation, so the circuit canvas doesn't see the moves or the release.
        // Positions are relative to the press: offsetX is rounded and clientX is truncated, so
        // clientX - left could be a pixel less than offsetX, and move the slider on release.
        let pressX = 0, pressClientX = 0;
        const xOf = (e: MouseEvent) => pressX + e.clientX - pressClientX;
        const onDragMove = (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            if (e.buttons === 0) { endDrag(e, false); return; }
            this.doMouseMove(xOf(e));
        };
        const onDragUp = (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            endDrag(e, true);
        };
        // an iframe (e.g. the one at the bottom of the sidebar) would swallow mouse events
        // while the pointer is over it, so turn off its pointer events for the drag
        const setIframesInert = (inert: boolean) =>
            document.querySelectorAll('iframe').forEach(f =>
                (f as HTMLElement).style.pointerEvents = inert ? 'none' : '');
        // while dragging, nothing else (other sliders, the circuit canvas) reacts to the pointer
        // entering or leaving it, so the dragged slider's element keeps the hover highlight
        const swallow = (e: Event) => e.stopPropagation();
        const endDrag = (e: MouseEvent, apply: boolean) => {
            window.removeEventListener('mousemove', onDragMove, true);
            window.removeEventListener('mouseup', onDragUp, true);
            window.removeEventListener('mouseover', swallow, true);
            window.removeEventListener('mouseout', swallow, true);
            setIframesInert(false);
            if (!this.dragging) return;
            this.dragging = false;
            if (this.enabled && apply)
                this.val = this.calcValueFromPos(xOf(e));
            this.draw();
            if (this.enabled && this.command) this.command();
            // released off the slider: undo the hover highlight that mouseout skipped while dragging
            if (e.target !== can && this.enabled && this.attachedElm?.isMouseElm()) {
                CirSim.theApp.mouse.setMouseElm(null);
                CirSim.theApp.repaint();
            }
        };

        can.addEventListener('mousedown', (e) => {
            e.preventDefault();
            pressX = e.offsetX;
            pressClientX = e.clientX;
            this.pressedButton = this.buttonAt(e.offsetX);
            this.doMouseDown(e.offsetX, true);
            if (this.dragging) {
                window.addEventListener('mousemove', onDragMove, true);
                window.addEventListener('mouseup', onDragUp, true);
                window.addEventListener('mouseover', swallow, true);
                window.addEventListener('mouseout', swallow, true);
                setIframesInert(true);
            }
        });
        can.addEventListener('mousemove', (e) => {
            e.preventDefault();
            if (!this.dragging)
                this.setHoverButton(this.buttonAt(e.offsetX));
        });
        can.addEventListener('mouseup', (e) => {
            e.preventDefault();
            if (this.pressedButton !== 0) {
                this.pressedButton = 0;
                this.draw();
            }
        });
        can.addEventListener('mouseout', () => {
            this.pressedButton = 0;
            this.setHoverButton(0);
            if (this.dragging) return;
            if (this.enabled && this.attachedElm?.isMouseElm()) {
                CirSim.theApp.mouse.setMouseElm(null);
                CirSim.theApp.repaint();
            }
        });
        can.addEventListener('mouseover', () => {
            if (this.enabled && this.attachedElm) {
                CirSim.theApp.mouse.setMouseElm(this.attachedElm);
                CirSim.theApp.repaint();
            }
        });
        can.addEventListener('wheel', (e) => this.onMouseWheel(e), { passive: false });

        // Do not cancel the gesture on touchstart: a vertical drag has to stay available for
        // scrolling the sidebar (touch-action: pan-y above). The slider only takes horizontal
        // moves, and only once the gesture has clearly gone sideways.
        let touchStartX = 0, touchStartY = 0;
        can.addEventListener('touchstart', (e) => {
            const t = e.touches[0];
            touchStartX = t.clientX; touchStartY = t.clientY;
            this.dragging = false;
            this.doMouseDown(t.clientX - can.getBoundingClientRect().left, false);
        }, { passive: true });
        can.addEventListener('touchmove', (e) => {
            const t = e.touches[0];
            const dx = Math.abs(t.clientX - touchStartX), dy = Math.abs(t.clientY - touchStartY);
            if (dy > dx) { this.dragging = false; return; }   // vertical: let the panel scroll
            e.preventDefault();
            this.doMouseMove(t.clientX - can.getBoundingClientRect().left);
        }, { passive: false });
        can.addEventListener('touchend', (e) => {
            e.preventDefault();
            if (this.enabled && this.dragging) {
                this.dragging = false;
                this.draw();
                if (this.command) this.command();
            }
        });
        can.addEventListener('touchcancel', (e) => {
            e.preventDefault();
            this.dragging = false;
        });

        this.draw();
    }

    private doMouseDown(x: number, mouse: boolean): void {
        if (!this.enabled) return;
        const vpw = this.vpw;
        const hm = Scrollbar.HMARGIN;
        const sh = Scrollbar.SCROLLHEIGHT;
        const bm = Scrollbar.BARMARGIN;
        const step = this.stepSize > 0 ? Math.max(1, Math.round(this.stepSize)) : 1;
        if (x < hm + sh) {
            this.val = this.snapToStep(Math.max(this.min, this.val - step));
        } else if (x > vpw - hm - sh) {
            this.val = this.snapToStep(Math.min(this.max, this.val + step));
        } else {
            this.val = this.calcValueFromPos(x);
            this.dragging = true;
        }
        this.draw();
        if (this.command) this.command();
    }

    // which step button is at x: -1 (left), +1 (right), or 0 (the track)
    private buttonAt(x: number): number {
        if (!this.enabled) return 0;
        const edge = Scrollbar.HMARGIN + Scrollbar.SCROLLHEIGHT;
        return x < edge ? -1 : x > this.vpw - edge ? 1 : 0;
    }

    private setHoverButton(b: number): void {
        if (b === this.hoverButton) return;
        this.hoverButton = b;
        this.element.style.cursor = b !== 0 ? 'pointer' : 'default';
        this.draw();
    }

    private doMouseMove(x: number): void {
        if (!this.enabled || !this.dragging) return;
        this.val = this.calcValueFromPos(x);
        this.draw();
        if (this.command) this.command();
    }

    private calcValueFromPos(x: number): number {
        const vpw = this.vpw;
        const hm = Scrollbar.HMARGIN;
        const sh = Scrollbar.SCROLLHEIGHT;
        const bm = Scrollbar.BARMARGIN;
        let v = this.min + (this.max - this.min) * (x - hm - sh - bm) / (vpw - 2 * (hm + sh + bm));
        v = Math.max(this.min, Math.min(this.max, v));
        return this.snapToStep(Math.round(v));
    }

    private snapToStep(v: number): number {
        if (this.stepSize > 0) {
            v = Math.round((v - this.min) / this.stepSize) * this.stepSize + this.min;
            v = Math.max(this.min, Math.min(this.max, v));
        }
        return Math.round(v);
    }

    setStepSize(step: number): void { this.stepSize = step; }

    // repaint every slider in the document, e.g. after the UI theme changed
    static redrawAll(): void {
        document.querySelectorAll('canvas.sliderBar').forEach(c =>
            scrollbarOfCanvas.get(c as HTMLCanvasElement)?.draw());
    }

    draw(): void {
        const g = this.g;
        const sh  = Scrollbar.SCROLLHEIGHT;
        const hm  = Scrollbar.HMARGIN;
        const bm  = Scrollbar.BARMARGIN;

        // colors come from the theme (--slider-* in style.css); a canvas can't use CSS
        // variables directly. Before the canvas is in the document there is no theme
        // to read, so fall back to the light colors.
        if (this.element.isConnected)
            this.retriedDetached = false;
        else if (!this.retriedDetached) {
            // not in the document yet (just constructed, and appended right after): paint
            // once more on the next frame. Only once, so a removed slider stops trying.
            this.retriedDetached = true;
            requestAnimationFrame(() => this.draw());
        }
        const css = getComputedStyle(this.element);
        const color = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;

        // the canvas is as wide as its container; take that width (the mouse handlers use it too)
        if (this.element.clientWidth > 0)
            this.vpw = this.element.clientWidth;

        const vpw = this.vpw;

        // match the backing store to the screen's pixel density, so the slider stays sharp
        const dpr = window.devicePixelRatio || 1;
        if (this.element.width !== Math.round(vpw * dpr) || this.element.height !== Math.round(sh * dpr)) {
            this.element.width  = Math.round(vpw * dpr);
            this.element.height = Math.round(sh * dpr);
        }
        g.setTransform(dpr, 0, 0, dpr, 0, 0);

        // transparent background: the sidebar shows through
        g.clearRect(0, 0, vpw, sh);

        // step buttons: a chevron centered in each end's click area (see buttonAt), on a
        // rounded background while hovered or pressed. The one that can't step any further
        // (value at min or max) is dimmed.
        const edge = hm + sh;
        for (const dir of [-1, 1]) {
            const cx = dir < 0 ? edge / 2 : vpw - edge / 2;
            if (this.enabled && (this.hoverButton === dir || this.pressedButton === dir)) {
                g.fillStyle = this.pressedButton === dir
                    ? color('--slider-button-active', '#d5dae1') : color('--slider-button-hover', '#e7ebf0');
                g.beginPath();
                g.roundRect(cx - 7, 0, 14, sh, 4);
                g.fill();
            }
            const atEnd = dir < 0 ? this.val <= this.min : this.val >= this.max;
            g.strokeStyle = this.enabled && !atEnd
                ? color('--slider-arrow', '#57606a') : color('--slider-disabled', '#c4cad2');
            g.lineWidth = 1.75;
            g.lineCap = 'round';
            g.lineJoin = 'round';
            const w = 2.25, h = 3.75;   // half width and half height of the chevron
            g.beginPath();
            g.moveTo(cx - dir * w + dir * 0.5, sh / 2 - h);
            g.lineTo(cx + dir * w + dir * 0.5, sh / 2);
            g.lineTo(cx - dir * w + dir * 0.5, sh / 2 + h);
            g.stroke();
        }
        g.lineJoin = 'miter';

        if (this.enabled) {
            // track
            g.strokeStyle = color('--slider-track', '#d0d6de');
            g.lineWidth = 5.0;
            g.lineCap = 'round';
            g.beginPath();
            g.moveTo(hm + sh + bm, sh / 2);
            g.lineTo(vpw - hm - sh - bm, sh / 2);
            g.stroke();

            const p = hm + sh + bm +
                (vpw - 2 * (hm + sh + bm)) * (this.val - this.min) / (this.max - this.min);

            // red (or highlight) filled portion
            g.strokeStyle = (this.attachedElm?.needsHighlight())
                ? (CircuitElm.selectColor?.getHexValue() ?? 'red') : color('--slider-fill', '#e5534b');
            g.beginPath();
            g.moveTo(hm + sh + bm, sh / 2);
            g.lineTo(p, sh / 2);
            g.stroke();
            g.lineCap = 'butt';

            // handle
            g.strokeStyle = color('--slider-thumb-border', '#57606a');
            g.lineWidth = 1.0;
            g.fillStyle = color('--slider-thumb', '#ffffff');
            g.beginPath();
            g.roundRect(p - 2.5, 1.5, 6, sh - 3, 2);
            g.fill();
            g.stroke();
        }
    }

    onMouseWheel(e: WheelEvent): void {
        e.preventDefault();
        if (this.enabled) this.setValue(this.val + Math.round(ScrollValuePopup.normalizeWheelDelta(e) / 3));
    }

    getValue(): number { return this.val; }

    setValue(v: number): void {
        if (v < this.min) v = this.min;
        else if (v > this.max) v = this.max;
        this.val = v;
        this.draw();
        if (this.command) this.command();
    }

    getMin(): number { return this.min; }
    getMax(): number { return this.max; }

    // min/max are inclusive (unlike the constructor's max, which is exclusive).
    // The current value is clamped into the new range.
    setBounds(min: number, max: number): void {
        if (!(max > min)) return;
        this.min = min;
        this.max = max;
        this.setValue(this.val);
    }

    enable():  void { this.enabled = true;  this.draw(); }
    disable(): void { this.enabled = false; this.dragging = false; this.draw(); }

    addChangeHandler(fn: () => void): void { this.command = fn; }
}
