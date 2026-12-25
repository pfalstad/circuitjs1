import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeApp, startSimulator, runSimulator } from "./scripts/simHarness";
import { writeFileSync } from "fs";
import { ElementFactory } from "./ElementFactory";
import { BusSplitterElm } from "./BusSplitterElm";
import { KicadExporter, exportKicadSchematic } from "./KicadExporter";
import { exportSpiceNetlist } from "./SpiceExporter";

const STEP = 5e-6;

let app: any;
beforeAll(async () => {
    vi.useFakeTimers();
    app = await makeApp();
});
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => { app.elmList.length = 0; app.stopMessage = null; app.sim.t = 0; });

function add(name: string, x: number, y: number, x2: number, y2: number, props: object = {}): any {
    const e = new ((ElementFactory as any).classMap.get(name))(0, 0);
    Object.assign(e, { x, y, x2, y2 }, props);
    if (e.pins)
        e.setupPins();
    e.allocNodes();
    e.setPoints();
    app.elmList.push(e);
    return e;
}

const splitter = (x: number, y: number, bits: number, bitsPerOutput: number) =>
    add("BusSplitterElm", x, y, x + 96, y, { bits, bitsPerOutput });

// an 8 bit input split into nibbles, each of which is split into lines with a resistor (or a
// logic output) on each
function nibbles(value: number, load = "ResistorElm") {
    const input = add("BusLogicInputElm", 0, 0, -64, 0, { busWidth: 8, value });
    add("WireElm", 0, 0, 128, 0);
    const main = splitter(128, 0, 2, 4);
    const lo = main.getPost(8), hi = main.getPost(12);
    const loWire = add("WireElm", lo.x, lo.y, lo.x + 96, lo.y);
    add("WireElm", hi.x, hi.y, hi.x, hi.y - 256);
    const hiWire = add("WireElm", hi.x, hi.y - 256, hi.x + 96, hi.y - 256);
    const subs = [splitter(lo.x + 96, lo.y, 4, 1), splitter(hi.x + 96, hi.y - 256, 4, 1)];
    const resistors = subs.flatMap(s => [0, 1, 2, 3].map(i => {
        const p = s.getPost(4 + i);
        if (load === "ResistorElm")
            add("GroundElm", p.x + 96, p.y, p.x + 112, p.y);
        return add(load, p.x, p.y, p.x + 96, p.y);
    }));
    return { input, main, loWire, hiWire, subs, resistors };
}

function run() {
    startSimulator(app, STEP);
    runSimulator(app, 20 * STEP, 4, () => [0]);
}

const field = (e: any, name: string, value: number) => {
    for (let n = 0, ei; (ei = e.getEditInfo(n)) !== null; n++)
        if (ei.name === name) {
            ei.value = value;
            e.setEditValue(n, ei);
            return ei;
        }
    throw new Error("no field " + name);
};

describe("bus splitter", () => {
    it("has one bit per output by default", () => {
        const s = splitter(0, 0, 4, 1);
        expect(s.getPostCount()).toBe(8);
        expect(s.pins.map((p: any) => p.busWidth)).toEqual([4, 4, 4, 4, 1, 1, 1, 1]);
        expect(new Set(s.pins.slice(4).map((p: any) => p.post.y)).size).toBe(4);
    });

    it("splits a bus into narrower buses", () => {
        const c = nibbles(0xA6, "LogicOutputElm");
        run();
        expect(app.sim.busMismatchList).toEqual([]);
        expect([c.loWire.busWidth, c.hiWire.busWidth]).toEqual([4, 4]);
        const bits = [0, 1, 1, 0, 0, 1, 0, 1];
        expect(c.resistors.map(r => Math.round(r.nodes[0].v))).toEqual(bits.map(b => 5 * b));
    });

    // (needs the analog solver)
    it.skip("shows the total current of each output's lines", () => {
        const c = nibbles(0xE6);
        run();
        const i = 5 / c.resistors[0].resistance;
        expect(c.main.pins[8].current).toBeCloseTo(2 * i);
        expect(c.main.pins[12].current).toBeCloseTo(3 * i);
        expect(c.main.pins[0].current).toBeCloseTo(-5 * i);
    });

    it("joins narrower buses into a wide one", () => {
        const s = splitter(0, 0, 2, 4);
        const a = s.getPost(8), b = s.getPost(12);
        add("BusLogicInputElm", a.x, a.y, a.x + 64, a.y, { busWidth: 4, value: 5 });
        add("BusLogicInputElm", b.x, b.y, b.x + 64, b.y, { busWidth: 4, value: 12 });
        const w = add("WireElm", 0, 0, -64, 0);
        run();
        expect(w.busWidth).toBe(8);
        expect([0, 1, 2, 3, 4, 5, 6, 7].map(n => +(w.nodes[n].v > 2.5))).toEqual([1, 0, 1, 0, 0, 0, 1, 1]);
    });

    it("reports an output connected to a bus of another width", () => {
        const s = splitter(0, 0, 2, 4), p = s.getPost(8);
        add("BusLogicInputElm", p.x, p.y, p.x + 64, p.y, { busWidth: 3 });
        app.sim.detectBusWidthsForList(app.elmList);
        expect(app.sim.busMismatchList.some((q: any) => q.x === p.x && q.y === p.y)).toBe(true);
    });

    it("has a line going a quarter of a cell past the first and last outputs when compact", () => {
        for (const bits of [1, 2, 3, 4, 7, 16]) {
            const s = add("CompactBusSplitterElm", 0, 0, 32, 0, { bits });
            const ends = () => s.getLineEnds().map((p: any) => [p.x, p.y]);
            expect(ends()).toEqual([[16, -8], [16, 32 * (bits - 1) + 8]]);
            s.flipXY(0, 1);
            const [[x1, y1], [x2, y2]] = ends();
            expect([x2 - x1, y2 - y1]).toEqual([32 * (bits - 1) + 16, 0]);
        }
    });

    it("labels outputs with the bits they have", () => {
        const labels = (outputs: number, bitsPerOutput: number) => {
            const s = splitter(0, 0, outputs, bitsPerOutput);
            return s.pins.filter((p: any) => p.busZ === 0).map((p: any) => s.getPinLabel(p));
        };
        expect(labels(3, 1)).toEqual(["Bus/3", "0", "1", "2"]);
        expect(labels(3, 2)).toEqual(["Bus/6", "0-1", "2-3", "4-5"]);
        expect(labels(2, 8)).toEqual(["Bus/16", "0-7", "8-15"]);
    });

    it("changes its pins when edited", () => {
        const s = splitter(0, 0, 4, 1);
        field(s, "# of Outputs", 2);
        field(s, "# of Bits Per Output", 8);
        expect(s.getPostCount()).toBe(32);
        expect(s.nodes.length).toBe(32);
        expect(s.sizeY).toBe(2);
        expect(field(s, "# of Bits Per Output", 0).error).toBe("must be >= 1");
        expect(s.bitsPerOutput).toBe(8);
    });

    // the outputs' positions, from the bus's
    const layout = (s: any) => [4, 5, 6, 7].map(i => [s.getPost(i).x - s.getPost(0).x, s.getPost(i).y - s.getPost(0).y]);

    it("is narrower when compact, and goes back", () => {
        const s = splitter(0, 0, 4, 1);
        const chip = layout(s);
        expect(chip).toEqual([[96, 96], [96, 64], [96, 32], [96, 0]]);
        let n = 0;
        while (s.getEditInfo(n).checkbox == null)
            n++;
        const set = (on: boolean) => {
            const ei = s.getEditInfo(n);
            ei.checkbox.setState(on);
            s.setEditValue(n, ei);
        };
        set(true);
        expect(s.isCompact()).toBe(true);
        expect(layout(s)).toEqual([[32, 96], [32, 64], [32, 32], [32, 0]]);
        s.flipX(0, 1);
        expect(layout(s)).toEqual([[-32, 96], [-32, 64], [-32, 32], [-32, 0]]);
        s.flipX(0, 1);
        s.flipXY(0, 1);
        expect(layout(s)).toEqual([[96, 32], [64, 32], [32, 32], [0, 32]]);
        s.flipXY(0, 1);
        set(false);
        expect(layout(s)).toEqual(chip);
    });

    it("is compact, but saved as an ordinary one, when created from its own menu item", () => {
        const s = add("CompactBusSplitterElm", 0, 0, 64, 0);
        expect(s.isCompact()).toBe(true);
        expect(s.getPost(7).x - s.getPost(0).x).toBe(32);
        expect(s.getDumpClass()).toBe(BusSplitterElm);
    });

    it("exports to KiCad with each output as a bus of the main bus's lines", () => {
        nibbles(0xA6);
        const exp = new KicadExporter(app.elmList);
        exp.export();
        expect(exp.warnings).toEqual([]);
        const text = exportKicadSchematic(app.elmList, "test").text;
        if (process.env.KICAD_OUT)
            writeFileSync(process.env.KICAD_OUT, text);
        for (const name of ["BUS1_[0..7]", "BUS1_[0..3]", "BUS1_[4..7]"])
            expect(text.includes(`(label "${name}"`), name).toBe(true);
        expect(text.includes("BUS2_")).toBe(false);
        expect(text.match(/\(bus_entry /g)?.length).toBe(8);
    });

    it("exports to SPICE with each line on one net", () => {
        const c = nibbles(0xA6);
        app.sim.detectBusWidthsForList(app.elmList);
        const res = exportSpiceNetlist(app.elmList);
        expect(res.warnings).toEqual([]);
        const nets = res.postNets.get(c.input)!;
        expect(new Set(nets).size).toBe(8);
        expect(c.resistors.map(r => res.postNets.get(r)![0])).toEqual(nets);
    });
});
