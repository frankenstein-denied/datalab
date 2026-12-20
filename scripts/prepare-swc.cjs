const { cpSync, existsSync } = require("node:fs");
const path = require("node:path");

function prepareWindowsSwc() {
  if (process.platform !== "win32") return;

  const dependencies = path.join(__dirname, "..", "node_modules");
  const next = path.join(dependencies, "next");
  const wasm = path.join(dependencies, "@next", "swc-wasm-nodejs");
  const nextManifest = path.join(next, "package.json");
  const wasmManifest = path.join(wasm, "package.json");

  if (!existsSync(nextManifest) || !existsSync(wasmManifest)) {
    console.error("Missing Next.js compiler dependencies. Run npm install in mockup-app, then rerun this command.");
    process.exitCode = 1;
    return;
  }

  const { version: nextVersion } = require(nextManifest);
  const { version: wasmVersion } = require(wasmManifest);

  if (nextVersion !== wasmVersion) {
    throw new Error("Next.js and its SWC WebAssembly package must have the same version. Run npm install in mockup-app.");
  }

  // Prepare Next.js's fallback directory before it tries to invoke npm itself.
  cpSync(wasm, path.join(next, "wasm", "@next", "swc-wasm-nodejs"), { recursive: true });
}

prepareWindowsSwc();
