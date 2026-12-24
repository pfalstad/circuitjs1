import { test, expect } from "./fixtures";

test("draw a resistor", async ({ sim }) => {
    await sim.draw("r", 96, 96, 192, 96);
    const elms = await sim.elements();
    expect(elms).toHaveLength(1);
    expect(elms[0]).toMatchObject({ type: "ResistorElm", x: 96, y: 96, x2: 192, y2: 96 });
});

test("edit a resistor's value in its dialog", async ({ sim }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await sim.dblclick(144, 96);
    await expect(sim.dialog).toBeVisible();
    await sim.dialog.getByRole("textbox").first().fill("4.7k");
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    await expect(sim.dialog).toBeHidden();
    expect(await sim.prop(0, "resistance")).toBe(4700);
});

test("undo and redo", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await sim.draw("c", 96, 192, 192, 192);
    expect(await sim.elements()).toHaveLength(2);
    await page.keyboard.press("Control+z");
    expect((await sim.elements()).map(e => e.type)).toEqual(["ResistorElm"]);
    await page.keyboard.press("Control+y");
    expect((await sim.elements()).map(e => e.type)).toEqual(["ResistorElm", "CapacitorElm"]);
});

test("undo and redo leave the zoom and pan alone", async ({ sim, page }) => {
    const view = () => page.evaluate(() => [...(window as any).__app.transform]);
    await sim.draw("r", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    const before = await view();
    // zoom out about the middle of the canvas, which pans too
    await page.keyboard.press("-");
    const zoomed = await view();
    expect(zoomed[0]).toBeLessThan(before[0]);
    expect(zoomed[4]).not.toBe(before[4]);
    await sim.draw("c", 96, 192, 192, 192);
    expect(await sim.elements()).toHaveLength(2);
    // the first undo is of an edit made after zooming, the second of one made before
    for (const [key, count] of [["z", 1], ["z", 0], ["y", 1], ["y", 2]] as const) {
        await page.keyboard.press("Control+" + key);
        expect(await sim.elements()).toHaveLength(count);
        // (the view could also change when the next frame is drawn)
        await sim.analyzed();
        expect(await view()).toEqual(zoomed);
    }
});

test("undoing and redoing a circuit load centers the circuit", async ({ sim, page }) => {
    const view = () => page.evaluate(() => [...(window as any).__app.transform]);
    const load = async (item: string, title: string) => {
        await page.evaluate(item => (window as any).__app.commands.menuPerformed("circuits", item), `setup ${item} ${title}`);
        await expect.poll(() => page.evaluate(() => (window as any).__app.ui.titleLabel.textContent)).toContain(title);
        await sim.analyzed();
        return { count: (await sim.elements()).length, view: await view() };
    };
    const zoom = async () => {
        const before = await view();
        await page.keyboard.press("-");
        expect(await view()).not.toEqual(before);
        return view();
    };
    const first = await load("lrc.txt", "LRC Circuit");
    await zoom();
    const second = await load("voltdivide.txt", "Voltage Divider");
    expect(second.view).not.toEqual(first.view);
    const zoomed = await zoom();
    // delete two things from the second circuit
    for (let i = 1; i <= 2; i++) {
        await page.evaluate(() => {
            const app = (window as any).__app;
            app.mouse.clearSelection();
            app.elmList[app.elmList.length - 1].setSelected(true);
            app.commands.menuPerformed("edit", "delete");
        });
        expect(await sim.elements()).toHaveLength(second.count - i);
    }
    const press = async (key: string, count: number, expected: number[]) => {
        await page.keyboard.press("Control+" + key);
        expect(await sim.elements()).toHaveLength(count);
        await sim.analyzed();
        expect(await view()).toEqual(expected);
    };
    // undoing the deletes leaves the view alone, but undoing the load centers the first circuit
    await press("z", second.count - 1, zoomed);
    await press("z", second.count, zoomed);
    await press("z", first.count, first.view);
    await press("y", second.count, second.view);
    await press("z", first.count, first.view);
});

test("one undo reverts an edit while the simulation changes a capacitor's voltage", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await sim.draw("c", 96, 192, 192, 192);
    // what a running simulation does
    await page.evaluate(() => (window as any).__app.elmList[1].voltdiff = 1.5);
    await page.keyboard.press("Control+z");
    expect((await sim.elements()).map(e => e.type)).toEqual(["ResistorElm"]);
});

test("undo reverts a change to memory contents", async ({ sim, page }) => {
    const contents = () => page.evaluate(() => {
        const e = (window as any).__app.elmList.find((e: any) => e.getClassName() === "SRAMElm");
        return [...e.map.entries()];
    });
    await page.evaluate(() => (window as any).__app.constructor.preloadClass("SRAMElm"));
    await page.waitForFunction(() => (window as any).__app.constructor.isClassLoaded("SRAMElm"));
    await page.evaluate(() => {
        const app = (window as any).__app;
        const e = app.constructElement("SRAMElm", 192, 192);
        e.x2 = 256;
        e.setPoints();
        app.elmList.push(e);
        app.needAnalyze();
        app.undoManager.pushUndo();
        e.map.set(3, 7);
    });
    expect(await contents()).toEqual([[3, 7]]);
    await page.keyboard.press("Control+z");
    expect(await contents()).toEqual([]);
    await page.keyboard.press("Control+y");
    expect(await contents()).toEqual([[3, 7]]);
});

test("move an element by dragging it", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.drag(144, 96, 144, 150);    // snaps to the grid
    expect((await sim.elements())[0]).toMatchObject({ x: 96, y: 144, x2: 192, y2: 144 });
});

test("dragging a part's body in draw mode moves it", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await sim.move(144, 96);
    await expect(sim.canvas).toHaveCSS("cursor", "move");
    await sim.drag(144, 96, 144, 150);
    expect(await sim.elements()).toHaveLength(1);
    expect((await sim.elements())[0]).toMatchObject({ x: 96, y: 144, x2: 192, y2: 144 });
    // still drawing resistors
    await sim.drag(96, 240, 192, 240);
    expect(await sim.elements()).toHaveLength(2);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    expect(await sim.elements()).toHaveLength(1);
    expect((await sim.elements())[0]).toMatchObject({ y: 96, y2: 96 });
});

test("in draw mode, dragging from a post, lead or wire draws", async ({ sim }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await sim.draw("w", 192, 96, 288, 96);
    for (const x of [96, 112, 240]) {    // post, lead, middle of the wire
        await sim.drag(x, 96, x, 192);
        expect(await sim.elements()).toContainEqual(
            expect.objectContaining({ type: "WireElm", x, y: 96, x2: x, y2: 192 }));
    }
});

test("in draw mode, dragging from beside a gate's output lead draws", async ({ sim }) => {
    await sim.menu("Draw", "Logic Gates, Input and Output", "Add OR Gate");
    await sim.drag(96, 96, 256, 96);
    const gate = (await sim.elements())[0];
    await sim.draw("w", 240, 80, 240, 16);
    const elms = await sim.elements();
    expect(elms[0]).toMatchObject({ x: gate.x, y: gate.y });
    expect(elms).toContainEqual(expect.objectContaining({ type: "WireElm", x: 240, y: 80, x2: 240, y2: 16 }));
});

test("a box can be drawn starting on a part", async ({ sim }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await sim.menu("Draw", "Outputs and Labels", "Add Box");
    await sim.drag(144, 96, 304, 208);
    const elms = await sim.elements();
    expect(elms.map(e => e.type).sort()).toEqual(["BoxElm", "ResistorElm"]);
    expect(elms.find(e => e.type === "ResistorElm")).toMatchObject({ x: 96, y: 96 });
});

test("clicking an element opens its properties", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sim.dialog).toBeHidden();
});

test("select with a drag box and delete", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await sim.draw("w", 192, 160, 192, 256);
    await page.keyboard.press("Escape");
    await sim.drag(64, 64, 224, 128);      // around the resistor only
    expect((await sim.elements()).map(e => e.selected)).toEqual([true, false]);
    await page.keyboard.press("Delete");
    expect((await sim.elements()).map(e => e.type)).toEqual(["WireElm"]);
});

test("delete the element under the mouse", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await sim.draw("w", 192, 160, 192, 256);
    await page.keyboard.press("Escape");
    await sim.move(192, 208);
    await page.keyboard.press("Delete");
    expect((await sim.elements()).map(e => e.type)).toEqual(["ResistorElm"]);
});

test("copy and paste", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+c");
    await page.keyboard.press("Control+v");
    const elms = await sim.elements();
    expect(elms).toHaveLength(2);
    expect(elms[1]!.type).toBe("ResistorElm");
    expect(elms[1]!.x).not.toBe(96);
});

test("Delete right after clicking an element deletes it, not the value in its properties", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await page.keyboard.press("Delete");
    await expect(sim.dialog).toBeHidden();
    expect(await sim.elements()).toHaveLength(0);
});

test("Backspace right after clicking an element deletes it", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await page.keyboard.press("Backspace");
    await expect(sim.dialog).toBeHidden();
    expect(await sim.elements()).toHaveLength(0);
});

test("Ctrl-C right after clicking an element copies it", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await page.keyboard.press("Control+c");
    await expect(sim.dialog).toBeHidden();
    await page.keyboard.press("Control+v");
    expect((await sim.elements()).map(e => e.type)).toEqual(["ResistorElm", "ResistorElm"]);
});

test("Ctrl-X right after clicking an element cuts it", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await page.keyboard.press("Control+x");
    await expect(sim.dialog).toBeHidden();
    expect(await sim.elements()).toHaveLength(0);
    await page.keyboard.press("Control+v");
    expect((await sim.elements()).map(e => e.type)).toEqual(["ResistorElm"]);
});

test("a tool shortcut right after clicking an element picks the tool", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await page.keyboard.press("c");
    await expect(sim.dialog).toBeHidden();
    await sim.drag(96, 192, 192, 192);
    expect((await sim.elements()).map(e => e.type)).toEqual(["ResistorElm", "CapacitorElm"]);
});

test("typing a number right after clicking an element edits its value", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await page.keyboard.type("47k");
    await page.keyboard.press("Enter");
    expect(await sim.prop(0, "resistance")).toBe(47000);
});

test("right-clicking closes the properties", async ({ sim, page }) => {
    await sim.draw("r", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await sim.click(144, 96, { button: "right" });
    await expect(sim.dialog).toBeHidden();
});

test("Delete right after clicking a wire (only checkboxes in its properties) deletes it", async ({ sim, page }) => {
    await sim.draw("w", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await page.keyboard.press("Delete");
    await expect(sim.dialog).toBeHidden();
    expect(await sim.elements()).toHaveLength(0);
});

test("a tool shortcut right after clicking a diode (no text fields in its properties) picks the tool", async ({ sim, page }) => {
    await sim.draw("d", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await page.keyboard.press("r");
    await expect(sim.dialog).toBeHidden();
    await sim.drag(96, 192, 192, 192);
    expect((await sim.elements()).map(e => e.type)).toEqual(["DiodeElm", "ResistorElm"]);
});

test("Space right after clicking an element leaves its properties open", async ({ sim, page }) => {
    await sim.draw("w", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await page.keyboard.press(" ");
    await expect(sim.dialog).toBeVisible();
});

test("a plain wire's properties don't offer the bus value options", async ({ sim, page }) => {
    await sim.draw("w", 96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.click(144, 96);
    await expect(sim.dialog).toBeVisible();
    await expect(sim.dialog.getByRole("checkbox")).toHaveCount(2);
    await expect(sim.dialog.getByText("Show Bus Value")).toHaveCount(0);
});

test("hovering over a new pin of a bus splitter that was made wider", async ({ sim, page }) => {
    await sim.menu("Draw", "Digital Chips", "Add Bus Splitter");
    await sim.drag(96, 96, 128, 96);
    await page.keyboard.press("Escape");
    await sim.clickElm(96, 96);
    await sim.field("# of Outputs").fill("8");
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    // hover over each of its pins (the fixture fails the test if this throws an exception)
    const posts: [number, number][] = await page.evaluate(() => {
        const e = (window as any).__app.elmList[0];
        return [...Array(e.getPostCount()).keys()].map(i => [e.getPost(i).x, e.getPost(i).y]);
    });
    expect(posts).toHaveLength(16);
    for (const p of posts) {
        await sim.move(...p);
        await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
    }
});

test("split a bus into narrower buses", async ({ sim, page }) => {
    await sim.menu("Draw", "Digital Chips", "Add Bus Splitter");
    await sim.drag(96, 96, 128, 96);
    await page.keyboard.press("Escape");
    await sim.clickElm(96, 96);
    await sim.field("# of Outputs").fill("2");
    await sim.field("# of Bits Per Output").fill("4");
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    expect(await sim.prop(0, "bits")).toBe(2);
    expect(await sim.prop(0, "bitsPerOutput")).toBe(4);
    // a wire from an output is a 4 bit bus
    const [x, y] = await page.evaluate(() => {
        const p = (window as any).__app.elmList[0].getPost(8);
        return [p.x, p.y];
    });
    await sim.draw("w", x, y, x + 64, y);
    await sim.analyzed();
    expect(await sim.prop(1, "busWidth")).toBe(4);
    // it's still like that after saving and loading
    const saved = await sim.dump();
    expect(saved).toContain('bpo="4"');
    await page.evaluate(s => (window as any).__app.importCircuitFromText(s, false), saved);
    await sim.analyzed();
    expect(await sim.prop(0, "bitsPerOutput")).toBe(4);
    expect(await page.evaluate(() => (window as any).__app.elmList[0].getPostCount())).toBe(16);
    expect(await sim.dump()).toBe(saved);
});

test("split a bus into narrower buses with a compact bus splitter", async ({ sim, page }) => {
    await sim.menu("Draw", "Digital Chips", "Add Compact Bus Splitter");
    await sim.drag(96, 96, 160, 96);
    await page.keyboard.press("Escape");
    await sim.click(112, 96);
    await sim.field("# of Outputs").fill("2");
    await sim.field("# of Bits Per Output").fill("4");
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    expect(await sim.prop(0, "bits")).toBe(2);
    expect(await sim.prop(0, "bitsPerOutput")).toBe(4);
    // a wire from an output is a 4 bit bus
    const [x, y] = await page.evaluate(() => {
        const p = (window as any).__app.elmList[0].getPost(8);
        return [p.x, p.y];
    });
    await sim.draw("w", x, y, x + 64, y);
    await sim.analyzed();
    expect(await sim.prop(1, "busWidth")).toBe(4);
    // it's still like that after saving and loading
    const saved = await sim.dump();
    expect(saved).toContain('bpo="4"');
    expect(saved).toContain("<bs ");
    await page.evaluate(s => (window as any).__app.importCircuitFromText(s, false), saved);
    await sim.analyzed();
    expect(await sim.prop(0, "bitsPerOutput")).toBe(4);
    expect(await page.evaluate(() => (window as any).__app.elmList[0].getPostCount())).toBe(16);
    expect(await page.evaluate(() => (window as any).__app.elmList[0].isCompact())).toBe(true);
    expect((await sim.elements())[0].type).toBe("BusSplitterElm");
    expect(await sim.dump()).toBe(saved);
});

test("a compact bus splitter numbers its outputs, if there's room or it's highlighted", async ({ sim, page }) => {
    await sim.menu("Draw", "Digital Chips", "Add Compact Bus Splitter");
    await sim.drag(96, 96, 160, 96);
    await page.keyboard.press("Escape");
    // the text it draws
    const text = () => page.evaluate(() => {
        const app = (window as any).__app, drawn: string[] = [];
        const ctx = app.ui.cv.getContext("2d"), old = ctx.fillText;
        ctx.fillText = function (s: string, ...a: any[]) { drawn.push(s); return old.call(this, s, ...a); };
        return new Promise<string[]>(r => {
            app.repaint();
            requestAnimationFrame(() => requestAnimationFrame(() => {
                delete ctx.fillText;
                r(drawn.filter(s => /^[0-3]$/.test(s)));
            }));
        });
    });
    await sim.move(400, 300);
    expect(await text()).toEqual(["0", "1", "2", "3"]);
    await sim.move(112, 96);
    expect(await text()).toEqual(["0", "1", "2", "3"]);
    // turned sideways and small, there's only room when it's highlighted
    const [x, y] = await page.evaluate(() => {
        const e = (window as any).__app.elmList[0];
        e.setSize(1);
        e.flipXY(0, 1);
        return [e.labelX, e.labelY];
    });
    await sim.move(400, 300);
    expect(await text()).toEqual([]);
    await sim.move(x, y);
    expect(await text()).toEqual(["0", "1", "2", "3"]);
});

test("draw an instruction display", async ({ sim }) => {
    // (the fixture fails the test if drawing it while it's dragged out throws an exception)
    await sim.menu("Draw", "Outputs and Labels", "Add Instruction Display");
    await sim.drag(96, 96, 160, 96);
    expect((await sim.elements()).map(e => e.type)).toEqual(["InstructionDisplayElm"]);
});

test("click the time step in the info box to change it", async ({ sim, page }) => {
    const click = async () => {
        await expect.poll(() => page.evaluate(() => (window as any).__app.ui.timeStepRect != null)).toBe(true);
        const p = await page.evaluate(() => {
            const ui = (window as any).__app.ui, r = ui.timeStepRect, c = ui.cv.getBoundingClientRect();
            return { x: c.left + r.x + r.width / 2, y: c.top + r.y + r.height / 2 };
        });
        await page.mouse.move(p.x, p.y);
        expect(await page.evaluate(() => (window as any).__app.ui.cv.style.cursor)).toBe("pointer");
        await page.mouse.click(p.x, p.y);
    };
    const step = () => page.evaluate(() => (window as any).__app.sim.maxTimeStep);
    await click();
    await expect(sim.dialog).toBeVisible();
    await expect(sim.field("Time step size (s)")).toBeFocused();
    // it's just above the time step, in the lower right
    const box = (await sim.dialog.boundingBox())!, cv = (await sim.canvas.boundingBox())!;
    expect(box.x + box.width / 2).toBeGreaterThan(cv.x + cv.width / 2);
    expect(box.x + box.width).toBeLessThanOrEqual(cv.x + cv.width);
    expect(box.y + box.height / 2).toBeGreaterThan(cv.y + cv.height / 2);
    expect(box.y + box.height).toBeLessThan(cv.y + cv.height);
    await page.keyboard.type("2u");
    await page.keyboard.press("Enter");
    await expect(sim.dialog).toBeHidden();
    expect(await step()).toBeCloseTo(2e-6, 12);
    // Escape leaves it alone
    await click();
    await page.keyboard.type("3u");
    await page.keyboard.press("Escape");
    await expect(sim.dialog).toBeHidden();
    expect(await step()).toBeCloseTo(2e-6, 12);
    // and it still works with a scope showing, and with a tool selected
    await page.keyboard.press("r");
    await sim.drag(96, 96, 192, 96);
    await page.keyboard.press("Escape");
    await sim.clickElm(96, 96, { button: "right" });
    await page.getByText("View in New Scope", { exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__app.scopeManager.scopeCount)).toBe(1);
    await page.keyboard.press("r");
    await click();
    await expect(sim.dialog).toBeVisible();
    expect((await sim.elements()).length).toBe(1);
});

test("change the text size of an instruction display", async ({ sim, page }) => {
    await sim.menu("Draw", "Outputs and Labels", "Add Instruction Display");
    await sim.drag(96, 96, 192, 96);
    await page.keyboard.press("Escape");
    expect(await sim.dump()).not.toContain('si="');
    await sim.clickElm(96, 96);
    await expect(sim.dialog).toBeVisible();
    await sim.field("Size").fill("40");
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    await expect(sim.dialog).toBeHidden();
    expect(await sim.prop(0, "size")).toBe(40);
    expect(await sim.dump()).toContain('si="40"');
    // the bounding box grows to fit the text
    await expect.poll(async () => (await sim.prop(0, "boundingBox")).height).toBeGreaterThanOrEqual(40);
});

test("a custom transformer's properties say what's wrong with a bad description", async ({ sim, page }) => {
    // (the fixture fails the test if a bad description throws an exception)
    await sim.menu("Draw", "Passive Components", "Add Custom Transformer");
    await sim.drag(96, 96, 160, 96);
    await page.keyboard.press("Escape");
    const desc = await sim.prop(0, "description");
    await sim.clickElm(96, 96);
    await expect(sim.dialog).toBeVisible();
    for (const [bad, error] of [
        ["1,x", "Description: expected number, got 'x'"],
        ["1:", "Description: expected number at end"],
        ["1:0", "Description: turns ratio cannot be zero"],
    ]) {
        await sim.field("Description").fill(bad!);
        await sim.dialog.getByRole("button", { name: "Apply" }).click();
        await expect(sim.dialog.getByText(error!, { exact: true })).toBeVisible();
        // (and it keeps the old description)
        expect(await sim.prop(0, "description")).toBe(desc);
    }
    // a good one is taken
    await sim.field("Description").fill("1:2,2");
    await sim.dialog.getByRole("button", { name: "OK" }).click();
    await expect(sim.dialog).toBeHidden();
    expect(await sim.prop(0, "description")).toBe("1:2,2");
    expect(await sim.prop(0, "coilCount")).toBe(3);
});
