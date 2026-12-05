// MOSFETs and pull-up resistors on the digital engine: a MOSFET is a pass switch between source and
// drain (MosfetElm.digitalSynthesis()), a resistor from a rail or ground is a weak pull-up/down
// (ResistorElm.digitalSynthesis()), and rail/ground nodes are fixed group boundaries
// (DigitalGraphBuilder's nodeTie()).
import { describe, it, expect, beforeEach } from "vitest";
import { customChipStart } from "./chip_desc";
import { buildDigitalCircuit } from "./DigitalGraphBuilder";
import type { Chip } from "./chip";
import { CircuitElm } from "../CircuitElm";
import { NMosfetElm, PMosfetElm } from "../MosfetElm";
import { ResistorElm } from "../ResistorElm";
import { RailElm } from "../RailElm";
import { GroundElm } from "../GroundElm";
import { connect } from "./testWiring";

beforeEach(() => {
    CircuitElm.sim = { t: 0, maxTimeStep: 1e-6 } as any;
});

function probe() {
    return {
        digitalSynthesis: () => ({ desc: [customChipStart(() => { }).inputPins(1)], pinMap: new Map([[0, 1]]) }),
        nodes: [] as any[],
    };
}

function source(initial: number) {
    const src = {
        nodes: [] as any[],
        value: initial,
        chip: null as Chip | null,
        digitalSynthesis: () => ({
            desc: [customChipStart((chip: Chip) => {
                if (src.value !== chip.output) chip.pendingEvent = chip.circuit.queuePush(chip, 0);
            }).outputPin(1)],
            pinMap: new Map([[0, 1]]),
        }),
        set(v: number) {
            src.value = v;
            if (src.chip && v !== src.chip.output) src.chip.pendingEvent = src.chip.circuit.queuePush(src.chip, 0);
        },
    };
    return src;
}

const withNodes = <T>(e: T): T => { (e as any).nodes = []; return e; };
const nmos = () => withNodes(new NMosfetElm(0, 0) as any);
const pmos = () => withNodes(new PMosfetElm(0, 0) as any);
const rail = () => withNodes(new RailElm(0, 0) as any);   // DC 5V: ties to VCC
const ground = () => withNodes(new GroundElm(0, 0) as any);
const GATE = 0, SRC = 1, DRN = 2;

function run(elms: any[], sources: ReturnType<typeof source>[]) {
    const graph = buildDigitalCircuit(elms);
    for (const s of sources) s.chip = graph.chipsByElm.get(s)![0];
    graph.circuit.run(1000);
    return graph;
}

const read = (graph: any, sink: any) => graph.chipsByElm.get(sink)![0].inputLinks[0].chip.output;

describe("MOSFETs on the digital engine", () => {
    it("NMOS (A and B) NOR (C and D) with a resistor pull-up", () => {
        // out -- R -- 5V; out -- A -- B -- gnd; out -- C -- D -- gnd
        const [a, b, c, d] = [0, 0, 0, 0].map(source);
        const [fa, fb, fc, fd] = [nmos(), nmos(), nmos(), nmos()];
        const r = withNodes(new ResistorElm(0, 0) as any), vcc = rail(), gnd = ground(), sink = probe();
        connect({ elm: vcc, num: 0 }, { elm: r, num: 0 });
        connect({ elm: r, num: 1 }, { elm: fa, num: DRN }, { elm: fc, num: DRN }, { elm: sink, num: 0 });
        connect({ elm: fa, num: SRC }, { elm: fb, num: DRN });
        connect({ elm: fc, num: SRC }, { elm: fd, num: DRN });
        connect({ elm: fb, num: SRC }, { elm: fd, num: SRC }, { elm: gnd, num: 0 });
        [[a, fa], [b, fb], [c, fc], [d, fd]].forEach(([s, f]) => connect({ elm: s, num: 0 }, { elm: f, num: GATE }));

        const graph = run([sink, r, vcc, gnd, fa, fb, fc, fd, a, b, c, d], [a, b, c, d]);
        for (let m = 0; m < 16; m++) {
            const bits = [3, 2, 1, 0].map(k => (m >> k) & 1);
            [a, b, c, d].forEach((s, i) => s.set(bits[i]));
            graph.circuit.run(1000);
            const expected = (bits[0] & bits[1]) | (bits[2] & bits[3]) ? 0 : 1;
            expect(read(graph, sink), `inputs ${bits.join("")}`).toBe(expected);
        }
    });

    it("CMOS inverter", () => {
        // 5V -- PMOS -- out -- NMOS -- gnd
        const inp = source(0), p = pmos(), n = nmos(), vcc = rail(), gnd = ground(), sink = probe();
        connect({ elm: vcc, num: 0 }, { elm: p, num: SRC });
        connect({ elm: p, num: DRN }, { elm: n, num: DRN }, { elm: sink, num: 0 });
        connect({ elm: n, num: SRC }, { elm: gnd, num: 0 });
        connect({ elm: inp, num: 0 }, { elm: p, num: GATE }, { elm: n, num: GATE });

        const graph = run([sink, p, n, vcc, gnd, inp], [inp]);
        expect(read(graph, sink)).toBe(1);
        inp.set(1); graph.circuit.run(1000);
        expect(read(graph, sink)).toBe(0);
        inp.set(0); graph.circuit.run(1000);
        expect(read(graph, sink)).toBe(1);
    });

    it("a pull-up resistor loses to a gate output driving the same node", () => {
        const drv = source(0), r = withNodes(new ResistorElm(0, 0) as any), vcc = rail(), sink = probe();
        connect({ elm: vcc, num: 0 }, { elm: r, num: 0 });
        connect({ elm: r, num: 1 }, { elm: drv, num: 0 }, { elm: sink, num: 0 });

        const graph = run([sink, r, vcc, drv], [drv]);
        expect(read(graph, sink)).toBe(0);
        drv.set(1); graph.circuit.run(1000);
        expect(read(graph, sink)).toBe(1);
    });
});
