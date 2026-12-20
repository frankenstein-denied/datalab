const { app, BrowserWindow, dialog, net, protocol, session } = require("electron");
const { realpath, stat } = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

if (process.platform === "win32" && require("electron-squirrel-startup")) {
  return;
}

const scheme = "datalab";
const appUrl = "datalab://app/";
const contentSecurityPolicy = [
  "default-src 'self'",
  // Next's static export includes inline hydration scripts.
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join("; ");

app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

if (process.platform === "win32") {
  app.setAppUserModelId("com.squirrel.DataLab.DataLab");
}

function parseAppUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "datalab:" && url.host === "app" && !url.username && !url.password) {
      return url;
    }
  } catch {
    // An invalid URL cannot identify an app resource.
  }
  return null;
}

function isInside(directory, file) {
  const relative = path.relative(directory, file);
  return relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(".." + path.sep) &&
    !path.isAbsolute(relative);
}

async function resolveAsset(directory, url) {
  const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (segments.some((segment) => /[\/\\:\x00-\x1f]|[. ]$/.test(segment))) {
    return null;
  }

  const target = path.join(directory, ...segments);
  const candidates = segments.length === 0
    ? [path.join(directory, "index.html")]
    : [target];

  if (segments.length > 0 && !path.extname(target)) {
    candidates.push(target + ".html", path.join(target, "index.html"));
  }

  for (const candidate of candidates) {
    if (!isInside(directory, candidate)) continue;
    try {
      // Resolve symlinks and junctions before opening the file.
      const file = await realpath(candidate);
      if (isInside(directory, file) && (await stat(file)).isFile()) {
        return file;
      }
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    }
  }
  return null;
}

function requestError(request, status, message, headers) {
  return new Response(request.method === "HEAD" ? null : message, { status, headers });
}

function startProtocol(directory) {
  protocol.handle(scheme, async (request) => {
    const url = parseAppUrl(request.url);
    if (!url) return requestError(request, 404, "Not found.");
    if (request.method !== "GET" && request.method !== "HEAD") {
      return requestError(request, 405, "Method not allowed.", { Allow: "GET, HEAD" });
    }

    try {
      const file = await resolveAsset(directory, url);
      if (!file) return requestError(request, 404, "Not found.");

      const response = await net.fetch(pathToFileURL(file).href);
      const headers = new Headers(response.headers);
      headers.set("Content-Security-Policy", contentSecurityPolicy);
      headers.set("X-Content-Type-Options", "nosniff");
      if (request.method === "HEAD") await response.body?.cancel();
      return new Response(request.method === "HEAD" ? null : response.body, {
        status: response.status,
        headers,
      });
    } catch (error) {
      if (error instanceof URIError) return requestError(request, 400, "Invalid resource path.");
      return requestError(request, 500, "Could not read app resource.");
    }
  });
}

function limitRendererSession() {
  const rendererSession = session.defaultSession;
  rendererSession.setPermissionCheckHandler(() => false);
  rendererSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  rendererSession.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
    (_details, respond) => respond({ cancel: true }),
  );
}


async function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 700,
    minHeight: 550,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      devTools: !app.isPackaged,
    },
  });

  const guardNavigation = (event) => {
    if (!event.isMainFrame || !parseAppUrl(event.url)) event.preventDefault();
  };

  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-frame-navigate", guardNavigation);
  window.webContents.on("will-redirect", guardNavigation);
  window.once("ready-to-show", () => window.show());

  try {
    await window.loadURL(appUrl);
  } catch (error) {
    if (!window.isDestroyed()) throw error;
  }
}

function startupFailed(error) {
  console.error("Data Lab desktop startup failed:", error);
  const message = app.isPackaged
    ? "Data Lab could not load its installed files. Reinstall Data Lab and try again."
    : "Data Lab could not load the static build. Run npm run build before opening the desktop app.";
  dialog.showErrorBox("Data Lab could not start", message);
  app.exit(1);
}

app.whenReady().then(async () => {
  const assetRoot = app.isPackaged ? process.resourcesPath : app.getAppPath();
  const directory = await realpath(path.join(assetRoot, "out"));
  if (!await resolveAsset(directory, new URL(appUrl))) {
    throw new Error("The static export is missing index.html.");
  }
  limitRendererSession();
  startProtocol(directory);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow().catch(startupFailed);
  });
  await createWindow();
}).catch(startupFailed);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
