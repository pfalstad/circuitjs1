// Differential coverage for the digitalSynthesis() of the PISO options, AddressableLatchElm,
// UniversalShiftElm, the demultiplexer's enable pins and DigitalComparatorElm: the same random
// input sequence (one input changing at a time) goes to execute() on one instance and to the
// synthesized digital circuit for another, and every output has to agree after each change.
import { describe, it, expect, beforeEach, beforeAll } from "vitest";
import { customChipStart } from "./chip_desc";
import { buildDigitalCircuit, seedInitialDigitalState } from "./DigitalGraphBuilder";
import type { Chip } from "./chip";
import { CircuitElm } from "../CircuitElm";
import { connect } from "./testWiring";
import { PisoShiftElm } from "../PisoShiftElm";
import { AddressableLatchElm } from "../AddressableLatchElm";
import { UniversalShiftElm } from "../UniversalShiftElm";
import { DeMultiplexerElm } from "../DeMultiplexerElm";
import { DigitalComparatorElm } from "../DigitalComparatorElm";

beforeAll(() => {
    const off = { getState: () => false };
    (CircuitElm as any).app = (CircuitElm as any).app ?? {
        menus: { showValuesCheckItem: off, powerCheckItem: off, euroResistorCheckItem: off,
                 showOhmCheckItem: off, smallGridCheckItem: off },
    };
});
beforeEach(() => { CircuitElm.sim = { t: 0, maxTimeStep: 1e-6 } as any; });

function manualSource() {
    const src = {
        nodes: [] as any[], value: 0, chip: null as Chip | null,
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
function probe() {
    return {
        digitalSynthesis: () => ({ desc: [customChipStart(() => { }).inputPins(1)], pinMap: new Map([[0, 1]]) }),
        nodes: [] as any[],
    };
}

/** make() builds a configured element; `init` gives inputs their starting values. */
function differential(make: () => any, steps: number, init: Record<number, number> = {}, seed = 1) {
    const ref = make(), dut = make();
    const n = dut.getPostCount();
    dut.nodes = new Array(n).fill(null);
    const inputs: number[] = [], outputs: number[] = [];
    for (let i = 0; i < n; i++) (dut.pins[i].output ? outputs : inputs).push(i);
    const srcs = new Map<number, ReturnType<typeof manualSource>>();
    const elms: any[] = [];
    for (const i of inputs) {
        const s = manualSource();
        connect({ elm: s, num: 0 }, { elm: dut, num: i });
        srcs.set(i, s); elms.push(s);
    }
    for (const i of outputs) {
        const p = probe();
        connect({ elm: dut, num: i }, { elm: p, num: 0 });
        elms.push(p);
    }
    elms.push(dut);
    const { circuit, chipsByElm } = buildDigitalCircuit(elms);
    for (const s of srcs.values()) s.chip = chipsByElm.get(s)![0];
    const { pinMap, desc } = dut.digitalSynthesis();
    const outChip = (post: number) => chipsByElm.get(dut)![desc.findIndex((d: any) => d.outPin === pinMap.get(post))];

    const set = (i: number, v: number) => { srcs.get(i)!.set(v); ref.pins[i].value = v !== 0; };
    for (const [i, v] of Object.entries(init)) set(+i, v);
    ref.execute();
    circuit.run(20);

    let x = seed;
    const rnd = () => (x = (x * 1103515245 + 12345) & 0x7fffffff) >> 4;
    for (let step = 0; step < steps; step++) {
        const i = inputs[rnd() % inputs.length];
        set(i, srcs.get(i)!.value ^ 1);
        ref.execute();
        circuit.run(20);
        for (const o of outputs)
            expect(outChip(o).output, `step ${step}: post ${o} (${dut.pins[o].text}) after toggling post ${i} (${dut.pins[i].text})`)
                .toBe(ref.pins[o].value ? 1 : 0);
    }
}

const F = PisoShiftElm;
function piso(bits: number, flags: number) {
    return () => {
        const e: any = new PisoShiftElm(0, 0);
        e.bits = bits; e.data = new Array(bits).fill(false); e.flags |= flags;
        e.setupPins();
        return e;
    };
}

describe("digital synthesis of the new chip options and elements", () => {
    it("PISO as a 74195 (sync load, parallel outputs, /Q, /CLR)", () => {
        const mk = piso(4, F.FLAG_SYNC_LOAD | F.FLAG_PAR_OUT | F.FLAG_INV_OUT | F.FLAG_CLEAR);
        differential(mk, 3000, { [mk().clearPinIndex]: 1 });
    });
    it("PISO as a 74166 (sync load, clock inhibit, /CLR)", () => {
        const mk = piso(8, F.FLAG_SYNC_LOAD | F.FLAG_CLK_INHIBIT | F.FLAG_CLEAR);
        differential(mk, 3000, { [mk().clearPinIndex]: 1 }, 2);
    });
    it("PISO with every option", () => {
        const mk = piso(5, F.FLAG_SYNC_LOAD | F.FLAG_PAR_OUT | F.FLAG_INV_OUT | F.FLAG_CLEAR | F.FLAG_CLK_INHIBIT);
        differential(mk, 3000, { [mk().clearPinIndex]: 1 }, 3);
    });
    it("PISO with edge-triggered load and parallel outputs", () => {
        differential(piso(4, F.FLAG_PAR_OUT | F.FLAG_INV_OUT), 3000, {}, 4);
    });
    it("addressable latch (74259)", () => {
        const mk = () => new AddressableLatchElm(0, 0) as any;
        differential(mk, 3000, { [mk().clrPost]: 1 }, 5);
    });
    it("universal shift register (74194)", () => {
        const mk = () => new UniversalShiftElm(0, 0) as any;
        differential(mk, 3000, { [mk().clrPost]: 1 }, 6);
    });
    it("universal shift register, 1 and 6 bits", () => {
        for (const bits of [1, 6]) {
            const mk = () => { const e: any = new UniversalShiftElm(0, 0); e.bits = bits; e.setupPins(); return e; };
            differential(mk, 1500, { [mk().clrPost]: 1 }, 7 + bits);
        }
    });
    it("demultiplexer with 74138 enable pins", () => {
        const mk = () => {
            const e: any = new DeMultiplexerElm(0, 0);
            e.selectBitCount = 3;
            e.flags |= DeMultiplexerElm.FLAG_ENABLES | DeMultiplexerElm.FLAG_INVERT_OUTPUTS;
            e.setupPins();
            return e;
        };
        differential(mk, 2000, {}, 8);
    });
    it("digital comparator, 4 bits with cascade inputs, and 6 and 13 bits without", () => {
        const cmp = (bits: number, cascade: boolean) => () => {
            const e: any = new DigitalComparatorElm(0, 0);
            e.bits = bits;
            if (cascade) e.flags |= DigitalComparatorElm.FLAG_CASCADE;
            e.setupPins();
            return e;
        };
        differential(cmp(4, true), 2000, {}, 9);
        differential(cmp(6, false), 2000, {}, 10);
        differential(cmp(13, false), 2000, {}, 11);
    });
});
