import { test, expect, type Sim } from "./fixtures";

// Shortcuts for the mirror and rotate commands, assigned in the Edit Shortcuts dialog.

test.use({ circuit: "$ 1 5.0E-6 10 50 5.0\nr 256 176 256 304 0 100.0\nd 400 176 496 176 1 0.805904783\n" });

const openDialog = (sim: Sim) => sim.page.evaluate(() =>
    (window as any).__app.commands.menuPerformed("options", "shortcuts"));

const box = (sim: Sim, name: string) =>
    sim.dialog.locator("tr", { has: sim.page.getByRole("cell", { name, exact: true }) }).locator("input");

async function assign(sim: Sim, keys: Record<string, string>) {
    await openDialog(sim);
    for (const [name, key] of Object.entries(keys))
        await box(sim, name).press(key);
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    await expect(sim.dialog).toHaveCount(0);
}

const ends = async (sim: Sim, n: number) => {
    const e = (await sim.elements())[n];
    return [e.x, e.y, e.x2, e.y2];
};

test("mirror and rotate shortcuts act on the element under the mouse", async ({ sim, page }) => {
    await assign(sim, { "Mirror X": "F6", "Mirror Y": "F7", "Rotate CCW": "]", "Rotate CW": "F9" });
    const resistor = await ends(sim, 0);

    await sim.move(448, 176);
    await page.keyboard.press("F6");
    expect(await ends(sim, 1)).toEqual([496, 176, 400, 176]);
    await page.keyboard.press("F6");
    expect(await ends(sim, 1)).toEqual([400, 176, 496, 176]);
    await page.keyboard.press("]");
    expect(await ends(sim, 1)).toEqual([448, 224, 448, 128]);
    await page.keyboard.press("F7");
    expect(await ends(sim, 1)).toEqual([448, 128, 448, 224]);
    await page.keyboard.press("F9");
    expect(await ends(sim, 1)).toEqual([496, 176, 400, 176]);

    expect(await ends(sim, 0)).toEqual(resistor);
});

test("the shortcuts are remembered", async ({ sim, page }) => {
    await assign(sim, { "Mirror X": "F6", "Rotate CW": "]" });
    await page.reload();
    await page.waitForFunction(() => (window as any).__app?.mouse != null);
    await openDialog(sim);
    await expect(box(sim, "Mirror X")).toHaveValue("F6");
    await expect(box(sim, "Rotate CW")).toHaveValue("]");
    await expect(box(sim, "Mirror Y")).toHaveValue("");
    await expect(box(sim, "Command Palette")).toHaveValue("/");
});

test("a shortcut doesn't mirror an element that can't be mirrored", async ({ sim, page }) => {
    await assign(sim, { "Mirror X": "F6", "Mirror Y": "F7" });
    await page.evaluate(() => { (window as any).__app.elmList[1].canFlipX = () => false; });
    const before = await sim.elements();
    await sim.move(448, 176);
    await page.keyboard.press("F6");
    expect((await sim.elements()).map(e => [e.x, e.x2])).toEqual(before.map(e => [e.x, e.x2]));
});

test("the list is sorted by name, and keys go to the right rows", async ({ sim, page }) => {
    await openDialog(sim);
    const names = await sim.dialog.locator("td:first-child").allTextContents();
    expect(names).toContain("Mirror X");
    expect(names).toContain("Add Resistor");
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
    await expect(box(sim, "Add Resistor")).toHaveValue("r");
    await box(sim, "Add Resistor").press("F8");
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    await page.keyboard.press("F8");
    expect(await page.evaluate(() => (window as any).__app.ui.mouseModeStr)).toBe("ResistorElm");
});

test("the context menu only considers the elements the command would act on", async ({ sim, page }) => {
    // the resistor can't be mirrored, and is selected; the diode can be, and isn't
    const enabled = (n: number) => page.evaluate(n => {
        const app = (window as any).__app;
        app.elmList[0].canFlipX = () => false;
        app.elmList[0].setSelected(true);
        app.mouse.mouseElm = app.elmList[n];
        app.scopeManager.scopeSelected = -1;
        app.mouse.menuClientX = app.mouse.menuClientY = 300;
        app.mouse.doPopupMenu();
        const m = app.menus;
        return [m.elmMirrorXMenuItem, m.elmMirrorYMenuItem, m.elmRotateCWMenuItem].map((i: any) => i.isEnabled());
    }, n);
    expect(await enabled(1)).toEqual([true, true, true]);
    expect(await enabled(0)).toEqual([false, true, true]);
});

test("the menus show the shortcuts", async ({ sim, page }) => {
    const hint = (menu: string, name: string) =>
        page.locator(menu + " .menuItemRow", { has: page.getByText(name, { exact: true }) }).locator(".shortcutHint");
    const context = ".elmContextMenu:visible", dropdown = "td.gwt-MenuItem.open > .menuDropdown";

    await sim.click(448, 176, { button: "right" });
    await expect(hint(context, "Copy")).toHaveText(/^(Cmd|Ctrl)-C$/);
    await expect(hint(context, "Mirror X")).toHaveText("");
    await page.keyboard.press("Escape");

    await assign(sim, { "Mirror X": "F6", "Rotate CW": "]" });
    const check = async () => {
        await sim.menu("Edit");
        await expect(hint(dropdown, "Mirror X")).toHaveText("F6");
        await expect(hint(dropdown, "Rotate CW")).toHaveText("]");
        await expect(hint(dropdown, "Mirror Y")).toHaveText("");
        await sim.click(448, 176, { button: "right" });
        await expect(hint(context, "Mirror X")).toHaveText("F6");
        await expect(hint(context, "Rotate CW")).toHaveText("]");
    };
    await check();
    await page.reload();
    await page.waitForFunction(() => (window as any).__app?.mouse != null);
    await check();

    // clearing one removes it from the menus
    await assign(sim, { "Mirror X": "Backspace" });
    await sim.click(448, 176, { button: "right" });
    await expect(hint(context, "Mirror X")).toHaveText("");
});

// Logic Input and Logic Output are each in two submenus, but have one shortcut
test("an element in two submenus is listed once, and shows its shortcut in both", async ({ sim, page }) => {
    await openDialog(sim);
    await expect(box(sim, "Add Logic Input")).toHaveCount(1);
    await box(sim, "Add Logic Input").press("`");
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    await expect(sim.dialog).toHaveCount(0);
    const hints = await page.evaluate(() => {
        const ui = (window as any).__app.ui;
        return ui.mainMenuItems.filter((_: any, i: number) => ui.mainMenuItemNames[i] === "LogicInputElm")
            .map((mi: any) => mi.getShortcut());
    });
    // two in the Draw menu, and two in the right-click menu
    expect(hints).toEqual(["`", "`", "`", "`"]);

    await sim.menu("Draw", "Inputs and Sources", "Add Logic Input");
    expect(await page.evaluate(() => (window as any).__app.ui.mouseModeStr)).toBe("LogicInputElm");
    await sim.menu("Draw", "Outputs and Labels", "Add Logic Output");
    expect(await page.evaluate(() => (window as any).__app.ui.mouseModeStr)).toBe("LogicOutputElm");
});
