const path = require("node:path");

// The renderer is already bundled in out. Keep the launcher and Squirrel's
// runtime dependency tree in the application archive.
const startupPackages = new Set(["electron-squirrel-startup", "debug", "ms"]);
const projectDirectory = __dirname.replace(/\\/g, "/");

function ignoreAppFile(filePath) {
  const normalized = filePath.replace(/\\/g, "/");
  const relative = normalized.startsWith(projectDirectory + "/")
    ? normalized.slice(projectDirectory.length + 1)
    : normalized.replace(/^\/+/, "");
  const [directory, packageName] = relative.split("/");

  if (!directory || normalized === projectDirectory ||
      directory === "package.json" || directory === "desktop") {
    return false;
  }
  if (directory === "node_modules") {
    return Boolean(packageName) && !startupPackages.has(packageName);
  }
  return true;
}

module.exports = {
  outDir: "desktop-dist",
  packagerConfig: {
    asar: true,
    executableName: "DataLab",
    extraResource: [path.join(__dirname, "out")],
    ignore: ignoreAppFile,
    // Packager's pruning takes precedence over its ignore filter for modules.
    prune: false,
  },
  makers: [
    {
      name: "@electron-forge/maker-squirrel",
      platforms: ["win32"],
      config: { name: "DataLab", setupExe: "Data Lab Setup.exe" },
    },
  ],
};
