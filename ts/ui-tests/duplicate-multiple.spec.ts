import { test, expect } from "./fixtures";

test.describe("Tools > Duplicate Multiple", () => {
    test.use({ circuit: "$ 1 5.0E-6 10 50 5.0\nr 96 96 192 96 0 100.0\n207 192 96 240 96 4 foo_009\n" });

    test("makes offset copies and increments labels", async ({ sim, page }) => {
        await page.keyboard.press("Control+a");
        await sim.menu("Tools", "Duplicate Multiple...");
        await expect(sim.dialog).toBeVisible();
        const boxes = sim.dialog.getByRole("textbox");
        await boxes.nth(0).fill("3");
        await boxes.nth(1).fill("0");
        await boxes.nth(2).fill("1");
        await sim.dialog.getByRole("checkbox").check();
        await sim.dialog.getByRole("button", { name: "OK" }).click();
        await expect(sim.dialog).toBeHidden();
        await expect.poll(async () => (await sim.elements()).length).toBe(8);
        const info = await page.evaluate(() => (window as any).__app.elmList
            .filter((e: any) => e.isLabeledNodeElm()).map((e: any) => [e.x, e.y, e.text]));
        expect(info).toEqual([[192, 96, "foo_009"], [192, 112, "foo_010"], [192, 128, "foo_011"], [192, 144, "foo_012"]]);
        const res = (await sim.elements()).filter(e => e.type === "ResistorElm");
        expect(res.map(e => [e.x, e.y, e.selected])).toEqual([[96, 96, false], [96, 112, true], [96, 128, true], [96, 144, true]]);
    });

    test("is disabled with nothing selected", async ({ sim, page }) => {
        await page.locator(`xpath=//td[contains(@class,"gwt-MenuItem")][normalize-space(text())="Tools"]`).click();
        await expect(page.locator(".menuDropdown:visible").getByText("Duplicate Multiple...")).toHaveClass(/menuItemDisabled/);
    });
});
