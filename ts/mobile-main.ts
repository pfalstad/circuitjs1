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

/// <reference types="vite/client" />
// Entry point of mobile.html: the same as main.ts, but with MobileUIManager (the touch
// UI in mobile/) instead of UIManager. Keep the two in step. There's no service worker
// here: dist.sh generates it for circuitjs.html's deployment layout.
import { CirSim } from "./CirSim";
import { SimulationManager } from "./SimulationManager";
import { UIManager } from "./UIManager";
import { CircuitLoader } from "./CircuitLoader";
import { JSInterface } from "./JSInterface";
import { HookRegistry } from "./HookRegistry";
import { Locale } from "./Locale";
import * as LZString from "lz-string";
import "./canvas2svg.js";
import { ImageExporter } from "./ImageExporter";
import { CommandManager } from "./CommandManager";
import { registerElements, registerLastElements } from "./registerElements";
// these only install themselves into window or HookRegistry
import "./Adjustable";
import "./AboutBox";
import "./SliderDialog";
import "./ScopePropertiesDialog";
import "./ShortcutsDialog";
import "./ModelManagerDialog";
import "./ExportAsUrlDialog";
import "./ExportAsImageDialog";
import "./ScopeExportImageDialog";
import "./ImportFromDropboxDialog";
import { MobileUIManager } from "./mobile/MobileUIManager";

// used via the global (window.LZString) by CirSim.decompress() and ExportAsUrlDialog
(window as any).LZString = LZString;

HookRegistry.createJSInterface = (app: any) => new JSInterface(app);

// Phones have device pixel ratios up to 3; drawing the canvas at 3x costs a lot of
// frame time for little visible gain, so cap it at 2. (UIManager calls this static
// method by class name, so it's replaced on the class, in this page only.)
{
    const full = new URLSearchParams(window.location.search).has("fullDpr");
    if (!full)
        UIManager.devicePixelRatio = () => Math.min(window.devicePixelRatio || 1, 2);
}

await Locale.load();

// regression tests (see TestManager.ts): loaded only when asked for
{
    const qp = new URLSearchParams(window.location.search);
    if (["test", "testlist", "testui"].some(k => qp.has(k))) {
        const { TestManager } = await import("./TestManager");
        TestManager.enabled = qp.has("testui");
    }
}

const app = new CirSim();
await app.init({ SimulationManager, UIManager: MobileUIManager as typeof UIManager, ImageExporter, CommandManager,
                 CircuitLoader, registerElements, registerLastElements });

// CirSim.init() adds a plain "width=device-width" viewport tag; the one in mobile.html
// (no pinch-zooming the page, content under the notch) must stay in charge
document.querySelectorAll('meta[name="viewport"]').forEach(m => {
    if (m.id !== "mViewport")
        m.remove();
});

// the UI tests (ui-tests/) reach into the app through this
if (new URLSearchParams(window.location.search).has("uitest"))
    (window as any).__app = app;
