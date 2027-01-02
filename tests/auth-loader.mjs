import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = fileURLToPath(new URL("../src/", import.meta.url));

// Keep aliases and relative imports on one module graph per isolated API fixture.
export function loadApi(overrides = {}) {
  const cache = new Map();
  function load(id, directory = source) {
    if (Object.hasOwn(overrides, id)) return overrides[id];
    const require = createRequire(path.join(directory, "index.js"));
    if (!id.startsWith("@/") && !id.startsWith(".")) return require(id);
    const target = id.startsWith("@/") ? path.resolve(source, id.slice(2)) : path.resolve(directory, id);
    if (/\.(cjs|js|json)$/.test(target)) return require(target);
    const filename = target.endsWith(".ts") ? target : `${target}.ts`;
    const alias = `@/${path.relative(source, filename).replaceAll(path.sep, "/").slice(0, -3)}`;
    if (Object.hasOwn(overrides, alias)) return overrides[alias];
    if (alias === "@/lib/db") throw new Error("API tests require an isolated database fixture");
    if (cache.has(filename)) return cache.get(filename);
    const compiled = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      fileName: filename,
    });
    const exports = {};
    cache.set(filename, exports);
    const execute = new Function("exports", "require", compiled.outputText);
    execute(exports, name => load(name, path.dirname(filename)));
    return exports;
  }
  const db = overrides["@/lib/db"]?.default;
  if (db) db.function("product_brand", { deterministic: true }, load("@/lib/product").productBrand);
  return load;
}
