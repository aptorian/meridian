import { app, BrowserWindow, Menu, screen, shell, ipcMain } from "electron";
import { fileURLToPath, pathToFileURL } from "url";
import http from "http";
import path from "path";
import fs from "fs";
import https from "https";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDev = !app.isPackaged;
const DEV_ORIGIN = "http://localhost:5173";
const DIST_INDEX_PATH = path.join(__dirname, "..", "dist", "index.html");
const DIST_INDEX_URL = pathToFileURL(DIST_INDEX_PATH).href;

// --- URL validation helpers ---
function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:") return true;
    if (isDev && parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isAllowedAppNavigation(rawUrl) {
  try {
    if (isDev) {
      const parsed = new URL(rawUrl);
      return parsed.origin === DEV_ORIGIN;
    }
    return rawUrl === DIST_INDEX_URL || rawUrl.startsWith(`${DIST_INDEX_URL}#`) || rawUrl.startsWith(`${DIST_INDEX_URL}?`);
  } catch {
    return false;
  }
}

function isFromMainFrame(event) {
  return !!mainWindow && !mainWindow.isDestroyed() && event.senderFrame === mainWindow.webContents.mainFrame;
}

// --- Window state persistence ---
const stateFile = path.join(app.getPath("userData"), "window-state.json");

function loadWindowState() {
  try {
    if (fs.existsSync(stateFile)) {
      return JSON.parse(fs.readFileSync(stateFile, "utf-8"));
    }
  } catch {
    // ignore corrupt state
  }
  return null;
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  const bounds = win.getBounds();
  const state = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    isMaximized: win.isMaximized(),
  };
  try {
    fs.writeFileSync(stateFile, JSON.stringify(state));
  } catch {
    // ignore write errors
  }
}

function getValidatedState() {
  const saved = loadWindowState();
  if (!saved) return null;

  const displays = screen.getAllDisplays();
  const visible = displays.some((d) => {
    const { x, y, width, height } = d.workArea;
    return (
      saved.x >= x - 100 &&
      saved.x < x + width &&
      saved.y >= y - 100 &&
      saved.y < y + height
    );
  });

  return visible ? saved : null;
}

// --- Deep link buffering (handles cold starts on macOS and Windows) ---
let mainWindow = null;
let rendererReady = false;
let pendingDeepLink = process.argv.find((arg) => arg.startsWith("meridian://")) || null;

function dispatchDeepLink(url) {
  if (!url || !url.startsWith("meridian://")) return;
  if (mainWindow && !mainWindow.isDestroyed() && rendererReady) {
    mainWindow.webContents.send("oauth-callback", url);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  } else {
    pendingDeepLink = url;
  }
}

// --- Single instance lock (required for Windows deep links) ---
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, commandLine) => {
    const url = commandLine.find((arg) => arg.startsWith("meridian://"));
    if (url) dispatchDeepLink(url);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// --- Deep link protocol registration ---
const PROTOCOL = "meridian";
if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [
      path.resolve(process.argv[1]),
    ]);
  }
} else {
  app.setAsDefaultProtocolClient(PROTOCOL);
}

app.on("open-url", (event, url) => {
  event.preventDefault();
  dispatchDeepLink(url);
});

// --- Loopback OAuth server (RFC 8252: reliable on unsigned macOS & Windows) ---
const loopbackSessions = new Map();
let loopbackCounter = 0;

function cleanupLoopbackSession(sessionId) {
  const session = loopbackSessions.get(sessionId);
  if (!session) return;
  loopbackSessions.delete(sessionId);
  if (session.timeoutId) clearTimeout(session.timeoutId);
  try { session.server.close(); } catch { /* ignore */ }
}

function buildCallbackHtml(ok, message) {
  const safeMsg = String(message || "").replace(/[<>&"]/g, (ch) => (
    { "<": "&lt;", ">": "&gt;", "&": "&amp;", "\"": "&quot;" }[ch]
  ));
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Meridian</title>
  <style>
    body {
      background: #1a1a1e;
      color: rgba(255,255,255,0.78);
      font-family: -apple-system, BlinkMacSystemFont, "DM Sans", sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100vh;
      margin: 0;
      text-align: center;
      padding: 24px;
    }
    .card { max-width: 360px; }
    h1 { font-size: 16px; font-weight: 500; margin: 0 0 8px; color: ${ok ? "#a8cda9" : "#e8b5ba"}; }
    p { font-size: 13px; color: rgba(255,255,255,0.55); margin: 0; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${ok ? "Connected to Meridian" : "Sign-in did not complete"}</h1>
    <p>${safeMsg}</p>
  </div>
</body>
</html>`;
}

function prepareLoopbackAuth() {
  // Cancel and settle any superseded sessions before opening a new one
  for (const session of Array.from(loopbackSessions.values())) {
    session.cancel();
  }

  return new Promise((resolve, reject) => {
    const sessionId = `lb_${++loopbackCounter}_${Date.now()}`;
    let resolveResult = null;
    let settled = false;
    let bufferedResult = null;

    const deliver = (payload, discardIfUnattached = false) => {
      if (settled) return;
      settled = true;
      if (resolveResult) {
        cleanupLoopbackSession(sessionId);
        resolveResult(payload);
      } else if (discardIfUnattached) {
        cleanupLoopbackSession(sessionId);
      } else {
        bufferedResult = payload;
        const current = loopbackSessions.get(sessionId);
        if (current?.timeoutId) clearTimeout(current.timeoutId);
        try { server.close(); } catch { /* ignore */ }
      }
    };

    const server = http.createServer((req, res) => {
      try {
        if (req.method !== "GET") {
          res.writeHead(405, { "Content-Type": "text/plain", Connection: "close" });
          res.end("Method not allowed");
          return;
        }
        const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
        if (reqUrl.pathname !== "/callback") {
          res.writeHead(404, { "Content-Type": "text/plain", Connection: "close" });
          res.end("Not found");
          return;
        }
        const errParam =
          reqUrl.searchParams.get("convexAuthError") ||
          reqUrl.searchParams.get("error") ||
          reqUrl.searchParams.get("calendar_error");
        const hasExpectedSuccessParam =
          reqUrl.searchParams.has("convexAuthCode") ||
          reqUrl.searchParams.has("code") ||
          reqUrl.searchParams.has("calendar_ticket") ||
          reqUrl.searchParams.has("calendar_connected");
        if (!errParam && !hasExpectedSuccessParam) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
          res.end(
            buildCallbackHtml(
              false,
              "Missing OAuth callback parameters. Please return to Meridian and try again."
            )
          );
          return;
        }
        const ok = !errParam;
        res.writeHead(ok ? 200 : 400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
        res.end(
          buildCallbackHtml(
            ok,
            ok
              ? "You can close this tab and return to Meridian."
              : `Error: ${errParam}. Return to Meridian to try again.`
          )
        );
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }
        deliver({
          ok,
          search: reqUrl.search,
          params: Object.fromEntries(reqUrl.searchParams.entries()),
        });
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/plain", Connection: "close" });
        res.end("Callback error");
        deliver({ ok: false, error: err?.message || "Callback error", params: {} });
      }
    });

    server.on("error", (err) => {
      cleanupLoopbackSession(sessionId);
      reject(err);
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        cleanupLoopbackSession(sessionId);
        reject(new Error("Failed to bind loopback port"));
        return;
      }
      const redirectUri = `http://127.0.0.1:${addr.port}/callback`;
      const timeoutId = setTimeout(() => {
        deliver({ ok: false, cancelled: true, error: "Sign-in timed out", params: {} }, true);
      }, 3 * 60 * 1000);

      loopbackSessions.set(sessionId, {
        server,
        timeoutId,
        attachWaiter: (cb) => {
          if (bufferedResult) {
            const res = bufferedResult;
            bufferedResult = null;
            cleanupLoopbackSession(sessionId);
            cb(res);
          } else {
            resolveResult = cb;
          }
        },
        cancel: () => deliver({ ok: false, cancelled: true, error: "Cancelled", params: {} }, true),
        fail: (err) => deliver({ ok: false, error: err?.message || "Could not open system browser", params: {} }, true),
      });

      resolve({ sessionId, redirectUri });
    });
  });
}

function waitLoopbackAuth(sessionId, authUrl) {
  const session = loopbackSessions.get(sessionId);
  if (!session) {
    return Promise.resolve({ ok: false, error: "Auth session expired", params: {} });
  }
  if (!isSafeExternalUrl(authUrl)) {
    session.cancel();
    return Promise.reject(new Error("Blocked unsafe OAuth URL"));
  }
  return new Promise((resolve) => {
    session.attachWaiter(resolve);
    Promise.resolve(shell.openExternal(authUrl)).catch((err) => {
      session.fail(err);
    });
  });
}

// --- App setup ---
Menu.setApplicationMenu(null);

function createWindow() {
  const saved = getValidatedState();
  const defaults = { width: 1200, height: 750 };
  rendererReady = false;

  mainWindow = new BrowserWindow({
    width: saved?.width ?? defaults.width,
    height: saved?.height ?? defaults.height,
    x: saved?.x,
    y: saved?.y,
    minWidth: 220,
    minHeight: 160,
    frame: false,
    titleBarStyle: "hidden",
    trafficLightPosition: { x: 16, y: 12 },
    backgroundColor: "#1a1a1e",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (saved?.isMaximized) {
    mainWindow.maximize();
  }

  if (isDev) {
    mainWindow.loadURL(DEV_ORIGIN);
  } else {
    mainWindow.loadFile(DIST_INDEX_PATH);
  }

  // Strictly open safe external URLs in the system browser; deny all new windows
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  // Intercept all navigations away from the app
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isAllowedAppNavigation(url)) return;
    event.preventDefault();
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url);
    }
  });

  mainWindow.webContents.on("will-frame-navigate", (details) => {
    if (isAllowedAppNavigation(details.url)) return;
    details.preventDefault();
    if (isSafeExternalUrl(details.url)) {
      shell.openExternal(details.url);
    }
  });

  mainWindow.webContents.on("did-finish-load", () => {
    rendererReady = true;
    if (pendingDeepLink) {
      const link = pendingDeepLink;
      pendingDeepLink = null;
      dispatchDeepLink(link);
    }
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    if (!isDev) checkForUpdates();
  });

  let saveTimeout;
  const debouncedSave = () => {
    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => saveWindowState(mainWindow), 300);
  };
  mainWindow.on("resize", debouncedSave);
  mainWindow.on("move", debouncedSave);

  mainWindow.on("closed", () => {
    mainWindow = null;
    rendererReady = false;
  });
}

// --- Update check ---
function checkForUpdates() {
  const currentVersion = app.getVersion();
  const req = https.get(
    "https://api.github.com/repos/aptorian/meridian/releases/latest",
    { headers: { "User-Agent": "Meridian-Electron" } },
    (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try {
          const release = JSON.parse(data);
          const latest = (release.tag_name || "").replace(/^v/, "");
          if (
            latest &&
            latest !== currentVersion &&
            isNewer(latest, currentVersion) &&
            isSafeExternalUrl(release.html_url)
          ) {
            mainWindow?.webContents.send("update-available", {
              version: latest,
              url: release.html_url,
            });
          }
        } catch {
          // ignore parse errors
        }
      });
    }
  );
  req.on("error", () => {});
}

function isNewer(latest, current) {
  const a = latest.split(".").map(Number);
  const b = current.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return false;
}

// --- IPC handlers ---
ipcMain.on("window-minimize", (event) => {
  if (isFromMainFrame(event)) mainWindow.minimize();
});
ipcMain.on("window-maximize", (event) => {
  if (!isFromMainFrame(event)) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on("window-close", (event) => {
  if (isFromMainFrame(event)) mainWindow.close();
});
ipcMain.handle("window-is-maximized", (event) => {
  return isFromMainFrame(event) ? mainWindow.isMaximized() : false;
});
ipcMain.handle("open-external", (event, url) => {
  if (!isFromMainFrame(event) || !isSafeExternalUrl(url)) return false;
  shell.openExternal(url);
  return true;
});
ipcMain.handle("auth-loopback-prepare", async (event) => {
  if (!isFromMainFrame(event)) throw new Error("Unauthorized IPC sender");
  return prepareLoopbackAuth();
});
ipcMain.handle("auth-loopback-wait", async (event, { sessionId, authUrl }) => {
  if (!isFromMainFrame(event)) throw new Error("Unauthorized IPC sender");
  return waitLoopbackAuth(sessionId, authUrl);
});
ipcMain.handle("auth-loopback-cancel", async (event, sessionId) => {
  if (!isFromMainFrame(event)) return false;
  const session = loopbackSessions.get(sessionId);
  if (session) session.cancel();
  return true;
});

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", () => {
  for (const session of Array.from(loopbackSessions.values())) {
    session.cancel();
  }
  if (mainWindow) saveWindowState(mainWindow);
});

app.on("activate", () => {
  if (!mainWindow) createWindow();
});
