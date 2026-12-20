const { spawnSync } = require("node:child_process");
const path = require("node:path");

const appRoot = path.resolve(__dirname, "..");
const build = spawnSync(process.execPath, [require.resolve("next/dist/bin/next"), "build", "--webpack"], {
  cwd: appRoot,
  env: { ...process.env, DATA_LAB_DESKTOP_EXPORT: "1" },
  stdio: "inherit",
});
if (build.error) console.error(build.error.message);
process.exitCode = build.status ?? 1;
