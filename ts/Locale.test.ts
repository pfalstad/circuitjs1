import { describe, it, expect, afterEach } from "vitest";
import { Locale } from "./Locale";

describe("Locale.LSF", () => {
    afterEach(() => Locale.localizationMap.clear());

    it("fills placeholders in the untranslated template", () => {
        expect(Locale.LSF("%1% melted", 42)).toBe("42% melted");
    });

    it("lets a translation reorder the placeholders", () => {
        Locale.localizationMap.set("expected %1, got %2", "%2 erhalten, %1 erwartet");
        expect(Locale.LSF("expected %1, got %2", ")", "x")).toBe("x erhalten, ) erwartet");
    });

    it("leaves placeholders with no argument alone", () => {
        expect(Locale.LSF("a %1 %3", "b")).toBe("a b %3");
    });
});
