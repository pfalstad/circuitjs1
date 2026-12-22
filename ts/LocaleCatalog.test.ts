import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { Locale } from "./Locale";

// Checks every string catalog in public/locale the way Locale.load() reads it.
const dir = join(__dirname, "public", "locale");
const files = readdirSync(dir).filter(f => /^locale_.*\.txt$/.test(f));

const placeholders = (s: string) => [...new Set(s.match(/%\d/g) ?? [])].sort();

describe.each(files)("%s", (file) => {
    // strip a leading BOM the way the browser's UTF-8 decoding does
    const text = readFileSync(join(dir, file), "utf-8").replace(/^\uFEFF/, "");
    const map = Locale.processLocale(text);

    it("has no lines the loader would skip", () => {
        const dropped = text.split(/\r?\n/).filter(line => {
            if (line.length === 0 || line.startsWith("#"))
                return false;
            // pre-existing dead entries from the Java version: the code builds these links itself
            if (line.startsWith('"<a href='))
                return false;
            const q2 = line.indexOf('"', 1);
            return !(line.startsWith('"') && line.substr(q2, 3) === '"="' && line.endsWith('"'));
        });
        expect(dropped).toEqual([]);
    });

    it("keeps every %N placeholder of the key in its translation", () => {
        const bad: string[] = [];
        map.forEach((value, key) => {
            const p = placeholders(key);
            if (p.length > 0 && placeholders(value).join() !== p.join())
                bad.push(key + " => " + value);
        });
        expect(bad).toEqual([]);
    });
});
