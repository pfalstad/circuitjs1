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

import { ModelRegistry } from "./ModelRegistry";
import { CirSim } from "./CirSim";
import { CircuitElm } from "./CircuitElm";
import { CircuitLoader } from "./CircuitLoader";
import { WireConverter } from "./WireConverter";
import { MouseManager } from "./MouseManager";
import { Graphics } from "./Graphics";
import { Rectangle } from "./Rectangle";
import { Locale } from "./Locale";
import { EditDialog } from "./EditDialog";
import { EditOptions } from "./EditOptions";
import { ExportAsTextDialog } from "./ExportAsTextDialog";
import { DuplicateMultipleDialog } from "./DuplicateMultipleDialog";
import { ExportAsLocalFileDialog } from "./ExportAsLocalFileDialog";
import { LoadFile } from "./UIManager";
import { CommandPalette } from "./CommandPalette";
import { ImportFromTextDialog } from "./ImportFromTextDialog";
import { EditSubcircuitModelDialog } from "./EditSubcircuitModelDialog";
// registers HookRegistry.editPinLayout
import "./EditPinLayoutDialog";
import "./GetCircuitAsSubcircuit";
import { Scope } from "./Scope";
import { ScopeElm } from "./ScopeElm";
import { parseIntStrict } from "./NumberParse";
import { finishPastedModels, resolvePastedModels } from "./ModelTypes";

export class CommandManager {

    app: CirSim;
    clipboard: string = "";

    constructor(app: CirSim) {
        this.app = app;
    }

    menuPerformed(menu: string, item: string): void {
        const fromKey = menu == "key";
        const contextPanel = this.app.ui?.contextPanel;

        // copying doesn't change anything, so it's allowed (e.g. when viewing a subcircuit)
        if ((menu == "edit" || menu == "main" || menu == "scopes") && this.app.ui?.isReadOnly() &&
                item != "copy" && item != "selectAll") {
            window.alert(Locale.LS("Editing disabled.  Re-enable from the Options menu."));
            return;
        }
        if (item == "about")
            CirSim.aboutBox = new (window as any).AboutBox(CirSim.versionString);
        if (item == "importfromlocalfile") {
            this.app.undoManager?.pushUndo();
            if (CirSim.isElectron())
                CommandManager.electronOpenFile();
            else
                this.app.ui?.loadFileInput?.element.click();
        }
        if (item == "newwindow")
            CommandManager.newElectronWindow();
        if (item == "save")
            CommandManager.electronSave(this.app.dumpCircuit());
        if (item == "saveas")
            CommandManager.electronSaveAs(this.app.dumpCircuit());
        if (item == "importfromtext")
            new ImportFromTextDialog(this.app);
        if (item == "importfromdropbox")
            CirSim.dialogShowing = new (window as any).ImportFromDropboxDialog(this.app);
        if (item == "exportasurl") {
            this.doExportAsUrl();
            this.app.unsavedChanges = false;
        }
        if (item == "exportasstartcircuit")
            this.doExportAsStartCircuit();
        if (item == "exportaslocalfile") {
            this.doExportAsLocalFile();
            this.app.unsavedChanges = false;
        }
        if (item == "exportastext") {
            this.doExportAsText();
            this.app.unsavedChanges = false;
        }
        if (item == "exportaskicad")
            this.doExportAsKicad();
        if (item == "exportasspice")
            this.doExportAsSpice();
        if (item == "exportasimage")
            this.app.imageExporter?.doExportAsImage();
        if (item == "copypng") {
            this.app.imageExporter?.doImageToClipboard();
            if (this.app.ui?.contextPanel != null) {
                this.app.ui.contextPanel.remove();
                this.app.ui.contextPanel = null;
            }
        }
        if (item == "exportassvg")
            this.app.imageExporter?.doExportAsSVG();
        if (item == "createsubcircuit")
            this.doCreateSubcircuit();
        if (item == "dcanalysis")
            this.doDCAnalysis();
        if (item == "print")
            this.app.imageExporter?.doPrint();
        if (item == "recover")
            this.app.undoManager?.doRecover();

        if ((menu == "elm" || menu == "scopepop") && contextPanel != null) {
            contextPanel.remove();
            this.app.ui.contextPanel = null;
        }
        if (menu == "options" && item == "shortcuts") {
            CirSim.dialogShowing = new (window as any).ShortcutsDialog(this.app);
            CirSim.dialogShowing.show();
        }
        if (item == "modelmanager") {
            CirSim.dialogShowing = new (window as any).ModelManagerDialog(this.app);
            CirSim.dialogShowing.show();
        }
        // "search" (Edit menu / toolbar) and "commandpalette" (double-tap Shift, / shortcut,
        // or the palette itself) both open the same command palette.
        if (item == "search" || item == "commandpalette") {
            CirSim.commandPalette = new CommandPalette(this.app);
            CirSim.commandPalette.show();
        }
        if (menu == "options" && item == "other")
            this.doEdit(new EditOptions(this.app, this.app.sim));
        if (item == "devtools")
            CommandManager.toggleDevTools();
        if (item == "undo")
            this.app.undoManager?.doUndo();
        if (item == "redo")
            this.app.undoManager?.doRedo();
        if (item == "runstop")
            this.app.setSimRunning(!this.app.simIsRunning());

        // if the mouse is hovering over an element, and a shortcut key is pressed, operate on that element (treat it like a context menu item selection)
        if (menu == "key" && this.app.mouse.getMouseElm() != null) {
            this.app.mouse.menuElm = this.app.mouse.getMouseElm();
            menu = "elm";
        }
        // keep menuElm for the floating scope menu too: it is how scopepop finds its scope
        if (menu != "elm" && menu != "scopepop")
            this.app.mouse.menuElm = null;

        // the menus disable these items when they don't apply, but a shortcut key gets here anyway
        if (fromKey) {
            const allowed = this.getFlipsAllowed(this.app.mouse.menuElm);
            if ((item == "mirrorX" && !allowed.mirrorX) || (item == "mirrorY" && !allowed.mirrorY) ||
                    ((item == "rotateCCW" || item == "rotateCW") && !allowed.rotate))
                return;
        }

        if (item == "cut")
            this.doCut();
        if (item == "copy")
            this.doCopy();
        if (item == "paste")
            this.doPaste(null);
        if (item == "duplicate")
            this.doDuplicate();
        if (item == "flip")
            this.app.mouse.doFlip();
        if (item == "split")
            this.app.mouse.doSplit(this.app.mouse.menuElm);
        if (item == "selectAll")
            this.app.mouse.doSelectAll();

        if (item == "centercircuit") {
            this.app.undoManager?.pushUndo();
            this.app.centerCircuit();
        }
        if (item == "rotateCCW") {
            this.app.undoManager?.pushUndo();
            this.rotateCCW();
        }
        if (item == "rotateCW") {
            this.app.undoManager?.pushUndo();
            this.rotateCW();
        }
        if (item == "mirrorX") {
            this.app.undoManager?.pushUndo();
            this.mirrorX();
        }
        if (item == "mirrorY") {
            this.app.undoManager?.pushUndo();
            this.mirrorY();
        }
        if (item == "duplicateMultiple" && this.countSelected() > 0) {
            CirSim.dialogShowing = new DuplicateMultipleDialog(this.app);
            CirSim.dialogShowing.show();
        }
        if (item == "convertWires") {
            this.app.undoManager?.pushUndo();
            WireConverter.convertWires(this.app);
            this.app.needAnalyze();
        }
        if (item == "createTest") {
            this.app.undoManager?.pushUndo();
            (window as any).TestCreator?.createTest(this.app);
        }
        if (item == "stackAll")
            (this.app.scopeManager as any).stackAll?.();
        if (item == "unstackAll")
            (this.app.scopeManager as any).unstackAll?.();
        if (item == "combineAll")
            (this.app.scopeManager as any).combineAll?.();
        if (item == "separateAll")
            (this.app.scopeManager as any).separateAll?.();
        if (item == "zoomin")
            this.app.mouse.zoomCircuit(20, true);
        if (item == "zoomout")
            this.app.mouse.zoomCircuit(-20, true);
        if (item == "zoom100")
            this.app.mouse.setCircuitScale(1, true);
        if (menu == "elm" && item == "edit")
            this.doEdit(this.app.mouse.menuElm);
        if (item == "delete") {
            if (menu != "elm")
                this.app.mouse.menuElm = null;
            this.doDelete(true);
        }
        if (item == "sliders")
            this.doSliders(this.app.mouse.menuElm);

        if (item == "viewInScope" && this.app.mouse.menuElm != null) {
            let i: number;
            for (i = 0; i != this.app.scopeManager.scopeCount; i++)
                if (this.app.scopeManager.scopes[i].getElm() == null)
                    break;
            if (i == this.app.scopeManager.scopeCount) {
                if (this.app.scopeManager.scopeCount == this.app.scopeManager.scopes.length)
                    return;
                this.app.scopeManager.scopeCount++;
                this.app.scopeManager.scopes[i] = new Scope(this.app, this.app.sim);
                this.app.scopeManager.scopes[i].position = i;
            }
            this.app.scopeManager.scopes[i].setElm(this.app.mouse.menuElm);
            if (i > 0)
                this.app.scopeManager.scopes[i].speed = this.app.scopeManager.scopes[i-1].speed;
        }

        if (item == "viewInFloatScope" && this.app.mouse.menuElm != null) {
            const newScope = new ScopeElm(
                this.app.snapGrid(this.app.mouse.menuElm.x + 50),
                this.app.snapGrid(this.app.mouse.menuElm.y + 50));
            this.app.elmList.push(newScope);
            newScope.setScopeElm(this.app.mouse.menuElm);
            // need to rebuild scopeElmArr
            this.app.needAnalyze();
        }

        if (item.startsWith("addToScope") && this.app.mouse.menuElm != null) {
            const n = parseIntStrict(item.substring(10));
            const sm = this.app.scopeManager as any;
            if (n < sm.scopeCount + (sm.countScopeElms?.() ?? 0)) {
                if (n < sm.scopeCount)
                    sm.scopes[n].addElm(this.app.mouse.menuElm);
                else
                    sm.getNthScopeElm(n - sm.scopeCount).elmScope.addElm(this.app.mouse.menuElm);
            }
            sm.scopeMenuSelected = -1;
        }

        if (menu == "scopepop") {
            this.app.undoManager?.pushUndo();
            const sm = this.app.scopeManager as any;
            let s: any;
            if (sm.menuScope != -1)
                s = sm.scopes[sm.menuScope];
            else
                // floating scope: use the element the menu was opened on.  mouseElm is cleared
                // once the mouse leaves the canvas to reach the menu
                s = (this.app.mouse.menuElm as any)?.elmScope;

            if (item == "dock") {
                const elm = this.app.mouse.menuElm as any;
                if (sm.isFull() || !elm?.elmScope)
                    return;
                const scope = elm.elmScope;
                // (doDelete() would miss the floating scope element, since it's not the mouse
                // element any more, and would delete any selected elements)
                sm.removeScopeElm(elm);
                scope.position = sm.scopeCount;
                sm.scopes[sm.scopeCount++] = scope;
                this.app.needAnalyze();      // need to rebuild scopeElmArr
            }
            if (item == "undock") {
                const elm = s.getElm();
                const newScope = new ScopeElm(
                    this.app.snapGrid(elm.x + 50),
                    this.app.snapGrid(elm.y + 50));
                this.app.elmList.push(newScope);
                newScope.setElmScope(sm.scopes[sm.menuScope]);
                // remove scope from list.  setupScopes() will fix the positions
                for (let i = sm.menuScope; i < sm.scopeCount; i++)
                    sm.scopes[i] = sm.scopes[i+1];
                sm.scopeCount--;
                this.app.needAnalyze();      // need to rebuild scopeElmArr
            }
            if (item == "remove")
                s.setElm(null);  // setupScopes() will clean this up
            if (item == "removeplot")
                s.removePlot(sm.menuPlot);
            if (item == "speed2")
                s.speedUp();
            if (item == "speed1/2")
                s.slowDown();
            if (item == "maxscale")
                s.maxScaleToggle();
            if (item == "stack")
                sm.stackScope(sm.menuScope);
            if (item == "unstack")
                sm.unstackScope(sm.menuScope);
            if (item == "combine")
                sm.combineScope(sm.menuScope);
            if (item == "selecty")
                s.selectY();
            if (item == "reset")
                s.resetGraph(true);
            if (item == "exportcsv")
                s.exportCSV();
            if (item == "exportimage")
                s.exportImage();
            if (item == "properties")
                s.showProperties();
            sm.deleteUnusedScopeElms?.();
        }

        if (menu == "circuits" && item.indexOf("setup ") == 0) {
            this.app.undoManager?.pushUndo(true);
            const sp = item.indexOf(' ', 6);
            this.app.menus.readSetupFile(item.substring(6, sp), item.substring(sp + 1));
        }
        if (menu.startsWith("extra:") && item.indexOf("setup ") == 0) {
            this.app.undoManager?.pushUndo();
            const sp = item.indexOf(' ', 6);
            this.app.menus.readSetupExtraFile(menu.substring(6), item.substring(6, sp), item.substring(sp + 1));
        }
        if (item == "newblankcircuit") {
            this.app.undoManager?.pushUndo(true);
            this.app.menus.readSetupFile("blank.txt", "Blank Circuit");
        }

        // IES: Moved from itemStateChanged()
        if (menu == "main") {
            if (contextPanel != null) {
                contextPanel.remove();
                this.app.ui.contextPanel = null;
            }
            this.app.setMouseMode(MouseManager.MODE_ADD_ELM);
            const s = item;
            if (s.length > 0) {
                this.app.ui.mouseModeStr = s;
                CirSim.preloadClass(s);
            }
            if (s == "DragAll")
                this.app.setMouseMode(MouseManager.MODE_DRAG_ALL);
            else if (s == "DragRow")
                this.app.setMouseMode(MouseManager.MODE_DRAG_ROW);
            else if (s == "DragColumn")
                this.app.setMouseMode(MouseManager.MODE_DRAG_COLUMN);
            else if (s == "DragSelected")
                this.app.setMouseMode(MouseManager.MODE_DRAG_SELECTED);
            else if (s == "DragPost")
                this.app.setMouseMode(MouseManager.MODE_DRAG_POST);
            else if (s == "SelectPosts")
                this.app.setMouseMode(MouseManager.MODE_SELECT_POSTS);
            else if (s == "Select")
                this.app.setMouseMode(MouseManager.MODE_SELECT);

            this.app.updateToolbar();

            this.app.mouse.tempMouseMode = this.app.mouse.mouseMode;
        }
        if (item == "fullscreen") {
            if (!Graphics.isFullScreen)
                Graphics.viewFullScreen();
            else
                Graphics.exitFullScreen();
            this.app.centerCircuit();
        }

        this.app.repaint();
    }

    doEdit(eable: any, pushUndo: boolean = true): void {
        this.app.mouse.clearSelection();
        // put the box behind everything (largest first), so a fill opacity set in the
        // dialog shows correctly.  Only here and when boxes are created, not on load, so
        // old circuits keep their element order (tests refer to elements by position)
        if (eable instanceof CircuitElm && eable.isBoxElm())
            CircuitElm.sortBoxes(this.app.elmList);
        if (pushUndo)
            this.app.undoManager?.pushUndo();
        if (CirSim.editDialog != null) {
            CirSim.editDialog.setVisible(false);
            CirSim.editDialog = null;
        }
        CirSim.editDialog = new EditDialog(eable, this.app);
        CirSim.editDialog.show();
    }

    doSliders(ce: any): void {
        this.app.mouse.clearSelection();
        this.app.undoManager?.pushUndo();
        CirSim.dialogShowing = new (window as any).SliderDialog(ce, this.app);
        CirSim.dialogShowing.show();
    }

    doExportAsUrl(): void {
        const dump = this.app.dumpCircuit();
        CirSim.dialogShowing = new (window as any).ExportAsUrlDialog(dump);
        CirSim.dialogShowing.show();
    }

    // Unlike Export As Link (which embeds the whole circuit in the URL),
    // this references the actual menu file by name, so the link is short and
    // the exported circuit is identifiable. Only available when the current
    // circuit was loaded unmodified from a menu -- see UIManager.allowSave.
    doExportAsStartCircuit(): void {
        if (this.app.currentCircuitFile == null)
            return;
        CirSim.dialogShowing = new (window as any).ExportAsStartCircuitDialog(
            this.app.currentCircuitFile, this.app.currentCircuitTitle);
        CirSim.dialogShowing.show();
    }

    doExportAsText(): void {
        const dump = this.app.dumpCircuit();
        CirSim.dialogShowing = new ExportAsTextDialog(this.app, dump);
        CirSim.dialogShowing.show();
    }

    doCreateSubcircuit(): void {
        const dlg = new EditSubcircuitModelDialog();
        if (!dlg.createModel())
            return;
        dlg.createDialog();
        CirSim.dialogShowing = dlg;
        CirSim.dialogShowing.show();
    }

    doExportAsLocalFile(): void {
        const dump = this.app.dumpCircuit();
        CirSim.dialogShowing = new ExportAsLocalFileDialog(dump);
        CirSim.dialogShowing.show();
    }

    async doExportAsKicad(): Promise<void> {
        // the exporter carries KiCad's symbol library, so load it only when needed
        const { exportKicadProject } = await import("./KicadExporter");
        const name = (ExportAsLocalFileDialog.lastFileName ?? "circuit").replace(/\.[^.]*$/, "");
        const res = exportKicadProject(this.app.elmList, name, this.app.sim.maxTimeStep);
        let note: string | null = null;
        if (res.warnings.length > 0) {
            const counts = new Map<string, number>();
            for (const w of res.warnings)
                counts.set(w, (counts.get(w) ?? 0) + 1);
            note = Locale.LS("These elements have no KiCad equivalent and were left out: ") +
                [...counts].map(([w, n]) => n > 1 ? w + " (" + n + ")" : w).join(", ");
        }
        // subcircuits are sheets of their own, so then it's a project folder, zipped
        let data: string | Uint8Array = res.files[0].text;
        let fileName = name + ".kicad_sch";
        if (res.files.length > 1) {
            const { makeZip } = await import("./ZipWriter");
            const pro = JSON.stringify({ meta: { filename: name + ".kicad_pro", version: 1 } }, null, 2) + "\n";
            data = makeZip([{ name: name + ".kicad_pro", text: pro }, ...res.files]
                .map(f => ({ name: name + "/" + f.name, text: f.text })));
            fileName = name + ".zip";
        }
        CirSim.dialogShowing = new ExportAsLocalFileDialog(data, fileName, "Export As KiCad Schematic", note);
        CirSim.dialogShowing.show();
    }

    // each scope's traces, in the scope area and in the circuit
    private scopeTraces(): { elm: CircuitElm | null; value: number }[] {
        const sm = this.app.scopeManager;
        const scopes = [...(sm ? sm.scopes.slice(0, sm.scopeCount) : []),
                        ...this.app.elmList.filter(ce => ce instanceof ScopeElm).map(ce => (ce as ScopeElm).elmScope)];
        return scopes.flatMap(s => s.plots.map(p => ({ elm: p.elm, value: p.value })));
    }

    async doExportAsSpice(): Promise<void> {
        const { exportSpiceNetlist } = await import("./SpiceExporter");
        const name = (ExportAsLocalFileDialog.lastFileName ?? "circuit").replace(/\.[^.]*$/, "");
        const sim = this.app.sim;
        // simulate as long as CircuitJS has so far, or 1000 steps if that's longer
        const res = exportSpiceNetlist(this.app.elmList, {
            title: name, timeStep: sim.maxTimeStep, stopTime: Math.max(sim.t, sim.maxTimeStep * 1000),
            scopes: this.scopeTraces() });
        let note: string | null = null;
        if (res.warnings.length > 0) {
            const counts = new Map<string, number>();
            for (const w of res.warnings)
                counts.set(w, (counts.get(w) ?? 0) + 1);
            note = Locale.LS("These elements have no SPICE equivalent and were left out: ") +
                [...counts].map(([w, n]) => n > 1 ? w + " (" + n + ")" : w).join(", ");
        }
        CirSim.dialogShowing = new ExportAsLocalFileDialog(res.text, name + ".cir", "Export As SPICE Netlist", note);
        CirSim.dialogShowing.show();
    }

    doDCAnalysis(): void {
        this.app.dcAnalysisFlag = true;
        this.app.resetAction();
    }

    setMenuSelection(): void {
        if (this.app.mouse.menuElm != null) {
            if (this.app.mouse.menuElm.selected)
                return;
            this.app.mouse.clearSelection();
            this.app.mouse.menuElm.setSelected(true);
        }
    }

    countSelected(): number {
        let count = 0;
        for (const ce of this.app.elmList)
            if (ce.isSelected())
                count++;
        return count;
    }

    // which mirror/rotate commands can be used on the elements they would act on?  That's
    // menuElm if it's not null and not selected, or else the selection, or else everything
    // (the same choice as setMenuSelection() and prepareFlip() make)
    getFlipsAllowed(menuElm: CircuitElm | null): { mirrorX: boolean; mirrorY: boolean; rotate: boolean } {
        let elms: CircuitElm[];
        if (menuElm != null && !menuElm.selected)
            elms = [menuElm];
        else {
            elms = this.app.elmList.filter(ce => ce.isSelected());
            if (elms.length == 0)
                elms = this.app.elmList;
        }
        return {
            mirrorX: elms.every(ce => ce.canFlipX()),
            mirrorY: elms.every(ce => ce.canFlipY()),
            // rotating is a diagonal flip and a vertical one
            rotate:  elms.every(ce => ce.canFlipXY() && ce.canFlipY()),
        };
    }

    prepareFlip(): { cx: number; cy: number; count: number } {
        this.app.undoManager?.pushUndo();
        this.setMenuSelection();
        let minx = Infinity, maxx = -Infinity;
        let miny = Infinity, maxy = -Infinity;
        const count = this.countSelected();
        for (const ce of this.app.elmList) {
            if (ce.isSelected() || count == 0) {
                const b = ce.getFlipBounds();
                minx = Math.min(minx, b.x);
                maxx = Math.max(maxx, b.x + b.width);
                miny = Math.min(miny, b.y);
                maxy = Math.max(maxy, b.y + b.height);
            }
        }
        // (nothing to flip)
        if (minx > maxx)
            return { cx: 0, cy: 0, count };
        return { cx: (minx + maxx) / 2, cy: (miny + maxy) / 2, count };
    }

    // Mirroring and rotating have to move things by whole grid squares, or terminals would end
    // up off the grid.  So when the center isn't on the grid, it may have to move.  To keep
    // elements from drifting away when that's done repeatedly, the center always stays in the
    // same grid square (counting its top and left edges as part of it).  Then mirroring twice,
    // rotating four times, or rotating once each way puts everything back where it was.

    // the top or left edge of the grid square a coordinate of the center is in
    private gridFloor(c: number): number {
        const g = this.app.gridSize;
        return Math.floor(c / g) * g;
    }

    // twice the coordinate to reflect about, given that coordinate of the center: the edge of
    // the center's grid square if it's on that, or else the middle of the square
    private reflectAbout(c: number): number {
        const edge = this.gridFloor(c);
        return edge * 2 + (c == edge ? 0 : this.app.gridSize);
    }

    // mirror horizontally (flip left-right)
    mirrorX(): void {
        const fi = this.prepareFlip();
        const center2 = this.reflectAbout(fi.cx);
        for (const ce of this.app.elmList)
            if (ce.isSelected() || fi.count == 0)
                ce.flipX(center2, fi.count);
        this.app.needAnalyze();
    }

    // mirror vertically (flip top-bottom)
    mirrorY(): void {
        const fi = this.prepareFlip();
        const center2 = this.reflectAbout(fi.cy);
        for (const ce of this.app.elmList)
            if (ce.isSelected() || fi.count == 0)
                ce.flipY(center2, fi.count);
        this.app.needAnalyze();
    }

    // Rotating is a diagonal flip and a vertical one, which cancels out the mirroring; the
    // direction depends on which is first.
    private rotate(clockwise: boolean): void {
        const fi = this.prepareFlip();
        // the diagonal flip swaps the corners of the center's grid square, and the vertical
        // one reflects the coordinate that rotating negates: y clockwise, or else x
        const left = this.gridFloor(fi.cx), top = this.gridFloor(fi.cy);
        const xmy = left - top;
        const center2 = clockwise ? this.reflectAbout(fi.cy) : this.reflectAbout(fi.cx) - xmy * 2;
        for (const ce of this.app.elmList) {
            if (ce.isSelected() || fi.count == 0) {
                if (clockwise) {
                    ce.flipY(center2, fi.count);
                    ce.flipXY(xmy, fi.count);
                } else {
                    ce.flipXY(xmy, fi.count);
                    ce.flipY(center2, fi.count);
                }
            }
        }
        this.app.needAnalyze();
    }

    rotateCCW(): void { this.rotate(false); }
    rotateCW(): void { this.rotate(true); }

    doCut(): void {
        this.setMenuSelection();
        this.clipboard = this.copyOfSelectedElms();
        this.writeClipboardToStorage();
        this.doDelete(true);
        this.enablePaste();
    }

    writeClipboardToStorage(): void {
        localStorage.setItem("circuitClipboard", this.clipboard);
    }

    readClipboardFromStorage(): void {
        this.clipboard = localStorage.getItem("circuitClipboard") ?? "";
    }

    doDelete(pushUndoFlag: boolean): void {
        if (pushUndoFlag)
            this.app.undoManager?.pushUndo();
        let hasDeleted = false;

        for (let i = this.app.elmList.length - 1; i >= 0; i--) {
            const ce = this.app.elmList[i];
            if (this.willDelete(ce)) {
                if (ce.isMouseElm())
                    this.app.mouse.setMouseElm(null);
                ce.delete();
                this.app.elmList.splice(i, 1);
                hasDeleted = true;
            }
        }
        if (hasDeleted) {
            (this.app.scopeManager as any).deleteUnusedScopeElms?.();
            this.app.needAnalyze();
            this.app.undoManager?.writeRecoveryToStorage();
        }
    }

    willDelete(ce: any): boolean {
        // include menuElm: mouseElm is cleared once the mouse leaves the canvas to reach the context menu
        return ce.isSelected() || ce.isMouseElm() || ce == this.app.mouse.menuElm;
    }

    copyOfSelectedElms(): string {
        // Build an XML document string containing the selected elements
        const doc = document.implementation.createDocument(null, "cir", null);
        const root = doc.documentElement;

        ModelRegistry.clearAllDumpedFlags();

        // the elements being displayed (a subcircuit's, if viewing one)
        const elmList = this.app.ui?.elmList ?? this.app.elmList;
        for (let i = elmList.length - 1; i >= 0; i--) {
            const ce = elmList[i];
            if (ce.isSelected() && !ce.isScopeElm?.()) {
                // only the models the copied elements use
                ce.dumpModelXml?.(doc);
                const elem = doc.createElement(ce.getXmlDumpType());
                ce.dumpXml?.(doc, elem);
                ce.dumpXmlState?.(doc, elem);
                root.appendChild(elem);
            }
        }
        return new window.XMLSerializer().serializeToString(doc);
    }

    doCopy(): void {
        const clearSel = (this.app.mouse.menuElm != null && !this.app.mouse.menuElm.selected);
        this.setMenuSelection();
        this.clipboard = this.copyOfSelectedElms();
        if (clearSel)
            this.app.mouse.clearSelection();
        this.writeClipboardToStorage();
        this.enablePaste();
    }

    enablePaste(): void {
        if (this.clipboard == null || this.clipboard.length == 0)
            this.readClipboardFromStorage();
        this.app.menus.pasteItem.setEnabled(this.clipboard != null && this.clipboard.length > 0);
    }

    doDuplicate(): void {
        this.setMenuSelection();
        const s = this.copyOfSelectedElms();
        this.doPaste(s);
    }

    // add n to the last number in a label, keeping its zero padding (foo_009 -> foo_010)
    static incrementLabel(s: string, n: number): string {
        const m = /(\d+)(\D*)$/.exec(s);
        if (!m)
            return s;
        const v = (BigInt(m[1]) + BigInt(n)).toString().padStart(m[1].length, "0");
        return s.substring(0, m.index) + v + m[2];
    }

    // make count copies of the selection, copy i offset by (i*dx, i*dy) grid squares
    async doDuplicateMultiple(count: number, dx: number, dy: number, incLabels: boolean): Promise<void> {
        if (this.countSelected() == 0)
            return;
        const s = this.copyOfSelectedElms();
        this.app.undoManager?.pushUndo();
        this.app.mouse.clearSelection();
        const pasted = resolvePastedModels(s);
        const g = this.app.gridSize;
        for (let i = 1; i <= count; i++) {
            const oldsz = this.app.elmList.length;
            await this.app.loader.readCircuit(pasted.text, CircuitLoader.RC_RETAIN | CircuitLoader.RC_NO_CENTER);
            if (i == 1)
                finishPastedModels(pasted.replaced);
            for (let j = oldsz; j < this.app.elmList.length; j++) {
                const ce = this.app.elmList[j];
                if (incLabels && ce.isLabeledNodeElm())
                    ce.text = CommandManager.incrementLabel(ce.text, i);
                ce.move(i * dx * g, i * dy * g);
                ce.setSelected(true);
            }
        }
        if (this.app.elmList.some((ce: CircuitElm) => ce.isBoxElm()))
            CircuitElm.sortBoxes(this.app.elmList);
        this.app.mouse.enableDisableMenuItems();
        this.app.needAnalyze();
        this.app.undoManager?.writeRecoveryToStorage();
    }

    async doPaste(dump: string | null): Promise<void> {
        this.app.undoManager?.pushUndo();
        this.app.mouse.clearSelection();
        let oldbb: Rectangle | null = null;

        // get old bounding box
        for (const ce of this.app.elmList) {
            const bb = ce.getBoundingBox();
            if (oldbb != null)
                oldbb = oldbb.union(bb);
            else
                oldbb = bb;
        }

        // add new items
        const oldsz = this.app.elmList.length;
        let flags = CircuitLoader.RC_RETAIN;

        // don't recenter circuit if we're going to paste in place because that will change the transform
        // in fact, don't ever recenter circuit, unless old circuit was empty
        if (oldsz > 0)
            flags |= CircuitLoader.RC_NO_CENTER;

        if (dump == null) {
            this.readClipboardFromStorage();
            dump = this.clipboard;
        }
        // pasted models with the names of existing ones: ask whether to replace them
        const pasted = resolvePastedModels(dump!);
        await this.app.loader.readCircuit(pasted.text, flags);
        finishPastedModels(pasted.replaced);

        // select new items and get their bounding box
        let newbb: Rectangle | null = null;
        for (let i = oldsz; i != this.app.elmList.length; i++) {
            const ce = this.app.elmList[i];
            ce.setSelected(true);
            const bb = ce.getBoundingBox();
            if (newbb != null)
                newbb = newbb.union(bb);
            else
                newbb = bb;
        }

        if (oldbb != null && newbb != null) {
            // find a place on the edge for new items
            let dx = 0, dy = 0;
            const spacew = this.app.circuitArea.width - oldbb.width - newbb.width;
            const spaceh = this.app.circuitArea.height - oldbb.height - newbb.height;

            if (!oldbb.intersects(newbb)) {
                // old coordinates may be really far away so move them to same origin as current circuit
                dx = this.app.snapGrid(oldbb.x - newbb.x);
                dy = this.app.snapGrid(oldbb.y - newbb.y);
            }

            if (spacew > spaceh)
                dx = this.app.snapGrid(oldbb.x + oldbb.width  - newbb.x + this.app.gridSize);
            else
                dy = this.app.snapGrid(oldbb.y + oldbb.height - newbb.y + this.app.gridSize);

            // move new items near the mouse if possible
            if (this.app.mouse.mouseCursorX > 0 && this.app.circuitArea.contains(this.app.mouse.mouseCursorX, this.app.mouse.mouseCursorY)) {
                const gx = this.app.mouse.inverseTransformX(this.app.mouse.mouseCursorX);
                const gy = this.app.mouse.inverseTransformY(this.app.mouse.mouseCursorY);
                const mdx = this.app.snapGrid(gx - (newbb.x + newbb.width / 2));
                const mdy = this.app.snapGrid(gy - (newbb.y + newbb.height / 2));
                let i: number;
                for (i = oldsz; i != this.app.elmList.length; i++) {
                    if (!this.app.elmList[i].allowMove(mdx, mdy))
                        break;
                }
                if (i == this.app.elmList.length) {
                    dx = mdx;
                    dy = mdy;
                }
            }

            // move the new items
            for (let i = oldsz; i != this.app.elmList.length; i++)
                this.app.elmList[i].move(dx, dy);
        }
        if (this.app.elmList.slice(oldsz).some(ce => ce.isBoxElm()))
            CircuitElm.sortBoxes(this.app.elmList);	// pasted boxes go behind
        this.app.needAnalyze();
        this.app.undoManager?.writeRecoveryToStorage();
    }

    static electronSaveAsCallback(s: string): void {
        s = s.substring(s.lastIndexOf('/') + 1);
        s = s.substring(s.lastIndexOf('\\') + 1);
        const app = CirSim.theApp;
        app.setCircuitTitle(s);
        app.allowSave(true);
        app.savedFlag = true;
        app.repaint();
    }

    static electronSaveCallback(): void {
        const app = CirSim.theApp;
        app.savedFlag = true;
        app.repaint();
    }

    static newElectronWindow(): void {
        (window as any).newWindow?.();
    }

    static electronSaveAs(dump: string): void {
        (window as any).showSaveDialog?.().then((file: any) => {
            if (file.canceled) return;
            (window as any).saveFile(file, dump);
            CommandManager.electronSaveAsCallback(file.filePath.toString());
        });
    }

    static electronSave(dump: string): void {
        (window as any).saveFile?.(null, dump);
        CommandManager.electronSaveCallback();
    }

    static electronOpenFileCallback(text: string, name: string): void {
        const app = CirSim.theApp;
        LoadFile.doLoadCallback(app, text, name);
        app.allowSave(true);
    }

    static electronOpenFile(): void {
        (window as any).openFile?.((text: string, name: string) => {
            CommandManager.electronOpenFileCallback(text, name);
        });
    }

    static toggleDevTools(): void {
        (window as any).toggleDevTools?.();
    }
}
