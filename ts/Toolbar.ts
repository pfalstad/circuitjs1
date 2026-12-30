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
import { UIManager } from "./UIManager";
import { Locale } from "./Locale";
import { MyCommand } from "./MyCommand";
import { GroundElm } from "./GroundElm";

// make an icon from shapes in a 24x24 box, drawn as lines unless they say otherwise
function lineIcon(shapes: string): string {
    return "<svg><g fill='none' stroke='currentColor' stroke-width='1.2' stroke-linecap='round' stroke-linejoin='round'>" +
        shapes + "</g></svg>";
}

function iconPath(d: string): string { return "<path d='" + d + "'/>"; }
function iconFill(d: string): string { return "<path fill='currentColor' d='" + d + "'/>"; }
function iconCircle(x: number, y: number, r: number): string { return "<circle cx='" + x + "' cy='" + y + "' r='" + r + "'/>"; }
function iconText(text: string, x: number, y: number, size: number): string {
    return "<text style='user-select: none;' fill='currentColor' stroke='none' font-family='sans-serif' font-size='" + size +
        "px' x='" + x + "' y='" + y + "' text-anchor='middle' dominant-baseline='central'>" + text + "</text>";
}

// make a ground icon: a lead, and the given symbol under it
function groundLineIcon(symbol: string): string {
    return lineIcon(iconPath("M12.2 3V14.8" + symbol));
}

interface ButtonVariant {
    icon: string;
    element: HTMLElement;   // its button in the popup
    show: () => void;       // make the toolbar button that opens the popup show this variant
    isShown: () => boolean;
}

export class Toolbar {
    element: HTMLElement;
    private modeLabel: HTMLElement;
    private highlightableButtons: Map<string, HTMLElement> = new Map();
    private activeButton: HTMLElement | null = null;
    // the variants in the button sets, by class name (or "GroundElm:" and the symbol type)
    private variants: Map<string, ButtonVariant> = new Map();

    // variant popups (from createButtonSet) and the buttons that open them, so
    // opening one can close the others, and tapping/clicking outside any of them
    // can close them all (mainly needed on touch devices, which have no hover-out)
    private paletteContainers: HTMLElement[] = [];
    private paletteButtons: HTMLElement[] = [];
    private globalPopupCloserInstalled = false;

    constructor() {
        this.element = document.createElement('div');
        this.element.className = 'toolbar';  // colors and layout: style.css

        this.element.appendChild(this.createIconButton("reply",   "Undo", new MyCommand("edit", "undo")));
        this.element.appendChild(this.createIconButton("forward", "Redo", new MyCommand("edit", "redo")));
        this.element.appendChild(this.createIconButton("scissors", "Cut", new MyCommand("edit", "cut")));
        this.element.appendChild(this.createIconButton("copy", "Copy", new MyCommand("edit", "copy")));
        this.element.appendChild(this.createIconButton("paste", "Paste", new MyCommand("edit", "paste")));
        this.element.appendChild(this.createIconButton("clone", "Duplicate", new MyCommand("edit", "duplicate")));
        this.element.appendChild(this.createIconButton("search", "Find Component/Command...", new MyCommand("edit", "search")));

        this.element.appendChild(this.createIconButton("zoom-11", "Zoom 100%", new MyCommand("zoom", "zoom100")));
        this.element.appendChild(this.createIconButton("zoom-in", "Zoom In", new MyCommand("zoom", "zoomin")));
        this.element.appendChild(this.createIconButton("zoom-out", "Zoom Out", new MyCommand("zoom", "zoomout")));

        const wireInfo = [this.routedWireIcon, "RoutedWireElm", this.wireIcon, "WireElm"];
        this.element.appendChild(this.createButtonSet(wireInfo));
        const resistorInfo = [this.resistorIcon, "ResistorElm", this.potIcon, "PotElm"];
        this.element.appendChild(this.createButtonSet(resistorInfo));
        // the symbols, in the order of GroundElm's symbolType
        const groundInfo = [this.groundIcon, "GroundElm:0", this.chassisGroundIcon, "GroundElm:1",
                            this.signalGroundIcon, "GroundElm:2", this.commonGroundIcon, "GroundElm:3"];
        this.element.appendChild(this.createButtonSet(groundInfo));
        const capacitorInfo = [this.capacitorIcon, "CapacitorElm", this.polarCapacitorIcon, "PolarCapacitorElm"];
        this.element.appendChild(this.createButtonSet(capacitorInfo));
        const inductorInfo = [this.inductIcon, "InductorElm", this.transformerIcon, "TransformerElm",
                              this.tappedTransformerIcon, "TappedTransformerElm"];
        this.element.appendChild(this.createButtonSet(inductorInfo));
        const diodeInfo = [this.diodeIcon, "DiodeElm", this.ledIcon, "LEDElm", this.zenerIcon, "ZenerElm",
                           this.schottkyIcon, "SchottkyElm"];
        this.element.appendChild(this.createButtonSet(diodeInfo));
        const srcInfo = [this.voltage2Icon, "DCVoltageElm", this.acSrcIcon, "ACVoltageElm", this.currentIcon, "CurrentElm"];
        this.element.appendChild(this.createButtonSet(srcInfo));
        const railInfo = [this.railIcon, "RailElm", this.acRailIcon, "ACRailElm", this.squareRailIcon, "SquareRailElm",
                          this.clockIcon, "ClockElm"];
        this.element.appendChild(this.createButtonSet(railInfo));

        const switchInfo = [this.switchIcon, "SwitchElm", this.pushSwitchIcon, "PushSwitchElm", this.spdtIcon, "Switch2Elm",
                            this.dpdtIcon, "DPDTSwitchElm", this.aswitch1Icon, "AnalogSwitchElm",
                            this.aswitch2Icon, "AnalogSwitch2Elm",
                            this.relayIcon, "RelayElm", this.relayCoilIcon, "RelayCoilElm",
                            this.relayContactIcon, "RelayContactElm"];
        this.element.appendChild(this.createButtonSet(switchInfo));

        const opAmpInfo = [this.opAmpBotIcon, "OpAmpElm", this.opAmpTopIcon, "OpAmpSwapElm"];
        this.element.appendChild(this.createButtonSet(opAmpInfo));

        const transistorInfo = [this.transistorIcon, "NTransistorElm", this.pnpTransistorIcon, "PTransistorElm",
                                this.scrIcon, "SCRElm", this.triacIcon, "TriacElm", this.diacIcon, "DiacElm"];
        this.element.appendChild(this.createButtonSet(transistorInfo));

        const fetInfo = [this.fetIcon, "NMosfetElm", this.fetIcon2, "PMosfetElm",
                         this.njfetIcon, "NJfetElm", this.pjfetIcon, "PJfetElm"];
        this.element.appendChild(this.createButtonSet(fetInfo));

        const inverterInfo = [this.inverterIcon, "InverterElm", this.schmittIcon, "SchmittElm",
                              this.invertingSchmittIcon, "InvertingSchmittElm", this.triStateIcon, "TriStateElm"];
        this.element.appendChild(this.createButtonSet(inverterInfo));
        const gateInfo = [this.andIcon, "AndGateElm", this.nandIcon, "NandGateElm",
                          this.orIcon, "OrGateElm", this.norIcon, "NorGateElm", this.xorIcon, "XorGateElm",
                          this.xnorIcon, "XnorGateElm"];
        this.element.appendChild(this.createButtonSet(gateInfo));

        const logicInfo = [this.logicInputIcon, "LogicInputElm", this.logicOutputIcon, "LogicOutputElm",
                           this.analogOutputIcon, "OutputElm", this.lampIcon, "LampElm",
                           this.sevenSegIcon, "SevenSegElm"];
        this.element.appendChild(this.createButtonSet(logicInfo));

        const meterInfo = [this.voltmeterIcon, "ProbeElm", this.ammeterIcon, "AmmeterElm", this.ohmmeterIcon, "OhmMeterElm"];
        this.element.appendChild(this.createButtonSet(meterInfo));

        const labelInfo = [this.labeledNodeIcon, "LabeledNodeElm", this.textIcon, "TextElm",
                           this.boxIcon, "BoxElm", this.lineIcon, "LineElm"];
        this.element.appendChild(this.createButtonSet(labelInfo));

        const chipInfo = [this.dFlipFlopIcon, "DFlipFlopElm", this.jkFlipFlopIcon, "JKFlipFlopElm",
                          this.tFlipFlopIcon, "TFlipFlopElm", this.latchIcon, "LatchElm",
                          this.counterIcon, "CounterElm", this.muxIcon, "MultiplexerElm",
                          this.adderIcon, "FullAdderElm", this.timerIcon, "TimerElm"];
        this.element.appendChild(this.createButtonSet(chipInfo));

        // Create and add the mode label
        this.modeLabel = document.createElement('span');
        this.styleModeLabel(this.modeLabel);
        this.element.appendChild(this.modeLabel);
    }

    setModeLabel(text: string): void { this.modeLabel.textContent = text; }

    private createIconButtonForClass(icon: string, cls: string): HTMLElement {
        const app = CirSim.theApp;
        return this.createIconButton(icon, app.getLabelTextForClass(cls) ?? cls, new MyCommand("main", cls));
    }

    private createIconButton(iconClass: string, tooltip: string, command: MyCommand): HTMLElement {
        // Create a span to hold the icon
        const iconLabel = document.createElement('span');
        if (iconClass.startsWith("<svg"))
            iconLabel.innerHTML = this.makeSvg(iconClass, 24);
        else
            iconLabel.classList.add("cirjsicon-" + iconClass);
        iconLabel.title = Locale.LS(tooltip);

        // look and hover effect: .toolbarButton in style.css
        iconLabel.classList.add('toolbarButton');
        if (iconClass.startsWith("<svg"))
            iconLabel.classList.add('svgIcon');

        // Add a click handler to perform the action
        iconLabel.addEventListener('click', () => {
            if (iconLabel === this.activeButton) {
                new MyCommand("main", "Select").execute();
                this.activeButton = null;
            } else
                command.execute();
        });

        // Track buttons that belong to the "main" command group
        if (command.getMenuName() === "main") {
            this.highlightableButtons.set(command.getItemName(), iconLabel);

            // pressing and dragging (rather than just clicking) drops a new element
            // where the mouse is released, instead of switching modes
            iconLabel.addEventListener('mousedown', (mde: MouseEvent) => {
                if (mde.button === 0)
                    UIManager.theUI.mouse.beginToolbarDrag(command.getItemName(), mde.clientX, mde.clientY);
            });
            this.addTouchDragSupport(iconLabel);

            // while hovering over an element-creation button, tell the user how to use it
            iconLabel.addEventListener('mouseover', () => {
                const label = CirSim.theApp.getLabelTextForClass(command.getItemName());
                if (label != null)
                    this.setModeLabel(Locale.LSF("%1: Drag And Drop To Create", label));
            });
            iconLabel.addEventListener('mouseout', () => UIManager.theUI.updateToolbar());
        }

        return iconLabel;
    }

    // Translate touch gestures on a toolbar button into the synthetic mouse events that
    // beginToolbarDrag/toolbarDragMove/toolbarDragEnd already expect, since iOS/touch browsers
    // don't emit real mousemove events during a touch-drag (they just pan the page instead).
    // touchstart re-dispatches a "mousedown" on the button itself, which the existing
    // mousedown handler picks up; touchmove/touchend dispatch "mousemove"/"mouseup" on the
    // document so the document-level listeners (which drive the drag once it's pending)
    // see them just like they would for a real mouse drag.
    private addTouchDragSupport(el: HTMLElement): void {
        let startX = 0, startY = 0, moved = false;
        const TAP_THRESHOLD = 6;
        el.addEventListener('touchstart', (e: TouchEvent) => {
            if (e.touches.length !== 1)
                return;
            const t = e.touches[0];
            startX = t.clientX;
            startY = t.clientY;
            moved = false;
            // touchmove below calls preventDefault(), which suppresses the browser's own
            // synthetic mouseover/mousedown/click sequence for this touch -- so dispatch
            // mouseover ourselves, otherwise hover-triggered popups (e.g. the variant
            // palette) never appear on touch devices.
            el.dispatchEvent(new MouseEvent('mouseover', { clientX: t.clientX, clientY: t.clientY, bubbles: true, cancelable: true }));
            el.dispatchEvent(new MouseEvent('mousedown', { clientX: t.clientX, clientY: t.clientY, bubbles: true, cancelable: true, button: 0 }));
        }, { passive: true });
        el.addEventListener('touchmove', (e: TouchEvent) => {
            if (e.touches.length !== 1)
                return;
            e.preventDefault();
            const t = e.touches[0];
            const dx = t.clientX - startX, dy = t.clientY - startY;
            if (dx*dx + dy*dy > TAP_THRESHOLD*TAP_THRESHOLD)
                moved = true;
            document.dispatchEvent(new MouseEvent('mousemove', { clientX: t.clientX, clientY: t.clientY, bubbles: true, cancelable: true }));
        }, { passive: false });
        el.addEventListener('touchend', (e: TouchEvent) => {
            e.preventDefault();
            const t = e.changedTouches[0];
            document.dispatchEvent(new MouseEvent('mouseup', { clientX: t.clientX, clientY: t.clientY, bubbles: true, cancelable: true }));
            // preventDefault() suppressed the browser's own synthetic click for this tap,
            // so re-create it ourselves when the touch didn't turn into a drag.
            if (!moved)
                el.dispatchEvent(new MouseEvent('click', { clientX: t.clientX, clientY: t.clientY, bubbles: true, cancelable: true }));
        }, { passive: false });
        el.addEventListener('touchcancel', (e: TouchEvent) => {
            const t = e.changedTouches[0];
            document.dispatchEvent(new MouseEvent('mouseup', { clientX: t.clientX, clientY: t.clientY, bubbles: true, cancelable: true }));
        }, { passive: true });
    }

    // Closes the palette once a touch that started on its owning button (which is
    // where the popup opens from) moves off of both the button and the popup.
    // Can't just close on touchstart/mousedown like a real mouse-drag effectively
    // does via mouseout -- touchstart on this same element is also what opens the
    // popup (see addTouchDragSupport's synthetic mouseover), so closing immediately
    // there would close the popup the instant it appears.
    private addPopupDismissOnLeave(el: HTMLElement, popupEl: HTMLElement): void {
        el.addEventListener('touchmove', (e: TouchEvent) => {
            if (e.touches.length !== 1)
                return;
            if (popupEl.style.display === 'none')
                return;
            const t = e.touches[0];
            const pr = popupEl.getBoundingClientRect();
            const er = el.getBoundingClientRect();
            const inPopup = t.clientX >= pr.left && t.clientX <= pr.right && t.clientY >= pr.top && t.clientY <= pr.bottom;
            const inButton = t.clientX >= er.left && t.clientX <= er.right && t.clientY >= er.top && t.clientY <= er.bottom;
            if (!inPopup && !inButton)
                this.closeAllPalettes();
        }, { passive: true });
    }

    private closeAllPalettes(): void {
        for (const p of this.paletteContainers)
            p.style.display = 'none';
    }

    // Closes all open variant popups when the user taps/clicks anywhere that isn't
    // one of the popups or one of the buttons that open them. Needed on touch
    // devices, which never send a mouseout to close a popup the way hovering away
    // does on desktop.
    private installGlobalPopupCloser(): void {
        if (this.globalPopupCloserInstalled)
            return;
        this.globalPopupCloserInstalled = true;

        const handler = (e: Event) => {
            const t = e.target;
            if (!(t instanceof Node))
                return;
            for (const p of this.paletteContainers)
                if (p.contains(t))
                    return;
            for (const b of this.paletteButtons)
                if (b.contains(t))
                    return;
            this.closeAllPalettes();
        };
        document.addEventListener('mousedown', handler);
        document.addEventListener('touchstart', handler, { passive: true });
    }

    makeSvg(s: string, size: number): string {
        const scale = size / 24.0;
        return "<svg xmlns='http://www.w3.org/2000/svg' width='" + size + "' height='" + size + "'><g transform='scale(" + scale + ")'>" +
                 s.substring(5, s.length - 5) + "<g></svg>";
    }

    // the label of a variant, given its key in this.variants
    private getVariantLabel(key: string): string {
        const [cls, symbol] = key.split(":");
        const label = CirSim.theApp.getLabelTextForClass(cls) ?? cls;
        return symbol === undefined ? label : label + " (" + Locale.LS(GroundElm.symbolNames[Number(symbol)]) + ")";
    }

    // make the ground button show the symbol that new grounds get, which can also be changed
    // by editing a ground
    private syncGroundButton(): void {
        const variant = this.variants.get("GroundElm:" + GroundElm.lastSymbolType);
        if (variant !== undefined && !variant.isShown())
            variant.show();
    }

    // Create a button with a popup of variants.  info has an icon and a class name for each
    // variant; for a ground, the class name is followed by ":" and the symbol type.
    private createButtonSet(info: string[]): HTMLElement {
        let shownKey = info[1];
        const mainCommand = new MyCommand("main", info[1].split(":")[0]);
        const iconLabel = this.createIconButton(info[0], this.getVariantLabel(info[1]), mainCommand);

        const paletteContainer = document.createElement('div');
        paletteContainer.style.display = 'none';
        paletteContainer.className = 'palette-container';  // look and position: style.css
        if (info.length / 2 > 6)
            paletteContainer.classList.add('twoColumns');

        for (let i = 0; i < info.length; i += 2) {
            // Create each variant button
            const variantButton = document.createElement('span');
            variantButton.innerHTML = this.makeSvg(info[i], 40);
            const key = info[i + 1];
            const [cls, symbol] = key.split(":");
            variantButton.title = this.getVariantLabel(key);

            variantButton.className = 'paletteVariant';

            const command = new MyCommand("main", cls);
            const variant: ButtonVariant = {
                icon: info[i],
                element: variantButton,
                show: () => {
                    iconLabel.innerHTML = this.makeSvg(variant.icon, 24);
                    iconLabel.title = variantButton.title;
                    this.highlightableButtons.delete(mainCommand.getItemName());
                    this.highlightableButtons.set(command.getItemName(), iconLabel);
                    mainCommand.setItemName(command.getItemName());
                    shownKey = key;
                },
                isShown: () => shownKey === key,
            };
            this.variants.set(key, variant);

            // Change the icon of the main button to reflect the variant selected, and
            // switch the mouse mode to it right away -- don't wait for a click event,
            // since hiding paletteContainer here means the browser won't deliver one
            // (hiding the click target between mousedown and mouseup suppresses it).
            const selectVariant = () => {
                if (symbol !== undefined)
                    GroundElm.lastSymbolType = Number(symbol);
                variant.show();
                this.closeAllPalettes();
                command.execute();  // switch to the mode for the selected variant
            };

            // Add click handler to update the main button and execute the command
            variantButton.addEventListener('click', () => selectVariant());

            // pressing and dragging (rather than just clicking) a variant drops that
            // variant directly, instead of switching modes
            variantButton.addEventListener('mousedown', (mde: MouseEvent) => {
                if (mde.button === 0) {
                    selectVariant();
                    UIManager.theUI.mouse.beginToolbarDrag(command.getItemName(), mde.clientX, mde.clientY);
                }
            });
            this.addTouchDragSupport(variantButton);

            // while hovering over a variant button, tell the user how to use it
            variantButton.addEventListener('mouseover', () => {
                this.setModeLabel(Locale.LSF("%1: Drag And Drop To Create", variantButton.title));
            });
            variantButton.addEventListener('mouseout', () => UIManager.theUI.updateToolbar());

            // Append the variant button to the palette container
            paletteContainer.appendChild(variantButton);
        }

        // Add the palette container to the document (or you could append it to the toolbar directly)
        document.body.appendChild(paletteContainer);

        this.paletteContainers.push(paletteContainer);
        this.paletteButtons.push(iconLabel);
        this.installGlobalPopupCloser();
        this.addPopupDismissOnLeave(iconLabel, paletteContainer);

        // Show palette on mouse-over
        iconLabel.addEventListener('mouseover', () => {
            this.syncGroundButton();

            // close any other open palette first
            for (const p of this.paletteContainers)
                if (p !== paletteContainer)
                    p.style.display = 'none';

            paletteContainer.style.display = 'flex';

            // Position the palette relative to the icon label
            const rect = iconLabel.getBoundingClientRect();
            const leftOffset = rect.left + window.scrollX - 12;
            const topOffset = rect.top + window.scrollY + iconLabel.offsetHeight - 2;
            paletteContainer.style.left = leftOffset + 'px';
            paletteContainer.style.top = topOffset + 'px';
        });

        // Hide palette on mouse-out
        iconLabel.addEventListener('mouseout', () => { paletteContainer.style.display = 'none'; });

        // Keep the palette visible when hovering over it
        paletteContainer.addEventListener('mouseover', () => paletteContainer.style.display = 'flex');
        paletteContainer.addEventListener('mouseout', () => { paletteContainer.style.display = 'none'; });

        return iconLabel;
    }

    private styleModeLabel(el: HTMLElement): void {
        el.className = 'toolbarModeLabel';
    }

    highlightButton(key: string): void {
        // Deactivate the currently active button
        if (this.activeButton !== null)
            this.activeButton.classList.remove('active');

        // the mode may be a variant its button isn't showing (picked from the menu or with a shortcut)
        this.syncGroundButton();
        const variant = this.variants.get(key);
        if (variant !== undefined && !variant.isShown())
            variant.show();

        // Activate the new button, if the mode has one
        this.activeButton = this.highlightableButtons.get(key) ?? null;
        this.activeButton?.classList.add('active');
    }

    setEuroResistors(euro: boolean): void {
        this.setVariantIcon("ResistorElm", euro ? this.euroResistorIcon : this.resistorIcon);
        this.setVariantIcon("PotElm", euro ? this.euroPotIcon : this.potIcon);
    }

    private setVariantIcon(cls: string, icon: string): void {
        const variant = this.variants.get(cls)!;
        variant.icon = icon;
        variant.element.innerHTML = this.makeSvg(icon, 40);
        if (variant.isShown())
            variant.show();
    }

    readonly wireIcon = lineIcon(iconPath('M3 17L21 7') +
        "<g fill='currentColor' stroke='none'>" + iconCircle(3, 17, 2) + iconCircle(21, 7, 2) + "</g>");

    readonly resistorIcon = "<svg> <g transform='scale(.5,.5) translate(-544,-297)'>" +
      "<path stroke='currentColor' d=' M 544 320 L 552 320' stroke-width='2.4'/>" +
      "<path stroke='currentColor' d=' M 584 320 L 592 320' stroke-width='2.4'/>" +
      "<g transform='matrix(1,0,0,1,552,320)'><path fill='none' stroke='currentColor' " +
      "d=' M 0 0 L 2 6 L 6 -6 L 10 6 L 14 -6 L 18 6 L 22 -6 L 26 6 L 30 -6 L 32 0' stroke-width='2.4'/> </g> </g> </svg>";
    readonly euroResistorIcon = "<svg><g transform='translate(97.71,-28.71) scale(0.428571)'><path fill='none' stroke='currentColor' d=' M -224 96 L -216 96' stroke-linecap='round' stroke-width='2.8' /><path fill='none' stroke='currentColor' d=' M -184 96 L -176 96' stroke-linecap='round' stroke-width='2.8' /><g transform='matrix(1,0,0,1,-216,96)'><rect fill='none' stroke='currentColor' x='0' y='-6' width='32' height='12' stroke-linecap='round' stroke-width='2.8' /></g></g></svg>";

    readonly groundIcon = "<svg><defs /><g transform='scale(.6) translate(-826.46,-231.31) scale(1.230769)'><path fill='none' stroke='currentColor' d=' M 688 192 L 688 208' stroke-linecap='round' stroke-width='1.63' /> <path fill='none' stroke='currentColor' d=' M 698 208 L 678 208' stroke-linecap='round' stroke-width='1.63' /><path fill='none' stroke='currentColor' d=' M 694 213 L 682 213' stroke-linecap='round' stroke-width='1.63' /><path fill='none' stroke='currentColor' d=' M 690 218 L 686 218' stroke-linecap='round' stroke-width='1.63' /> </g></svg>";

    readonly capacitorIcon = "<svg><defs /><g transform='translate(-323.76,-71.18) scale(0.470588)'><path fill='none' stroke='currentColor' d=' M 688 176 L 708 176' stroke-linecap='round' stroke-width='2.55' /><path fill='none' stroke='currentColor' d=' M 708 164 L 708 188' stroke-linecap='round' stroke-width='2.55' /><path fill='none' stroke='currentColor' d=' M 736 176 L 716 176' stroke-linecap='round' stroke-width='2.55' /><path fill='none' stroke='currentColor' d=' M 716 164 L 716 188' stroke-linecap='round' stroke-width='2.55' /></g></svg>";

    // like capacitorIcon, but with one plate curved (the cathode) and a "+" marking
    // the anode plate, matching the polarized-capacitor schematic symbol
    readonly polarCapacitorIcon = "<svg><defs /><g transform='translate(-323.76,-71.18) scale(0.470588)'><path fill='none' stroke='currentColor' d=' M 688 176 L 708 176' stroke-linecap='round' stroke-width='2.55' /><path fill='none' stroke='currentColor' d=' M 708 164 L 708 188' stroke-linecap='round' stroke-width='2.55' /><path fill='none' stroke='currentColor' d=' M 736 176 L 716 176' stroke-linecap='round' stroke-width='2.55' /><path fill='none' stroke='currentColor' d=' M 716 164 Q 709 176 716 188' stroke-linecap='round' stroke-width='2.55' /><g><text fill='currentColor' stroke='none' font-family='sans-serif' font-size='11px' font-weight='bold' x='700' y='157' text-anchor='middle' dominant-baseline='central'>+</text></g></g></svg>";

    readonly diodeIcon = "<svg><defs /><g transform='translate(-323.76,-72.06) scale(0.470588)'><path fill='none' stroke='currentColor' d=' M 688 176 L 704 176' stroke-linecap='round' stroke-width='2.55' /><path fill='none' stroke='currentColor' d=' M 720 176 L 736 176' stroke-linecap='round' stroke-width='2.55' /><path fill='currentColor' stroke='currentColor' d=' M 704 168 L 704 184 L 720 176 Z' /><path fill='none' stroke='currentColor' d=' M 720 168 L 720 184' stroke-linecap='round' stroke-width='2.55' /></g></svg>";

    readonly switchIcon = "<svg><defs /><g transform='translate(55.79,-100.42) scale(0.421053)'><path fill='none' stroke='currentColor' d=' M -128 272 L -120 272' stroke-linecap='round' stroke-width='2.85' /><path fill='none' stroke='currentColor' d=' M -88 272 L -80 272' stroke-linecap='round' stroke-width='2.85' /><path fill='none' stroke='currentColor' d=' M -120 272 L -88 256' stroke-linecap='round' stroke-width='2.85' /></g></svg>";

    readonly voltage2Icon = "<svg><defs /><g transform='scale(.8) translate(-122.00,-53.00) scale(0.500000)'><path fill='none' stroke='currentColor' d=' M 272 160 L 272 140' stroke-linecap='round' stroke-width='3' /><path fill='none' stroke='currentColor' d=' M 272 132 L 272 112' stroke-linecap='round' stroke-width='3' /><path fill='none' stroke='currentColor' d=' M 262 140 L 282 140' stroke-linecap='round' stroke-width='3' /><path fill='none' stroke='currentColor' d=' M 256 132 L 288 132' stroke-linecap='round' stroke-width='3' /></g></svg>";

    readonly transistorIcon = "<svg><defs /><g transform='translate(-107.73,-90.40) scale(0.533333)'><path fill='none' stroke='currentColor' d=' M 240 176 L 227 186' stroke-linecap='round' stroke-width='2.25' /><path fill='none' stroke='currentColor' d=' M 240 208 L 227 198' stroke-linecap='round' stroke-width='2.25' /><path fill='currentColor' stroke='currentColor' d=' M 240 208 L 236 200 L 231 206 Z' /><path fill='none' stroke='currentColor' d=' M 208 192 L 224 192' stroke-linecap='round' stroke-width='2.25' /><path fill='currentColor' stroke='currentColor' d=' M 224 176 L 227 176 L 227 208 L 224 208 Z' /></g></svg>";
    readonly pnpTransistorIcon = "<svg><defs /><g transform='translate(-116.27,-90.40) scale(0.533333)'><path fill='none' stroke='currentColor' d=' M 256 208 L 243 198' stroke-linecap='round' stroke-width='2.25' /><path fill='none' stroke='currentColor' d=' M 256 176 L 243 186' stroke-linecap='round' stroke-width='2.25' /><path fill='currentColor' stroke='currentColor' d=' M 245 187 L 253 184 L 248 178 Z' /><path fill='none' stroke='currentColor' d=' M 224 192 L 240 192' stroke-linecap='round' stroke-width='2.25' /><path fill='currentColor' stroke='currentColor' d=' M 240 176 L 243 176 L 243 208 L 240 208 Z' /></g></svg>";

    readonly fetIcon = "<svg><defs /><g transform='translate(-68.92,-50.27) scale(0.324324)'><path fill='none' stroke='currentColor' d=' M 272 208 L 250 208' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 272 176 L 250 176' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 208 L 250 203' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 197 L 250 192' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 192 L 250 187' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 181 L 250 176' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 208 L 250 213' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 176 L 250 171' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 272 208 L 272 192' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 272 192 L 250 192' stroke-linecap='round' stroke-width='3.7' /><path fill='currentColor' stroke='currentColor' d=' M 250 192 L 262 197 L 262 187 Z' /><path fill='none' stroke='currentColor' d=' M 224 192 L 244 192' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 244 184 L 244 200' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 272 176 L 272 160' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 272 208 L 272 224' stroke-linecap='round' stroke-width='3.7' /></g></svg>";
    readonly fetIcon2 = "<svg><defs /><g transform='translate(-68.92,-50.27) scale(0.324324)'><path fill='none' stroke='currentColor' d=' M 272 176 L 272 160' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 272 208 L 272 224' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 272 208 L 250 208' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 272 176 L 250 176' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 208 L 250 203' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 197 L 250 192' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 192 L 250 187' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 181 L 250 176' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 208 L 250 213' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 250 176 L 250 171' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 272 176 L 272 192' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 272 192 L 250 192' stroke-linecap='round' stroke-width='3.7' /><path fill='currentColor' stroke='currentColor' d=' M 272 192 L 260 187 L 260 197 Z' /><path fill='none' stroke='currentColor' d=' M 224 192 L 244 192' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 244 184 L 244 200' stroke-linecap='round' stroke-width='3.7' /></g></svg>";

    readonly inductIcon = "<svg><g transform='translate(-101.59,-58.18) scale(0.405680)'><path fill='none' stroke='currentColor' d=' M 256 176 L 264 176' stroke-linecap='round' stroke-width='2.96' /><path fill='none' stroke='currentColor' d=' M 296 176 L 304 176' stroke-linecap='round' stroke-width='2.96' /><g transform='matrix(1,0,0,1,264,176) scale(1,1)'><path fill='none' stroke='currentColor' d=' M 0 0 L 0 6.53144959545255e-16 A 5.333333333333333 5.333333333333333 0 0 1 10.666666666666666 0 L 10.666666666666666 0' stroke-linecap='round' stroke-width='2.96' /><path fill='none' stroke='currentColor' d=' M 10.666666666666666 0 L 10.666666666666668 6.53144959545255e-16 A 5.333333333333333 5.333333333333333 0 0 1 21.333333333333332 0 L 21.333333333333332 0' stroke-linecap='round' stroke-width='2.96' /><path fill='none' stroke='currentColor' d=' M 21.333333333333332 0 L 21.333333333333336 6.53144959545255e-16 A 5.333333333333333 5.333333333333333 0 0 1 32 0 L 32 0' stroke-linecap='round' stroke-width='2.96' /></g></g></svg>";

    readonly railIcon = "<svg><g><text style='user-select: none;' fill='currentColor' stroke='none' font-family='sans-serif' font-size='10px' font-style='normal' font-weight='normal' text-decoration='normal' x='2' y='11' text-anchor='start' dominant-baseline='central'>+5V</text></g></svg>";

    readonly andIcon = "<svg><g transform='translate(-143.64,-130.55) scale(0.363636)'><path fill='none' stroke='currentColor' d=' M 400 400 L 414 400' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 400 384 L 414 384' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 442 392 L 456 392' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 414 378 L 428 378 A 14 14 0 0 1 428 406 L 414 406 Z' stroke-linecap='round' stroke-width='3.3' /></g></svg>";
    readonly orIcon = "<svg><g transform='translate(-143.64,-153.82) scale(0.363636)'><path fill='none' stroke='currentColor' d=' M 400 464 L 414 464' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 400 448 L 414 448' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 442 456 L 456 456' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 413 442 L 422 442 C 434 445 434 445 442 456 C 434 467 434 467 422 470 L 413 470 C 416 456 416 456 413 442 Z' stroke-linecap='round' stroke-width='3.3' /></g></svg>";
    readonly xorIcon = "<svg><g transform='translate(-143.64,-180.00) scale(0.363636)'><path fill='none' stroke='currentColor' d=' M 400 536 L 414 536' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 400 520 L 414 520' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 442 528 L 456 528' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 413 514 L 422 514 C 434 517 434 517 442 528 C 434 539 434 539 422 542 L 413 542 C 416 528 416 528 413 514 Z M 408 514 C 411 528 411 528 408 542' stroke-linecap='round' stroke-width='3.3' /></g></svg>";
    readonly nandIcon = "<svg><g transform='translate(-143.64,-142.18) scale(0.363636)'><path fill='none' stroke='currentColor' d=' M 400 432 L 414 432' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 400 416 L 414 416' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 450 424 L 456 424' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 414 410 L 428 410 A 14 14 0 0 1 428 438 L 414 438 Z' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 448.94 424 A 2.94 2.94 0 1 1 448.93999853000014 423.99706000049' stroke-linecap='round' stroke-width='3.3' /></g></svg>";
    readonly norIcon = "<svg><g transform='translate(-143.64,-165.45) scale(0.363636)'><path fill='none' stroke='currentColor' d=' M 400 496 L 414 496' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 400 480 L 414 480' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 450 488 L 456 488' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 413 474 L 422 474 C 434 477 434 477 442 488 C 434 499 434 499 422 502 L 413 502 C 416 488 416 488 413 474 Z' stroke-linecap='round' stroke-width='3.3' /><path fill='none' stroke='currentColor' d=' M 448.94 488 A 2.94 2.94 0 1 1 448.93999853000014 487.99706000049' stroke-linecap='round' stroke-width='3.3' /></g></svg>";
    readonly inverterIcon = "<svg><g transform='translate(-288.41,-166.76) scale(0.413793)'><path fill='none' stroke='currentColor' d=' M 704 432 L 712 432' stroke-linecap='round' stroke-width='2.9' /><path fill='none' stroke='currentColor' d=' M 746 432 L 752 432' stroke-linecap='round' stroke-width='2.9' /><path fill='none' stroke='currentColor' d=' M 712 416 L 712 448 L 739 432 Z' stroke-linecap='round' stroke-width='2.9' /><path fill='none' stroke='currentColor' d=' M 744.94 432 A 2.94 2.94 0 1 1 744.9399985300001 431.99706000049' stroke-linecap='round' stroke-width='2.9' /></g></svg>";
    readonly xnorIcon = "<svg><g fill='none' stroke='currentColor' stroke-linecap='round' stroke-width='3'><path stroke-width='1.0909200000000001' d='M1.814 14.909h5.091M1.814 9.09h5.091M6.542 6.909h3.272c4.364 1.09 4.364 1.09 7.273 5.09-2.909 4-2.909 4-7.273 5.092H6.542C7.632 12 7.632 12 6.542 6.909Zm-1.819 0c1.091 5.09 1.091 5.09 0 10.182M19.996 11.98h2.182M19.61 11.98a1.07 1.07 0 1 1 0-.002'/></g></svg>";
    readonly aswitch1Icon = "<svg><g transform='translate(-242.27,-122.92) scale(0.324324)'><path fill='none' stroke='currentColor' d=' M 752 416 L 768 416' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 800 416 L 816 416' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 768 416 L 800 400' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 784 432 L 784 424' stroke-linecap='round' stroke-width='3.7' /></g></svg>";
    readonly aswitch2Icon = "<svg><g transform='translate(-237.08,-146.27) scale(0.324324)'><path fill='none' stroke='currentColor' d=' M 736 480 L 752 480' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 784 496 L 800 496' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 784 464 L 800 464' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 752 480 L 784 464' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 768 496 L 768 512' stroke-linecap='round' stroke-width='3.7' /></g></svg>";
    readonly dpdtIcon = "<svg><g transform='translate(-205.60,-130.93) scale(0.266667)'><path fill='none' stroke='currentColor' d=' M 784 512 L 800 512' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 848 528 L 832 528' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 848 496 L 832 496' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 816 520 L 816 557' stroke-linecap='round' /><path fill='none' stroke='currentColor' d=' M 800 512 L 832 528' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 784 560 L 800 560' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 848 576 L 832 576' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 848 544 L 832 544' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 800 560 L 832 576' stroke-linecap='round' stroke-width='4.5' /></g></svg>";
    readonly spdtIcon = "<svg><g transform='translate(-242.27,-143.68) scale(0.324324)'><path fill='none' stroke='currentColor' d=' M 752 480 L 768 480' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 800 464 L 816 464' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 800 496 L 816 496' stroke-linecap='round' stroke-width='3.7' /><path fill='none' stroke='currentColor' d=' M 768 480 L 800 464' stroke-linecap='round' stroke-width='3.7' /></g></svg>";
    readonly acSrcIcon = lineIcon(iconCircle(12, 12, 6.5) + iconPath('M12 1V5.5M12 18.5V23') +
        iconPath('M8 12C9.3 7.8 10.7 7.8 12 12S14.7 16.2 16 12'));
    readonly opAmpTopIcon = "<svg><g transform='translate(-169.33,-86.13) scale(0.266667)'><path fill='none' stroke='currentColor' d=' M 640 384 L 654 384' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 640 352 L 654 352' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 706 368 L 720 368' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 654 400 L 654 336 L 706 368 Z' stroke-linecap='round' stroke-width='4.5' /><g><text fill='currentColor' stroke='currentColor' font-family='sans-serif' font-size='14px' font-style='normal' font-weight='normal' text-decoration='normal' x='664' y='382' text-anchor='middle' dominant-baseline='central'>-</text></g><g><text fill='currentColor' stroke='currentColor' font-family='sans-serif' font-size='14px' font-style='normal' font-weight='normal' text-decoration='normal' x='664' y='352' text-anchor='middle' dominant-baseline='central'>+</text></g></g></svg>";
    readonly opAmpBotIcon = "<svg><g transform='translate(-169.33,-86.13) scale(0.266667)'><path fill='none' stroke='currentColor' d=' M 640 352 L 654 352' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 640 384 L 654 384' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 706 368 L 720 368' stroke-linecap='round' stroke-width='4.5' /><path fill='none' stroke='currentColor' d=' M 654 336 L 654 400 L 706 368 Z' stroke-linecap='round' stroke-width='4.5' /><g><text fill='currentColor' stroke='currentColor' font-family='sans-serif' font-size='14px' font-style='normal' font-weight='normal' text-decoration='normal' x='664' y='350' text-anchor='middle' dominant-baseline='central'>-</text></g><g><text fill='currentColor' stroke='currentColor' font-family='sans-serif' font-size='14px' font-style='normal' font-weight='normal' text-decoration='normal' x='664' y='384' text-anchor='middle' dominant-baseline='central'>+</text></g></g></svg>";

    // these match groundIcon
    readonly chassisGroundIcon = groundLineIcon("M4.8 14.8H19.6M4.8 14.8L1.1 20.7M12.2 14.8L8.5 20.7M19.6 14.8L15.9 20.7");
    readonly signalGroundIcon = groundLineIcon("M4.8 14.8H19.6L12.2 22.2Z");
    readonly commonGroundIcon = groundLineIcon("M4.8 14.8H19.6");

    // goes around a corner, unlike wireIcon, which is a straight line
    readonly routedWireIcon = lineIcon(iconPath('M3 19H12V5H21') +
        "<g fill='currentColor' stroke='none'>" + iconCircle(3, 19, 2) + iconCircle(21, 5, 2) + "</g>");
    readonly potIcon = lineIcon(iconPath('M1 9H4L5 5.5L7 12.5L9 5.5L11 12.5L13 5.5L15 12.5L17 5.5L19 12.5L20 9H23M12 22V16') +
        iconFill('M12 13L9.8 16.8H14.2Z'));
    readonly euroPotIcon = lineIcon(iconPath('M1 8H4M20 8H23M4 5H20V11H4ZM12 22V16') + iconFill('M12 12.2L9.8 16H14.2Z'));
    readonly transformerIcon = lineIcon(iconPath('M2 4H7M2 20H7M17 4H22M17 20H22M10.8 4V20M13.2 4V20M7 4a2 2 0 0 1 0 4a2 2 0 0 1 0 4a2 2 0 0 1 0 4a2 2 0 0 1 0 4M17 4a2 2 0 0 0 0 4a2 2 0 0 0 0 4a2 2 0 0 0 0 4a2 2 0 0 0 0 4'));
    readonly tappedTransformerIcon = lineIcon(iconPath('M2 4H7M2 20H7M17 4H22M17 20H22M17 12H22M10.8 4V20M13.2 4V20M7 4a2 2 0 0 1 0 4a2 2 0 0 1 0 4a2 2 0 0 1 0 4a2 2 0 0 1 0 4M17 4a2 2 0 0 0 0 4a2 2 0 0 0 0 4a2 2 0 0 0 0 4a2 2 0 0 0 0 4'));
    readonly ledIcon = lineIcon(iconPath('M1 15H7M14 15H23M14 10.5V19.5M12 7L15.5 3.5M16.5 9L20 5.5') +
        iconFill('M7 10.5V19.5L14 15Z') + iconFill('M17 2L16.4 4.6L14.4 2.6Z') + iconFill('M21.5 4L20.9 6.6L18.9 4.6Z'));
    readonly zenerIcon = lineIcon(iconPath('M1 12H8M16 12H23M13.8 6L16 7.5V16.5L18.2 18') + iconFill('M8 7.5V16.5L16 12Z'));
    readonly schottkyIcon = lineIcon(iconPath('M1 12H8M16 12H23M12.4 9V7H16V17H19.6V15') + iconFill('M8 7.5V16.5L16 12Z'));
    readonly currentIcon = lineIcon(iconCircle(12, 12, 6.5) + iconPath('M12 1V5.5M12 18.5V23M12 16V12') + iconFill('M12 7.5L9.8 12H14.2Z'));
    readonly acRailIcon = lineIcon(iconCircle(8, 12, 6.5) + iconPath('M14.5 12H23') + iconPath('M4 12C5.3 7.8 6.7 7.8 8 12S10.7 16.2 12 12'));
    readonly squareRailIcon = lineIcon(iconCircle(8, 12, 6.5) + iconPath('M14.5 12H23') + iconPath('M4 14.5V9.5H8V14.5H12V9.5'));
    readonly clockIcon = lineIcon(iconText('CLK', 12, 11, 10));
    readonly pushSwitchIcon = lineIcon(iconPath('M1 16H5M19 16H23M5 11H19M12 11V5M9 5H15') + iconCircle(6.5, 16, 1.5) + iconCircle(17.5, 16, 1.5));
    readonly njfetIcon = lineIcon(iconPath('M2 12H8M12 5V19M12 8H18V2M12 16H18V22') + iconFill('M12 12L7.5 9.5V14.5Z'));
    readonly pjfetIcon = lineIcon(iconPath('M2 12H12M12 5V19M12 8H18V2M12 16H18V22') + iconFill('M5 12L9.5 9.5V14.5Z'));
    readonly schmittIcon = lineIcon(iconPath('M1 12H5M19 12H23M5 4.5V19.5L19 12ZM6.5 14H10.5V10H13M8.5 14V10H10.5'));
    readonly invertingSchmittIcon = lineIcon(iconPath('M1 12H4M20 12H23M4 4.5V19.5L17 12ZM5.5 14H9.5V10H12M7.5 14V10H9.5') + iconCircle(18.5, 12, 1.4));
    readonly triStateIcon = lineIcon(iconPath('M1 11H5M18 11H23M5 4V18L18 11ZM11.5 14.5V22'));
    readonly logicInputIcon = lineIcon(iconText('L', 7, 12, 13) + iconPath('M14 12H22'));
    readonly logicOutputIcon = lineIcon(iconPath('M2 12H10') + iconText('L', 17, 12, 13));
    readonly analogOutputIcon = lineIcon(iconPath('M1 12H7') + iconText('out', 15.8, 11.5, 9.5));
    readonly voltmeterIcon = lineIcon(iconCircle(12, 12, 7.5) + iconPath('M1 12H4.5M19.5 12H23') + iconText('V', 12, 12.5, 10));
    readonly ammeterIcon = lineIcon(iconCircle(12, 12, 7.5) + iconPath('M1 12H4.5M19.5 12H23') + iconText('A', 12, 12.5, 10));
    readonly ohmmeterIcon = lineIcon(iconCircle(12, 12, 7.5) + iconPath('M1 12H4.5M19.5 12H23') + iconText('\u03a9', 12, 12.5, 10));
    readonly labeledNodeIcon = lineIcon(iconPath('M1 12H7') + iconText('abc', 15.8, 11.5, 9));
    readonly textIcon = lineIcon(iconText('abc', 12, 11.5, 12));
    readonly dFlipFlopIcon = lineIcon(iconPath('M5 3H19V21H5ZM1 8H5M1 16H5M19 8H23') + iconText('D', 12, 12.5, 11));
    readonly jkFlipFlopIcon = lineIcon(iconPath('M5 3H19V21H5ZM1 7H5M1 12H5M1 17H5M19 7H23') + iconText('JK', 12, 12.5, 9));
    readonly timerIcon = lineIcon(iconPath('M3 4H21V20H3ZM1 8H3M1 16H3M21 8H23M21 16H23') + iconText('555', 12, 12.5, 9));
    readonly counterIcon = lineIcon(iconPath('M3 4H21V20H3ZM1 12H3M21 7H23M21 12H23M21 17H23') + iconText('CTR', 12, 12.5, 8));

    readonly tFlipFlopIcon = lineIcon(iconPath('M5 3H19V21H5ZM1 8H5M1 16H5M19 8H23') + iconText('T', 12, 12.5, 11));
    readonly latchIcon = lineIcon(iconPath('M3 4H21V20H3ZM1 8H3M1 16H3M21 8H23M21 16H23') + iconText('REG', 12, 12.5, 8));
    readonly muxIcon = lineIcon(iconPath('M6 2V22L18 17V7ZM2 7H6M2 12H6M2 17H6M18 12H22M12 19.5V23'));
    readonly adderIcon = lineIcon(iconPath('M3 4H21V20H3ZM1 8H3M1 16H3M21 12H23M12 8V16M8 12H16'));
    readonly relayIcon = lineIcon(iconPath('M1 19H5C5 14.5 9.7 14.5 9.7 19C9.7 14.5 14.3 14.5 14.3 19C14.3 14.5 19 14.5 19 19H23M1 7H6L17 2.5M18 7H23') +
        "<path stroke-dasharray='1.5 2' d='M12 5.5V14'/>");
    readonly relayCoilIcon = lineIcon(iconPath('M1 12H7M17 12H23M7 4H17V20H7Z'));
    readonly relayContactIcon = lineIcon(iconPath('M1 14H7L16.5 8.5M17 14H23'));
    readonly scrIcon = lineIcon(iconPath('M1 14H8M16 14H23M16 9V19M16 14L20 9V3') + iconFill('M8 9V19L16 14Z'));
    readonly triacIcon = lineIcon(iconPath('M1 12H8M16 12H23M8 3V21M16 3V21M16 12L20 7V2') + iconFill('M8 3.5V11.5L16 7.5Z') + iconFill('M16 12.5V20.5L8 16.5Z'));
    readonly diacIcon = lineIcon(iconPath('M1 12H8M16 12H23M8 3V21M16 3V21') + iconFill('M8 3.5V11.5L16 7.5Z') + iconFill('M16 12.5V20.5L8 16.5Z'));
    readonly lampIcon = lineIcon(iconCircle(12, 9, 7) + iconPath('M5 22V17L9.5 9H14.5L19 17V22'));
    readonly sevenSegIcon = lineIcon(iconPath('M4 2H20V22H4Z') + "<g stroke-width='2'>" + iconPath('M9 6H15V18H9ZM9 12H15') + "</g>");
    readonly boxIcon = lineIcon("<rect x='3' y='5' width='18' height='14' stroke-dasharray='3 2.5'/>");
    readonly lineIcon = lineIcon("<path stroke-dasharray='3 2.5' d='M3 19L21 5'/>");
}
