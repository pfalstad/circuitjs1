// Dragging scopes to rearrange, combine, dock and undock them.

import { test, expect, type Sim } from "./fixtures";
import type { Page } from "@playwright/test";

interface Docked { elm: number; plots: number; position: number; speed: number;
                   x: number; y: number; w: number; h: number }

// the docked scopes, with their rectangles in page coordinates
function docked(page: Page): Promise<Docked[]> {
    return page.evaluate(() => {
        const app = (window as any).__app, sm = app.scopeManager;
        const c = app.ui.cv.getBoundingClientRect();
        return sm.scopes.slice(0, sm.scopeCount).map((s: any) => ({
            elm: s.getElm().x, plots: s.visiblePlots.length, position: s.position, speed: s.speed,
            x: s.rect.x + c.left, y: s.rect.y + c.top, w: s.rect.width, h: s.rect.height,
        }));
    });
}

// waits until the scopes have been drawn where they were moved to, which is on the next frame
async function laidOut(page: Page) {
    await expect.poll(async () => {
        const d = await docked(page);
        return d.every((s, i) => i === 0 || (s.position === d[i - 1].position ?
            s.x === d[i - 1].x && s.y >= d[i - 1].y + d[i - 1].h : s.x >= d[i - 1].x + d[i - 1].w));
    }).toBe(true);
}

// which resistor each scope shows, by column: "1 23" has 2 stacked on 3
async function layout(page: Page): Promise<string> {
    let s = "", pos = 0;
    for (const d of await docked(page)) {
        if (d.position !== pos)
            s += " ";
        pos = d.position;
        s += d.elm / 96;
    }
    return s;
}

// three resistors, each with a scope
async function setup(sim: Sim, page: Page) {
    for (let i = 1; i <= 3; i++)
        await sim.draw("r", i * 96, 96, i * 96, 192);
    await page.keyboard.press("Escape");
    for (let i = 1; i <= 3; i++) {
        await sim.clickElm(i * 96, 96, { button: "right" });
        await page.getByText("View in New Scope", { exact: true }).click();
    }
    await expect.poll(() => layout(page)).toBe("1 2 3");
    await expect.poll(async () => (await docked(page))[2].w).toBeGreaterThan(100);
}

async function dragTo(page: Page, x1: number, y1: number, x2: number, y2: number, release = true) {
    await page.mouse.move(x1, y1);
    await page.mouse.down();
    await page.waitForTimeout(200);
    await page.mouse.move(x2, y2, { steps: 8 });
    if (release)
        await page.mouse.up();
}

// drags docked scope a to a point in scope b, given as fractions of its size
async function dragScope(page: Page, a: number, b: number, fx: number, fy: number, release = true) {
    await laidOut(page);
    const d = await docked(page);
    const s = d[a], t = d[b];
    await dragTo(page, s.x + s.w / 2, s.y + s.h / 2, t.x + t.w * fx, t.y + t.h * fy, release);
}

const scopeElms = async (sim: Sim) => (await sim.elements()).filter(e => e.type === "ScopeElm");

test("reorder, stack and unstack scopes", async ({ sim, page }) => {
    await setup(sim, page);
    await dragScope(page, 2, 0, 0.05, 0.5);
    await expect.poll(() => layout(page)).toBe("3 1 2");
    await dragScope(page, 0, 2, 0.5, 0.95);
    await expect.poll(() => layout(page)).toBe("1 23");
    await expect.poll(async () => (await docked(page))[2].h).toBeLessThan(100);
    await dragScope(page, 1, 2, 0.97, 0.5);
    await expect.poll(() => layout(page)).toBe("1 3 2");
    await page.keyboard.press("Control+z");
    await expect.poll(() => layout(page)).toBe("1 23");
    expect(await scopeElms(sim)).toEqual([]);
});

test("a stacked scope takes the speed of its column", async ({ sim, page }) => {
    await setup(sim, page);
    await page.evaluate(() => (window as any).__app.scopeManager.scopes[2].setSpeed(16));
    await dragScope(page, 2, 0, 0.5, 0.05);
    await expect.poll(() => layout(page)).toBe("31 2");
    expect((await docked(page)).map(d => d.speed)).toEqual([64, 64, 64]);
});

test("combine scopes", async ({ sim, page }) => {
    await setup(sim, page);
    const before = await docked(page);
    await dragScope(page, 2, 0, 0.5, 0.5);
    await expect.poll(() => layout(page)).toBe("1 2");
    expect((await docked(page))[0].plots).toBe(before[0].plots + before[2].plots);
    // all of its plots have buffers of the same size
    expect(await page.evaluate(() => {
        const s = (window as any).__app.scopeManager.scopes[0];
        return s.plots.every((p: any) => p.scopePointCount === s.scopePointCount);
    })).toBe(true);
    await page.keyboard.press("Control+z");
    await expect.poll(() => layout(page)).toBe("1 2 3");
});

test("undock and dock scopes", async ({ sim, page }) => {
    await setup(sim, page);
    let d = (await docked(page))[1];
    const to = await sim.toPage(400, 300);
    await dragTo(page, d.x + d.w / 2, d.y + d.h / 2, to.x, to.y);
    await expect.poll(() => layout(page)).toBe("1 3");
    await expect.poll(async () => (await scopeElms(sim)).length).toBe(1);
    const e = (await scopeElms(sim))[0];
    expect(Math.abs((e.x + e.x2) / 2 - 400)).toBeLessThanOrEqual(16);
    expect(Math.abs((e.y + e.y2) / 2 - 300)).toBeLessThanOrEqual(16);

    // moving it around the circuit doesn't dock it
    const c = await sim.toPage(400, 300), c2 = await sim.toPage(500, 300);
    await dragTo(page, c.x, c.y, c2.x, c2.y);
    expect((await scopeElms(sim))[0].x).toBeGreaterThan(e.x);
    expect(await layout(page)).toBe("1 3");

    // to the left edge of the first docked scope
    await laidOut(page);
    d = (await docked(page))[0];
    await dragTo(page, c2.x, c2.y, d.x + 5, d.y + d.h / 2);
    await expect.poll(() => layout(page)).toBe("2 1 3");
    expect(await scopeElms(sim)).toEqual([]);
    // undo puts it back in the circuit
    await page.keyboard.press("Control+z");
    await expect.poll(() => layout(page)).toBe("1 3");
    expect((await scopeElms(sim)).length).toBe(1);
});

test("dock a scope when none are docked", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 96, 192);
    await page.keyboard.press("Escape");
    await sim.clickElm(96, 96, { button: "right" });
    await page.getByText("View in New Undocked Scope", { exact: true }).click();
    await expect.poll(async () => (await scopeElms(sim)).length).toBe(1);
    const e = (await scopeElms(sim))[0];
    const p = await sim.toPage((e.x + e.x2) / 2, (e.y + e.y2) / 2);
    const box = (await sim.canvas.boundingBox())!;
    await dragTo(page, p.x, p.y, box.x + 300, box.y + box.height - 20);
    await expect.poll(() => layout(page)).toBe("1");
    expect(await scopeElms(sim)).toEqual([]);
});

test("a drag inside a scope measures, and escape cancels a move", async ({ sim, page }) => {
    await setup(sim, page);
    const active = () => page.evaluate(() => (window as any).__app.mouse.scopeDragger.isActive());
    const d = await docked(page);
    // going a little past the edge doesn't move it
    await dragTo(page, d[0].x + 50, d[0].y + 40, d[0].x + d[0].w + 12, d[0].y + 40);
    expect(await layout(page)).toBe("1 2 3");
    // coming back in doesn't either
    await dragScope(page, 0, 2, 0.5, 0.5, false);
    expect(await active()).toBe(true);
    await page.mouse.move(d[0].x + 50, d[0].y + 40);
    expect(await active()).toBe(false);
    await page.mouse.up();
    expect(await layout(page)).toBe("1 2 3");

    await dragScope(page, 0, 2, 0.5, 0.5, false);
    await page.keyboard.press("Escape");
    expect(await active()).toBe(false);
    await page.mouse.move(d[1].x + 50, d[1].y + 40);
    await page.mouse.up();
    expect(await layout(page)).toBe("1 2 3");
    expect(await scopeElms(sim)).toEqual([]);
});

// (pictures for looking at, not comparing)
test("drop targets are drawn", async ({ sim, page }, info) => {
    await setup(sim, page);
    const shot = async (name: string) => {
        await page.waitForTimeout(100);
        await info.attach(name, { body: await page.screenshot(), contentType: "image/png" });
        if (process.env.SHOTS)
            await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
    };
    const d = await docked(page);
    await dragScope(page, 0, 2, 0.5, 0.5, false);
    await shot("combine");
    await page.mouse.move(d[2].x + 5, d[2].y + 50);
    await shot("column");
    await page.mouse.move(d[2].x + d[2].w / 2, d[2].y + 5);
    await shot("stack");
    const p = await sim.toPage(400, 300);
    await page.mouse.move(p.x, p.y);
    await shot("undock");
    await page.mouse.up();
});

test("the wheel shows the scale for a moment", async ({ sim, page }, info) => {
    await setup(sim, page);
    // record whether the scale was drawn in the last frame
    await page.evaluate(() => {
        const o = (window as any).__app.scopeManager.scopes[1].overlays;
        const draw = o.draw, drawScale = o.drawScale;
        o.draw = function(g: any) { (window as any).__scale = false; draw.call(this, g); };
        o.drawScale = function(g: any) { (window as any).__scale = true; drawScale.call(this, g); };
    });
    const shown = () => page.evaluate(() => (window as any).__scale);
    const s = (await docked(page))[1];
    await page.mouse.move(s.x + s.w / 2, s.y + s.h / 2);
    await expect.poll(shown).toBe(false);
    await page.mouse.wheel(0, 100);
    await expect.poll(async () => (await docked(page))[1].speed).toBe(s.speed * 2);
    await expect.poll(shown).toBe(true);
    await page.screenshot({ path: info.outputPath("hint.png") });
    // it goes away the next time the scope is drawn (the simulation is stopped, so that's
    // when the mouse moves)
    await page.waitForTimeout(1600);
    await page.mouse.move(s.x + s.w / 2 + 20, s.y + s.h / 2);
    await expect.poll(shown).toBe(false);
});
