// The UI theme: the menus, sidebar, toolbar and dialogs follow the system's light/dark setting,
// or the theme picked in Options > UI Theme. Text has to stay readable in both, which these
// tests measure as WCAG contrast ratios (4.5 is the minimum for normal text).

import { test, expect } from "./fixtures";
import type { Locator, Page } from "@playwright/test";

const MIN_CONTRAST = 4.5;

// The lowest contrast ratio of any visible text inside `root`, against the background it is
// drawn on (the nearest ancestor with an opaque background), with the text that has it.
async function lowestContrast(root: Locator): Promise<{ ratio: number; text: string; count: number }> {
    return root.evaluate((rootEl: Element) => {
        const parse = (c: string) => {
            const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
            if (!m) throw new Error("can't parse color " + c);
            return { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] };
        };
        const lum = (c: { r: number; g: number; b: number }) => {
            const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
            return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
        };
        const background = (el: Element | null) => {
            for (; el; el = el.parentElement) {
                const c = parse(getComputedStyle(el).backgroundColor);
                if (c.a > 0.5) return c;
            }
            return parse(getComputedStyle(document.body).backgroundColor);
        };
        let worst = { ratio: Infinity, text: "", count: 0 };
        const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const el = n.parentElement!;
            const text = n.textContent!.trim();
            // hidden text, and the dimmed label of a control that is off (WCAG exempts that)
            if (!text || el.closest("[style*='visibility: hidden'], [style*='visibility:hidden'], .disabled, .menuItemDisabled"))
                continue;
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === "hidden")
                continue;
            const l1 = lum(parse(getComputedStyle(el).color)), l2 = lum(background(el));
            const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
            worst.count++;
            if (ratio < worst.ratio)
                worst = { ratio, text, count: worst.count };
        }
        return worst;
    });
}

const luminanceOf = (page: Page, selector: string) => page.evaluate((sel: string) => {
    const m = getComputedStyle(document.querySelector(sel)!).backgroundColor.match(/[\d.]+/g)!.map(Number);
    const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]);
}, selector);

// picks a menu item, like Sim.menu(), but also check items (Sim.menu() can't click those:
// their text includes their check mark, even when the mark is hidden)
async function menu(page: Page, top: string, ...path: string[]) {
    await page.locator(`xpath=//td[contains(@class,"gwt-MenuItem")][normalize-space(text())="${top}"]`).click();
    for (let i = 0; i < path.length - 1; i++)
        await page.locator(`xpath=//li[contains(@class,"hasSubmenu")][text()[normalize-space()="${path[i]}"]]`).hover();
    await page.locator(".menuDropdown:visible").last()
        .locator("li.menuItem", { hasText: new RegExp(`^\\W*${path[path.length - 1]}$`) }).click();
}

const pickTheme = (page: Page, name: "Follow System" | "Light" | "Dark") => menu(page, "Options", "UI Theme", name);

const theme = (page: Page) => page.evaluate(() => ({
    attr: document.documentElement.dataset.theme ?? null,
    scheme: getComputedStyle(document.documentElement).colorScheme,
    stored: localStorage.getItem("uiTheme"),
}));

for (const scheme of ["light", "dark"] as const) {
    test.describe(`system in ${scheme} mode`, () => {
        test.use({ colorScheme: scheme });

        test("the UI follows the system", async ({ sim, page }) => {
            expect((await theme(page)).scheme).toBe(scheme);
            const l = await luminanceOf(page, ".verticalPanel");
            if (scheme === "dark") expect(l).toBeLessThan(0.05);
            else expect(l).toBeGreaterThan(0.85);
        });

        test("sidebar, menu bar and toolbar text is readable", async ({ sim, page }) => {
            // the toolbar is off for a circuit given in the URL; its only text is the label
            // that hovering over a button shows
            await menu(page, "Options", "Toolbar");
            await page.locator(".toolbarButton").nth(12).hover();
            for (const sel of [".verticalPanel", ".gwt-MenuBar-horizontal", ".toolbar"]) {
                const w = await lowestContrast(page.locator(sel));
                expect(w.count, `text in ${sel}`).toBeGreaterThan(0);
                expect(w.ratio, `"${w.text}" in ${sel}`).toBeGreaterThanOrEqual(MIN_CONTRAST);
            }
        });

        test("menu text is readable", async ({ sim, page }) => {
            await page.locator(`xpath=//td[contains(@class,"gwt-MenuItem")][normalize-space(text())="Options"]`).click();
            const w = await lowestContrast(page.locator(".menuDropdown:visible").last());
            expect(w.count).toBeGreaterThan(5);
            expect(w.ratio, `"${w.text}"`).toBeGreaterThanOrEqual(MIN_CONTRAST);
        });

        test.describe("with a resistor", () => {
            test.use({ circuit: "$ 1 5.0E-6 10 50 5.0\nr 256 176 256 304 0 100.0\n" });

            test("edit dialog text is readable", async ({ sim, page }) => {
                await sim.dblclick(256, 240);
                await expect(sim.dialog).toBeVisible();
                const w = await lowestContrast(sim.dialog);
                expect(w.count).toBeGreaterThan(2);
                expect(w.ratio, `"${w.text}"`).toBeGreaterThanOrEqual(MIN_CONTRAST);
                const field = await sim.field("Resistance (ohms)").evaluate((el: Element) => {
                    const s = getComputedStyle(el);
                    return { color: s.color, background: s.backgroundColor };
                });
                expect(field.color).not.toBe(field.background);
            });
        });
    });
}

test.describe("picking a theme", () => {
    test.use({ colorScheme: "light" });

    test("Options > UI Theme > Dark overrides a light system, and is remembered", async ({ sim, page }) => {
        expect(await theme(page)).toEqual({ attr: null, scheme: "light", stored: null });
        await pickTheme(page, "Dark");
        expect(await theme(page)).toEqual({ attr: "dark", scheme: "dark", stored: "dark" });
        expect(await luminanceOf(page, ".verticalPanel")).toBeLessThan(0.05);
        const w = await lowestContrast(page.locator(".verticalPanel"));
        expect(w.ratio, `"${w.text}"`).toBeGreaterThanOrEqual(MIN_CONTRAST);

        await page.reload();
        await page.waitForFunction(() => (window as any).__app?.mouse != null);
        expect(await theme(page)).toEqual({ attr: "dark", scheme: "dark", stored: "dark" });

        await pickTheme(page, "Follow System");
        expect(await theme(page)).toEqual({ attr: null, scheme: "light", stored: "system" });
    });

    test("exactly one theme is checked in the menu", async ({ sim, page }) => {
        const checked = () => page.evaluate(() => {
            const m = (window as any).__app.menus;
            return [m.themeSystemCheckItem, m.themeLightCheckItem, m.themeDarkCheckItem].map((c: any) => c.getState());
        });
        expect(await checked()).toEqual([true, false, false]);
        await pickTheme(page, "Light");
        expect(await checked()).toEqual([false, true, false]);
        // clicking the checked one again keeps it checked
        await pickTheme(page, "Light");
        expect(await checked()).toEqual([false, true, false]);
        await pickTheme(page, "Dark");
        expect(await checked()).toEqual([false, false, true]);
    });

    test("?theme=dark applies to that page only", async ({ page }) => {
        await page.goto("circuitjs.html?uitest=1&running=false&startCircuit=blank.txt&theme=dark");
        await page.waitForFunction(() => (window as any).__app?.mouse != null);
        expect(await theme(page)).toEqual({ attr: "dark", scheme: "dark", stored: null });
    });

    test("the sidebar sliders are repainted in the theme's colors", async ({ sim, page }) => {
        // the pixel in the middle of the Simulation Speed slider's track, left of the handle
        // (the filled part) and right of it (the empty track), and a corner (background)
        const pixels = () => page.evaluate(() => {
            const c = document.querySelectorAll("canvas.sliderBar")[0] as HTMLCanvasElement;
            const g = c.getContext("2d")!;
            const y = Math.floor(c.height / 2);
            const at = (x: number, y: number) => Array.from(g.getImageData(x, y, 1, 1).data);
            const css = getComputedStyle(c);
            return {
                corner: at(0, 0),
                track: at(c.width - Math.floor(c.width / 5), y),
                trackVar: css.getPropertyValue("--slider-track").trim(),
            };
        });
        const hex = (p: number[]) => "#" + p.slice(0, 3).map(v => v.toString(16).padStart(2, "0")).join("");

        const light = await pixels();
        expect(light.corner[3], "background is transparent").toBe(0);
        expect(hex(light.track)).toBe(light.trackVar);

        await pickTheme(page, "Dark");
        const dark = await pixels();
        expect(dark.trackVar).not.toBe(light.trackVar);
        expect(hex(dark.track)).toBe(dark.trackVar);
    });
});

test("a slider's step button is dimmed when the value can't go further that way", async ({ sim, page }) => {
    // the color at the tip of each chevron of the Simulation Speed slider, and whether it's
    // closer to the normal arrow color or to the dimmed one
    const arrows = () => page.evaluate(() => {
        const c = document.querySelectorAll("canvas.sliderBar")[0] as HTMLCanvasElement;
        const g = c.getContext("2d")!;
        const css = getComputedStyle(c);
        const rgb = (name: string) => {
            const h = css.getPropertyValue(name).trim();
            return [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16));
        };
        const normal = rgb("--slider-arrow"), dimmed = rgb("--slider-disabled");
        const k = c.width / c.clientWidth;   // device pixels per CSS pixel
        const edge = 16;                     // HMARGIN + SCROLLHEIGHT
        const look = (cssX: number) => {
            const p = g.getImageData(Math.round(cssX * k), Math.round(7 * k), 1, 1).data;
            const d = (q: number[]) => q.reduce((s, v, i) => s + (v - p[i]) ** 2, 0);
            return d(normal) < d(dimmed) ? "normal" : "dimmed";
        };
        // the chevron tips: left one points left, right one points right
        return { left: look(edge / 2 - 2), right: look(c.clientWidth - edge / 2 + 2) };
    });
    const set = (v: number) => page.evaluate(v => (window as any).__app.ui.speedBar.setValue(v), v);

    await set(100);
    expect(await arrows()).toEqual({ left: "normal", right: "normal" });
    await set(-1000);
    expect(await arrows()).toEqual({ left: "dimmed", right: "normal" });
    await set(1000);
    expect(await arrows()).toEqual({ left: "normal", right: "dimmed" });
});
