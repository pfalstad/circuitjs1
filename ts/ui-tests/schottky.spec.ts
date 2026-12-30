// The Schottky diode, from the menu to a saved circuit.

import { test, expect } from "./fixtures";

test("a Schottky diode is placed from the menu, edited, and undone", async ({ sim, page }) => {
    await sim.menu("Draw", "Active Components", "Add Schottky Diode");
    await page.waitForFunction(() => (window as any).__app.ui.mouseModeStr === "SchottkyElm");
    await sim.drag(96, 96, 192, 96);
    expect((await sim.elements()).map(e => e.type)).toEqual(["SchottkyElm"]);
    expect(await sim.prop(0, "modelName")).toBe("default-schottky");
    await page.keyboard.press("Escape");

    await sim.dblclick(144, 96);
    const options = sim.dialog.locator("option");
    await expect(options.filter({ hasText: "1N5711" })).toHaveCount(1);
    await sim.dialog.locator("select").first().selectOption({ label: "1N5711 (Schottky)" });
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    expect(await sim.prop(0, "modelName")).toBe("1N5711");

    await sim.menu("Edit", "Undo");
    expect(await sim.prop(0, "modelName")).toBe("default-schottky");
});
