import { describe, it, expect } from "vitest";
import { ScopeOverlays } from "./ScopeOverlays";

// draw the overlays of a scope with the given height, and return the text drawn, with positions
function draw(height: number, plotCount = 1) {
    const plot = { color: "#00ff00", getUnitText: (v: number) => v + " V" };
    const scope = {
        visiblePlots: new Array(plotCount).fill(plot), selectedPlot: -1, position: -1, text: null,
        rect: { width: 300, height }, calcPlotMaxAndMin: () => [3, -2],
        showMax: true, showMin: true, showP2P: true, scaleHintEnd: 0, fftPlot: {},
    } as any;
    const strings: { s: string; x: number; y: number }[] = [];
    const g = {
        setColor() {}, fillRect() {},
        drawString: (s: string, x: number, y: number) => strings.push({ s, x, y }),
    } as any;
    new ScopeOverlays(scope).draw(g);
    return strings;
}

describe("ScopeOverlays", () => {
    // 30 puts the bottom line at the same y as the second line from the top
    it.each([30, 100, 178])("shows the negative peak at the bottom of a scope of height %d", (height) => {
        expect(draw(height)).toContainEqual({ s: "Min=-2 V", x: 0, y: height - 5 });
    });

    it("leaves room for the bullet with more than one plot", () => {
        expect(draw(100, 2)).toContainEqual({ s: "Min=-2 V", x: 16, y: 95 });
    });

    it("doesn't move the other measurements down for the negative peak", () => {
        expect(draw(100).filter(t => !t.s.startsWith("Min"))).toEqual([
            { s: "Max=3 V", x: 0, y: 10 }, { s: "P-P=5 V", x: 0, y: 25 }]);
    });
});
