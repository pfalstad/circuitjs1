// The rotate, mirror and delete buttons in an element's editor.

import { test, expect } from "./fixtures";

// leave drawing mode and click an element, to open its editor
const edit = async (sim: any, x: number, y: number) => {
    await sim.page.keyboard.press("Escape");
    await sim.click(x, y);
};
const button = (sim: any, name: string) => sim.dialog.getByRole("button", { name, exact: true });

test("rotate and delete buttons act on the element being edited", async ({ sim, page }) => {
    await sim.draw("r", 160, 160, 256, 160);
    await sim.draw("r", 160, 320, 256, 320);
    await edit(sim, 208, 320);
    await expect(sim.dialog).toBeVisible();
    const before = await sim.elements();

    // a value typed but not applied is kept
    await sim.dialog.getByRole("textbox").first().fill("4.7k");
    await button(sim, "Rotate CW").click();
    await expect(sim.dialog).toBeVisible();
    await expect(sim.dialog.getByRole("textbox").first()).toHaveValue("4.7k");
    await expect(sim.dialog.getByRole("textbox").first()).toBeFocused();
    let elms = await sim.elements();
    expect(elms[0]).toEqual(before[0]);
    expect(elms[1].x).toBe(elms[1].x2);
    expect(await sim.prop(1, "resistance")).toBe(1000);

    await button(sim, "Rotate CCW").click();
    elms = await sim.elements();
    expect(elms[1].y).toBe(elms[1].y2);
    await page.keyboard.press("Enter");
    await expect(sim.dialog).toBeHidden();
    expect(await sim.prop(1, "resistance")).toBe(4700);

    await sim.click(208, 320);
    await button(sim, "Delete").click();
    await expect(sim.dialog).toBeHidden();
    expect(await sim.elements()).toEqual([before[0]]);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await sim.elements()).length).toBe(2);
});

test("each rotation is its own undo step", async ({ sim, page }) => {
    await sim.draw("r", 160, 160, 256, 160);
    await edit(sim, 208, 160);
    const start = await sim.elements();
    await button(sim, "Rotate CW").click();
    const once = await sim.elements();
    await button(sim, "Rotate CW").click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => sim.elements()).toEqual(once);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => sim.elements()).toEqual(start);
});

test("a tool shortcut right after rotating still picks the tool", async ({ sim, page }) => {
    await sim.draw("r", 160, 160, 256, 160);
    await edit(sim, 208, 160);
    await button(sim, "Rotate CW").click();
    await page.keyboard.press("c");
    await expect(sim.dialog).toBeHidden();
    expect(await page.evaluate(() => (window as any).__app.ui.mouseModeStr)).toBe("CapacitorElm");
});

test.describe("with a MOSFET", () => {
    test.use({ circuit: "$ 1 5.0E-6 10 50 5.0\nf 240 160 304 160 32 1.5 0.02\n" });
    test("mirroring updates the editor's checkboxes", async ({ sim }) => {
        await sim.clickElm(240, 160);
        const box = sim.dialog.getByRole("checkbox", { name: "Swap D/S", exact: true });
        await expect(box).not.toBeChecked();
        await button(sim, "Mirror Y").click();
        await expect(box).toBeChecked();
        await button(sim, "Mirror Y").click();
        await expect(box).not.toBeChecked();
    });
});

test("buttons are disabled when they don't apply, and absent from other dialogs", async ({ sim, page }) => {
    await sim.draw("r", 160, 160, 256, 160);
    await edit(sim, 208, 160);
    await expect(sim.dialog.locator(".elmActions button:disabled")).toHaveCount(0);
    await page.keyboard.press("Escape");
    // an element that can't be flipped
    await page.evaluate(() => { (window as any).__app.elmList[0].canFlipX = () => false; });
    await sim.click(208, 160);
    await expect(button(sim, "Mirror X")).toBeDisabled();
    await expect(button(sim, "Mirror Y")).toBeEnabled();
    await page.keyboard.press("Escape");
    await page.evaluate(() => (window as any).__app.commands.menuPerformed("options", "other"));
    await expect(sim.dialog).toBeVisible();
    await expect(sim.dialog.locator(".elmActions")).toHaveCount(0);
});
