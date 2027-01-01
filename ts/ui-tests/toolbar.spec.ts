// The toolbar's element buttons, and the popups with their variants.

import { test, expect } from "./fixtures";

test.beforeEach(async ({ sim, page }) => {
    // the toolbar is off for a circuit given in the URL
    await page.locator(`xpath=//td[contains(@class,"gwt-MenuItem")][normalize-space(text())="Options"]`).click();
    await page.locator(".menuDropdown:visible").last().locator("li.menuItem", { hasText: /^\W*Toolbar$/ }).click();
    await expect(page.locator(".toolbar")).toBeVisible();
});

const mode = (page: any) => page.evaluate(() => (window as any).__app.ui.mouseModeStr);

test("every variant in the popups picks its element", async ({ sim, page }) => {
    // the class of each variant, by the popup it's in
    const sets: string[][] = await page.evaluate(() => {
        const tb = (window as any).__app.ui.toolbar;
        return tb.paletteContainers.map((c: HTMLElement) =>
            [...tb.variants].filter(([, v]: any) => c.contains(v.element)).map(([key]: any) => key.split(":")[0]));
    });
    expect(sets.flat().length).toBeGreaterThan(40);
    for (let i = 0; i < sets.length; i++) {
        for (let j = 0; j < sets[i].length; j++) {
            const button = await page.evaluateHandle(i => (window as any).__app.ui.toolbar.paletteButtons[i], i);
            await button.asElement()!.hover();
            const popup = page.locator(".palette-container").nth(i);
            await expect(popup).toBeVisible();
            await popup.locator(".paletteVariant").nth(j).click();
            expect(await mode(page)).toBe(sets[i][j]);
            await page.waitForFunction(c => (window as any).__app.constructor.isClassLoaded(c), sets[i][j]);
            expect(await page.evaluate(c => (window as any).__app.getLabelTextForClass(c), sets[i][j])).toBeTruthy();
            await expect(page.locator(".toolbarButton.active")).toHaveCount(1);
        }
    }
});

test("the wire button draws routed wires, or plain ones", async ({ sim, page }) => {
    const button = page.locator(".toolbarButton").nth(10);
    await button.click();
    await sim.drag(160, 160, 256, 256);
    expect((await sim.elements()).map(e => e.type)).toEqual(["RoutedWireElm"]);

    // a mode picked with a shortcut shows on the button too
    await page.keyboard.press("w");
    await expect(button).toHaveClass(/active/);
    await sim.drag(320, 160, 416, 256);
    expect((await sim.elements()).map(e => e.type)).toEqual(["RoutedWireElm", "WireElm"]);
});

test("a button works again after leaving its mode with Escape", async ({ sim, page }) => {
    const button = page.locator(".toolbarButton").nth(11);
    await button.click();
    expect(await mode(page)).toBe("ResistorElm");
    await page.keyboard.press("Escape");
    expect(await mode(page)).toBe("Select");
    await button.click();
    expect(await mode(page)).toBe("ResistorElm");
    await button.click();
    expect(await mode(page)).toBe("Select");
});

test("European resistors change the resistor button's icons", async ({ sim, page }) => {
    const icons = () => page.evaluate(() => {
        const tb = (window as any).__app.ui.toolbar;
        return [tb.paletteButtons[1].innerHTML, tb.variants.get("PotElm").element.innerHTML];
    });
    const set = (euro: boolean) => page.evaluate(e => (window as any).__app.ui.toolbar.setEuroResistors(e), euro);
    await set(false);
    const us = await icons();
    await set(true);
    const euro = await icons();
    expect(euro[0]).not.toBe(us[0]);
    expect(euro[1]).not.toBe(us[1]);
});

test("dragging a routed wire off the toolbar", async ({ sim, page }) => {
    const b = (await page.locator(".toolbarButton").nth(10).boundingBox())!;
    const p = await sim.toPage(240, 240);
    await page.mouse.move(b.x + 10, b.y + 10);
    await page.mouse.down();
    await page.mouse.move(p.x, p.y, { steps: 8 });
    await page.mouse.up();
    const elms = await sim.elements();
    expect(elms.map(e => e.type)).toEqual(["RoutedWireElm"]);
    const route = await page.evaluate(() => (window as any).__app.elmList[0].routePoints.map((q: any) => [q.x, q.y]));
    expect(route[0]).toEqual([elms[0].x, elms[0].y]);
    expect(route[route.length - 1]).toEqual([elms[0].x2, elms[0].y2]);
});

test("the ground button places each kind of ground", async ({ sim, page }) => {
    const button = page.locator(".toolbarButton").nth(12);
    const popup = page.locator(".palette-container").nth(2);
    for (let i = 0; i < 4; i++) {
        await button.hover();
        await popup.locator(".paletteVariant").nth(i).click();
        await sim.drag(160 + i * 64, 160, 160 + i * 64, 192);
        expect(await sim.prop(i, "symbolType")).toBe(i);
    }
    expect((await sim.elements()).map(e => e.type)).toEqual(Array(4).fill("GroundElm"));

    // choosing the symbol in a ground's properties shows on the button
    await expect(button).toHaveAttribute("title", /Common/);
    await page.evaluate(() => {
        const g = (window as any).__app.elmList[0];
        const ei = g.getEditInfo(0);
        ei.choice.select(2);
        g.setEditValue(0, ei);
    });
    await page.keyboard.press("g");
    await expect(button).toHaveAttribute("title", /Signal/);
    await expect(button).toHaveClass(/active/);
});

// drop an element from the toolbar at (240, 240), and return its posts' offsets from there
async function dropPosts(sim: any, page: any, cls: string, shift = false): Promise<number[][]> {
    const p = await sim.toPage(240, 240);
    await page.evaluate((c: string) => (window as any).__app.constructor.preloadClass(c), cls);
    await page.waitForFunction((c: string) => (window as any).__app.constructor.isClassLoaded(c), cls);
    return page.evaluate(([cls, x, y, shift]: any) => {
        const app = (window as any).__app, mouse = app.mouse;
        mouse.beginToolbarDrag(cls, 0, 0);
        mouse.toolbarDragMove(x, y, shift);
        mouse.toolbarDragEnd(x, y);
        const e = app.elmList[app.elmList.length - 1];
        const ax = mouse.toolbarDragAnchorX, ay = mouse.toolbarDragAnchorY;
        return [...Array(e.getPostCount()).keys()].map(i => [e.getPost(i).x - ax, e.getPost(i).y - ay]);
    }, [cls, p.x, p.y, shift]);
}

test("elements dragged off the toolbar are oriented like their icons", async ({ sim, page }) => {
    // the wiper is on the bottom
    expect(await dropPosts(sim, page, "PotElm")).toEqual([[0, 0], [64, 0], [32, 32]]);
    expect(await dropPosts(sim, page, "PotElm", true)).toEqual([[0, 0], [0, 64], [32, 32]]);
    // points up
    expect(await dropPosts(sim, page, "CurrentElm")).toEqual([[0, 64], [0, 0]]);
    // the label is on the left
    expect(await dropPosts(sim, page, "LogicInputElm")).toEqual([[64, 0]]);
    // the control input is on the bottom
    expect((await dropPosts(sim, page, "AnalogSwitch2Elm"))[3]).toEqual([32, 16]);
    // a kind of current source, but horizontal
    expect(await dropPosts(sim, page, "OhmMeterElm")).toEqual([[0, 0], [64, 0]]);
});

test("a box and a line dragged off the toolbar can be selected", async ({ sim, page }) => {
    // shift-click selects an element, if the mouse is close enough to it
    const shiftClick = async (x: number, y: number) => {
        await sim.move(x, y);
        await page.keyboard.down("Shift");
        await sim.click(x, y);
        await page.keyboard.up("Shift");
        return (await sim.elements()).map(e => [e.type, e.selected]);
    };
    await dropPosts(sim, page, "BoxElm");
    expect((await sim.elements()).map(e => [e.x2 - e.x, e.y2 - e.y])).toEqual([[96, 64]]);
    await page.waitForTimeout(200);     // the bounding box is set when it's drawn
    expect(await shiftClick(288, 242)).toEqual([["BoxElm", true]]);
    await page.keyboard.press("Delete");
    expect(await sim.elements()).toEqual([]);

    // the line is horizontal; point near it, not exactly at it
    await dropPosts(sim, page, "LineElm");
    await page.waitForTimeout(200);
    expect(await shiftClick(272, 242)).toEqual([["LineElm", true]]);
    expect(await shiftClick(272, 238)).toEqual([["LineElm", false]]);
});

test("the toolbar says when shift rotates the element being dragged", async ({ sim, page }) => {
    const label = page.locator(".toolbarModeLabel");
    const drag = async (cls: string) => {
        const button = await page.evaluateHandle(c => (window as any).__app.ui.toolbar.highlightableButtons.get(c), cls);
        const b = (await button.asElement()!.boundingBox())!;
        const p = await sim.toPage(320, 320);
        await page.evaluate(c => (window as any).__app.constructor.preloadClass(c), cls);
        await page.waitForFunction(c => (window as any).__app.constructor.isClassLoaded(c), cls);
        await page.mouse.move(b.x + 10, b.y + 10);
        await page.mouse.down();
        await page.mouse.move(p.x, p.y, { steps: 8 });
    };
    await drag("ResistorElm");
    await expect(label).toHaveText("Drag Mouse (Shift = Rotate)");
    await page.keyboard.press("Escape");
    await expect(label).toHaveText(/^Mode: /);
    await page.mouse.up();
    expect(await sim.elements()).toEqual([]);

    // these don't rotate
    for (const cls of ["GroundElm", "DFlipFlopElm"]) {
        await drag(cls);
        await expect(label).toHaveText("Drag Mouse");
        await page.mouse.up();
        await expect(label).toHaveText(/^Mode: /);
    }
});

test("a transformer can be rotated while dragging it off the toolbar", async ({ sim, page }) => {
    expect(await dropPosts(sim, page, "TransformerElm")).toEqual([[0, 0], [64, 0], [0, 32], [64, 32]]);
    expect(await dropPosts(sim, page, "TransformerElm", true)).toEqual([[0, 0], [0, 64], [32, 0], [32, 64]]);
});

test("double Shift doesn't open the command palette while dragging", async ({ sim, page }) => {
    const paletteOpen = () => page.evaluate(() => !!(window as any).__app.constructor.commandPalette?.isShowing());
    const doubleShift = async () => {
        await page.keyboard.press("Shift");
        await page.keyboard.press("Shift");
    };
    // off the toolbar
    const b = (await page.locator(".toolbarButton").nth(11).boundingBox())!;
    const p = await sim.toPage(320, 320);
    await page.mouse.move(b.x + 10, b.y + 10);
    await page.mouse.down();
    await page.mouse.move(p.x, p.y, { steps: 8 });
    await doubleShift();
    expect(await paletteOpen()).toBe(false);
    await page.mouse.up();
    expect((await sim.elements()).map(e => e.type)).toEqual(["ResistorElm"]);
    await page.keyboard.press("Escape");        // its properties

    // on the canvas
    await sim.move(160, 160);
    await page.mouse.down();
    await sim.move(224, 224);
    await doubleShift();
    expect(await paletteOpen()).toBe(false);
    await page.mouse.up();

    // it still works otherwise
    await doubleShift();
    expect(await paletteOpen()).toBe(true);
});

test("the mode label can't be selected", async ({ sim, page }) => {
    const label = page.locator(".toolbarModeLabel");
    await page.keyboard.press("Escape");        // it's blank until a mode is picked
    await expect(label).toHaveText(/^Mode: /);
    const b = (await label.boundingBox())!;
    await label.dblclick();
    expect(await page.evaluate(() => getSelection()!.toString())).toBe("");
    await page.mouse.move(b.x + 8, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width - 12, b.y + b.height / 2, { steps: 5 });
    await page.mouse.up();
    expect(await page.evaluate(() => getSelection()!.toString())).toBe("");
});
