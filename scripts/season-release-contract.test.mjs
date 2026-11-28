import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");

test("the destructive legacy property demo seeder and its command cannot be run", () => {
  assert.equal(existsSync(new URL("scripts/src/seed-chalets.ts", root)), false);
  const scripts = JSON.parse(read("scripts/package.json")).scripts;
  assert.equal(scripts["seed-chalets"], undefined);
});

test("production build and startup do not import tests or local Preview seed files", () => {
  for (const path of ["package.json", "server.cjs", "scripts/build-cloud.mjs", "artifacts/api-server/src/index.ts"]) {
    const source = read(path);
    assert.doesNotMatch(source, /seed-chalets|season-preview-manifest|preview-season-demo/);
    assert.doesNotMatch(source, /(?:import|require)\s*(?:\(|[^;\n]*from\s*)["'][^"']*(?:\.test|integration\.test)/);
  }
});
