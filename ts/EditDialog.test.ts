import { describe, it, expect } from "vitest";
import "./scripts/headlessApp";
import { EditDialog } from "./EditDialog";
import { EditInfo } from "./EditInfo";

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
        ["5 volts", 5], ["0.02 kg.m2", .02], ["25 ℃", 25], ["3 dB/octave", 3],
        // both micro signs
        ["10µ", 10e-6], ["10μF", 10e-6], ["4µ7", 4.7e-6],
        ["5rms", 5 * Math.SQRT2], ["5 mVrms", .005 * Math.SQRT2],
    ];
    it.each(values)("reads %j", (text, value) => {
        expect(EditDialog.parseUnits(text) / value).toBeCloseTo(1, 12);
    });

    // the callers show an error or keep the old value then
    it.each(["", "abc", "1,5k", "1,000", "1.2.3", "1 000", "10-20", "1/2", "10kk", "1 kilohm", "5Vpp", "5 V p-p",
        "1:10", "1;5", "1'000", "1_000", "5x10^3", "5 × 10^3", "5e", "0x10", "10T", "5V1", "5V 1k"])("refuses %j", text => {
        expect(() => EditDialog.parseUnits(text)).toThrow();
    });
});

describe("EditDialog.apply", () => {
    // just enough of a dialog to apply one numeric field
    function makeDialog(value: number, text: string) {
        const ei = new EditInfo("Resistance (ohms)", value).setPositive();
        ei.textf = { value: text };
        const applied: number[] = [];
        const dlg = Object.create(EditDialog.prototype);
        Object.assign(dlg, {
            einfos: [ei], einfocount: 1, stateOnly: false,
            elm: { setEditValue: (n: number, e: EditInfo) => { applied.push(e.value); } },
            errorLabel: { textContent: "", style: { display: "none" } },
            cframe: { needAnalyze() {} },
        });
        return { dlg, ei, applied };
    }

    it("shows an error for text that isn't a value, until it's fixed", () => {
        const { dlg, ei, applied } = makeDialog(100, "1,5k");
        expect(dlg.apply()).toBe(false);
        expect(applied).toEqual([]);
        expect(dlg.errorLabel.textContent).toContain("Invalid value");
        expect(dlg.errorLabel.style.display).toBe("");
        ei.textf.value = "1.5k";
        expect(dlg.apply()).toBe(true);
        expect(applied).toEqual([1500]);
        expect(dlg.errorLabel.style.display).toBe("none");
    });

    it("doesn't complain about a value it showed itself", () => {
        const { dlg } = makeDialog(Infinity, EditDialog.unitStringVal(null, Infinity));
        expect(dlg.apply()).toBe(true);
    });
});
