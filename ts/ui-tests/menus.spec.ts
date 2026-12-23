import { test, expect } from "./fixtures";

test("Edit > Undo from the menu bar", async ({ sim }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await sim.menu("Edit", "Undo");
    expect(await sim.elements()).toHaveLength(0);
});

test("New Blank Circuit closes the property editor", async ({ sim }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await sim.click(144, 96);
    if (!await sim.dialog.isVisible())      // (drawing may have opened it already)
        await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await sim.menu("File", "New Blank Circuit");
    await expect.poll(async () => (await sim.elements()).length).toBe(0);
    await expect(sim.dialog).toBeHidden();
});

test("shortcuts in the Edit menu are right justified", async ({ sim, page }) => {
    await sim.menu("Edit");
    const rights = await page.locator(".menuDropdown:visible .shortcutHint:not(:empty)").evaluateAll(els =>
        els.map(el => Math.round(el.closest(".menuItem")!.getBoundingClientRect().right - el.getBoundingClientRect().right)));
    expect(rights.length).toBeGreaterThan(5);
    expect(new Set(rights)).toEqual(new Set([8]));      // the item's padding
});

test.describe("with a circuit loaded", () => {
    test.use({ circuit: "$ 1 5.0E-6 10 50 5.0\nr 256 176 256 304 0 100.0\nw 256 304 256 336 1\n" });

    test("starts with the circuit's elements", async ({ sim }) => {
        expect((await sim.elements()).map(e => e.type)).toEqual(["ResistorElm", "WireElm"]);
    });

    test("right-click opens the element's context menu", async ({ sim, page }) => {
        await sim.click(256, 240, { button: "right" });
        await expect(page.getByText("Edit...", { exact: false }).first()).toBeVisible();
    });
});

const paletteShowing = (page: import("@playwright/test").Page) =>
    page.evaluate(() => !!(window as any).__app.constructor.commandPalette?.isShowing());

test("double-tapping Shift opens the command palette", async ({ sim, page }) => {
    await page.keyboard.press("Shift");
    await page.keyboard.press("Shift");
    expect(await paletteShowing(page)).toBe(true);
});

test("a Shift shortcut followed quickly by Shift isn't a double tap", async ({ sim, page }) => {
    await page.keyboard.press("Shift+W");
    await page.keyboard.press("Shift");
    expect(await paletteShowing(page)).toBe(false);
});

test("two Shift shortcuts in quick succession aren't a double tap", async ({ sim, page }) => {
    await page.keyboard.press("Shift+W");
    await page.keyboard.press("Shift+V");
    expect(await paletteShowing(page)).toBe(false);
});

test("a shift-drag followed quickly by Shift isn't a double tap", async ({ sim, page }) => {
    await page.keyboard.down("Shift");
    await sim.drag(96, 96, 192, 96);
    await page.keyboard.up("Shift");
    await page.keyboard.press("Shift");
    expect(await paletteShowing(page)).toBe(false);
});

test("a click between two Shift taps means they aren't a double tap", async ({ sim, page }) => {
    await page.keyboard.press("Shift");
    await sim.click(96, 96);
    await page.keyboard.press("Shift");
    expect(await paletteShowing(page)).toBe(false);
});

test.describe("picking a tool in the touch layout", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test("closes the menu and the sidebar, leaving the canvas free", async ({ sim, page }) => {
        // what a user has open when they pick an element: the sidebar and the hamburger menu list
        // (sidebar first: the open menu bar covers the top of the screen)
        await page.locator(".triggerLabel").click();
        await page.locator(".toptriggerlabel").click();
        await expect(page.locator("input.toptrigger")).toBeChecked();
        await expect(page.locator("input.trigger")).toBeChecked();

        await sim.menu("Draw", "Add Resistor");

        await expect(page.locator("input.toptrigger")).not.toBeChecked();
        await expect(page.locator("input.trigger")).not.toBeChecked();
        await expect(page.locator(".gwt-MenuBar-horizontal > table")).toBeHidden();
        expect(await page.locator(".menuDropdown:visible").count()).toBe(0);

        // and the picked element can still be placed
        await sim.drag(96, 96, 192, 96);
        expect((await sim.elements()).map(e => e.type)).toEqual(["ResistorElm"]);
    });
});

test("picking a tool leaves the desktop sidebar alone", async ({ sim, page }) => {
    await sim.menu("Draw", "Add Resistor");
    expect(await page.locator(".menuDropdown:visible").count()).toBe(0);
    const width = await page.locator(".verticalPanel").evaluate(el => el.getBoundingClientRect().width);
    expect(width).toBeGreaterThan(100);
});

for (const height of [500, 250]) {
    test.describe(`in a window ${height}px high`, () => {
        test.use({ viewport: { width: 1400, height } });

        test("submenus stay on the screen", async ({ sim, page }) => {
            await sim.menu("Draw");
            const entries = page.locator("td.gwt-MenuItem.open > .menuDropdown > .hasSubmenu");
            let checked = 0;
            for (const entry of await entries.all()) {
                // entries of the Draw menu itself can be off the bottom of a very short window
                const e = (await entry.boundingBox())!;
                if (e.y + e.height > height) continue;
                await page.mouse.move(e.x + 20, e.y + e.height / 2);
                const sub = entry.locator(":scope > .menuDropdown");
                await expect(sub).toBeVisible();
                const b = (await sub.boundingBox())!;
                expect(b.y).toBeGreaterThanOrEqual(0);
                expect(b.y + b.height).toBeLessThanOrEqual(height);
                // the last item can be reached, scrolling if need be, and hovering it doesn't
                // scroll the panel back
                const last = sub.locator(":scope > .menuItem").last();
                if (await last.count()) {
                    await last.hover();
                    await expect(last).toBeInViewport({ ratio: 0.9 });
                }
                checked++;
            }
            expect(checked).toBeGreaterThan(2);
        });
    });
}

test.describe("Add to Existing Scope", () => {
    test.use({ circuit: "$ 1 5.0E-6 10 50 5.0\nr 256 176 256 304 0 100.0\nw 256 304 256 336 1\n" });

    for (const y of [200, 800]) {
        test(`opens its submenu when the context menu is opened at y=${y}`, async ({ sim, page }) => {
            for (let i = 0; i < 2; i++)
                await sim.contextMenu(256, 240, "View in New Undocked Scope");
            await page.evaluate(y => {
                const app = (window as any).__app;
                app.mouse.mouseElm = app.elmList.find((e: any) => e.getClassName() === "ResistorElm");
                app.scopeManager.scopeSelected = -1;
                app.mouse.menuClientX = 300;
                app.mouse.menuClientY = y;
                app.mouse.doPopupMenu();
            }, y);
            const entry = page.locator(".elmContextMenu > .hasSubmenu");
            await entry.hover();
            // is the item really there, not clipped?  (hover() would scroll it into view first)
            const item = entry.locator(":scope > .menuDropdown > .menuItem").first();
            expect(await item.evaluate(el => {
                const r = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
            })).toBe(true);
        });
    }
});

test("Save As offers the name of the circuit loaded from the menu", async ({ sim, page }) => {
    const saveAsName = async () => {
        await page.evaluate(() => (window as any).__app.commands.menuPerformed("file", "exportaslocalfile"));
        const dialog = page.locator(".circuitDialog");
        const name = await dialog.locator("input[type=text]").inputValue();
        await dialog.getByRole("button", { name: "Cancel" }).click();
        return name;
    };
    const load = async (item: string, file: string) => {
        const loaded = page.waitForResponse(r => r.url().endsWith("/circuits/" + file));
        await page.evaluate(item => (window as any).__app.commands.menuPerformed("circuits", item), item);
        await loaded;
    };
    await load("setup lrc.txt LRC Circuit", "lrc.txt");
    await expect.poll(saveAsName).toBe("lrc.txt");
    await load("newblankcircuit", "blank.txt");
    await expect.poll(saveAsName).toMatch(/^circuitjs-/);
});
