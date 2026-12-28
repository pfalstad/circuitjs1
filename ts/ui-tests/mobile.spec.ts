// UI tests of the touch UI (mobile.html), on an emulated iPhone. Touches are sent with the
// Chrome DevTools protocol (Input.dispatchTouchEvent), which gives real multi-touch.
//
// The app is reached through window.__app, which startup.ts sets when the URL has ?uitest.

import { test, expect, devices, type Page, type CDPSession } from "@playwright/test";

const { defaultBrowserType: _ignored, ...iPhone } = devices["iPhone 13"];
test.use({ ...iPhone, deviceScaleFactor: 1 });

type Pt = [number, number];

class Touch {
    constructor(readonly page: Page, readonly cdp: CDPSession) {}

    static async create(page: Page): Promise<Touch> {
        return new Touch(page, await page.context().newCDPSession(page));
    }

    private send(type: "touchStart" | "touchMove" | "touchEnd", pts: Pt[]) {
        return this.cdp.send("Input.dispatchTouchEvent", {
            type, touchPoints: pts.map((p, i) => ({ x: p[0], y: p[1], id: i })),
        });
    }

    async tap(p: Pt) {
        await this.send("touchStart", [p]);
        await this.send("touchEnd", []);
    }

    async drag(a: Pt, b: Pt, steps = 10) {
        await this.send("touchStart", [a]);
        for (let i = 1; i <= steps; i++) {
            await this.send("touchMove", [[a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps]]);
            await this.page.waitForTimeout(20);
        }
        await this.send("touchEnd", []);
    }

    async pinch(c: Pt, d0: number, d1: number, steps = 10) {
        const pts = (d: number): Pt[] => [[c[0] - d / 2, c[1]], [c[0] + d / 2, c[1]]];
        await this.send("touchStart", pts(d0));
        for (let i = 1; i <= steps; i++)
            await this.send("touchMove", pts(d0 + (d1 - d0) * i / steps));
        await this.send("touchEnd", []);
    }
}

async function open(page: Page, query = "", minElms = 1): Promise<string[]> {
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto("mobile.html?uitest=1" + query);
    await page.waitForFunction(n => (window as any).__app?.mouse != null && (window as any).__app.elmList.length >= n, minElms);
    // (the circuit is loaded after the app starts)
    await expect(page.locator(".mTitle")).not.toHaveText(/^CircuitJS/);
    return errors;
}

// page coordinates of a point in the circuit
function toPage(page: Page, x: number, y: number): Promise<Pt> {
    return page.evaluate(([x, y]) => {
        const app = (window as any).__app;
        const r = app.ui.cv.getBoundingClientRect();
        const t = app.transform;
        return [r.left + x * t[0] + t[4], r.top + y * t[3] + t[5]] as [number, number];
    }, [x, y]);
}

// page coordinates of the middle of the n-th element of the given class
async function elmCenter(page: Page, cls: string, n = 0): Promise<Pt> {
    const g = await page.evaluate(([cls, n]) => {
        const e = (window as any).__app.elmList.filter((e: any) => e.constructor.name === cls)[n];
        return [(e.x + e.x2) / 2, (e.y + e.y2) / 2];
    }, [cls, n] as const);
    return toPage(page, g[0], g[1]);
}

test.skip(({ browserName }) => browserName !== "chromium", "uses the Chrome DevTools protocol for touches");

test("loads, with the canvas between the bars and no errors", async ({ page }) => {
    const errors = await open(page);
    await expect(page.locator(".mTopBar")).toBeVisible();
    await expect(page.locator(".mBottomBar").first()).toBeVisible();
    await expect(page.locator(".menuBar, .mainToolbar").first()).toBeHidden();
    const geo = await page.evaluate(() => {
        const cv = (window as any).__app.ui.cv.getBoundingClientRect();
        const top = document.querySelector(".mTopBar")!.getBoundingClientRect();
        const bottom = document.querySelector(".mBottomBar")!.getBoundingClientRect();
        return { cvTop: cv.top, cvBottom: cv.bottom, cvWidth: cv.width, top: top.bottom, bottom: bottom.top };
    });
    expect(geo.cvTop).toBeCloseTo(geo.top, 0);
    expect(geo.cvBottom).toBeCloseTo(geo.bottom, 0);
    expect(geo.cvWidth).toBe(390);
    expect(errors).toEqual([]);
});

test("the circuit list loads Voltage Divider", async ({ page }) => {
    await open(page);
    await page.locator(".mTitle").tap();
    await page.locator(".mSearch").fill("voltage divider");
    await page.locator(".mRow", { hasText: "Voltage Divider" }).first().tap();
    await expect(page.locator(".mTitle")).toContainText("Voltage Divider");
    await expect(page.locator(".mSheet")).toBeHidden();
    await expect.poll(() => page.evaluate(() =>
        (window as any).__app.elmList.filter((e: any) => e.constructor.name === "ResistorElm").length)).toBe(6);
});

test("tapping a resistor opens its sheet; the slider changes it; undo restores it", async ({ page }) => {
    await open(page, "&startCircuit=ohms.txt");
    const touch = await Touch.create(page);
    // a little off the resistor: a fingertip doesn't have to hit it exactly
    const c = await elmCenter(page, "ResistorElm");
    await touch.tap([c[0], c[1] + 10]);
    await expect(page.locator(".mSheet")).toBeVisible();
    await expect(page.locator(".mSheetTitle")).toHaveText("Resistor");
    await expect(page.locator(".mInfo")).toContainText("I =");

    const r = () => page.evaluate(() => (window as any).__app.elmList.find((e: any) => e.constructor.name === "ResistorElm").resistance);
    const before = await r();
    await page.locator(".mSlider").first().evaluate((s: HTMLInputElement) => {
        s.value = String(Number(s.value) + 200);
        s.dispatchEvent(new Event("input"));
        s.dispatchEvent(new Event("change"));
    });
    const after = await r();
    expect(after).toBeGreaterThan(before);
    await expect(page.locator(".mValue").first()).not.toHaveValue("");

    await page.locator(".mStep", { hasText: "+" }).first().tap();
    expect(await r()).toBeGreaterThan(after);

    await page.locator(".mValue").first().fill("2k2");
    await page.locator(".mValue").first().press("Enter");
    await expect.poll(r).toBe(2200);

    // undo is in the edit bar
    await page.locator(".mBarBtn", { hasText: "Edit" }).tap();
    await page.locator(".mEditBar .mBarBtn", { hasText: "Undo" }).tap();
    expect(await r()).not.toBe(2200);
});

test("tapping a switch toggles it", async ({ page }) => {
    await open(page, "&startCircuit=lrc.txt");
    const touch = await Touch.create(page);
    const pos = () => page.evaluate(() => (window as any).__app.elmList.find((e: any) => e.constructor.name === "SwitchElm").position);
    const p0 = await pos();
    await touch.tap(await elmCenter(page, "SwitchElm"));
    await expect.poll(pos).not.toBe(p0);
});

test("pinching zooms around the fingers, and dragging pans", async ({ page }) => {
    await open(page);
    const touch = await Touch.create(page);
    const t0: number[] = await page.evaluate(() => (window as any).__app.transform.slice());
    const c: Pt = [195, 300];
    await touch.pinch(c, 100, 200);
    const t1: number[] = await page.evaluate(() => (window as any).__app.transform.slice());
    expect(t1[0]).toBeCloseTo(Math.min(t0[0] * 2, 2.5), 2);
    // the circuit point under the fingers stays there
    const cvTop = await page.evaluate(() => (window as any).__app.ui.cv.getBoundingClientRect().top);
    const g0 = (c[0] - t0[4]) / t0[0], g1 = (c[0] - t1[4]) / t1[0];
    expect(g1).toBeCloseTo(g0, 1);
    expect((c[1] - cvTop - t1[5]) / t1[0]).toBeCloseTo((c[1] - cvTop - t0[5]) / t0[0], 1);

    await touch.drag([200, 300], [240, 360]);
    const t2: number[] = await page.evaluate(() => (window as any).__app.transform.slice());
    expect(t2[4] - t1[4]).toBeCloseTo(40, 0);
    expect(t2[5] - t1[5]).toBeCloseTo(60, 0);
});

test("in edit mode, a resistor can be added from the palette and wired up", async ({ page }) => {
    await open(page, "&startCircuit=blank.txt", 0);
    const touch = await Touch.create(page);
    const count = () => page.evaluate(() => (window as any).__app.elmList.length);
    await page.locator(".mBarBtn", { hasText: "Edit" }).tap();
    const n0 = await count();
    await page.locator(".mEditBar .mBarBtn", { hasText: "Add" }).tap();
    await page.locator(".mTile", { hasText: "Resistor" }).tap();
    await expect(page.locator(".mModeBar")).toBeVisible();
    await touch.tap([150, 200]);
    await expect.poll(count).toBe(n0 + 1);
    // its sheet opens, to set its value
    await expect(page.locator(".mSheetTitle")).toHaveText("Resistor");
    await page.locator(".mSheetClose").tap();

    // draw a wire from one of its ends
    await page.locator(".mEditBar .mBarBtn", { hasText: "Wire" }).tap();
    const end = await page.evaluate(() => {
        const e = (window as any).__app.elmList.at(-1);
        return [e.x2, e.y2];
    });
    const a = await toPage(page, end[0], end[1]);
    await touch.drag([a[0] + 4, a[1] + 4], [a[0] + 4, a[1] + 120]);
    await expect.poll(count).toBe(n0 + 2);
    const wire = await page.evaluate(() => {
        const e = (window as any).__app.elmList.at(-1);
        return [e.constructor.name, e.x, e.y];
    });
    // it starts exactly on the resistor's end, though the finger was a bit off
    expect(wire).toEqual(["WireElm", end[0], end[1]]);
    await page.locator(".mModeBar .mChip", { hasText: "Done" }).tap();

    // move the resistor with a finger, and undo that
    const pos = () => page.evaluate(() => {
        const e = (window as any).__app.elmList.find((e: any) => e.constructor.name === "ResistorElm");
        return [e.x, e.y];
    });
    const p0 = await pos();
    const c = await elmCenter(page, "ResistorElm");
    await touch.drag([c[0], c[1] + 5], [c[0] + 80, c[1] + 85], 12);
    await expect.poll(pos).not.toEqual(p0);
    await page.locator(".mEditBar .mBarBtn", { hasText: "Undo" }).tap();
    await expect.poll(pos).toEqual(p0);
});

test("a potentiometer and a variable rail have their slider in the sheet", async ({ page }) => {
    for (const [circuit, cls, prop] of [["pot.txt", "PotElm", "resistance1"], ["ohms.txt", "VarRailElm", "frequency"]]) {
        await open(page, "&startCircuit=" + circuit);
        await page.waitForFunction(c => (window as any).__app.elmList.some((e: any) => e.constructor.name === c), cls);
        const value = () => page.evaluate(([cls, prop]) =>
            (window as any).__app.elmList.find((e: any) => e.constructor.name === cls)[prop], [cls, prop]);
        await page.evaluate(cls => {
            const app = (window as any).__app;
            app.ui.shell.openElement(app.elmList.find((e: any) => e.constructor.name === cls));
        }, cls);
        const slider = page.locator(".mPanelSlider .mSlider");
        await expect(slider).toBeVisible();
        const setSlider = (v: string) => slider.evaluate((s: HTMLInputElement, v) => {
            s.value = v;
            s.dispatchEvent(new Event("input"));
            s.dispatchEvent(new Event("change"));
        }, v);
        await setSlider("20");
        // (the element's value changes when the circuit is next analyzed)
        await page.waitForTimeout(300);
        const low = await value();
        await setSlider("80");
        await expect.poll(value).toBeGreaterThan(low);
        await page.locator(".mPanelSlider .mStep", { hasText: "+" }).tap();
        await expect(slider).toHaveValue("81");

        // undo goes back one change at a time
        await page.locator(".mBarBtn", { hasText: "Edit" }).tap();
        await page.locator(".mEditBar .mBarBtn", { hasText: "Undo" }).tap();
        await expect(slider).toHaveValue("80");
        await page.locator(".mEditBar .mBarBtn", { hasText: "Undo" }).tap();
        await expect(slider).toHaveValue("20");
    }
});

test("undoing the removal of a scope doesn't undo the edit before it", async ({ page }) => {
    await open(page, "&startCircuit=lrc.txt");
    const state = () => page.evaluate(() => {
        const app = (window as any).__app;
        return [app.elmList.find((e: any) => e.constructor.name === "ResistorElm").resistance, app.scopeManager.scopeCount];
    });
    await expect.poll(state).toEqual([10, 3]);
    await page.evaluate(() => {
        const app = (window as any).__app;
        app.ui.shell.setMode("edit");
        app.ui.shell.openElement(app.elmList.find((e: any) => e.constructor.name === "ResistorElm"));
    });
    await page.locator(".mValue").first().fill("777");
    await page.locator(".mValue").first().press("Enter");
    await expect.poll(state).toEqual([777, 3]);
    await page.waitForTimeout(300);
    await page.evaluate(() => (window as any).__app.ui.shell.openScope(0));
    await page.locator(".mScopeSheet .mAction", { hasText: "Remove" }).tap();
    await expect.poll(state).toEqual([777, 2]);
    await page.waitForTimeout(300);
    const undo = page.locator(".mEditBar .mBarBtn", { hasText: "Undo" });
    await undo.tap();
    await expect.poll(state).toEqual([777, 3]);
    await page.waitForTimeout(300);
    await undo.tap();
    await expect.poll(state).toEqual([10, 3]);
});

for (const [circuit, cls] of [["lrc.txt", "SwitchElm"], ["fulladd.txt", "LogicInputElm"]])
    test(`dragging a ${cls} in edit mode moves it without toggling it`, async ({ page }) => {
        await open(page, "&startCircuit=" + circuit);
        await page.waitForFunction(c => (window as any).__app.elmList.some((e: any) => e.constructor.name === c), cls);
        const touch = await Touch.create(page);
        await page.locator(".mBarBtn", { hasText: "Edit" }).tap();
        const state = () => page.evaluate(cls => {
            const e = (window as any).__app.elmList.find((e: any) => e.constructor.name === cls);
            return { x: e.x, y: e.y, position: e.position };
        }, cls);
        const s0 = await state();
        const g = await page.evaluate(cls => {
            const r = (window as any).__app.elmList.find((e: any) => e.constructor.name === cls).getSwitchRect();
            return [r.x + r.width / 2, r.y + r.height / 2];
        }, cls);
        const c = await toPage(page, g[0], g[1]);
        await touch.drag(c, [c[0] + 50, c[1] + 50]);
        await expect.poll(async () => (await state()).x).toBeGreaterThan(s0.x);
        expect((await state()).position).toBe(s0.position);
        await page.locator(".mEditBar .mBarBtn", { hasText: "Undo" }).tap();
        await expect.poll(state).toEqual(s0);
    });

test("the scopes use the whole width", async ({ page }) => {
    await open(page, "&startCircuit=lrc.txt");
    await expect.poll(() => page.evaluate(() => {
        const app = (window as any).__app;
        const r = app.scopeManager.scopes[app.scopeManager.scopeCount - 1].rect;
        return app.ui.canvasWidth - (r.x + r.width);
    })).toBeLessThan(20);
});

test("held sideways, the bars are at the sides and the sheet is a panel", async ({ page }) => {
    await open(page, "&startCircuit=lrc.txt");
    await page.setViewportSize({ width: 750, height: 342 });
    const canvas = () => page.evaluate(() => {
        const r = (window as any).__app.ui.cv.getBoundingClientRect();
        return [r.left, r.top, r.right, r.bottom];
    });
    await expect.poll(canvas).toEqual([48, 0, 690, 342]);

    // tapping an element opens its sheet beside it, and closing that puts the circuit back
    const touch = await Touch.create(page);
    const transform = () => page.evaluate(() => (window as any).__app.transform.slice());
    const t0 = await transform();
    await touch.tap(await elmCenter(page, "InductorElm"));
    await expect(page.locator(".mSheetTitle")).toHaveText("Inductor");
    const sheet = (await page.locator(".mSheet").boundingBox())!;
    expect(sheet.y).toBe(0);
    expect(sheet.height).toBe(342);
    expect((await elmCenter(page, "InductorElm"))[0]).toBeLessThan(sheet.x);
    await page.locator(".mSheetClose").tap();
    expect(await transform()).toEqual(t0);

    // dragging still follows the finger
    await page.locator(".mBarBtn", { hasText: "Edit" }).tap();
    await expect(page.locator(".toast")).toHaveText("Drag an element to move it");
    const c = await elmCenter(page, "InductorElm");
    await touch.drag(c, [c[0] - 60, c[1]]);
    const moved = await elmCenter(page, "InductorElm");
    expect(Math.abs(moved[0] - (c[0] - 60))).toBeLessThan(12);

    // and upright again
    await page.setViewportSize({ width: 390, height: 664 });
    await expect.poll(async () => (await canvas())[2]).toBe(390);
    await expect(page.locator(".mTopBar .mTitle")).toBeVisible();
});

test("Save As shares the circuit as a file, or offers a download", async ({ page }) => {
    await open(page, "&startCircuit=lrc.txt");
    const save = async () => {
        await page.locator(".mTopBar .mIconBtn[aria-label=Menu]").tap();
        await page.locator(".mRow", { hasText: "Save As..." }).tap();
    };
    await page.evaluate(() => {
        const nav = navigator as any;
        nav.canShare = () => true;
        nav.share = async (d: any) => { (window as any).__shared = [d.files[0].name, await d.files[0].text()]; };
    });
    await save();
    await expect(page.locator(".mSheet")).toBeHidden();
    const [name, text] = await page.evaluate(() => (window as any).__shared);
    expect(name).toBe("lrc.txt");
    expect(text).toContain("<cir");

    await page.evaluate(() => { (navigator as any).canShare = () => false; });
    await save();
    const download = page.waitForEvent("download");
    await page.locator(".circuitDialog").getByRole("button", { name: "OK" }).tap();
    expect((await download).suggestedFilename()).toMatch(/\.txt$/);
});

test("the language comes from the same setting and catalogs as the desktop page", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("language", "de"));
    await open(page);
    const edit = page.locator(".mBarBtn").nth(3);
    await expect(edit).toContainText("Bearbeiten");
    await edit.tap();
    await page.locator(".mEditBar .mBarBtn").first().tap();
    await expect(page.locator(".mTile", { hasText: "Widerstand" })).toBeVisible();

    await open(page, "&lang=pl");
    await expect(page.locator(".mBarBtn").nth(1)).toContainText("Wyśrodkuj");
});

test("the fields and dialogs are dark, whatever the desktop page's theme is", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript(() => localStorage.setItem("uiTheme", "light"));
    await open(page);
    const background = (sel: string) => page.locator(sel).first().evaluate(e =>
        Math.max(...getComputedStyle(e).backgroundColor.match(/\d+/g)!.slice(0, 3).map(Number)));
    await page.locator(".mTitle").tap();
    await expect(page.locator(".mSearch")).toBeVisible();
    expect(await background(".mSearch")).toBeLessThan(80);
    await page.evaluate(() => {
        const app = (window as any).__app;
        app.ui.shell.closeSheet();
        app.commands.doEdit(app.elmList.find((e: any) => e.constructor.name === "ResistorElm"));
    });
    await expect(page.locator(".circuitDialog")).toBeVisible();
    expect(await background(".circuitDialog")).toBeLessThan(80);
    // the desktop page's setting is left alone
    expect(await page.evaluate(() => localStorage.getItem("uiTheme"))).toBe("light");
});

test("overload settings stay in sync and component limits can be edited by touch", async ({ page }) => {
    await open(page, "&startCircuit=ohms.txt");
    await page.locator('.mTopBar [aria-label="Menu"]').tap();
    const warnings = page.getByLabel("Show Overload Warnings");
    const failures = page.getByLabel("Simulate Component Failures");
    await failures.tap();
    await expect(warnings).toBeChecked();
    await warnings.tap();
    await expect(failures).not.toBeChecked();
    await warnings.tap();
    await page.locator(".mSheetClose").tap();
    const touch = await Touch.create(page);
    await touch.tap(await elmCenter(page, "ResistorElm"));
    const limit = page.getByLabel("Power Warning (W)").and(page.locator(".mValue"));
    await limit.fill("125m");
    await limit.press("Enter");
    await expect.poll(() => page.evaluate(() => {
        const part = (window as any).__app.elmList.find((e: any) => e.isResistorElm());
        return part.ratingLimit(part.getRatings()[0]);
    })).toBe(.125);
});
