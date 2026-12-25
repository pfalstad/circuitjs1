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

import { UIManager } from "../UIManager";
import { MobileShell } from "./MobileShell";

// The UIManager used by mobile.html. It builds the normal desktop UI (the menus,
// toolbar and side panel still exist, since a lot of code reads their state, e.g.
// CirSim.getIterCount() reads speedBar), hides it, and lets MobileShell put its own
// touch UI around the canvas. The canvas fills the space between the shell's top
// and bottom bars; its size comes from the canvas wrapper's layout (set up in
// mobile.css with the safe-area insets) instead of window.innerWidth/innerHeight.
export class MobileUIManager extends UIManager {
    shell: MobileShell | null = null;
    // width at the last layout, to recenter after rotating the phone but not when
    // iOS Safari's address bar or the keyboard comes and goes (which only changes the height)
    private lastLayoutWidth = -1;

    init(): void {
        super.init();

        // hide the desktop chrome, but keep it: its widgets hold state
        this.menus.menuBar.style.display = "none";
        this.toolbar.element.style.display = "none";
        this.verticalPanel.style.display = "none";
        this.layoutPanel.querySelectorAll<HTMLElement>(".trigger, .toptrigger, .triggerLabel, .toptriggerlabel")
            .forEach(e => e.style.display = "none");
        // the side panel's iframe (iframe.html) isn't shown here
        if (this.iFrame != null) {
            this.iFrame.remove();
            this.iFrame = null;
        }

        this.hideMenu = true;
        // the info box at the bottom of the canvas is shown in the element sheet instead
        this.hideInfoBox = true;
        UIManager.VERTICALPANELWIDTH = 0;
        this.menus.toolbarCheckItem.setState(false);
        // taps are handled by TouchController, which shows the element sheet
        this.app.showPropsOnClick = false;
        this.app.showPropsOnCreate = false;

        this.layoutPanel.classList.add("mLayout");
        this.canvasWrapper.classList.add("mCanvasWrapper");
        this.cv.style.touchAction = "none";

        this.shell = new MobileShell(this.app, this);
        this.setCanvasSize();
    }

    setToolbar(): void {
        // the desktop toolbar is never shown here
        this.toolbar.element.style.display = "none";
        this.setCanvasSize();
    }

    // the touch UI is always dark, so the dialogs are too
    setTheme(_theme: string, _store: boolean = true): void {
        super.setTheme("dark", false);
    }

    setiFrameHeight(): void {}

    // the info box isn't shown, so the scopes get the whole width
    scopeInfoWidth(): number { return 0; }

    private layoutCanvasWrapper(): void {
        // top/bottom come from mobile.css (.mCanvasWrapper); clear what UIManager set inline
        const s = this.canvasWrapper.style;
        s.top = "";
        s.bottom = "";
        s.left = "0";
        s.right = "0";
    }

    checkCanvasSize(): void {
        if (this.canvasWrapper == null)
            return;
        const w = this.canvasWrapper.clientWidth;
        const h = this.canvasWrapper.clientHeight;
        const dpr = UIManager.devicePixelRatio();
        if (this.canvasWidth !== w || this.canvasHeight !== h || this.lastDevicePixelRatio !== dpr)
            this.setCanvasSize();
    }

    setCanvasSize(): void {
        if (this.canvasWrapper == null)
            return;
        this.canvasWrapper.classList.add("mCanvasWrapper");
        this.layoutCanvasWrapper();
        const width = Math.max(this.canvasWrapper.clientWidth, 0);
        const height = Math.max(this.canvasWrapper.clientHeight, 0);

        if (this.cv) {
            this.cv.style.width = width + "px";
            this.cv.style.height = height + "px";
            this.canvasWidth = width;
            this.canvasHeight = height;
            const scale = UIManager.devicePixelRatio();
            this.lastDevicePixelRatio = scale;
            this.cv.width = Math.round(width * scale);
            this.cv.height = Math.round(height * scale);
        }

        this.setCircuitArea();

        if (this.subcircuitBar) {
            const r = this.canvasWrapper.getBoundingClientRect();
            this.subcircuitBar.updatePosition(r.left, r.top, width);
        }

        const widthChanged = this.lastLayoutWidth >= 0 && width !== this.lastLayoutWidth;
        this.lastLayoutWidth = width;
        // (on a phone, the width only changes when it's rotated)
        if (this.app.transform[0] === 0 || widthChanged)
            this.centerCircuit();
        this.shell?.layoutChanged();
    }

    // like UIManager.centerCircuit(), but with smaller margins, and without leaving room
    // at the bottom for the desktop info box when there are no scopes
    centerCircuit(): void {
        if (this.elmList == null)
            return;
        const bounds = this.getCircuitBounds();
        this.setCircuitArea();
        const area = this.app.circuitArea;
        const barHeight = this.subcircuitBar ? this.subcircuitBar.getVisibleHeight() : 0;
        const cheight = Math.max(area.height - barHeight, 1);
        let scale = 1;
        if (bounds != null)
            scale = Math.min(area.width / (bounds.width + 48), cheight / (bounds.height + 48));
        scale = Math.max(Math.min(scale, 1.5), 0.2);
        const tr = this.app.transform;
        tr[0] = tr[3] = scale;
        tr[1] = tr[2] = tr[4] = tr[5] = 0;
        if (bounds != null) {
            tr[4] = (area.width - bounds.width * scale) / 2 - bounds.x * scale;
            tr[5] = barHeight + (cheight - bounds.height * scale) / 2 - bounds.y * scale;
        }
    }

    setCircuitTitle(s: string | null): void {
        super.setCircuitTitle(s);
        this.shell?.setTitle(s);
    }

    setSimRunning(s: boolean): void {
        super.setSimRunning(s);
        this.shell?.updateRunState();
    }

    resetAction(): void {
        super.resetAction();
        this.shell?.updateRunState();
    }
}
