import { expect, it } from "vitest";
import { CircuitNode } from "./CircuitNode";
import { LEDElm } from "./LEDElm";
import { ResistorElm } from "./ResistorElm";

it("checks forward current independently of LED brightness", () => {
    const led = new LEDElm(0, 0);
    led.maxBrightnessCurrent = .005;
    for (const current of [-.03, 0, .01, .02]) {
        led.current = current;
        expect(led.getOverloadWarning()).toBeNull();
    }
    led.current = .021;
    expect(led.getOverloadWarning()).toMatchObject({ value: .021, limit: .02, unit: "A" });
    led.warningCurrent = 0;
    expect(led.getOverloadWarning()).toBeNull();
});

it("checks power in either direction and accepts the threshold itself", () => {
    const r = new ResistorElm(0, 0);
    r.resistance = 100;
    r.setNode(0, new CircuitNode());
    for (const v of [5, -5, 6, -6]) {
        r.nodes[0].v = v;
        r.calculateCurrent();
        if (Math.abs(v) === 5)
            expect(r.getOverloadWarning()).toBeNull();
        else
            expect(r.getOverloadWarning()).toMatchObject({ value: .36, limit: .25, unit: "W" });
    }
});
