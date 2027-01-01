import { test, expect, type Sim } from "./fixtures";

// 5 V through 10 ohms and a red LED. Both components are overloaded.
test.use({ circuit: `$ 1 0.000005 100 50 5 50 5e-11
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
    expect(await sim.dump()).toContain('limit-wi="0.025"');
});

async function toggleFailures(sim: Sim) {
    await sim.menu("Options");
    await sim.page.locator(".menuDropdown:visible").getByText("Simulate Component Failures").click();
}

test("distinguishes approaching a limit from crossing it", async ({ sim, page }) => {
    await run(sim);
    await toggleWarnings(sim);
    await edit(sim, 176, 96, "Resistance (ohms)", "170");
    await expect(page.locator(".overloadWarnings b")).toHaveText("Warning");
    await edit(sim, 176, 96, "Resistance (ohms)", "140");
    await expect(page.locator(".overloadWarnings b")).toHaveText("Overload");
    await expect(page.locator(".overloadWarnings")).toContainText(/\+\d+%/);
});

test("failures open the circuit until repaired and reset, and never persist to XML", async ({ sim, page }) => {
    await run(sim);
    const initial = await sim.dump();
    await toggleFailures(sim);
    const warnings = page.locator(".overloadWarnings");
    await expect(warnings).toContainText("Component failure", { timeout: 12000 });
    await expect.poll(() => sim.prop(2, "current")).toBeLessThan(1e-7);
    expect(await sim.dump()).toBe(initial);
    await edit(sim, 176, 96, "Resistance (ohms)", "330");
    await expect(warnings).toContainText("Failed open");
    await page.evaluate(() => (window as any).__app.ui.resetAction());
    await expect.poll(() => sim.prop(2, "current")).toBeCloseTo(.00975, 4);
    await expect(warnings).toBeHidden();
    await sim.open(initial);
    await run(sim);
    await expect(warnings).toContainText("Overload");
    expect(await page.evaluate(() => (window as any).__app.menus.componentFailuresCheckItem.getState())).toBe(false);
});

test("disabling warnings restores conduction and also switches off failure mode", async ({ sim, page }) => {
    await toggleFailures(sim);
    await page.evaluate(() => (window as any).__app.setSimRunning(true));
    await expect(page.locator(".overloadWarnings")).toContainText("Component failure", { timeout: 12000 });
    await toggleWarnings(sim);
    await run(sim);
    await expect(page.locator(".overloadWarnings")).toBeHidden();
    expect(await page.evaluate(() => (window as any).__app.menus.componentFailuresCheckItem.getState())).toBe(false);
});

test("both options are in the Other Options dialog, and stay consistent", async ({ sim, page }) => {
    const states = () => page.evaluate(() => {
        const m = (window as any).__app.menus;
        return [m.overloadWarningsCheckItem.getState(), m.componentFailuresCheckItem.getState()];
    });
    await sim.menu("Options");
    await page.locator(".menuDropdown:visible").getByText("Other Options...").click();
    const warnings = sim.dialog.getByLabel("Show Overload Warnings");
    const failures = sim.dialog.getByLabel("Simulate Component Failures");
    await expect(warnings).not.toBeChecked();
    await failures.click();
    await expect(warnings).toBeChecked();
    await expect(failures).toBeChecked();
    expect(await states()).toEqual([true, true]);
    await warnings.click();
    await expect(warnings).not.toBeChecked();
    await expect(failures).not.toBeChecked();
    expect(await states()).toEqual([false, false]);
    await warnings.click();
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    await expect(sim.dialog).toBeHidden();
    expect(await states()).toEqual([true, false]);
});

test("turning warnings on while paused checks the last solved circuit", async ({ sim, page }) => {
    await run(sim);
    await page.evaluate(() => (window as any).__app.setSimRunning(false));
    await toggleWarnings(sim);
    await expect(page.locator(".overloadWarnings")).toContainText("LED current");
    expect(await page.evaluate(() => (window as any).__app.simIsRunning())).toBe(false);
});

test("shows both speaker ratings under one marker and saves the optional audio load", async ({ sim, page }) => {
    await sim.open(`<cir ts="0.00005" ic="100">
        <R x="96 96 96 32" maxv="5"/>
        <aout x="96 96 224 96" speaker="8" du="1" sa="8000" la="1"/>
    </cir>`);
    await toggleWarnings(sim);
    await page.evaluate(() => (window as any).__app.setSimRunning(true));
    const rows = page.locator(".overloadWarnings li");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("Speaker mean power");
    await expect(rows.first()).toContainText("3.125 W");
    await expect(rows.last()).toContainText("Speaker DC offset");
    await expect(rows.first()).toHaveAttribute("value", "1");
    await expect(rows.last()).toHaveAttribute("value", "1");
    expect(await sim.dump()).toContain('speaker="8"');
    await edit(sim, 144, 96, "Speaker Load (ohms, 0 = probe)", "0");
    await expect(page.locator(".overloadWarnings")).toBeHidden();
    expect(await sim.dump()).not.toContain("speaker=");
});

test("older LED and resistor thresholds are preserved when reopening a circuit", async ({ sim }) => {
    await sim.open(`<cir>
        <r x="96 96 256 96" r="330" wp="0.125"/>
        <LED x="256 96 256 256" mo="default-led" wi="0.012"/>
    </cir>`);
    const xml = await sim.dump();
    expect(xml).toContain('limit-wp="0.125"');
    expect(xml).toContain('limit-wi="0.012"');
});
