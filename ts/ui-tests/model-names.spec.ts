// Model names come from circuit files and shared links, so they must be shown as text: as
// HTML, a link to a circuit could run its own script in the page.

import { test, expect } from "./fixtures";

const NAME = `amp<img src=x onerror="window.__injected=1"> & co`;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

test.use({ circuit: `<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">` +
    `<ccm nm="${esc(NAME)}" f="0" sx="1" sy="1"><ext nm="A" nd="1" ps="0" sd="2"/><r nn="1 0" r="1000"/></ccm>` +
    `<r x="96 96 192 96" r="1000"/></cir>` });

const injected = (page: import("@playwright/test").Page) => page.evaluate(() => (window as any).__injected);

test("a subcircuit's name is shown as text in the Draw menu", async ({ sim, page }) => {
    await sim.menu("Draw");
    await expect(page.locator(".menuItem").filter({ hasText: "Add amp" }).first()).toBeAttached();
    expect(await injected(page)).toBeUndefined();
    // the item is there with the exact name, and no element was made from it
    const item = page.locator(".itemLabel").filter({ hasText: "amp<img" }).first();
    await expect(item).toHaveText("Add " + NAME);
    expect(await page.locator(".menuItem img").count()).toBe(0);
    expect(await injected(page)).toBeUndefined();
});

test("a subcircuit's name is shown as text in the context menu", async ({ sim, page }) => {
    await sim.click(400, 300, { button: "right" });
    await expect(page.locator(".elmContextMenu .menuItem").filter({ hasText: "Add amp" }).first()).toBeAttached();
    expect(await injected(page)).toBeUndefined();
    await expect(page.locator(".elmContextMenu:visible .itemLabel").filter({ hasText: "amp<img" }).first())
        .toHaveText("Add " + NAME);
});

test("a subcircuit's name is shown as text in the model manager", async ({ sim, page }) => {
    await sim.menu("Tools", "Subcircuit/Model Manager...");
    await expect(page.locator("dialog[open] option").filter({ hasText: "amp<img" }).first()).toHaveText(new RegExp("^amp<img "));
    expect(await injected(page)).toBeUndefined();
});
