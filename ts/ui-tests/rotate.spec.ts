// Rotating and mirroring: doing it repeatedly shouldn't make elements drift.

import { test, expect } from "./fixtures";

// commands that should leave everything as it was
const ROUND_TRIPS = [
    ["rotateCW", "rotateCW", "rotateCW", "rotateCW"],
    ["rotateCCW", "rotateCCW", "rotateCCW", "rotateCCW"],
    ["rotateCW", "rotateCCW"],
    ["rotateCCW", "rotateCW"],
    ["mirrorX", "mirrorX"],
    ["mirrorY", "mirrorY"],
];

test("a gate whose center is off the grid stays in place", async ({ sim, page }) => {
    const r = await page.evaluate(() => {
        const app = (window as any).__app;
        app.elmList.push(Object.assign(app.constructElement("AndGateElm", 240, 208), { x2: 128, y2: 208 }));
        const e = app.elmList[0];
        e.setPoints();
        const seen = new Set<string>();
        for (let i = 0; i < 40; i++) {
            app.commands.rotateCW();
            seen.add([e.x, e.y, e.x2, e.y2].join());
        }
        return { seen: [...seen], onGrid: [...seen].every(s => s.split(",").every(v => +v % 16 === 0)) };
    });
    expect(r.seen.length).toBe(4);
    expect(r.seen).toContain("240,208,128,208");
    expect(r.onGrid).toBe(true);
});

test("round trips put every kind of element back, alone or in a group", async ({ sim, page }) => {
    const bad = await page.evaluate(async trips => {
        const app = (window as any).__app, bad: string[] = [];
        app.constructor.preloadClass("BoxElm");
        while (!app.constructor.isClassLoaded("BoxElm"))
            await new Promise(r => setTimeout(r, 20));
        let tested = 0;
        // where the terminals are, or the end points for things without any
        const state = () => JSON.stringify(app.elmList.map((e: any) => {
            const n = e.getPostCount();
            if (n === 0)
                return [e.x, e.y, e.x2, e.y2];
            return Array.from({ length: n }, (_, i) => e.getPost(i)).map((p: any) => [p.x, p.y]);
        }));
        for (const cls of app.classToLabelMap.keys()) {
            if (/^(Drag|Select|RoutedWire)/.test(cls))
                continue;       // modes, and wires that find a new route when they're moved
            await app.constructor.preloadClass(cls);
            for (let i = 0; i < 100 && !app.constructor.isClassLoaded(cls); i++)
                await new Promise(r => setTimeout(r, 20));
            // 112 x 0 has its center off the grid; 96 x 0 on it
            for (const len of [112, 96]) {
                for (const group of [false, true, "box"]) {
                    let e: any;
                    try {
                        e = app.constructElement(cls, 160, 160);
                        if (e == null) continue;
                        e.drag(160 + len, 160);
                    } catch (ex) { bad.push(cls + ": " + ex); continue; }
                    app.elmList.length = 0;
                    app.elmList.push(e);
                    if (group)
                        for (const [x, y] of [[320, 240], [48, 352]]) {
                            const r = app.constructElement("ResistorElm", x, y);
                            r.drag(x + 80, y);
                            app.elmList.push(r);
                        }
                    // (one that isn't on the grid)
                    if (group === "box") {
                        const b = app.constructElement("BoxElm", 0, 0);
                        Object.assign(b, { x: 35, y: 21, x2: 500, y2: 402 });
                        b.setPoints();
                        app.elmList.push(b);
                    }
                    for (const c of app.elmList)
                        c.setSelected(true);
                    for (const trip of trips) {
                        const allowed = app.commands.getFlipsAllowed(null);
                        if (!(trip[0].startsWith("rotate") ? allowed.rotate : allowed[trip[0]]))
                            continue;
                        const before = state();
                        for (const c of trip)
                            app.commands[c]();
                        tested++;
                        if (state() !== before)
                            bad.push([cls, len, group, trip[0], trip.length, before, state()].join(" "));
                    }
                }
            }
        }
        app.elmList.length = 0;
        if (tested < 1000)
            bad.push("only tested " + tested);
        return bad;
    }, ROUND_TRIPS);
    expect(bad).toEqual([]);
});

test("a switch with any number of poles rotates in place", async ({ sim, page }) => {
    const r = await page.evaluate(trips => {
        const app = (window as any).__app;
        return app.constructor.preloadClass("DPDTSwitchElm"), new Promise<string[]>(async done => {
            while (!app.constructor.isClassLoaded("DPDTSwitchElm"))
                await new Promise(r => setTimeout(r, 20));
            const bad: string[] = [];
            for (const poles of [1, 2, 3, 4]) {
                const e = app.constructElement("DPDTSwitchElm", 160, 160);
                e.poleCount = poles;
                e.allocNodes();
                e.drag(256, 160);
                app.elmList.splice(0, app.elmList.length, e);
                const posts = () => JSON.stringify(Array.from({ length: poles * 3 }, (_, i) => e.getPost(i)).map((p: any) => [p.x, p.y]));
                for (const trip of trips) {
                    const before = posts();
                    for (const c of trip)
                        app.commands[c]();
                    if (posts() !== before)
                        bad.push(poles + " " + trip[0] + " " + before + " " + posts());
                }
            }
            app.elmList.length = 0;
            done(bad);
        });
    }, ROUND_TRIPS);
    expect(r).toEqual([]);
});

for (const grid of [16, 8]) {
    test(`terminals stay on the grid after every step (grid size ${grid})`, async ({ sim, page }) => {
        const bad = await page.evaluate(async grid => {
            const app = (window as any).__app, bad: string[] = [];
            app.menus.smallGridCheckItem.setState(grid === 8);
            app.ui.setGrid();
            if (app.gridSize !== grid)
                return ["grid size is " + app.gridSize];
            app.constructor.preloadClass("BoxElm");
            while (!app.constructor.isClassLoaded("BoxElm"))
                await new Promise(r => setTimeout(r, 20));
            let tested = 0;
            const offGrid = () => app.elmList.some((e: any) => {
                for (let i = 0; i < e.getPostCount(); i++) {
                    const p = e.getPost(i);
                    if (p.x % grid !== 0 || p.y % grid !== 0)
                        return true;
                }
                return false;
            });
            for (const cls of app.classToLabelMap.keys()) {
                if (/^(Drag|Select)/.test(cls))
                    continue;
                await app.constructor.preloadClass(cls);
                for (let i = 0; i < 100 && !app.constructor.isClassLoaded(cls); i++)
                    await new Promise(r => setTimeout(r, 20));
                for (const len of [6 * grid, 7 * grid]) {
                    // alone; with resistors; and with a box that isn't on the grid
                    for (const group of ["alone", "resistors", "box"]) {
                        const e = app.constructElement(cls, 160, 160);
                        if (e == null) continue;
                        e.drag(160 + len, 160);
                        app.elmList.splice(0, app.elmList.length, e);
                        if (group !== "alone") {
                            const r = app.constructElement("ResistorElm", 320, 240);
                            r.drag(320 + 5 * grid, 240);
                            app.elmList.push(r);
                        }
                        if (group === "box") {
                            const b = app.constructElement("BoxElm", 0, 0);
                            Object.assign(b, { x: 35, y: 21, x2: 500, y2: 402 });
                            b.setPoints();
                            app.elmList.push(b);
                        }
                        for (const c of app.elmList)
                            c.setSelected(true);
                        // (an OTA's terminals aren't all on the small grid)
                        if (offGrid()) {
                            if (cls !== "OTAElm")
                                bad.push([cls, len, group, "to start with"].join(" "));
                            continue;
                        }
                        for (const c of ["rotateCW", "rotateCW", "mirrorX", "rotateCCW", "mirrorY", "rotateCW", "mirrorX", "rotateCW"]) {
                            const allowed = app.commands.getFlipsAllowed(null);
                            if (!(c.startsWith("rotate") ? allowed.rotate : allowed[c]))
                                continue;
                            app.commands[c]();
                            tested++;
                            if (offGrid()) {
                                bad.push([cls, len, group, c].join(" "));
                                break;
                            }
                        }
                    }
                }
            }
            app.elmList.length = 0;
            if (tested < 2000)
                bad.push("only tested " + tested);
            return bad;
        }, grid);
        expect(bad).toEqual([]);
    });
}
