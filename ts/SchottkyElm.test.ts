import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { makeApp, loadCircuit, startSimulator, runSimulator } from "./scripts/simHarness";
import { CircuitXMLDeserializer } from "./CircuitXMLDeserializer";
import { SchottkyElm } from "./SchottkyElm";

beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

// a supply, 1k and the diode, whose voltage this returns
async function drop(volts: number, diode: string): Promise<number> {
    const app = await makeApp();
    vi.useFakeTimers();
    loadCircuit(`<cir f="1" ts="5e-6"><R x="96 96 48 96" f="0" wf="0" maxv="${volts}"/><r x="96 96 224 96" f="0" r="1000"/>
        ${diode}<g x="224 224 224 256" f="0"/></cir>`, app);
    startSimulator(app, 5e-6);
    const rows = runSimulator(app, 1e-4, 5, () => [app.elmList[2].getVoltageDiff()]);
    vi.useRealTimers();
    return rows[4]![1]!;
}

describe("Schottky diode", () => {
    it("has a Schottky diode's forward voltage, and blocks", async () => {
        const forward = await drop(10, `<Schottky x="224 96 224 224" f="0"/>`);
        // BAT85: n Vt ln(I/Is+1) + I Rs, at about 9.7 mA
        const i = (10 - forward) / 1000;
        expect(forward).toBeCloseTo(1.023 * .025865 * Math.log(i / 2.076e-7 + 1) + i * 2.326, 4);
        expect(forward).toBeLessThan(.35);
        expect(await drop(10, `<d x="224 96 224 224" f="2" mo="1N4148"/>`)).toBeGreaterThan(.6);
        expect(await drop(-10, `<Schottky x="224 96 224 224" f="0"/>`)).toBeCloseTo(-10, 2);
    });

    it("is saved and loaded as its own type, with its model", async () => {
        const app = await makeApp();
        loadCircuit(`<cir><Schottky x="96 96 192 96" f="0" mo="1N5711"/></cir>`, app);
        const e: SchottkyElm = app.elmList[0];
        expect(e).toBeInstanceOf(SchottkyElm);
        expect(e.getXmlDumpType()).toBe("Schottky");
        const doc = new DOMParser().parseFromString("<cir/>", "text/xml");
        const elem = doc.createElement("Schottky");
        e.dumpXml(doc, elem);
        const again = new SchottkyElm(0, 0);
        const xml = new CircuitXMLDeserializer(app);
        xml.parseChildElement(elem);
        again.undumpXml(xml);
        expect(again.modelName).toBe("1N5711");
        const info: string[] = [];
        again.getInfo(info);
        expect(info[0]).toBe("Schottky diode (1N5711)");
        // the diode's shortcut stays the ordinary diode's
        expect(again.getShortcut()).toBe(0);
    });
});
