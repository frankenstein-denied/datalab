const { spawnSync } = require("node:child_process");
const { existsSync } = require("node:fs");
const { mkdir, writeFile } = require("node:fs/promises");
const path = require("node:path");

const appRoot = path.resolve(__dirname, "..");
const sealUrl = "https://sorsu-rsrcs-oapp.sgp1.digitaloceanspaces.com/wp-content/uploads/2023/04/sorsu.png";

async function includeSorSuSeal() {
  const directory = path.join(appRoot, "public", "branding");
  const target = path.join(directory, "sorsu.png");
  if (existsSync(target)) return;

  try {
    const response = await fetch(sealUrl, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error("SorSU returned HTTP " + response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    if (!bytes.subarray(0, 8).equals(pngSignature)) throw new Error("The response was not a PNG");
    await mkdir(directory, { recursive: true });
    await writeFile(target, bytes, { flag: "wx" });
  } catch (error) {
    console.warn("Could not include the SorSU seal:", error.message);
  }
}

async function buildDesktop() {
  await includeSorSuSeal();
  const build = spawnSync(process.execPath, [require.resolve("next/dist/bin/next"), "build", "--webpack"], {
    cwd: appRoot,
    env: { ...process.env, DATA_LAB_DESKTOP_EXPORT: "1" },
    stdio: "inherit",
  });
  if (build.error) throw build.error;
  process.exitCode = build.status ?? 1;
}

buildDesktop().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
