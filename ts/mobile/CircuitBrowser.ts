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

import type { CirSim } from "../CirSim";
import { Locale } from "../Locale";
import { moduleBaseURL } from "../ModuleBase";

export interface CircuitNode {
    title: string;
    file?: string;            // set for circuits, unset for folders
    children?: CircuitNode[];
}

interface RecentItem { file: string; title: string; }

const RECENT_KEY = "mobileRecentCircuits";
const RECENT_MAX = 8;

// parse setuplist.txt: "+Folder" opens a folder, "-" closes it, "file.txt Title" is a
// circuit (">" in front marks the default one), "#" starts a comment
export function parseSetupList(text: string): CircuitNode[] {
    const root: CircuitNode = { title: "", children: [] };
    const stack: CircuitNode[] = [root];
    for (const line of text.split(/\r?\n/)) {
        if (!line || line[0] === "#")
            continue;
        const top = stack[stack.length - 1];
        if (line[0] === "+") {
            const folder: CircuitNode = { title: line.substring(1).trim(), children: [] };
            top.children!.push(folder);
            stack.push(folder);
        } else if (line[0] === "-") {
            if (stack.length > 1)
                stack.pop();
        } else {
            const sp = line.indexOf(" ");
            if (sp <= 0)
                continue;
            const first = line[0] === ">";
            top.children!.push({ file: line.substring(first ? 1 : 0, sp), title: line.substring(sp + 1).trim() });
        }
    }
    return root.children!;
}

function loadRecent(): RecentItem[] {
    try {
        const s = localStorage.getItem(RECENT_KEY);
        const a = s ? JSON.parse(s) : [];
        return Array.isArray(a) ? a.filter(r => r && typeof r.file === "string" && typeof r.title === "string") : [];
    } catch (e) {
        return [];
    }
}

function saveRecent(list: RecentItem[]): void {
    try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
    } catch (e) { /* private mode, quota... */ }
}

// The list of example circuits, as folders that open and close, with a search field
// that filters the whole tree by title.
export class CircuitBrowser {
    private app: CirSim;
    private tree: CircuitNode[] | null = null;
    private loading: Promise<void> | null = null;
    private openFolders = new Set<string>();
    onLoaded: (() => void) | null = null;

    constructor(app: CirSim) {
        this.app = app;
    }

    private fetchTree(): Promise<void> {
        if (this.loading == null) {
            this.loading = fetch(moduleBaseURL + "setuplist.txt")
                .then(r => r.ok ? r.text() : Promise.reject(r.status))
                .then(text => { this.tree = parseSetupList(text); })
                .catch(() => { this.loading = null; throw new Error("setuplist"); });
        }
        return this.loading;
    }

    // build the sheet body
    build(): HTMLElement {
        const body = document.createElement("div");
        body.className = "mBrowser";

        const search = document.createElement("input");
        search.type = "search";
        search.className = "mSearch";
        search.placeholder = Locale.LS("Search circuits...");
        search.setAttribute("aria-label", Locale.LS("Search circuits..."));
        search.autocomplete = "off";
        search.spellcheck = false;
        body.appendChild(search);

        const list = document.createElement("div");
        list.className = "mList";
        body.appendChild(list);

        const render = () => this.render(list, search.value.trim().toLowerCase());
        search.addEventListener("input", render);

        if (this.tree == null) {
            list.textContent = Locale.LS("Loading...");
            this.fetchTree().then(render, () => { list.textContent = Locale.LS("Can't load the circuit list"); });
        } else
            render();
        return body;
    }

    private render(list: HTMLElement, query: string): void {
        list.replaceChildren();
        if (this.tree == null)
            return;
        if (query.length > 0) {
            const hits: { node: CircuitNode, path: string }[] = [];
            const walk = (nodes: CircuitNode[], path: string) => {
                for (const n of nodes) {
                    if (n.children)
                        walk(n.children, path ? path + " › " + Locale.LS(n.title) : Locale.LS(n.title));
                    else {
                        const title = Locale.LS(n.title);
                        if (title.toLowerCase().includes(query) || n.title.toLowerCase().includes(query) ||
                            n.file!.toLowerCase().includes(query))
                            hits.push({ node: n, path });
                    }
                }
            };
            walk(this.tree, "");
            if (hits.length === 0) {
                const e = document.createElement("div");
                e.className = "mEmpty";
                e.textContent = Locale.LS("No matches");
                list.appendChild(e);
            }
            for (const h of hits.slice(0, 200))
                list.appendChild(this.circuitRow(h.node, h.path));
            return;
        }

        // the top: blank circuit, the recovered circuit, recently opened ones
        const special = document.createElement("div");
        special.className = "mSpecial";
        special.appendChild(this.actionRow("＋ " + Locale.LS("Blank Circuit"), () => this.load("blank.txt", "Blank Circuit")));
        if (this.app.recovery != null)
            special.appendChild(this.actionRow("↺ " + Locale.LS("Recover Auto-Save"), () => this.recover()));
        list.appendChild(special);

        const recent = loadRecent();
        if (recent.length > 0) {
            const head = document.createElement("div");
            head.className = "mListHeading";
            head.textContent = Locale.LS("Recent");
            list.appendChild(head);
            for (const r of recent)
                list.appendChild(this.circuitRow({ file: r.file, title: r.title }, ""));
            const head2 = document.createElement("div");
            head2.className = "mListHeading";
            head2.textContent = Locale.LS("Circuits");
            list.appendChild(head2);
        }
        this.renderFolder(list, this.tree, "", 0);
    }

    private renderFolder(parent: HTMLElement, nodes: CircuitNode[], path: string, depth: number): void {
        for (const n of nodes) {
            if (!n.children) {
                parent.appendChild(this.circuitRow(n, null));
                continue;
            }
            const key = path + "/" + n.title;
            const folder = document.createElement("div");
            folder.className = "mFolder";
            const head = document.createElement("button");
            head.className = "mFolderHead";
            head.style.paddingLeft = (12 + depth * 14) + "px";
            const open = this.openFolders.has(key);
            head.setAttribute("aria-expanded", String(open));
            head.textContent = (open ? "▾ " : "▸ ") + Locale.LS(n.title);
            const inner = document.createElement("div");
            inner.className = "mFolderBody";
            folder.appendChild(head);
            folder.appendChild(inner);
            const fill = () => {
                inner.replaceChildren();
                if (this.openFolders.has(key))
                    this.renderFolder(inner, n.children!, key, depth + 1);
            };
            head.addEventListener("click", () => {
                if (this.openFolders.has(key))
                    this.openFolders.delete(key);
                else
                    this.openFolders.add(key);
                const o = this.openFolders.has(key);
                head.setAttribute("aria-expanded", String(o));
                head.textContent = (o ? "▾ " : "▸ ") + Locale.LS(n.title);
                fill();
            });
            fill();
            parent.appendChild(folder);
        }
    }

    private actionRow(label: string, action: () => void): HTMLElement {
        const b = document.createElement("button");
        b.className = "mRow mRowAction";
        b.textContent = label;
        b.addEventListener("click", action);
        return b;
    }

    private circuitRow(n: CircuitNode, path: string | null): HTMLElement {
        const b = document.createElement("button");
        b.className = "mRow";
        const title = document.createElement("span");
        title.className = "mRowTitle";
        title.textContent = Locale.LS(n.title);
        b.appendChild(title);
        if (path) {
            const p = document.createElement("span");
            p.className = "mRowHint";
            p.textContent = path;
            b.appendChild(p);
        }
        b.addEventListener("click", () => this.load(n.file!, n.title));
        return b;
    }

    load(file: string, title: string): void {
        this.app.undoManager?.pushUndo(true);
        this.app.menus.readSetupFile(file, Locale.LS(title));
        if (file !== "blank.txt") {
            const recent = loadRecent().filter(r => r.file !== file);
            recent.unshift({ file, title });
            saveRecent(recent);
        }
        this.onLoaded?.();
    }

    private recover(): void {
        this.app.undoManager?.doRecover();
        this.onLoaded?.();
    }
}
