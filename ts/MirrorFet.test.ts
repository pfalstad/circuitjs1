import { describe } from "vitest";
import { testMirrored } from "./scripts/mirrorTests";

describe("circuits with MOSFETs or JFETs, the other way up", () => {
    testMirrored(d => d.some(t => t === "f" || t === "j"), 50);
});
