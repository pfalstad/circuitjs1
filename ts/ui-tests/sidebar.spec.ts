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
