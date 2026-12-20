import { fileURLToPath } from "node:url";

const appRoot = fileURLToPath(new URL(".", import.meta.url));

/** @type {import('next').NextConfig} */
const config = {
  outputFileTracingRoot: appRoot,
  turbopack: { root: appRoot },
  output: process.env.DATA_LAB_DESKTOP_EXPORT === "1" ? "export" : undefined,
};

export default config;
