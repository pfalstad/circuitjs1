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

// from EditDialog.java
import { EditInfo } from "./EditInfo";
import type { Rectangle } from "./Rectangle";

export interface Editable {
    getEditInfo(n: number): EditInfo | null;
    setEditValue(n: number, ei: EditInfo): void;
    getEditTitle?(): string;
    // what was clicked to edit this (in canvas coordinates), to put the dialog just above it
    // instead of in the middle of the window
    getEditAnchor?(): Rectangle | null;
}
