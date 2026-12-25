import { describe, it, expect } from "vitest";
import { ScopeLayout, type ScopeBox } from "./ScopeLayout";

interface Box extends ScopeBox { name: string }

// builds scopes like "a bc d" (b on top of c), each column 200 wide with a 10 pixel gap, 100 high
function make(s: string): Box[] {
    return s.split(" ").flatMap((col, i) => [...col].map((name, j) => ({
        name, position: i,
        rect: { x: i * 200, y: 500 + j * 100 / col.length, width: 190, height: 100 / col.length },
    })));
}
const show = (cols: Box[][]) => cols.map(c => c.map(s => s.name).join("")).join(" ");

// the arrangement after dropping a scope at a point, or null if nothing would happen
function drop(layout: string, name: string, x: number, y: number): string | null {
    const scopes = make(layout);
    const cols = ScopeLayout.columns(scopes);
    const src = scopes.find(s => s.name === name) ?? { ...make(name)[0], position: -1 };
    const t = ScopeLayout.targetAt(cols, src, x, y);
    return t && t.kind + ": " + show(ScopeLayout.arrange(cols, src, t));
}

describe("ScopeLayout", () => {
    it("reorders", () => {
        expect(drop("a b c", "c", 5, 550)).toBe("column: c a b");
        expect(drop("a b c", "a", 385, 550)).toBe("column: b a c");
        expect(drop("a b c", "a", 700, 550)).toBe("column: b c a");
        expect(drop("a b c", "c", 195, 550)).toBe("column: a c b");
    });
    it("does nothing when the scope is already there", () => {
        expect(drop("a b c", "a", 205, 550)).toBeNull();
        expect(drop("a b c", "c", 385, 550)).toBeNull();
        expect(drop("a b c", "c", 700, 550)).toBeNull();
        expect(drop("ab", "a", 100, 552)).toBeNull();
    });
    it("stacks and unstacks", () => {
        expect(drop("a b", "b", 100, 505)).toBe("stack: ba");
        expect(drop("a b", "b", 100, 595)).toBe("stack: ab");
        expect(drop("ab", "a", 100, 598)).toBe("stack: ba");
        expect(drop("ab", "a", 5, 575)).toBe("column: a b");
        expect(drop("ab", "a", 185, 575)).toBe("column: b a");
    });
    it("combines", () => {
        expect(drop("a b c", "a", 300, 550)).toBe("combine: b c");
        expect(drop("a bc", "a", 300, 575)).toBe("combine: bc");
    });
    it("docks a scope that wasn't docked", () => {
        expect(drop("a b", "x", 5, 550)).toBe("column: x a b");
        expect(drop("a b", "x", 300, 595)).toBe("stack: a bx");
        expect(drop("a b", "x", 300, 550)).toBe("combine: a b");
    });
});
