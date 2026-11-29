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
import { Locale } from "./Locale";

// Tools > Duplicate Multiple...: make several copies of the selection, each offset from the
// previous one by a number of grid squares, optionally incrementing the labeled nodes' numbers.
export class DuplicateMultipleDialog extends Dialog {
    app: CirSim;
    countField: HTMLInputElement;
    xField: HTMLInputElement;
    yField: HTMLInputElement;
    incCheck: HTMLInputElement;
    errorLabel: HTMLDivElement;

    constructor(app: CirSim) {
        super();
        this.app = app;

        const title = document.createElement("h3");
        title.textContent = Locale.LS("Duplicate Multiple");
        this.dialogEl.appendChild(title);

        const grid = document.createElement("div");
        grid.style.cssText = "display:grid;grid-template-columns:auto 6em;gap:6px 10px;align-items:center;";
        this.dialogEl.appendChild(grid);
        const addField = (label: string, value: string): HTMLInputElement => {
            const l = document.createElement("label");
            l.textContent = Locale.LS(label);
            const inp = document.createElement("input");
            inp.type = "text";
            inp.value = value;
            grid.appendChild(l);
            grid.appendChild(inp);
            return inp;
        };
        this.countField = addField("Number of Copies", "1");
        this.xField = addField("X Offset", "0");
        this.yField = addField("Y Offset", "1");

        const cbLabel = document.createElement("label");
        cbLabel.style.cssText = "display:block;margin-top:8px;";
        this.incCheck = document.createElement("input");
        this.incCheck.type = "checkbox";
        this.incCheck.checked = true;
        cbLabel.appendChild(this.incCheck);
        cbLabel.appendChild(document.createTextNode(" " + Locale.LS("Increment labels")));
        this.dialogEl.appendChild(cbLabel);

        this.errorLabel = document.createElement("div");
        this.errorLabel.style.cssText = "color:red;display:none;margin-top:6px;";
        this.dialogEl.appendChild(this.errorLabel);

        const btnRow = document.createElement("div");
        btnRow.style.cssText = "display:flex;justify-content:flex-end;margin-top:10px;gap:6px;";
        this.dialogEl.appendChild(btnRow);
        const okBtn = document.createElement("button");
        okBtn.textContent = Locale.LS("OK");
        okBtn.onclick = () => { if (this.apply()) this.closeDialog(); };
        btnRow.appendChild(okBtn);
        const cancelBtn = document.createElement("button");
        cancelBtn.textContent = Locale.LS("Cancel");
        cancelBtn.onclick = () => this.closeDialog();
        btnRow.appendChild(cancelBtn);
    }

    show(): void {
        super.show();
        this.countField.focus();
        this.countField.select();
    }

    private error(msg: string): boolean {
        this.errorLabel.textContent = Locale.LS(msg);
        this.errorLabel.style.display = "block";
        return false;
    }

    apply(): boolean {
        const isInt = (s: string) => /^\s*[-+]?\d+\s*$/.test(s);
        if (!isInt(this.countField.value) || parseInt(this.countField.value) < 1)
            return this.error("Number of copies must be a positive integer.");
        if (!isInt(this.xField.value) || !isInt(this.yField.value))
            return this.error("Offsets must be integers.");
        const count = parseInt(this.countField.value);
        const dx = parseInt(this.xField.value);
        const dy = parseInt(this.yField.value);
        if (count > 1000)
            return this.error("Too many copies.");
        this.app.commands.doDuplicateMultiple(count, dx, dy, this.incCheck.checked);
        return true;
    }
}

(window as any).DuplicateMultipleDialog = DuplicateMultipleDialog;
