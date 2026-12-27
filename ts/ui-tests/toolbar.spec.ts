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
