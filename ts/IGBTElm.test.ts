// (tests that need the analog solver, which this branch doesn't have, are skipped)
import { describe, it, expect, afterEach, vi } from "vitest";
import { makeApp, loadCircuit, startSimulator, runSimulator } from "./scripts/simHarness";
import { IGBTElm } from "./IGBTElm";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { MosfetElm } from "./MosfetElm";
import { TransistorElm } from "./TransistorElm";
import { MosfetModel } from "./MosfetModel";
import { TransistorModel } from "./TransistorModel";
import { exportSpiceNetlist } from "./SpiceExporter";

// emitter grounded, load from the supply to the collector, gate driven through 10 ohms by a
// 20kHz square wave, 15V for the first half of each cycle and 0 for the second
const chopper = (attrs: string, supply: number, load: number, flags = 1, extra = "") => `<cir f="1" ts="2e-8">
<IGBT x="160 160 224 160" f="${flags}" vt="5" be="5" pb="0.5" ${attrs}/>
<g x="224 176 224 208" f="0"/>
<r x="224 144 224 64" f="0" r="${load}"/>
<R x="224 64 224 32" f="0" wf="0" maxv="${supply}"/>
<r x="160 160 96 160" f="0" r="10"/>
<R x="96 160 48 160" f="0" wf="2" fr="20000" maxv="7.5" bias="7.5" dutyCycle="0.5"/>
${extra}</cir>`;

async function build(text: string, timeStep = 2e-8) {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const app = await makeApp();
    app.gridSize = 16;
    vi.useFakeTimers();
    loadCircuit(text, app);
    app.sim.minTimeStep = 50e-12;
    app.sim.adjustTimeStep = true;
    startSimulator(app, timeStep);
    const igbt: IGBTElm = app.elmList.find((e: any) => e instanceof IGBTElm);
    return { app, igbt,
        // [t, vce, ic] at n samples
        run: (stop: number, n: number) => runSimulator(app, stop, n, () => [igbt.getVoltageDiff(), igbt.getCurrent()]) };
}
const at = (rows: number[][], t: number) => rows.find(r => r[0]! >= t)!;

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("IGBT", () => {
    it.skip("has a diode drop when on, and blocks when off", async () => {
        const rows = (await build(chopper("", 300, 30))).run(45e-6, 900);
        expect(at(rows, 20e-6)[1]).toBeGreaterThan(.8);
        expect(at(rows, 20e-6)[1]).toBeLessThan(1.2);
        expect(at(rows, 20e-6)[2]).toBeCloseTo(9.97, 1);
        // no tail by default
        expect(at(rows, 25.5e-6)[2]).toBeLessThan(1e-4);
        expect(at(rows, 25.5e-6)[1]).toBeGreaterThan(299.9);
    });

    it.skip("has a tail current that decays with the tail time constant", async () => {
        const rows = (await build(chopper(`tt="5e-7" cge="1e-9" cgc="3e-11"`, 300, 30))).run(45e-6, 2250);
        const a = at(rows, 25.5e-6), b = at(rows, 26.5e-6);
        // it starts at the PNP's share of the current, a third
        expect(a[2]).toBeGreaterThan(1);
        expect(a[2]).toBeLessThan(3.4);
        const tau = (b[0]! - a[0]!) / Math.log(a[2]! / b[2]!);
        expect(tau).toBeGreaterThan(4.7e-7);
        expect(tau).toBeLessThan(5.3e-7);
    });

    it.skip("only conducts in reverse with the antiparallel diode", async () => {
        const r1 = (await build(chopper("", -20, 10))).run(45e-6, 100);
        const r2 = (await build(chopper("", -20, 10, 3))).run(45e-6, 100);
        for (const t of [20e-6, 40e-6]) {
            expect(Math.abs(at(r1, t)[2]!)).toBeLessThan(1e-3);
            expect(at(r2, t)[2]).toBeLessThan(-1.8);
        }
    });

    it.skip("comes back the same after saving and loading, and doesn't save its internal models", async () => {
        const b = await build(chopper(`tt="5e-7" cge="1e-9" cgc="3e-11"`, 20, 2, 3));
        b.run(10e-6, 10);
        const doc = new DOMParser().parseFromString("<cir/>", "text/xml");
        const elem = doc.createElement("IGBT");
        doc.documentElement.appendChild(elem);
        b.igbt.dumpXml(doc, elem);
        b.igbt.dumpXmlState(doc, elem);
        expect([...doc.documentElement.children].map(e => e.tagName)).toEqual(["IGBT"]);
        const xml = new CircuitXMLDeserializer(b.app);
        const e: any = new IGBTElm(0, 0);
        xml.parseChildElement(elem);
        e.undumpXml(xml);
        expect(e.hasDiode()).toBe(true);
        expect([e.threshold, e.beta, e.pnpGain, e.tailTime, e.capGE, e.capGC]).toEqual([5, 5, .5, 5e-7, 1e-9, 3e-11]);
        expect(e.pnp.model.transitTimeF).toBe(1e-6);
        expect(e.pnp.beta).toBe(.5);
        expect(e.mosfet.model.capGS).toBe(1e-9);
        expect(e.mosfet.justLoaded).toBe(true);
        expect(MosfetModel.registry.get("igbt-mosfet")).toBeFalsy();
        expect(TransistorModel.registry.get("igbt-pnp")).toBeFalsy();
    });

    it("isn't affected by the models last picked for transistors and MOSFETs", async () => {
        await makeApp();
        const m = MosfetElm.lastModelName, t = TransistorElm.lastModelName;
        MosfetElm.lastModelName = "default-body";
        TransistorElm.lastModelName = "spice-default";
        const e: any = new IGBTElm(0, 0);
        MosfetElm.lastModelName = m;
        TransistorElm.lastModelName = t;
        expect(e.mosfet.getPostCount()).toBe(3);
        expect(e.pnp.model.satCur).toBe(1e-13);
    });

    it("exports to SPICE", async () => {
        const b = await build(chopper(`tt="5e-7"`, 20, 2, 3));
        const res = exportSpiceNetlist(b.app.elmList, { timeStep: 2e-8, stopTime: 1e-4 });
        expect(res.warnings).toEqual([]);
        expect(res.text).toMatch(/PNP.*TF=/);
    });
});
