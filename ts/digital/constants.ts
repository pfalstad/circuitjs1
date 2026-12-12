// Shared constants that both chip.ts and circuit.ts need, kept dependency-free to avoid a
// circular import between those two modules. Adapted from dice-ts/src/constants.ts.

// Unlike dice-ts (a fixed 1ps, matching DICE's own Circuit::timescale), TIMESCALE here is the
// existing user-configurable "Time step size (s)" (SimulationManager.maxTimeStep) - so an
// engine tick means exactly the same real-world duration the old digital/ engine's ticks did,
// and every existing per-element delay computed as "N seconds -> ticks" keeps working via the
// same knob. Mutable (not a true constant) because maxTimeStep can change across a circuit
// (re)load; set it once, before constructing any Chip, via setTimescale().
export let TIMESCALE = 1.0e-6;

export function setTimescale(seconds: number): void {
    if (!(seconds > 0)) throw new Error("TIMESCALE must be a positive number of seconds");
    TIMESCALE = seconds;
}

// Sentinel/"infinity" time, matching `~0ull` in the C++ original. A real IEEE-754 Infinity
// rather than a wrapping 64-bit pattern: arithmetic on it (e.g. `endTime += delta`) stays
// exactly Infinity instead of silently wrapping, which is closer to this engine's previous
// unbounded bigint behavior than truncating to a large-but-finite number would be.
export const MAX_U64 = Infinity;

// The original C++ prints a per-event trace line ("chip 'X' input changed...") unconditionally.
// Here it's opt-in - toggle for debugging a specific circuit rather than always-on console spam.
export let DEBUG_TRACE = false;

export function setDebugTrace(on: boolean): void {
    DEBUG_TRACE = on;
}

// The "always-correct baseline" toggle (EditOptions.ts's "Disable Digital Optimization"
// checkbox): false forces every synthesized Chip to run with optimizationDisabled (see
// SimulationManager.initDigitalCircuit()), which is what the verification harness compares the
// real optimized path against.
export let promotionEnabled = true;

export function setPromotionEnabled(on: boolean): void {
    promotionEnabled = on;
}

// Options > Other Options > "Optimize Only Elements With a Setting": when set (and
// promotionEnabled), an element type with no per-element "Disable Optimization" setting runs
// unoptimized, and an element that has the setting follows it. For circuits where only a few
// parts are periodic (the Apple II's timing chain and video counters, say): optimizing the
// non-periodic rest - a ROM, a shift register of video data - costs far more than it saves.
// See SimulationManager.initDigitalCircuit().
export let optimizeSelectedOnly = false;

export function setOptimizeSelectedOnly(on: boolean): void {
    optimizeSelectedOnly = on;
}

// DICE's 7400 (quad 2-input NAND) propagation delays: the built-in default for gate-like
// elements (re-exported by GateElm.ts).
export const DEFAULT_GATE_DELAY_LH_S = 11.0e-9;
export const DEFAULT_GATE_DELAY_HL_S = 7.0e-9;

// Options > Other Options > "Default Gate Delay LH/HL (s)": the delay of the gate-like
// elements without a delay setting of their own (inverter, tri-state buffer, SRAM, analog
// switches, MOSFET), and the delay a newly created GateElm starts with. Chips with their own
// datasheet timing (counters, flip-flops, ...) keep it. Saved with the circuit ("gdlh"/"gdhl").
export let gateDelayLH = DEFAULT_GATE_DELAY_LH_S;
export let gateDelayHL = DEFAULT_GATE_DELAY_HL_S;

export function setGateDelays(lh: number, hl: number): void {
    gateDelayLH = lh;
    gateDelayHL = hl;
}
