// The audio output's volume slider in the sidebar, and the monostable's optional reset pin.

import { test, expect } from "./fixtures";

const audio = (extra = "") => `<cir f="1" ts="0.0000156" ic="10" cb="50" pb="50" vr="5" mts="5e-11">` +
    `<aout x="176 128 272 128" f="0" du="0.1" sa="8000" la="1"${extra}/></cir>`;

for (const width of [1400, 640]) {
    test.describe(`audio output, window ${width}px wide`, () => {
        test.use({ viewport: { width, height: 800 }, circuit: audio(' vo="0.5"') });

        test("volume slider is loaded, fits in the sidebar, sets the playback volume and is saved", async ({ sim, page }) => {
            const row = page.locator(".audioControls");
            const slider = row.locator("input[type=range]");
            await expect(slider).toHaveValue("0.5");
            const panel = (await page.locator(".verticalPanel").boundingBox())!;
            const s = (await slider.boundingBox())!;
            expect(s.width).toBeGreaterThan(20);
            expect(s.x + s.width).toBeLessThanOrEqual(panel.x + panel.width);

            // pretend something was recorded, and play it
            await page.evaluate(() => {
                const a = (window as any).__app.elmList[0];
                a.data = a.data.map((_: number, i: number) => Math.sin(i / 3));
                a.dataFull = true;
            });
            await row.locator("button").click();
            const volume = () => page.evaluate(() => (document as any).audioObject.volume);
            expect(await volume()).toBeCloseTo(.25);
            await slider.fill("0.8");
            expect(await volume()).toBeCloseTo(.64);
            expect(await sim.dump()).toContain('vo="0.8"');

            await page.evaluate(() => (window as any).__app.elmList[0].delete());
            await expect(row).toHaveCount(0);
        });
    });
}

test.describe("full volume", () => {
    test.use({ circuit: audio() });
    test("isn't saved, since it's the default", async ({ sim, page }) => {
        await expect(page.locator(".audioControls input")).toHaveValue("1");
        expect(await sim.dump()).not.toContain("vo=");
    });
});

test.describe("monostable", () => {
    test.use({ circuit: "$ 1 5.0E-6 10 50 5.0\n194 208 128 272 128 0 false 0.01\n" });

    test("reset pin can be added in the properties, and is saved", async ({ sim, page }) => {
        await sim.clickElm(208, 128);
        const posts = () => page.evaluate(() => (window as any).__app.elmList[0].getPostCount());
        expect(await posts()).toBe(3);
        await page.evaluate(() => { const app = (window as any).__app; app.commands.doEdit(app.elmList[0]); });
        await sim.dialog.getByText("Reset Pin").click();
        await sim.dialog.getByRole("button", { name: "OK" }).click();
        expect(await posts()).toBe(4);
        await sim.analyzed();
        const dump = await sim.dump();
        await page.evaluate(d => (window as any).__app.loader.readCircuit(d), dump);
        await expect.poll(posts).toBe(4);
    });
});
