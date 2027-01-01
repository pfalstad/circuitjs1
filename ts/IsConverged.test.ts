// isConverged() lets us skip the last iteration of each time step.  It shouldn't change the results
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

describe("isConverged", () => {
    it("isn't inherited by an element with its own doStep(), unless that's ok", () => {
        // these only add things that don't use the node voltages
        const ok = ["RailElm", "VaractorElm"];
        const classes = new Map<string, { parent: string, doStep: boolean, isConverged: boolean }>();
        for (const f of readdirSync(".").filter(f => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
            // split into classes
            for (const s of readFileSync(f, "utf8").split(/^(?=(?:export )?(?:abstract )?(?:export )?class )/m)) {
                const m = /^(?:export )?(?:abstract )?class (\w+)(?: extends (\w+))?/.exec(s);
                if (m)
                    classes.set(m[1], { parent: m[2], doStep: /^\s+doStep\(/m.test(s), isConverged: /^\s+isConverged\(/m.test(s) });
            }
        }
        expect(classes.get("DiodeElm")).toEqual({ parent: "CircuitElm", doStep: true, isConverged: true });
        const bad: string[] = [];
        for (const [name, c] of classes) {
            if (!c.doStep || c.isConverged || ok.includes(name))
                continue;
            for (let p = classes.get(c.parent), pn = c.parent; p && pn !== "CircuitElm"; pn = p.parent, p = classes.get(pn))
                if (p.isConverged)
                    bad.push(name + " inherits it from " + pn);
        }
        expect(bad).toEqual([]);
    });
});
