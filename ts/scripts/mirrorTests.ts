/// <reference types="node" />
import { it, expect, afterEach, vi } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { fileURLToPath } from "url";
import { makeApp } from "./simHarness";
import { devicesIn, runCircuitTest } from "./mirrorPolarity";

const dir = fileURLToPath(new URL("../../auto-tests/gen/", import.meta.url));
const circuits = ["circuits", "tests"].flatMap(d => readdirSync(dir + d).filter(f => f.endsWith(".txt")).map(f => `${d}/${f}`))
    .map(name => ({ name, text: readFileSync(dir + name, "utf8") }));

const SAMPLES = 200, MAX_STEPS = 5000;
// they'd be exactly the same, but for rounding
const TOLERANCE = 1e-7;

// Tests every regression test circuit (../auto-tests/gen) whose devices are the ones wanted, turned upside
// down: NPN for PNP, n channel for p channel, and every source negative.  It has to do the same thing, with
// every voltage and current negative, and the same power.  (Two test files share these, to run in parallel.)
export function testMirrored(wanted: (devices: string[]) => boolean, atLeast: number): void {
    afterEach(() => { vi.restoreAllMocks(); });
    const found = circuits.filter(c => wanted(devicesIn(c.text)));

    it("finds the circuits", () => {
        expect(found.length).toBeGreaterThanOrEqual(atLeast);
    });

    it.each(found)("$name", async ({ text }) => {
        vi.spyOn(console, "log").mockImplementation(() => {});
        const a = runCircuitTest(await makeApp(), text, false, SAMPLES, MAX_STEPS);
        const b = runCircuitTest(await makeApp(), text, true, SAMPLES, MAX_STEPS);
        expect(b.times).toEqual(a.times);
        const wrong: string[] = [];
        const check = (what: string, k: number, x: number, y: number) => {
            if (!(Math.abs(x - y) <= TOLERANCE))
                wrong.push(`${what} at t=${a.times[k]}: ${x}, mirrored ${y}`);
        };
        a.samples.forEach((elms, k) => elms.forEach((e, i) => {
            const m = b.samples[k]![i]!;
            e.volts.forEach((v, n) => check(`${e.name} voltage ${n}`, k, v, -m.volts[n]!));
            e.currents.forEach((c, n) => check(`${e.name} current ${n}`, k, c, -m.currents[n]!));
            check(`${e.name} power`, k, e.power, m.power);
            if (e.region !== m.region)
                wrong.push(`${e.name} at t=${a.times[k]}: ${e.region}, mirrored ${m.region}`);
        }));
        expect(wrong.slice(0, 10)).toEqual([]);
    }, 60000);
}
