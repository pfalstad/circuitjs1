import { describe } from "vitest";
import { testMirrored } from "./scripts/mirrorTests";

describe("circuits with bipolar transistors, the other way up", () => {
    testMirrored(d => d.length > 0 && !d.some(t => t === "f" || t === "j"), 60);
});
