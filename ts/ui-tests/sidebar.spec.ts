// The sidebar's layout: its content keeps clear of the edges, the sliders fill the content
// width, Reset and Run/Stop sit side by side when they fit, and the component info frame
// fills the rest of the sidebar's height.

import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";

const layout = (page: Page) => page.evaluate(() => {
    const panel = document.querySelector(".verticalPanel") as HTMLElement;
    const p = panel.getBoundingClientRect();
    const r = (el: Element) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width }; };
    const [reset, run] = Array.from(panel.querySelectorAll(".sidebarButtons > button")).map(r);
    const sliders = Array.from(panel.querySelectorAll("canvas.sliderBar")).map(c => ({
        ...r(c), backing: (c as HTMLCanvasElement).width / window.devicePixelRatio,
    }));
    const labels = Array.from(panel.querySelectorAll(".topSpace")).map(r);
    const frame = r(panel.querySelector("iframe")!);
    return { panel: r(panel), reset, run, sliders, labels, frame, windowHeight: window.innerHeight };
});

for (const [width, sideBySide] of [[1400, true], [640, false]] as const) {
    test.describe(`window ${width}px wide`, () => {
        test.use({ viewport: { width, height: 800 }, circuit: "$ 1 5.0E-6 10 50 5.0\n174 176 128 272 128 1 1000.0 0.5 Resistance\n" });

        test("content is inset, sliders fill the width, the frame fills the height", async ({ sim, page }) => {
            const l = await layout(page);

            // Reset and Run/Stop: side by side in a wide sidebar, stacked in a narrow one
            if (sideBySide)
                expect(Math.abs(l.reset.top - l.run.top)).toBeLessThan(1);
            else
                expect(l.run.top).toBeGreaterThanOrEqual(l.reset.bottom);

            // 3 sidebar sliders (speed, current, power) and the potentiometer's
            expect(l.sliders).toHaveLength(4);
            for (const s of [...l.sliders, l.reset, l.run]) {
                expect(s.left - l.panel.left).toBeGreaterThanOrEqual(8);
                expect(l.panel.right - s.right).toBeGreaterThanOrEqual(8);
            }
            for (const s of l.sliders) {
                // as wide as the content, and drawn at that width (not stretched)
                expect(Math.abs(s.width - l.sliders[0].width)).toBeLessThan(1);
                expect(s.width).toBeGreaterThan(l.panel.width - 30);
                expect(s.backing).toBeCloseTo(s.width, 0);
            }
            for (const t of l.labels)
                expect(t.left - l.panel.left).toBeGreaterThanOrEqual(8);

            // each label is above the next thing, with room between
            for (let i = 1; i < l.labels.length; i++)
                expect(l.labels[i].top - l.labels[i - 1].bottom).toBeGreaterThanOrEqual(10);

            // the info frame starts below everything and ends at the bottom of the window
            expect(l.frame.top).toBeGreaterThanOrEqual(l.sliders[3].bottom);
            expect(Math.abs(l.frame.bottom - l.windowHeight)).toBeLessThan(1);
        });
    });
}

test.describe("resizing the sidebar", () => {
    test.use({ viewport: { width: 1200, height: 700 } });

    const widths = (page: Page) => page.evaluate(() => {
        const w = (s: string) => document.querySelector(s)!.getBoundingClientRect().width;
        const app = (window as any).__app;
        return {
            sidebar: w(".verticalPanel"),
            canvas: w(".canvasWrapper > canvas"),
            // (the toolbar is hidden for a circuit given in the URL, so take where it would end)
            toolbarRight: parseFloat((document.querySelector(".toolbar") as HTMLElement).style.right),
            slider: w("canvas.sliderBar"),
            canvasWidth: app.ui.canvasWidth,       // what the circuit is laid out in
            stored: localStorage.getItem("sidebarWidth"),
        };
    });

    // drags the sidebar's edge dx pixels (left is negative, and makes the sidebar wider)
    async function dragEdge(page: Page, dx: number) {
        const h = (await page.locator(".sidebarResizer").boundingBox())!;
        const x = h.x + h.width / 2, y = h.y + 300;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx, y, { steps: 5 });
        await page.mouse.up();
    }

    test("dragging the edge resizes the sidebar and the canvas beside it, and is remembered", async ({ sim, page }) => {
        const before = await widths(page);
        expect(before.sidebar).toBe(166);
        expect(before.stored).toBeNull();

        await dragEdge(page, -100);
        const after = await widths(page);
        expect(after.sidebar).toBe(266);
        expect(after.canvas).toBe(1200 - 266);
        expect(after.toolbarRight).toBe(266);
        expect(after.canvasWidth).toBe(1200 - 266);
        expect(after.slider - before.slider).toBe(100);
        expect(after.stored).toBe("266");

        await page.reload();
        await page.waitForFunction(() => (window as any).__app?.mouse != null);
        expect((await widths(page)).sidebar).toBe(266);
        expect((await widths(page)).canvasWidth).toBe(1200 - 266);
    });

    test("the width stays within limits", async ({ sim, page }) => {
        // (166 - 70 = 96: narrower than the minimum, but not narrow enough to hide it)
        await dragEdge(page, 70);
        expect((await widths(page)).sidebar).toBe(128);
        await dragEdge(page, -1000);
        expect((await widths(page)).sidebar).toBe(400);
    });

    test("dragging the edge far right hides the sidebar, and its tab brings it back", async ({ sim, page }) => {
        await dragEdge(page, 150);
        let w = await widths(page);
        expect(w.sidebar).toBe(0);
        expect(w.canvasWidth).toBe(1200);
        await expect(page.locator(".triggerLabel")).toBeVisible();
        await expect(page.locator(".sidebarResizer")).toBeHidden();

        // still hidden after a reload
        await page.reload();
        await page.waitForFunction(() => (window as any).__app?.mouse != null);
        expect((await widths(page)).canvasWidth).toBe(1200);

        // the tab brings it back docked, at the width it had before
        await page.locator(".triggerLabel").click();
        w = await widths(page);
        expect(w.sidebar).toBe(166);
        expect(w.canvasWidth).toBe(1200 - 166);
        await expect(page.locator(".triggerLabel")).toBeHidden();
        expect(await page.evaluate(() => localStorage.getItem("sidebarCollapsed"))).toBe("false");
    });

    test("double-clicking the edge goes back to the default width", async ({ sim, page }) => {
        await dragEdge(page, -80);
        expect((await widths(page)).sidebar).toBe(246);
        await page.locator(".sidebarResizer").dblclick();
        const w = await widths(page);
        expect(w.sidebar).toBe(166);
        expect(w.canvasWidth).toBe(1200 - 166);
        expect(w.stored).toBeNull();
    });
});
