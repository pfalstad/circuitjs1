import { describe, it, expect, vi, afterEach } from "vitest";
import { ExprParser, ExprState } from "./Expr";
import { VCCSElm } from "./VCCSElm";
import { CCCSElm } from "./CCCSElm";
import { SimulationManager } from "./SimulationManager";
import { loadCircuit, makeApp } from "./scripts/simHarness";

const coefficients = (s: string) => new ExprParser(s).parseExpression().getLinearCoefficients();

describe("finding the coefficients of a linear expression", () => {
    it("matches eval()", () => {
        for (const s of ["-a", "2*a", ".1*(a-b)", "-(a-b)/1000", "a/2+b/2+b/32", "3", "2*3*a-4+c", "(a+1)*5-(b-2)/4", "i*2"]) {
            const c = coefficients(s)!;
            expect(c, s).not.toBeNull();
            const es = new ExprState(0);
            for (let k = 0; k < 9; k++)
                es.values[k] = 1.7 * k - 4.3;
            const v = c.slice(0, 9).reduce((sum, x, k) => sum + x * es.values[k]!, c[9]!);
            expect(v, s).toBeCloseTo(new ExprParser(s).parseExpression().eval(es), 12);
        }
    });

    it("leaves anything else alone", () => {
        for (const s of ["a*b", "a^2", "abs(a)", "1/a", "a/0", "a*t", "t", "dadt", "lasta", "lastoutput", "a+timestep",
                         "v(x)", "sin(a)", "a>1", "a>1?a:b"])
            expect(coefficients(s), s).toBeNull();
    });
});

describe("linear current sources", () => {
    afterEach(() => { vi.restoreAllMocks(); });

    // a sine source into a resistor, and the source driving another; the diode version is nonlinear anyway
    const circuit = (source: string, diode: boolean) => `<cir f="1" ts="0.00001" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
        <R x="0 0 -48 0" f="0" wf="1" maxv="5" fr="1000"/>
        <r x="0 0 96 0" f="0" r="1000"/>
        ${source}
        <g x="96 64 96 96" f="0"/>
        <r x="256 0 256 64" f="0" r="470"/>
        <g x="256 64 256 96" f="0"/>
        ${diode ? '<d x="256 0 256 64" f="2" mo="default"/>' : ""}
    </cir>`;

    async function run(cls: any, source: string, diode: boolean, linear: boolean) {
        vi.spyOn(console, "log").mockImplementation(() => {});
        if (!linear)
            vi.spyOn(cls.prototype, "getLinear").mockReturnValue(null);
        const app = await makeApp();
        const step = loadCircuit(circuit(source, diode), app);
        const sim = app.sim;
        sim.maxTimeStep = sim.timeStep = step;
        sim.analyzeCircuit();
        sim.preStampAndStampCircuit();
        const out: number[] = [];
        let n = 0;
        const hooks = SimulationManager.testHooks;
        SimulationManager.testHooks = { fixedStepsPerFrame: () => 1, batchesPerFrame: () => 1, clampTimeStep: (_t: number, s: number) => s,
            checkTime: () => ++n > 0, recordSwitchToggle: () => {} } as any;
        try {
            for (let k = 0; k < 150; k++) {
                sim.lastIterTime = 1;
                sim.runCircuit(true);
                for (const e of app.elmList)
                    for (let p = 0; p < e.getPostCount(); p++)
                        out.push(e.nodes[p].v, e.getCurrentIntoNode(p) * 1000);
            }
        } finally {
            SimulationManager.testHooks = hooks;
            vi.restoreAllMocks();
        }
        expect(app.elmList.length).toBe(diode ? 7 : 6);
        return { out, nonLinear: sim.circuitNonLinear, sourceStep: app.elmList[2].hasDoStep() };
    }

    const chip = (tag: string, ic: number, ex: string) => `<${tag} x="96 0 160 0" f="0" ic="${ic}" ex="${ex}"/>`;
    for (const [cls, tag, ic, ex] of [[CCCSElm, "CCCS", 2, "-a"], [CCCSElm, "CCCS", 2, "3*i+.001"],
                                      [VCCSElm, "VCCS", 2, ".001*(a-b)+.002"], [VCCSElm, "VCCS", 2, "-a/500"]] as const)
        for (const diode of [false, true])
            it(`${tag} ${ex}${diode ? ", with a diode" : ""}`, async () => {
                const a = await run(cls, chip(tag, ic, ex), diode, true);
                const b = await run(cls, chip(tag, ic, ex), diode, false);
                expect(a.nonLinear).toBe(diode);
                expect(a.sourceStep).toBe(false);
                expect(b.nonLinear).toBe(true);
                expect(Math.max(...a.out.map(Math.abs))).toBeGreaterThan(1);
                const worst = Math.max(...a.out.map((v, k) => Math.abs(v - b.out[k]!)));
                expect(worst).toBeLessThan(1e-4);
            });
});
