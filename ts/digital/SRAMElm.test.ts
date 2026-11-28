// Covers SRAMElm.digitalSynthesis()/isTriStateOutput()/digitalTriStateReadbackPin() (see their
// own docstrings): one CUSTOM_CHIP per data bit, matching dice-ts's own bipolar-RAM catalog
// entries (chips/82S16.cpp, chips/8225.cpp), except SRAMElm's data pins are genuinely
// bidirectional (same pin drives while reading, receives while writing) where those real chips
// have separate Din/Dout pins - so a write must capture the RESOLVED bus value via the readback
// pin, not this element's own (forced-to-0-while-writing) output. Same Object.create()-based
// construction and manualSource()/probe()/connect() helpers as DigitalSynthesisPhase3.test.ts
// (see its header comment for why).
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { customChipStart, chipStart } from "./chip_desc";
import { buildDigitalCircuit, buildDigitalGraph, disposeDigitalGraph, seedDigitalGraph } from "./DigitalGraphBuilder";
import { loadWasmEngine } from "./wasmEngine";
import { sourceCell, pushSourceValue } from "./nativeKinds";
import type { Chip } from "./chip";
import { SRAMElm } from "../SRAMElm";
import { CircuitElm } from "../CircuitElm";
import { connect } from "./testWiring";

beforeEach(() => {
    CircuitElm.sim = { t: 0, maxTimeStep: 1e-6 } as any;
});

function tieSource(tie: "VCC" | "GND") {
    return { digitalTie: () => tie, nodes: [] as { links: { num: number; elm: any }[] }[] };
}

function probe() {
    return {
        digitalSynthesis: () => ({ desc: [customChipStart(() => { }).inputPins(1)], pinMap: new Map([[0, 1]]) }),
        nodes: [] as { links: { num: number; elm: any }[] }[],
    };
}

function manualSource(initial: 0 | 1) {
    const src = {
        nodes: [] as { links: { num: number; elm: any }[] }[],
        value: initial,
        chip: null as Chip | null,
        digitalSynthesis: () => ({
            desc: [customChipStart((chip: Chip) => {
                if (src.value !== chip.output) chip.pendingEvent = chip.circuit.queuePush(chip, 0);
            }).outputPin(1)],
            pinMap: new Map([[0, 1]]),
        }),
        set(v: 0 | 1) {
            src.value = v;
            if (src.chip && v !== src.chip.output) src.chip.pendingEvent = src.chip.circuit.queuePush(src.chip, 0);
        },
    };
    return src;
}

// An external tri-state bus driver (data & enable), so a write test can put a real value onto
// SRAM's shared data node - see isTriStateOutput's own "AND(enable, data)" convention.
function triStateSource(data: 0 | 1, enable: 0 | 1) {
    const src = {
        nodes: [] as { links: { num: number; elm: any }[] }[],
        data, enable,
        chip: null as Chip | null,
        isTriStateOutput: () => true,
        digitalSynthesis: () => ({
            desc: [customChipStart((chip: Chip) => {
                const out = (src.data && src.enable) ? 1 : 0;
                if (out !== chip.output) chip.pendingEvent = chip.circuit.queuePush(chip, 0);
            }).outputPin(1)],
            pinMap: new Map([[0, 1]]),
        }),
        poke() {
            const out = (src.data && src.enable) ? 1 : 0;
            if (src.chip && out !== src.chip.output) src.chip.pendingEvent = src.chip.circuit.queuePush(src.chip, 0);
        },
    };
    return src;
}

function chipAt(elm: any, post: number, chipsByElm: Map<any, Chip[]>): Chip {
    const { pinMap, desc } = elm.digitalSynthesis();
    const pin = pinMap.get(post)!;
    const idx = desc.findIndex((d: any) => d.outPin === pin);
    return chipsByElm.get(elm)![idx];
}

function makeSram(addressBits: number, dataBits: number, map: [number, number][] = [],
        separateIO = false): any {
    const sram = Object.create(SRAMElm.prototype) as any;
    sram.addressBits = addressBits;
    sram.dataBits = dataBits;
    sram.addressNodes = 2;
    sram.dataNodes = 2 + addressBits;
    sram.dataInNodes = separateIO ? sram.dataNodes + dataBits : sram.dataNodes;
    sram.internalNodes = sram.dataInNodes + dataBits; // == getPostCount()
    sram.flags = separateIO ? SRAMElm.FLAG_SEPARATE_IO : 0;
    sram.map = new Map(map);
    sram.nodes = [];
    return sram;
}

describe("SRAMElm.digitalSynthesis() - read", () => {
    it("reads back the stored word when WE is deasserted and OE is asserted", () => {
        const sram = makeSram(1, 2, [[1, 0b10]]);
        const we = tieSource("VCC"); // WE deasserted (active low)
        const oe = tieSource("GND"); // OE asserted
        const addr = tieSource("VCC"); // address 1
        const sinks = [probe(), probe()];

        connect({ elm: we, num: 0 }, { elm: sram, num: 0 });
        connect({ elm: oe, num: 0 }, { elm: sram, num: 1 });
        connect({ elm: addr, num: 0 }, { elm: sram, num: 2 });
        connect({ elm: sram, num: 3 }, { elm: sinks[0], num: 0 });
        connect({ elm: sram, num: 4 }, { elm: sinks[1], num: 0 });

        const { circuit, chipsByElm } = buildDigitalCircuit([we, oe, addr, sram, ...sinks]);
        circuit.run(20);

        expect(chipAt(sram, 3, chipsByElm).output).toBe(1); // bit0 of 0b10
        expect(chipAt(sram, 4, chipsByElm).output).toBe(0); // bit1 of 0b10
    });

    it("tri-states its outputs (reads 0) while OE is deasserted", () => {
        const sram = makeSram(1, 1, [[1, 1]]);
        const we = tieSource("VCC");
        const oe = manualSource(1); // OE deasserted (active low, 1 = high = disabled)
        const addr = tieSource("VCC");
        const sink = probe();

        connect({ elm: we, num: 0 }, { elm: sram, num: 0 });
        connect({ elm: oe, num: 0 }, { elm: sram, num: 1 });
        connect({ elm: addr, num: 0 }, { elm: sram, num: 2 });
        connect({ elm: sram, num: 3 }, { elm: sink, num: 0 });

        const { circuit, chipsByElm } = buildDigitalCircuit([we, oe, addr, sram, sink]);
        oe.chip = chipsByElm.get(oe)![0];
        circuit.run(20);
        expect(chipAt(sram, 3, chipsByElm).output).toBe(0);

        oe.set(0);
        circuit.run(20);
        expect(chipAt(sram, 3, chipsByElm).output).toBe(1);
    });
});

describe("SRAMElm.digitalSynthesis() - write (via digitalTriStateReadbackPin)", () => {
    it("captures an external tri-state writer's value onto the shared data bus", () => {
        const warn = vi.spyOn(console, "log").mockImplementation(() => { });
        const sram = makeSram(1, 2);
        const we = manualSource(1); // deasserted initially
        const oe = tieSource("VCC"); // permanently deasserted - SRAM never drives here
        const addr = tieSource("VCC"); // address 1
        const writers = [triStateSource(0, 0), triStateSource(0, 0)];

        connect({ elm: we, num: 0 }, { elm: sram, num: 0 });
        connect({ elm: oe, num: 0 }, { elm: sram, num: 1 });
        connect({ elm: addr, num: 0 }, { elm: sram, num: 2 });
        connect({ elm: sram, num: 3 }, { elm: writers[0], num: 0 });
        connect({ elm: sram, num: 4 }, { elm: writers[1], num: 0 });

        const { circuit, chipsByElm } = buildDigitalCircuit([we, oe, addr, sram, ...writers]);
        we.chip = chipsByElm.get(we)![0];
        writers[0].chip = chipsByElm.get(writers[0])![0];
        writers[1].chip = chipsByElm.get(writers[1])![0];
        circuit.run(20);
        expect(warn).not.toHaveBeenCalled(); // both writers + SRAM are tri-state -> clean OR-merge

        // drive data = 0b10 onto the bus, then assert WE.
        writers[0].data = 1; writers[0].enable = 1; writers[0].poke();
        writers[1].data = 0; writers[1].enable = 1; writers[1].poke();
        we.set(0);
        circuit.run(20);

        expect(sram.map.get(1)).toBe(0b10);
        warn.mockRestore();
    });

    it("never drives its own output while WE is asserted, regardless of OE", () => {
        const sram = makeSram(1, 1, [[1, 1]]);
        const we = tieSource("GND"); // asserted
        const oe = tieSource("GND"); // asserted too - should still not drive while writing
        const addr = tieSource("VCC");
        const writer = triStateSource(1, 1);
        const sink = probe();

        connect({ elm: we, num: 0 }, { elm: sram, num: 0 });
        connect({ elm: oe, num: 0 }, { elm: sram, num: 1 });
        connect({ elm: addr, num: 0 }, { elm: sram, num: 2 });
        connect({ elm: sram, num: 3 }, { elm: writer, num: 0 }, { elm: sink, num: 0 });

        const { circuit, chipsByElm } = buildDigitalCircuit([we, oe, addr, sram, writer, sink]);
        writer.chip = chipsByElm.get(writer)![0];
        circuit.run(20);

        expect(chipAt(sram, 3, chipsByElm).output).toBe(0); // SRAM's own contribution stays 0
        expect(chipsByElm.get(sink)![0].inputLinks[0].chip.output).toBe(1); // bus shows writer's 1
        expect(sram.map.get(1)).toBe(1); // and it got captured
    });
});

describe("SRAMElm.digitalSynthesis() - FLAG_SEPARATE_IO", () => {
    it("writes from a plain (non-tri-state) source on the separate Din pin", () => {
        const warn = vi.spyOn(console, "log").mockImplementation(() => { });
        const sram = makeSram(1, 2, [], true);
        const we = tieSource("GND"); // asserted
        const oe = tieSource("VCC"); // deasserted - doesn't matter while writing
        const addr = tieSource("VCC"); // address 1
        // ordinary sources, NOT tri-state-marked - separate I/O needs no merge machinery at all.
        const din = [tieSource("VCC"), tieSource("GND")]; // data = 0b10

        connect({ elm: we, num: 0 }, { elm: sram, num: 0 });
        connect({ elm: oe, num: 0 }, { elm: sram, num: 1 });
        connect({ elm: addr, num: 0 }, { elm: sram, num: 2 });
        connect({ elm: din[0], num: 0 }, { elm: sram, num: sram.dataInNodes });
        connect({ elm: din[1], num: 0 }, { elm: sram, num: sram.dataInNodes + 1 });

        const { circuit } = buildDigitalCircuit([we, oe, addr, sram, ...din]);
        circuit.run(20);

        expect(warn).not.toHaveBeenCalled();
        expect(sram.map.get(1)).toBe(0b10);
        warn.mockRestore();
    });

    it("reads normally, and Dout is never wired to Din", () => {
        const sram = makeSram(1, 1, [[1, 1]], true);
        const we = tieSource("VCC"); // deasserted
        const oe = tieSource("GND"); // asserted
        const addr = tieSource("VCC");
        const din = tieSource("GND"); // Din=0, irrelevant while reading
        const sink = probe();

        connect({ elm: we, num: 0 }, { elm: sram, num: 0 });
        connect({ elm: oe, num: 0 }, { elm: sram, num: 1 });
        connect({ elm: addr, num: 0 }, { elm: sram, num: 2 });
        connect({ elm: din, num: 0 }, { elm: sram, num: sram.dataInNodes });
        connect({ elm: sram, num: 3 }, { elm: sink, num: 0 });

        const { circuit, chipsByElm } = buildDigitalCircuit([we, oe, addr, sram, din, sink]);
        circuit.run(20);
        // Dout must resolve to SRAM's own chip directly - no OR-merge glue chip involved, since
        // Din/Dout are separate physical posts and never share a node.
        expect(chipAt(sram, 3, chipsByElm).output).toBe(1); // stored bit, unaffected by Din=0
    });
});

describe("SRAMElm.digitalSynthesis() - FLAG_INVERT_OUTPUT", () => {
    it("drives the inverted stored bit, and 1 (not 0) while OE is deasserted", () => {
        const sram = makeSram(1, 2, [[1, 0b10]], true);
        sram.flags |= SRAMElm.FLAG_INVERT_OUTPUT;
        const we = tieSource("VCC"); // WE deasserted (active low)
        const oe = manualSource(1); // OE deasserted
        const addr = tieSource("VCC"); // address 1
        const din = [tieSource("GND"), tieSource("GND")];
        const sinks = [probe(), probe()];

        connect({ elm: we, num: 0 }, { elm: sram, num: 0 });
        connect({ elm: oe, num: 0 }, { elm: sram, num: 1 });
        connect({ elm: addr, num: 0 }, { elm: sram, num: 2 });
        connect({ elm: din[0], num: 0 }, { elm: sram, num: sram.dataInNodes });
        connect({ elm: din[1], num: 0 }, { elm: sram, num: sram.dataInNodes + 1 });
        connect({ elm: sram, num: 3 }, { elm: sinks[0], num: 0 });
        connect({ elm: sram, num: 4 }, { elm: sinks[1], num: 0 });

        const { circuit, chipsByElm } = buildDigitalCircuit([we, oe, addr, sram, ...din, ...sinks]);
        oe.chip = chipsByElm.get(oe)![0];
        circuit.run(20);
        expect(chipAt(sram, 3, chipsByElm).output).toBe(1); // disabled reads 1
        expect(chipAt(sram, 4, chipsByElm).output).toBe(1);

        oe.set(0);
        circuit.run(20);
        expect(chipAt(sram, 3, chipsByElm).output).toBe(0); // NOT bit0 of 0b10
        expect(chipAt(sram, 4, chipsByElm).output).toBe(1); // NOT bit1 of 0b10
    });
});

describe("SRAMElm.setupPins() - FLAG_SEPARATE_IO analog pin layout", () => {
    // Regression: internalNodes (the base index of the per-bit voltage-source nodes ChipElm's
    // getNodeCount() = getPostCount() + getInternalNodeCount() places right after every real
    // post - see setupPins()'s own comment) was computed as a fixed dataNodes+dataBits offset,
    // which undercounted once separate I/O added a whole extra block of real Din posts - the
    // Din pins ended up numbered PAST the end of the (correctly-sized) `pins` array, so
    // ChipElm.setPoints() crashed reading `pins[i].side0` for the missing slots. Caught here by
    // checking every pins[] slot is actually populated, rather than by asserting the specific
    // numeric formula (which is what was wrong in the first place).
    function makeBareSram(addressBits: number, dataBits: number): any {
        const sram = Object.create(SRAMElm.prototype) as any;
        sram.addressBits = addressBits;
        sram.dataBits = dataBits;
        sram.bitOrder = 0;
        sram.flags = 0;
        sram.map = new Map();
        return sram;
    }

    it("populates every pins[] slot up to getPostCount(), with and without separate I/O", () => {
        const sram = makeBareSram(2, 4);

        sram.setupPins();
        expect(sram.pins.length).toBe(sram.getPostCount());
        for (let i = 0; i < sram.getPostCount(); i++) expect(sram.pins[i]).toBeDefined();

        sram.flags |= SRAMElm.FLAG_SEPARATE_IO;
        sram.setupPins();
        expect(sram.pins.length).toBe(sram.getPostCount());
        for (let i = 0; i < sram.getPostCount(); i++) expect(sram.pins[i]).toBeDefined();
        expect(sram.internalNodes).toBe(sram.getPostCount());
    });
});

// On the WASM engine the live contents sit inside the engine; SramMemory.syncFromEngine copies
// them back. Writes must reach `map` before the contents are shown or saved and when the circuit
// is rebuilt, and a reload-on-reset must not be overwritten by the engine's stale copy.
describe("SRAMElm on the WASM engine", () => {
    beforeAll(async () => { await loadWasmEngine(); });

    function rig(initial: [number, number][]) {
        const sram = makeSram(2, 2, initial, true);
        const level = new Map<any, boolean>();
        const src = (high: boolean) => {
            const s: any = { nodes: [] };
            level.set(s, high);
            s.digitalSynthesis = () => ({ desc: [sourceCell(() => level.get(s)!).outputPin(1)], pinMap: new Map([[0, 1]]) });
            return s;
        };
        // WE high (inactive), OE low, address 0, data in 0.
        const pins = [src(true), src(false), src(false), src(false), src(false), src(false)];
        pins.forEach((p, k) => connect({ elm: p, num: 0 }, { elm: sram, num: k < 4 ? k : k + 2 }));
        const graph = buildDigitalGraph([...pins, sram], "wasm");
        graph.circuit.drainZeroDelayEvents();
        const set = (k: number, high: boolean) => { level.set(pins[k], high); pushSourceValue(graph.chipsByElm.get(pins[k])![0], high); };
        const write = (address: number, value: number) => {
            set(2, (address & 2) !== 0); set(3, (address & 1) !== 0);
            set(4, (value & 2) !== 0); set(5, (value & 1) !== 0);
            graph.circuit.run(20);
            set(0, false); graph.circuit.run(20);
            set(0, true); graph.circuit.run(20);
        };
        return { sram, graph, write };
    }

    it("copies writes back for the contents text and when the circuit is freed", () => {
        const { sram, graph, write } = rig([[1, 2]]);
        write(2, 3);
        expect(sram.map.get(2)).toBeUndefined(); // still only in the engine
        expect(sram.contentsToString()).toBe("1: 2 3\n");
        write(3, 1);
        disposeDigitalGraph(graph);
        expect([...sram.map.entries()].filter(([, v]) => v !== 0).sort()).toEqual([[1, 2], [2, 3], [3, 1]]);
    });

    it("keeps reloaded contents after a reset", () => {
        const { sram, graph, write } = rig([[1, 2]]);
        sram.flags |= SRAMElm.FLAG_RELOAD_ON_RESET;
        sram.initialMap = new Map(sram.map);
        write(2, 3);
        sram.pins = Array.from({ length: sram.getPostCount() }, () => ({})); // for ChipElm.reset()
        sram.reset();
        disposeDigitalGraph(graph);
        expect([...sram.map.entries()]).toEqual([[1, 2]]);
    });
});

// A live source (a logic input) driving /WE high must read high while the circuit first settles,
// or the SRAM sees /WE low at address 0 and overwrites that word with the bus value.
describe("SRAMElm startup", () => {
    beforeAll(async () => { await loadWasmEngine(); });

    for (const engine of ["ts", "wasm"] as const) {
        it(`keeps address 0 when /WE is held high by a source (${engine})`, () => {
            const sram = makeSram(2, 2, [[0, 3], [1, 2]]);
            const src = (high: boolean) => {
                const s: any = { nodes: [] };
                s.digitalSynthesis = () => ({ desc: [sourceCell(() => high).outputPin(1)], pinMap: new Map([[0, 1]]) });
                return s;
            };
            // /WE high, /OE low, address 0
            const pins = [src(true), src(false), src(false), src(false)];
            pins.forEach((p, k) => connect({ elm: p, num: 0 }, { elm: sram, num: k }));
            const graph = buildDigitalGraph([...pins, sram], engine);
            graph.circuit.drainZeroDelayEvents();
            graph.circuit.run(20);
            disposeDigitalGraph(graph);
            expect(sram.map.get(0)).toBe(3);
            expect(sram.map.get(1)).toBe(2);
        });

        // A graph rebuilt at load carries the state of the one before it (see DigitalStateSnapshot),
        // which can be from before its gates had run: here the inverter driving /WE carried as 0.
        // Settling that in (seedCarriedValues()) must not write the data bus over address 0.
        it(`keeps address 0 when a rebuilt graph carries a stale low /WE (${engine})`, () => {
            const sram = makeSram(2, 2, [[0, 3], [1, 2]]);
            const src = (high: boolean) => {
                const s: any = { nodes: [] };
                s.digitalSynthesis = () => ({ desc: [sourceCell(() => high).outputPin(1)], pinMap: new Map([[0, 1]]) });
                return s;
            };
            const inv: any = { nodes: [] };
            inv.digitalSynthesis = () => ({ desc: [chipStart((pin) => { pin[2] = pin[1] ^ 1; }).inputPins(1).outputPin(2)],
                pinMap: new Map([[0, 1], [1, 2]]) });
            const low = src(false);
            connect({ elm: low, num: 0 }, { elm: inv, num: 0 });
            connect({ elm: inv, num: 1 }, { elm: sram, num: 0 });
            const pins = [src(false), src(false), src(false)];
            pins.forEach((p, k) => connect({ elm: p, num: 0 }, { elm: sram, num: k + 1 }));
            const elms = [low, inv, ...pins, sram];
            const graph = buildDigitalGraph(elms, engine);
            seedDigitalGraph(elms, graph, { byElm: new Map([[inv, [0]]]), byPost: new Map() });
            graph.circuit.drainZeroDelayEvents();
            graph.circuit.run(20);
            disposeDigitalGraph(graph);
            expect(sram.map.get(0)).toBe(3);
            expect(sram.map.get(1)).toBe(2);
        });

        // /WE from a gate (here an inverter of a low source): the gate's output starts at 0, and
        // must be settled to 1 before the SRAM looks at it, or address 0 gets the data bus (0)
        it(`keeps address 0 when /WE is held high by a gate (${engine})`, () => {
            const sram = makeSram(2, 2, [[0, 3], [1, 2]]);
            const src = (high: boolean) => {
                const s: any = { nodes: [] };
                s.digitalSynthesis = () => ({ desc: [sourceCell(() => high).outputPin(1)], pinMap: new Map([[0, 1]]) });
                return s;
            };
            const inv: any = { nodes: [] };
            inv.digitalSynthesis = () => ({ desc: [chipStart((pin) => { pin[2] = pin[1] ^ 1; }).inputPins(1).outputPin(2)],
                pinMap: new Map([[0, 1], [1, 2]]) });
            const low = src(false);
            connect({ elm: low, num: 0 }, { elm: inv, num: 0 });
            connect({ elm: inv, num: 1 }, { elm: sram, num: 0 });
            // /OE low, address 0
            const pins = [src(false), src(false), src(false)];
            pins.forEach((p, k) => connect({ elm: p, num: 0 }, { elm: sram, num: k + 1 }));
            const graph = buildDigitalGraph([low, inv, ...pins, sram], engine);
            graph.circuit.drainZeroDelayEvents();
            graph.circuit.run(20);
            disposeDigitalGraph(graph);
            expect(sram.map.get(0)).toBe(3);
            expect(sram.map.get(1)).toBe(2);
        });
    }
});
