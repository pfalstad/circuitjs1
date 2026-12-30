/// <reference types="vite/client" />
// What the entry points of circuitjs.html (main.ts) and mobile.html (mobile-main.ts) share.
import { CirSim } from "./CirSim";
import { SimulationManager } from "./SimulationManager";
import type { UIManager } from "./UIManager";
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
import "./ExportAsStartCircuitDialog";
import "./ExportAsImageDialog";
import "./ScopeExportImageDialog";
import "./ImportFromDropboxDialog";

// used via the global (window.LZString) by CirSim.decompress() and ExportAsUrlDialog
(window as any).LZString = LZString;
// canvas2svg.js sets window.C2S; used by ImageExporter for SVG export

HookRegistry.createJSInterface = (app: any) => new JSInterface(app);

// start the app, with the given UIManager class
export async function startApp(uiManagerClass: typeof UIManager): Promise<void> {
    // the app needs the language (see circuitjs1.java)
    await Locale.load();

    const qp = new URLSearchParams(window.location.search);

    // regression tests (see TestManager.ts): loaded only when asked for
    if (["test", "testlist", "testui"].some(k => qp.has(k))) {
        const { TestManager } = await import("./TestManager");
        TestManager.enabled = qp.has("testui");
    }

    const app = new CirSim();
    await app.init({ SimulationManager, UIManager: uiManagerClass, ImageExporter, CommandManager, CircuitLoader,
                     registerElements, registerLastElements });

    // the UI tests (ui-tests/) reach into the app through this
    if (qp.has("uitest"))
        (window as any).__app = app;
}
