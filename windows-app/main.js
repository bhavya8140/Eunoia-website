const { app, BrowserWindow, shell, session } = require("electron");
const path = require("path");

const APP_URL = "https://eunoia-website.onrender.com";
const LOGIN_URL = `${APP_URL}/app.html`;

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    title: "Eunoia",
    icon: path.join(__dirname, "eunoia-icon.ico"),
    backgroundColor: "#09090b",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.loadURL(LOGIN_URL);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://accounts.google.com/") ||
        url.startsWith("https://oauth2.googleapis.com/")) {
      return { action: "allow" };
    }
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(APP_URL)) {
      event.preventDefault();
      if (url.startsWith("https://")) shell.openExternal(url);
    }
  });
}

app.whenReady().then(async () => {
  // Clear only service-worker/cache-storage data so the desktop shell cannot
  // keep an obsolete workspace bundle. Login tokens in localStorage remain.
  await session.defaultSession.clearStorageData({
    storages: ["serviceworkers", "cachestorage"]
  });
  await session.defaultSession.clearCache();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
