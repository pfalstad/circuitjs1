import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BatteryElm } from "./BatteryElm";
import { CircuitElm } from "./CircuitElm";
import { CircuitNode } from "./CircuitNode";
import { DCMotorElm } from "./DCMotorElm";
import { GroundElm } from "./GroundElm";
import { InductorElm } from "./InductorElm";
import { LampElm } from "./LampElm";
import { RailElm } from "./RailElm";
import { RelayCoilElm } from "./RelayCoilElm";
import { RelayContactElm } from "./RelayContactElm";
import { RelayElm } from "./RelayElm";
import { ResistorElm } from "./ResistorElm";
import { ThreePhaseMotorElm } from "./ThreePhaseMotorElm";
import { TimeDelayRelayElm } from "./TimeDelayRelayElm";
import { makeHeadlessApp } from "./scripts/headlessApp";
import { runSimulator, startSimulator } from "./scripts/simHarness";

beforeEach(() => { makeHeadlessApp(); });
afterEach(() => { vi.useRealTimers(); });

it("checks current in both directions and keeps saturation separate from winding failure", () => {
    const battery = new BatteryElm(0, 0);
    const coil = new InductorElm(0, 0);
    const [winding, saturation] = coil.getRatings();
    coil.setSaturationCurrent(.1);
    expect(coil.ratingLimit(saturation)).toBe(.1);
    expect(coil.canFailOpen(saturation)).toBe(false);
    expect(coil.canFailOpen(winding)).toBe(true);
    for (const i of [-2, 2]) {
        battery.current = coil.current = i;
        expect(battery.getRatings()[0].read(battery)).toBe(2);
        expect(winding.read(coil)).toBe(2);
    }
});

it("uses the winding currents, excluding the mechanical and rotor currents", () => {
    const motor = new DCMotorElm(0, 0);
    motor.coilCurrent = -4;
    motor.inertiaCurrent = 100;
    expect(motor.getRatings()[0].read(motor)).toBe(4);
    const three = new ThreePhaseMotorElm(0, 0);
    three.coilCurrents = [-5, 6, -7, 40, 50];
    expect(three.getRatings().map(r => r.read(three))).toEqual([5, 6, 7]);
    expect(three.getRatings().every(r => r.aggregation === "rms")).toBe(true);
});

it("separates the coil terminals from the highest loaded contact on each relay type", () => {
    const relay = new RelayElm(0, 0);
    const [coil, contacts] = relay.getRatings();
    relay.setNode(relay.nCoil2, new CircuitNode());
    relay.nodes[relay.nCoil2].v = 12;
    relay.switchCurrent = [.1, -3, .2];
    expect([coil.read(relay), contacts.read(relay)]).toEqual([12, 3]);
    expect(relay.canFailOpen(contacts)).toBe(false);
    expect(relay.canFailOpen(coil)).toBe(true);
    const contact = new RelayContactElm(0, 0);
    contact.switchCurrent = -2;
    expect(contact.getRatings()[0].read(contact)).toBe(2);
    const timer = new TimeDelayRelayElm(0, 0);
    timer.setNode(1, new CircuitNode());
    timer.setNode(3, new CircuitNode());
    timer.nodes[1].v = 24;
    timer.nodes[3].v = 4;
    timer.resistance = 2;
    expect(timer.getRatings().map(r => r.read(timer))).toEqual([24, 2]);
});

// Drive each device from 5 V through 100 ohms. Check actual solved current
// before the failure, after the automatic re-stamp and after a reset.
for (const Element of [BatteryElm, DCMotorElm, LampElm, InductorElm, RelayCoilElm, RelayElm]) {
    it("opens and restores the current path through " + Element.name, () => {
        vi.useFakeTimers();
        const app = CircuitElm.app;
        const on = { getState: () => true };
        app.menus = Object.assign(Object.create(app.menus), {
            overloadWarningsCheckItem: on, componentFailuresCheckItem: on,
        });
        const device = new Element(0, 0);
        const rating = device.getRatings()[0];
        device.setRatingLimit(rating, device instanceof LampElm ? 290 : .001);
        const load = new ResistorElm(0, 0);
        load.resistance = 100;
        load.setRatingLimit(load.getRatings()[0], 0);
        const rail = new RailElm(0, 0);
        rail.maxVoltage = 5;
        function place(e: CircuitElm, x: number, y: number, x2: number) {
            e.x = x; e.x2 = x2; e.y = e.y2 = y;
            e.allocNodes();
            e.setPoints();
            app.elmList.push(e);
        }
        place(device, 96, 96, 224);
        const p = device instanceof RelayElm ? device.nCoil1 : 0;
        const a = device.getPost(p), b = device.getPost(p + 1);
        place(new GroundElm(0, 0), a.x, a.y, a.x - 32);
        place(load, b.x, b.y, b.x + 64);
        place(rail, b.x + 64, b.y, b.x + 96);
        const read = () => [Math.abs(load.current)];
        startSimulator(app, 1e-4);
        const [before, after] = runSimulator(app, .2, 2, read);
        expect(before[1]).toBeGreaterThan(1e-4);
        expect(after[1]).toBeLessThan(1e-7);
        expect(device.failure?.rating).toBe(rating);
        app.sim.resetTime();
        device.setRatingLimit(rating, 0);
        startSimulator(app, 1e-4);
        expect(runSimulator(app, .2, 1, read)[0][1]).toBeGreaterThan(1e-4);
        expect(device.failure).toBeUndefined();
    });
}
