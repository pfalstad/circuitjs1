import { test, expect, type Sim } from "./fixtures";

// 5 V through 10 ohms and a red LED. Both components are overloaded.
test.use({ circuit: `$ 1 0.000005 10.2 50 5 50 5e-11
v 96 256 96 96 0 0 40 5 0 0 0.5
r 96 96 256 96 0 10
162 256 96 256 256 2 default-led 1 0 0 0.01
w 256 256 96 256 0
` });

async function run(sim: Sim) {
    await sim.page.evaluate(() => (window as any).__app.setSimRunning(true));
    await expect.poll(() => sim.prop(2, "current")).toBeCloseTo(.288, 3);
}

async function toggleWarnings(sim: Sim) {
    await sim.menu("Options");
    await sim.page.locator(".menuDropdown:visible").getByText("Show Overload Warnings").click();
}

async function edit(sim: Sim, x: number, y: number, label: string, value: string) {
    await sim.dblclick(x, y);
    await sim.field(label).fill(value);
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    await expect(sim.dialog).toBeHidden();
}

test("overload warnings are opt-in and clear when the circuit is fixed", async ({ sim, page }) => {
    const warnings = page.locator(".overloadWarnings");
    await run(sim);
    await expect(warnings).toBeHidden();
    const before = await sim.dump();
    await toggleWarnings(sim);
    expect(await sim.dump()).toBe(before);
    await expect(warnings).toContainText("LED");
    await expect(warnings).toContainText(/28[78](\.\d+)?\s*mA/);
    await expect(warnings).toContainText("20 mA");
    await expect(warnings).toContainText("Resistor");
    await expect(warnings).toContainText(/829(\.\d+)?\s*mW/);
    await expect(warnings).toContainText("250 mW");
    await expect(warnings.locator("li")).toHaveCount(2);
    expect(await page.evaluate(() => (window as any).__app.simIsRunning())).toBe(true);

    await edit(sim, 176, 96, "Resistance (ohms)", "330");
    await expect.poll(() => sim.prop(2, "current")).toBeCloseTo(.00975, 4);
    await expect(warnings).toBeHidden();
});

test("the preference survives a reload and the circuit keeps its individual limits", async ({ sim, page }) => {
    const warnings = page.locator(".overloadWarnings");
    await toggleWarnings(sim);
    await edit(sim, 256, 176, "Forward Current Warning (A)", "50m");
    await edit(sim, 176, 96, "Power Warning (W)", "0");
    await sim.open(await sim.dump());
    await run(sim);
    await expect(warnings).toContainText("50 mA");
    await expect(warnings).not.toContainText("Resistor");
    await toggleWarnings(sim);
    await expect(warnings).toBeHidden();
});

test("switching warnings off with the LED editor open preserves the model", async ({ sim }) => {
    await toggleWarnings(sim);
    await sim.dblclick(256, 176);
    await sim.field("Forward Current Warning (A)").fill("25m");
    await toggleWarnings(sim);
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    await expect(sim.dialog).toBeHidden();
    expect(await sim.prop(2, "modelName")).toBe("default-led");
    expect(await sim.prop(2, "warningCurrent")).toBeCloseTo(.025, 5);
});
