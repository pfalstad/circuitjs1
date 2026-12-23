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

// Entry point of mobile.html: the app with MobileUIManager (the touch UI in mobile/).
// startup.ts has what it shares with circuitjs.html.  There's no service worker here:
// dist.sh generates it for circuitjs.html's deployment layout.
import { startApp } from "./startup";
import { UIManager } from "./UIManager";
import { MobileUIManager } from "./mobile/MobileUIManager";

// Phones have device pixel ratios up to 3; drawing the canvas at 3x costs a lot of
// frame time for little visible gain, so cap it at 2. (UIManager calls this static
// method by class name, so it's replaced on the class, in this page only.)
{
    const full = new URLSearchParams(window.location.search).has("fullDpr");
    if (!full)
        UIManager.devicePixelRatio = () => Math.min(window.devicePixelRatio || 1, 2);
}

await startApp(MobileUIManager as typeof UIManager);

// CirSim.init() adds a plain "width=device-width" viewport tag; the one in mobile.html
// (no pinch-zooming the page, content under the notch) must stay in charge
document.querySelectorAll('meta[name="viewport"]').forEach(m => {
    if (m.id !== "mViewport")
        m.remove();
});
