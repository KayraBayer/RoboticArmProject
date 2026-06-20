const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("fs");
const http = require("http");
const path = require("path");
const readline = require("readline");
const { SerialPort } = require("serialport");

const PROJECT_ROOT = path.resolve(__dirname);
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".gz": "application/gzip",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8"
};

let mainWindow = null;
let rendererBaseUrl = "";
let rendererServer = null;
let arduinoPort = null;
let terminalInterface = null;

function sendSerialDataToRenderer(payload) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.webContents.send("serial:data", payload);
}

const TERMINAL_COMMANDS = [
  { aliases: ["open", "ac"], label: "open", signal: "O" },
  { aliases: ["close", "kapat"], label: "close", signal: "C" },
  { aliases: ["up", "yukari"], label: "up", signal: "U" },
  { aliases: ["down", "asagi"], label: "down", signal: "D" },
  { aliases: ["left", "sol"], label: "left", signal: "L" },
  { aliases: ["right", "sag"], label: "right", signal: "R" },
  { aliases: ["dance", "dans", "dans et"], label: "dance", signal: "X" }
];

function sendSerialLog(level, message, meta = {}) {
  const entry = {
    level,
    message,
    meta,
    timestamp: new Date().toISOString()
  };

  const consoleMethod = level === "error" ? "error" : "log";
  console[consoleMethod](`[serial:${level}] ${message}`, meta);

  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.webContents.send("serial:log", entry);
}

function normalizeSpeech(text) {
  return String(text || "")
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u0131/g, "i")
    .replace(/\u015f/g, "s")
    .replace(/\u011f/g, "g")
    .replace(/\u00fc/g, "u")
    .replace(/\u00f6/g, "o")
    .replace(/\u00e7/g, "c")
    .replace(/\s+/g, " ")
    .trim();
}

function matchTerminalCommand(text) {
  const normalized = normalizeSpeech(text);
  return TERMINAL_COMMANDS.find((command) =>
    command.aliases.some((alias) => normalized.includes(normalizeSpeech(alias)))
  ) || null;
}

async function writeToSerial(value, source = "unknown") {
  if (!arduinoPort?.isOpen) {
    return { error: "Serial bagli degil.", ok: false };
  }

  try {
    sendSerialLog("info", "Writing to serial port.", {
      path: arduinoPort.path,
      source,
      value
    });

    await new Promise((resolve, reject) => {
      arduinoPort.write(value, (writeError) => {
        if (writeError) {
          reject(writeError);
          return;
        }

        arduinoPort.drain((drainError) => {
          if (drainError) {
            reject(drainError);
            return;
          }

          resolve();
        });
      });
    });

    sendSerialLog("info", "Serial write completed.", {
      path: arduinoPort.path,
      source,
      value
    });
    return { ok: true };
  } catch (error) {
    sendSerialLog("error", "Serial write failed.", {
      message: error.message,
      path: arduinoPort?.path,
      source,
      value
    });
    return { error: error.message, ok: false };
  }
}

function setupTerminalInput() {
  if (!process.stdin || process.stdin.isTTY === false || terminalInterface) {
    return;
  }

  terminalInterface = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true
  });

  console.log("[terminal] Hazir. Komut yaz: open, close, up, down, left, right, dance");

  terminalInterface.on("line", async (line) => {
    const raw = String(line || "");
    const trimmed = raw.trim();

    if (!trimmed) {
      console.log("[terminal] Bos satir alindi.");
      return;
    }

    console.log(`[terminal] Alinan satir: ${trimmed}`);

    const command = matchTerminalCommand(trimmed);
    if (!command) {
      console.log("[terminal] Komut eslesmedi. Satir sadece okundu.");
      return;
    }

    console.log(`[terminal] Komut eslesti: ${command.label} -> ${command.signal}`);

    const result = await writeToSerial(command.signal, "terminal");
    if (!result.ok) {
      console.log(`[terminal] Serial gonderim yapilmadi: ${result.error}`);
    }
  });
}

ipcMain.handle("command:sendText", async (_event, { text }) => {
  const trimmed = String(text || "").trim();
  if (!trimmed) {
    return { error: "Bos komut.", ok: false };
  }

  const command = matchTerminalCommand(trimmed);
  if (!command) {
    console.log(`[manual-command] Eslesme yok: ${trimmed}`);
    return { command: null, ok: true, text: trimmed };
  }

  console.log(`[manual-command] Eslesti: ${command.label} -> ${command.signal}`);
  const result = await writeToSerial(command.signal, "manual-ui");
  if (!result.ok) {
    return { error: result.error, ok: false };
  }

  return { command, ok: true, text: trimmed };
});

function resolveRequestPath(requestPath) {
  const safePath = requestPath === "/" ? "/index.html" : requestPath;
  const absolutePath = path.resolve(PROJECT_ROOT, `.${safePath}`);

  if (!absolutePath.toLowerCase().startsWith(PROJECT_ROOT.toLowerCase())) {
    return null;
  }

  return absolutePath;
}

function serveStaticFile(req, res) {
  const url = new URL(req.url, "http://127.0.0.1");
  const filePath = resolveRequestPath(decodeURIComponent(url.pathname));

  if (!filePath) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(error.code === "ENOENT" ? 404 : 500);
      res.end(error.code === "ENOENT" ? "Not found" : "Internal server error");
      return;
    }

    const extension = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Cache-Control": "no-cache",
      "Content-Type": MIME_TYPES[extension] || "application/octet-stream"
    });
    res.end(content);
  });
}

function startRendererServer() {
  if (rendererServer) {
    return Promise.resolve(rendererBaseUrl);
  }

  return new Promise((resolve, reject) => {
    rendererServer = http.createServer(serveStaticFile);
    rendererServer.once("error", reject);
    rendererServer.listen(0, "127.0.0.1", () => {
      const { port } = rendererServer.address();
      rendererBaseUrl = `http://127.0.0.1:${port}`;
      resolve(rendererBaseUrl);
    });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 860,
    minWidth: 980,
    minHeight: 700,
    backgroundColor: "#f4f7f5",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.removeMenu();
  mainWindow.loadURL(`${rendererBaseUrl}/index.html`);
  sendSerialLog("info", "Renderer window created.", { rendererBaseUrl });
}

async function closeArduinoPort() {
  if (!arduinoPort?.isOpen) {
    if (arduinoPort) {
      sendSerialLog("info", "Port object existed but was not open. Clearing reference.");
    }
    arduinoPort = null;
    return;
  }

  sendSerialLog("info", "Closing active serial port.", { path: arduinoPort.path });
  await new Promise((resolve) => arduinoPort.close(() => resolve()));
  sendSerialLog("info", "Serial port closed.", { path: arduinoPort.path });
  arduinoPort = null;
}

app.whenReady().then(async () => {
  await startRendererServer();
  sendSerialLog("info", "Renderer server started.", { rendererBaseUrl });
  createWindow();
  setupTerminalInput();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", async () => {
  await closeArduinoPort();

  if (rendererServer) {
    await new Promise((resolve) => rendererServer.close(() => resolve()));
    rendererServer = null;
  }
});

ipcMain.handle("serial:list", async () => {
  sendSerialLog("info", "Listing serial ports.");
  const ports = await SerialPort.list();
  sendSerialLog("info", "Serial ports listed.", {
    count: ports.length,
    ports: ports.map((portInfo) => ({
      manufacturer: portInfo.manufacturer || "",
      path: portInfo.path
    }))
  });
  return ports.map((portInfo) => ({
    manufacturer: portInfo.manufacturer || "",
    path: portInfo.path,
    serialNumber: portInfo.serialNumber || ""
  }));
});

ipcMain.handle("serial:connect", async (_event, { baudRate, portPath }) => {
  try {
    sendSerialLog("info", "Connect requested from renderer.", { baudRate, portPath });
    await closeArduinoPort();

    arduinoPort = new SerialPort({
      autoOpen: false,
      baudRate: Number(baudRate) || 2400,
      path: portPath
    });

    sendSerialLog("info", "SerialPort instance created.", {
      baudRate: arduinoPort.baudRate,
      path: arduinoPort.path
    });

    arduinoPort.on("open", () => {
      sendSerialLog("info", "Serial port emitted open event.", { path: arduinoPort?.path || portPath });
    });

    arduinoPort.on("close", () => {
      sendSerialLog("info", "Serial port emitted close event.", { path: portPath });
    });

    arduinoPort.on("error", (error) => {
      sendSerialLog("error", "Serial port emitted error event.", {
        message: error.message,
        path: portPath
      });
    });

    arduinoPort.on("data", (buffer) => {
      const ascii = buffer.toString("utf8");
      const hex = Array.from(buffer)
        .map((value) => value.toString(16).padStart(2, "0").toUpperCase())
        .join(" ");

      sendSerialLog("info", "Serial data received.", {
        ascii,
        hex,
        length: buffer.length,
        path: portPath
      });

      sendSerialDataToRenderer({
        ascii,
        hex,
        length: buffer.length,
        path: portPath,
        timestamp: new Date().toISOString()
      });
    });

    sendSerialLog("info", "Opening serial port.", { baudRate: Number(baudRate) || 2400, portPath });
    await new Promise((resolve, reject) => {
      arduinoPort.open((error) => (error ? reject(error) : resolve()));
    });

    sendSerialLog("info", "Serial port open completed successfully.", { portPath });
    return { ok: true };
  } catch (error) {
    const lowerMessage = String(error.message || "").toLowerCase();
    const hint = lowerMessage.includes("access denied")
      ? "COM port baska bir uygulama tarafindan kullaniliyor olabilir. Arduino IDE Serial Monitor veya baska bir serial araci kapat."
      : "";

    sendSerialLog("error", "Serial connect failed.", {
      baudRate,
      hint,
      message: error.message,
      portPath
    });
    return { error: error.message, hint, ok: false };
  }
});

ipcMain.handle("serial:send", async (_event, { value }) => {
  if (!arduinoPort?.isOpen) {
    sendSerialLog("warning", "Serial send rejected because no port is open.", { value });
  }
  return writeToSerial(value, "renderer");
});

ipcMain.handle("serial:disconnect", async () => {
  sendSerialLog("info", "Disconnect requested from renderer.");
  await closeArduinoPort();
  sendSerialLog("info", "Disconnect flow finished.");
  return { ok: true };
});
