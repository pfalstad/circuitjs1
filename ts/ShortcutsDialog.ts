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

import { Dialog } from "./Dialog";
import { CirSim } from "./CirSim";
import { KeyNames } from "./KeyNames";
import { Locale } from "./Locale";

export class ShortcutsDialog extends Dialog {
    sim: CirSim;
    ui: any;
    textBoxes: HTMLInputElement[] = [];
    shortcuts: string[] = [];
    // target each row applies to: a mainMenuItems index, or a command ("cmd:<menu>:<item>")
    rowTargets: (number | string)[] = [];
    okButton!: HTMLButtonElement;

    constructor(sim: CirSim) {
        super();
        this.sim = sim;
        this.ui = sim.ui;

        this.dialogEl.style.minWidth = "400px";

        const title = document.createElement("div");
        title.textContent = Locale.LS("Edit Shortcuts");
        title.style.fontWeight = "bold";
        title.style.marginBottom = "6px";
        this.dialogEl.appendChild(title);

        const sp = document.createElement("div");
        sp.style.height = "400px";
        sp.style.overflowY = "auto";
        this.dialogEl.appendChild(sp);

        // build the list of things we can assign a shortcut to: every menu item that
        // accepts a shortcut, plus the commands in SHORTCUT_COMMANDS
        const rows: { name: string; shortcut: string; target: number | string }[] = [];
        let i: number;
        for (i = 0; i !== this.ui.mainMenuItems.length; i++) {
            const item = this.ui.mainMenuItems[i];
            if (item.getShortcut().length > 1)
                break;
            // some elements are in more than one submenu; list them once
            if (this.ui.mainMenuItemNames.indexOf(this.ui.mainMenuItemNames[i]) !== i)
                continue;
            rows.push({ name: item.getLabel(), shortcut: item.getShortcut(), target: i });
        }
        for (const cmd of CirSim.SHORTCUT_COMMANDS) {
            let shortcut = cmd.action === CirSim.COMMAND_PALETTE_SHORTCUT_ACTION ? "/" : "";
            for (const [key, value] of this.sim.shortcuts)
                if (value === cmd.action)
                    shortcut = String.fromCharCode(key);
            rows.push({ name: Locale.LS(cmd.label), shortcut, target: cmd.action });
        }
        rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        this.rowTargets = rows.map(r => r.target);

        const table = document.createElement("table");
        sp.appendChild(table);
        for (i = 0; i !== rows.length; i++) {
            const row = i;
            const tr = document.createElement("tr");
            table.appendChild(tr);

            const nameTd = document.createElement("td");
            nameTd.textContent = rows[i].name;
            tr.appendChild(nameTd);

            const text = document.createElement("input");
            text.type = "text";
            text.readOnly = true;
            text.value = KeyNames.displayText(rows[i].shortcut) ?? "";
            this.shortcuts.push(rows[i].shortcut);
            text.addEventListener("keydown", (ev: KeyboardEvent) => {
                const keyCode = ev.keyCode;
                const placeholder = KeyNames.keyCodeToPlaceholder(keyCode, ev.shiftKey,
                    ev.ctrlKey, ev.altKey, ev.metaKey);
                if (placeholder >= 0) {
                    ev.preventDefault();
                    this.setRowShortcut(row, text, String.fromCharCode(placeholder));
                } else if (keyCode === 8 /* backspace */ || keyCode === 46 /* delete */) {
                    ev.preventDefault();
                    this.setRowShortcut(row, text, "");
                }
            });
            text.addEventListener("keypress", (ev: KeyboardEvent) => {
                ev.preventDefault();
                const cc = ev.charCode ?? ev.which;
                if (cc >= 32 && cc < 127)
                    this.setRowShortcut(row, text, String.fromCharCode(cc));
            });
            const textTd = document.createElement("td");
            textTd.appendChild(text);
            tr.appendChild(textTd);
            this.textBoxes.push(text);

            const clearButton = document.createElement("button");
            clearButton.textContent = Locale.LS("Clear");
            clearButton.addEventListener("click", () => this.setRowShortcut(row, text, ""));
            const clearTd = document.createElement("td");
            clearTd.appendChild(clearButton);
            tr.appendChild(clearTd);
        }

        const hp = document.createElement("div");
        hp.style.display = "flex";
        hp.style.justifyContent = "space-between";
        hp.style.marginTop = "8px";
        this.dialogEl.appendChild(hp);

        this.okButton = document.createElement("button");
        this.okButton.textContent = Locale.LS("OK");
        this.okButton.addEventListener("click", () => this.enterPressed());
        hp.appendChild(this.okButton);

        const cancelButton = document.createElement("button");
        cancelButton.textContent = Locale.LS("Cancel");
        cancelButton.addEventListener("click", () => this.closeDialog());
        hp.appendChild(cancelButton);
    }

    setRowShortcut(row: number, text: HTMLInputElement, shortcut: string): void {
        this.shortcuts[row] = shortcut;
        text.value = KeyNames.displayText(shortcut) ?? "";
        this.checkForDuplicates();
    }

    enterPressed(): void {
        if (this.checkForDuplicates())
            return;
        // clear existing shortcuts
        this.sim.shortcuts.clear();
        // load new ones
        for (let i = 0; i !== this.shortcuts.length; i++) {
            const str = this.shortcuts[i];
            const target = this.rowTargets[i];
            if (typeof target === "number") {
                const menuItemIndex = target;
                const item = this.ui.mainMenuItems[menuItemIndex];
                item.setShortcut(str);
                // the element menu is built twice (right-click menu and Draw menu), and some
                // elements are in two submenus, so update the other copies of this item too
                const name = this.ui.mainMenuItemNames[menuItemIndex];
                for (let j = 0; j !== this.ui.mainMenuItems.length; j++)
                    if (j !== menuItemIndex && this.ui.mainMenuItemNames[j] === name)
                        this.ui.mainMenuItems[j].setShortcut(str);
                if (str.length > 0)
                    this.sim.shortcuts.set(str.charCodeAt(0), this.ui.mainMenuItemNames[menuItemIndex]);
            } else if (str.length > 0)
                this.sim.shortcuts.set(str.charCodeAt(0), target);
        }
        // save to local storage
        this.sim.saveShortcuts();
        this.closeDialog();
    }

    checkForDuplicates(): boolean {
        const boxForShortcut = new Map<string, HTMLInputElement>();
        let result = false;
        for (let i = 0; i !== this.textBoxes.length; i++) {
            const box = this.textBoxes[i];
            const str = this.shortcuts[i];
            if (str.length === 0) {
                box.classList.remove("errorText");
                continue;
            }
            const c = str.charAt(0);

            // check for duplicates and mark them
            const other = boxForShortcut.get(c);
            if (other != null) {
                box.classList.add("errorText");
                other.classList.add("errorText");
                result = true;
            } else
                box.classList.remove("errorText");

            boxForShortcut.set(c, box);
        }
        this.okButton.disabled = result;
        return result;
    }
}

// Register on window so CommandManager can access without a circular import
(window as any).ShortcutsDialog = ShortcutsDialog;
