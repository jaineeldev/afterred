// The privileged side of the app. It opens the window, and later it alone will hold the GitHub sign-in and
// the stored history. The window only draws.

import { join } from "node:path";
import { app, BrowserWindow, Menu, nativeTheme, session } from "electron";
import icon from "../../../../assets/icon-256.png?asset";

const BACKGROUND = "#0B0D10";

function openWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 800,
    minHeight: 600,
    title: "AfterRed",
    icon,
    // Painted before the page is ready, so the window never flashes white.
    backgroundColor: BACKGROUND,
    show: false,
    titleBarStyle: "hidden",
    // See-through, so the page draws the whole bar. One pixel short of it, to leave its bottom line showing.
    titleBarOverlay: { color: "#00000000", symbolColor: "#98A2B3", height: 47 },
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.once("ready-to-show", () => window.show());

  // Set by electron-vite while developing. The built app always opens its own file.
  const devPage = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
  void (devPage ? window.loadURL(devPage) : window.loadFile(join(import.meta.dirname, "../renderer/index.html")));
}

// The window shows AfterRed and nothing else: it can't go to another page, open one, or embed one.
app.on("web-contents-created", (_event, contents) => {
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

void app.whenReady().then(() => {
  nativeTheme.themeSource = "dark";
  // No camera, microphone, location or anything else a page can ask for.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  // The default menu has reload and developer tools, which are only useful while building the app.
  if (app.isPackaged) Menu.setApplicationMenu(null);

  openWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
});
