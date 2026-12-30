import { describe, it, expect } from "vitest";
import "./scripts/headlessApp";
import { EditDialog } from "./EditDialog";

describe("EditDialog.parseUnits", () => {
    const values: [string, number][] = [
        // plain numbers and prefixes
        ["10", 10], ["-5", -5], ["+5", 5], [".5", .5], ["5.", 5], ["4.416e-8", 4.416e-8], ["1.2E+3", 1200],
        ["10f", 10e-15], ["10p", 10e-12], ["10n", 10e-9], ["10u", 10e-6], ["10 u", 10e-6], ["10m", .01],
        ["10k", 1e4], ["10K", 1e4], ["10M", 1e7], ["10meg", 1e7], ["10G", 1e10], ["1e3k", 1e6],
        ["2k2", 2200], ["4n7", 4.7e-9],
        // with a unit
        ["10uF", 10e-6], ["100 nF", 100e-9], ["22pf", 22e-12], ["1fF", 1e-15], ["4u7F", 4.7e-6],
        ["100mH", .1], ["5mV", .005], ["-15V", -15], ["20mA", .02], ["50 mW", .05], ["2000mAh", 2],
        ["1kHz", 1000], ["1.5 MHz", 1.5e6], ["2.4GHz", 2.4e9], ["60 Hz", 60], ["10ms", .01], ["5usec", 5e-6], ["2s", 2],
        ["100 ohm", 100], ["4.7kohm", 4700], ["10 k ohms", 1e4], ["1megohm", 1e6], ["10kΩ", 1e4], ["10k\u2126", 1e4], ["1MΩ", 1e6],
        ["100R", 100], ["4R7", 4.7], ["10mR", .01], ["50%", 50], ["90deg", 90], ["25 °C", 25],
        ["0.5 V/ns", .5], ["0.02 Kg.m^2", .02], ["0.1 Nm/A", .1], ["2 farads", 2],
        // both micro signs
        ["10µ", 10e-6], ["10μF", 10e-6], ["4µ7", 4.7e-6],
        ["5rms", 5 * Math.SQRT2], ["5 mVrms", .005 * Math.SQRT2],
    ];
    it.each(values)("reads %j", (text, value) => {
        expect(EditDialog.parseUnits(text) / value).toBeCloseTo(1, 12);
    });

    // the callers keep the old value then
    it.each(["", "abc", "1,5k", "1,000", "1.2.3", "1 000", "10-20", "1/2", "10kk", "1 kilohm", "5Vpp", "5 V p-p"])("refuses %j", text => {
        expect(() => EditDialog.parseUnits(text)).toThrow();
    });
});
