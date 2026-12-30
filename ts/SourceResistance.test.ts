import { describe, it, expect, afterEach, vi } from "vitest";
import { makeApp, loadCircuit, startSimulator, runSimulator } from "./scripts/simHarness";
import { CircuitElm } from "./CircuitElm";
import { exportKicadSchematic } from "./KicadExporter";
import { exportSpiceNetlist } from "./SpiceExporter";

const circuit = (body: string) => `<cir f="1" ts="1e-6">${body}</cir>`;
// a source from 0,96 to 0,0 with a load across it, and ground at the bottom
const loaded = (source: string, load: number) => circuit(`${source}<w x="0 0 96 0" f="0"/><r x="96 0 96 96" f="0" r="${load}"/>
<w x="96 96 0 96" f="0"/><g x="0 96 0 128" f="0"/>`);
const at = `x="0 96 0 0" f="0"`;

// the first element's voltage and current, once it has settled
async function run(text: string) {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const app = await makeApp();
    CircuitElm.setDecimalDigits(3, false, false);
    CircuitElm.setDecimalDigits(1, true, false);
    app.gridSize = 16;
    vi.useFakeTimers();
    loadCircuit(text, app);
    startSimulator(app, 1e-6);
    const e = app.elmList[0];
    const [, v, i] = runSimulator(app, 1e-4, 10, () => [e.getVoltageDiff(), e.getCurrent()]).pop()!;
    vi.useRealTimers();
    const info: string[] = [];
    e.getInfo(info);
    return { app, e, v: v!, i: i!, info };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("sources that aren't ideal", () => {
    it("voltage sources sag with the current", async () => {
        const source = `<v ${at} wf="0" maxv="12" ir="0.1"/>`;
        for (const load of [1e6, 1.1, .1, 1e-6]) {
            const { v, i, info } = await run(loaded(source, load));
            expect(i).toBeCloseTo(12 / (load + .1), 3);
            expect(v).toBeCloseTo(12 - .1 * i, 3);
            expect(info.join()).toMatch(/Rint = 100 mΩ/);
        }
    });

    it("show the resistance they get in a loop without any, but not that they have none", async () => {
        const short = `<w x="0 0 96 0" f="0"/><w x="96 0 96 96" f="0"/><w x="96 96 0 96" f="0"/><g x="0 96 0 128" f="0"/>`;
        for (const source of [`<v ${at} wf="0" maxv="5"/>`, `<R x="0 0 0 -32" f="0" wf="0" maxv="5"/><w ${at}/>`]) {
            const { i, info } = await run(circuit(source + short));
            expect(Math.abs(i)).toBeCloseTo(5000, 3);
            expect(info.join()).toMatch(/Rint = 1 mΩ/);
        }
        const { info } = await run(loaded(`<v ${at} wf="0" maxv="5"/>`, 100));
        expect(info.join()).not.toMatch(/Rint/);
    });

    it("one terminal sources have it in their label", async () => {
        for (const [ir, label] of [["", "+5V"], [` ir="0.1"`, "+5V 100mΩ"]]) {
            const { e } = await run(loaded(`<R x="0 0 0 -32" f="0" wf="0" maxv="5"${ir}/>`, 100));
            const draw = vi.spyOn(e, "drawLabeledNode").mockImplementation(() => {});
            e.drawRail({ setColor() {} });
            expect(draw.mock.calls[0][1]).toBe(label);
        }
    });

    it("current sources settle right away at their voltage limit", async () => {
        for (const load of [100, 1e4]) {
            const { v, i } = await run(loaded(`<i ${at} cu="2" mv="50"/>`, load));
            expect(v).toBeGreaterThan(47);
            expect(v).toBeLessThan(50.5);
            expect(i).toBeCloseTo(v / load, 3);
        }
    });

    it("can be set for all of them", async () => {
        const sources: [string, number][] = [[`<v ${at} wf="0" maxv="12"/>`, 3], [`<R ${at} wf="0" maxv="12"/>`, 3]];
        for (const [source, n] of sources) {
            const { e } = await run(loaded(source, 100));
            const ei = e.getEditInfo(n);
            expect(ei.name).toMatch(/^Internal Resistance/);
            ei.value = 5;
            e.setEditValue(n, ei);
            expect(e.internalResistance).toBe(5);
        }
        const { VarRailElm } = await import("./VarRailElm");
        const names = [0, 1, 2, 3, 4].map(n => VarRailElm.prototype.getEditInfo.call(Object.assign(Object.create(VarRailElm.prototype), { sliderText: "" }), n)?.name);
        expect(names).toEqual(["Min Voltage", "Max Voltage", "Slider Text", "Internal Resistance (ohms)", undefined]);
    });

    it("are exported to SPICE, and KiCad says it left them out", async () => {
        for (const [source, lines] of [
            [`<v ${at} wf="0" maxv="12" ir="0.1"/>`, /^V1 V1_int 0 .*\nRV1 \S+ V1_int 100m$/m],
            [`<R x="0 0 0 -32" f="0" wf="0" maxv="12" ir="0.1"/>`, /^V1 V1_int 0 .*\nRV1 \S+ V1_int 100m$/m]] as const) {
            const { app } = await run(loaded(source, 100));
            expect(exportSpiceNetlist(app.elmList, { timeStep: 1e-6, stopTime: 1e-3 }).text).toMatch(lines);
            expect(exportKicadSchematic(app.elmList, "test").warnings.join()).toMatch(/internal resistance/);
        }
    });
});
