import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getLang, t, tList } from "../js/i18n.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(getLang(), "ms");
assert.equal(t("type.Task"), "Tugasan");
assert.equal(t("cal.more", { n: 3 }), "+3 lagi");
assert.equal(tList("months").length, 12);
assert.equal(tList("weekdaysMon").length, 7);

// Every key used in the dictionary exists in both languages, and every data-i18n key in index.html exists.
const src = fs.readFileSync(path.join(root, "js/i18n.js"), "utf8");
const block = (name) => {
  const start = src.indexOf(`  ${name}: {`);
  const end = src.indexOf("\n  },", start);
  return new Set([...src.slice(start, end).matchAll(/^\s+"([^"]+)":/gm)].map((m) => m[1]));
};
const ms = block("ms");
const en = block("en");
assert.deepEqual([...ms].filter((k) => !en.has(k)), []);
assert.deepEqual([...en].filter((k) => !ms.has(k)), []);
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
for (const m of html.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)) assert.ok(ms.has(m[1]), `missing key ${m[1]}`);
for (const f of ["app.js", "notes-ui.js", "draw.js", "recur.js", "model.js", "notes.js"]) {
  const code = fs.readFileSync(path.join(root, "js", f), "utf8");
  for (const m of code.matchAll(/\bt\("([a-zA-Z]+\.[a-zA-Z_]+)"/g)) assert.ok(ms.has(m[1]), `missing key ${m[1]} in ${f}`);
}
console.log("i18n tests ok");
