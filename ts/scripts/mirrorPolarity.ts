/// <reference types="node" />
// Turns a circuit upside down: every NPN transistor becomes PNP, every n channel FET p channel
// (and the other way around), diodes are turned around, and sources are negated.  It should
// then do exactly what the original does, with every voltage and current negative.
// MirrorBipolar.test.ts and MirrorFet.test.ts check that it does.

import { SimulationManager } from "../SimulationManager";
import { CircuitElm } from "../CircuitElm";
import { Scope } from "../Scope";
import { SwitchElm } from "../SwitchElm";
import { DarlingtonElm } from "../DarlingtonElm";
import { OTAElm } from "../OTAElm";
import { SubcircuitModel } from "../SubcircuitModel";
import { TransistorElm } from "../TransistorElm";
import { loadCircuit } from "./simHarness";
import { installMiniDom } from "./minidom";

installMiniDom();

// elements that are turned around by swapping their first two posts, and FETs, whose source and
// drain (posts 1 and 2) trade places, since a p channel FET has its source at post 2
const DIODES = ["d", "z", "LED", "Varactor", "pc"];
const FETS = ["f", "j"];
// elements that work the same in both directions, or only look at voltages
const SYMMETRIC = ["w", "r", "g", "c", "l", "s", "S", "p", "pt", "O", "M", "x", "b", "ln", "T", "tt", "cr", "aout", "OTA",
    "dm", "tm", "mm", "clm", "ext"];
const NOT_LOADED = ["Scope", "o", "h", "adj", "test", "switchevent", "scopedata"];
// digital elements, which have no equivalent for negative voltages
const WRAPPED = ["And", "Or", "Nor", "Nand", "I", "Timer", "DFlipFlop", "ctr", "cl", "dmux", "ssd", "LEDArray"];
// elements made of other elements, which are wrapped instead
const WRAPPED_INSIDE = ["nor"];

const num = (e: Element, attr: string, def: number) => parseFloat(e.getAttribute(attr) ?? String(def));
const negate = (e: Element, attr: string, def: number) => e.setAttribute(attr, String(-num(e, attr, def)));
const flip = (e: Element, bits: number) => e.setAttribute("f", String(num(e, "f", 0) ^ bits));
const swapNodes = (e: Element, a: number, b: number) => {
    const nn = e.getAttribute("nn")!.split(" ");
    [nn[a], nn[b]] = [nn[b]!, nn[a]!];
    e.setAttribute("nn", nn.join(" "));
};

function mirrorElement(e: Element): void {
    const tag = e.tagName;
    // inside a subcircuit, it's the node numbers that say what's connected, not the coordinates
    const inside = e.getAttribute("nn") != null;
    if (tag === "t") {
        negate(e, "pn", 1);
        flip(e, 1);     // FLAG_FLIP, to keep the collector and emitter where they were
    } else if (FETS.includes(tag)) {
        flip(e, 1 | 8); // FLAG_PNP, and FLAG_FLIP, to keep the source and drain where they were
        if (inside)
            swapNodes(e, 1, 2);
    } else if (tag === "dar")
        negate(e, "pnp", 1);
    else if (DIODES.includes(tag)) {
        if (inside)
            swapNodes(e, 0, 1);
        else {
            const [x, y, x2, y2] = e.getAttribute("x")!.split(" ");
            e.setAttribute("x", [x2, y2, x, y].join(" "));
        }
    } else if (["R", "v", "VarRail"].includes(tag)) {
        negate(e, "maxv", 5);
        negate(e, "bias", 0);
        if (tag === "VarRail")
            negate(e, "fr", 5);     // its present voltage
    } else if (tag === "L") {
        negate(e, "hi", 5);
        negate(e, "lo", 0);
    } else if (tag === "i")
        negate(e, "cu", .01);
    else if (tag === "a") {
        const max = num(e, "ma", 15), min = num(e, "mi", -15);
        e.setAttribute("ma", String(-min));
        e.setAttribute("mi", String(-max));
    } else if (tag === "as") {
        negate(e, "th", 2.5);
        flip(e, 1);     // FLAG_INVERT
    } else if (tag === "ccm" || tag === "cc") {
        const attr = tag === "cc" ? "mo" : "nm";
        e.setAttribute(attr, e.getAttribute(attr) + "-mirrored");
        if (tag === "ccm")
            [...e.children].forEach(mirrorElement);
    } else if (!SYMMETRIC.includes(tag) && !WRAPPED.includes(tag) && !WRAPPED_INSIDE.includes(tag))
        throw new Error(`don't know how to mirror ${tag}`);
    if (tag === "c")
        negate(e, "iv", 1e-3);
    if (tag === "l")
        negate(e, "ic", 0);
}

// the devices with a polarity in a circuit, counting those in its subcircuits, as element types
export function devicesIn(text: string): string[] {
    const devices = (e: Element): string[] => [...e.children].flatMap(c =>
        ["t", ...FETS, "dar", "OTA"].includes(c.tagName) ? [c.tagName] : c.tagName === "ccm" ? devices(c) : []);
    const doc = new DOMParser().parseFromString(text, "text/xml");
    addBuiltinModels(doc);
    return devices(doc.documentElement);
}

// adds the definitions of the built-in subcircuits (LM317, TL431) that a circuit uses, so they get mirrored too
function addBuiltinModels(doc: Document): void {
    const root = doc.documentElement;
    const used = new Set([...root.children].filter(c => c.tagName === "cc").map(c => c.getAttribute("mo")));
    for (const text of SubcircuitModel.internalModels) {
        const model = new DOMParser().parseFromString(text, "text/xml").documentElement;
        if (used.has(model.getAttribute("nm")))
            (root.childNodes as any).unshift(model);
    }
}

// makes an element see the circuit the right way up, though it's in one that's upside down
function wrap(ce: any): void {
    const sim: any = SimulationManager.theSim;
    const nodes = () => {
        const all = new Set<any>();
        ce.nodes.forEach((n: any) => n && all.add(n));
        return all;
    };
    // these call each other, so only negate the outermost
    let depth = 0;
    const neg = (v: any) => v === undefined || depth > 1 ? v : -v;
    const stamps: Record<string, (orig: any) => (...args: any[]) => void> = {
        updateVoltageSource: o => (a: any, b: any, vs: any, v: any) => o(a, b, vs, neg(v)),
        stampVoltageSource: o => (a: any, b: any, vs: any, v: any) => o(a, b, vs, neg(v)),
        stampRightSide: o => (n: any, v: any) => o(n, neg(v)),
        stampRightSideVS: o => (n: any, v: any) => o(n, neg(v)),
        stampCurrentSource: o => (a: any, b: any, v: any) => o(a, b, neg(v)),
    };
    for (const name of ["stamp", "doStep", "startIteration", "stepFinished", "calculateCurrent",
                        "isConverged", "checkStability"]) {
        if (ce[name] === undefined)
            continue;
        const orig = ce[name].bind(ce);
        ce[name] = (...params: any[]) => {
            const ns = nodes();
            ns.forEach(n => n.v = -n.v);
            for (const s in stamps)
{
                const stamp = stamps[s]!((SimulationManager.prototype as any)[s].bind(sim));
                sim[s] = (...args: any[]) => {
                    depth++;
                    try { stamp(...args); } finally { depth--; }
                };
            }
            try {
                return orig(...params);
            } finally {
                for (const s in stamps)
                    delete sim[s];
                ns.forEach(n => n.v = -n.v);
            }
        };
    }
    const setCurrent = ce.setCurrent.bind(ce), into = ce.getCurrentIntoNode.bind(ce);
    ce.setCurrent = (vs: any, c: number) => setCurrent(vs, -c);
    ce.getCurrentIntoNode = (n: number) => -into(n);
}

// region is what the info box says a transistor or FET is doing ("saturation"...)
export interface Reading { name: string; volts: number[]; currents: number[]; power: number; region: string }
export interface Run { times: number[]; samples: Reading[][] }

// runs a test circuit from reset for as long as its <test> tag says, clicking its switches, as TestManager
// does.  if that's more than maxSteps time steps, stops there, with the clicks sooner to fit them all in.
// if mirrored, turns it upside down first.  gives every element's voltages and currents, with
// the posts in the original's order
export function runCircuitTest(app: any, text: string, mirrored: boolean, sampleCount: number, maxSteps = Infinity): Run {
    const doc = new DOMParser().parseFromString(text, "text/xml");
    const root = doc.documentElement;
    const find = (tag: string) => [...root.children].filter(c => c.tagName === tag);
    const events = find("switchevent").map(e => ({ t: num(e, "t", 0), en: num(e, "en", 0) }));
    const len = num(find("test")[0]!, "len", 0);
    // leave out scopes and what's not part of the circuit
    for (let i = root.childNodes.length - 1; i >= 0; i--)
        if (NOT_LOADED.includes((root.childNodes[i] as Element).tagName))
            (root.childNodes as any).splice(i, 1);
    const tags = [...root.children].filter(c => c.getAttribute("x") != null).map(c => c.tagName);
    if (mirrored) {
        addBuiltinModels(doc);
        [...root.children].forEach(mirrorElement);
    }
    // sliders draw themselves.  (only for now, since having a window makes others expect a whole browser)
    const g = globalThis as any;
    g.getComputedStyle = () => ({ getPropertyValue: () => "" });
    g.window = { devicePixelRatio: 1 };
    app.repaint = () => {};
    let timeStep: number;
    try {
        timeStep = loadCircuit(new XMLSerializer().serializeToString(doc), app);
    } finally {
        delete g.window;
        delete g.getComputedStyle;
    }
    const elms: any[] = app.elmList;
    if (elms.length !== tags.length)
        throw new Error("elements missing");
    // stopping doesn't end runCircuit()'s loop without the rest of the app
    app.stop = (s: string) => { throw new Error(`${s} at t=${app.sim.t}`); };
    const sim = app.sim;
    sim.adjustTimeStep = (num(root, "f", 0) & 64) !== 0;
    sim.minTimeStep = num(root, "mts", 50e-12);
    const stop = Math.min(len, maxSteps * timeStep);
    for (const e of events)
        e.t *= stop / len;

    // the same random numbers for both
    let seed = 1;
    const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
    app.getrand = (n: number) => Math.floor(random() * n);
    app.random = { nextDouble: random };

    if (mirrored)
        elms.forEach((ce, i) => {
            if (WRAPPED.includes(tags[i]!))
                wrap(ce);
            if (WRAPPED_INSIDE.includes(tags[i]!))
                ce.compElmList.forEach(wrap);
            // a crystal's capacitors start out charged to 1mV, like any others
            if (tags[i] === "cr")
                for (const e of ce.compElmList)
                    if (e.initialVoltage)
                        e.initialVoltage = -e.initialVoltage;
            // an OTA is made of transistors and two supplies
            if (ce instanceof OTAElm)
                for (const e of ce.compElmList as any[]) {
                    if (e instanceof TransistorElm)
                        e.pnp = -e.pnp;
                    else
                        e.maxVoltage = -e.maxVoltage;
                }
            // there's no flag to swap a Darlington's collector and emitter
            if (ce instanceof DarlingtonElm) {
                const [c, e] = [ce.getPost(1)!, ce.getPost(2)!];
                (ce as any).setPost(1, e);
                (ce as any).setPost(2, c);
            }
        });
    const post = (i: number, n: number) => !mirrored ? n :
        DIODES.includes(tags[i]!) && n < 2 ? 1 - n : FETS.includes(tags[i]!) && (n === 1 || n === 2) ? 3 - n : n;

    const analyze = () => {
        sim.analyzeCircuit();
        sim.preStampAndStampCircuit();
    };
    // (a subcircuit's getPower() fails if there's text in it)
    const power = (ce: any): number => ce.compElmList ? ce.compElmList.reduce((p: number, c: any) => p + power(c), 0) :
        ce.getPostCount() > 0 ? ce.getPower() : 0;
    // for getInfo()
    CircuitElm.showFormat ??= { format: String } as any;
    CircuitElm.shortFormat ??= { format: String } as any;
    const region = (ce: any, tag: string) => {
        const line = tag === "t" ? 2 : FETS.includes(tag) ? 5 : -1;
        const info: string[] = [];
        if (line >= 0)
            ce.getInfo(info);
        return info[line] ?? "";
    };
    // a transistor's Vbe, Vbc and Vce, as in scopes
    const scopeVolts = (ce: any) => ce instanceof TransistorElm ?
        [Scope.VAL_VBE, Scope.VAL_VBC, Scope.VAL_VCE].map(v => ce.getScopeValue(v)) : [];
    const scopeCurrents = (ce: any) => ce instanceof TransistorElm ?
        [Scope.VAL_IB, Scope.VAL_IC, Scope.VAL_IE].map(v => ce.getScopeValue(v)) : [];
    const run: Run = { times: [], samples: [] };
    const sample = () => {
        run.times.push(sim.t);
        run.samples.push(elms.map((ce, i) => {
            const posts = [...Array(ce.getPostCount()).keys()].map(n => post(i, n));
            return { name: `${tags[i]} ${i}`, volts: [...posts.map(n => ce.nodes[n].v), ...scopeVolts(ce)],
                     currents: [...posts.map(n => ce.getCurrentIntoNode(n)), ...scopeCurrents(ce)], region: region(ce, tags[i]!), power: WRAPPED.includes(tags[i]!) || WRAPPED_INSIDE.includes(tags[i]!) ? 0 : power(ce) };
        }));
    };
    let next = 0;
    const eps = timeStep * 1e-3;
    const hooks = SimulationManager.testHooks;
    SimulationManager.testHooks = {
        recordSwitchToggle: () => {},
        fixedStepsPerFrame: () => 200,
        clampTimeStep: (_t: number, ts: number) => ts,
        checkTime: () => {
            while (run.times.length < sampleCount && sim.t >= (run.times.length + 1) * stop / sampleCount - eps)
                sample();
            return run.times.length === sampleCount || (next < events.length && sim.t >= events[next]!.t - eps);
        },
    } as any;
    try {
        sim.maxTimeStep = sim.timeStep = timeStep;
        for (const ce of elms)
            ce.reset();
        analyze();
        sim.lastIterTime = 1;
        while (run.times.length < sampleCount) {
            sim.runCircuit(true);
            let clicked = false;
            for (; next < events.length && sim.t >= events[next]!.t - eps; next++, clicked = true)
                (elms[events[next]!.en] as SwitchElm).toggle();
            if (clicked)
                analyze();
        }
    } finally {
        SimulationManager.testHooks = hooks;
    }
    return run;
}
