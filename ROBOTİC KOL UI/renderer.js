const MODEL_CONFIGS = [
  {
    grammar: ["open", "close", "up", "down", "left", "right", "dance", "[unk]"],
    key: "en",
    label: "English",
    url: "./assets/models/vosk-model-small-en-us-0.15.tar.gz"
  },
  {
    grammar: ["ac", "kapat", "yukari", "asagi", "sol", "sag", "dans", "dans et", "[unk]"],
    key: "tr",
    label: "Turkce",
    url: "./assets/models/vosk-model-small-tr-0.3.tar.gz"
  }
];

const COMMAND_COOLDOWN_MS = 1200;

function normalizeSpeech(text) {
  return text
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

const COMMANDS = [
  { aliases: ["open", "ac"], label: "open", signal: "O" },
  { aliases: ["close", "kapat"], label: "close", signal: "C" },
  { aliases: ["up", "yukari"], label: "up", signal: "U" },
  { aliases: ["down", "asagi"], label: "down", signal: "D" },
  { aliases: ["left", "sol"], label: "left", signal: "L" },
  { aliases: ["right", "sag"], label: "right", signal: "R" },
  { aliases: ["dance", "dans", "dans et"], label: "dance", signal: "X" }
].map((command) => ({
  ...command,
  normalizedAliases: command.aliases.map((alias) => normalizeSpeech(alias))
}));

const portSelect = document.getElementById("portSelect");
const refreshBtn = document.getElementById("refreshBtn");
const connectBtn = document.getElementById("connectBtn");
const disconnectBtn = document.getElementById("disconnectBtn");
const micBtn = document.getElementById("micBtn");
const manualCommandBtn = document.getElementById("manualCommandBtn");
const manualCommandInput = document.getElementById("manualCommandInput");

const transcriptLine = document.getElementById("transcriptLine");
const spokenBurst = document.getElementById("spokenBurst");
const promptLabel = document.getElementById("promptLabel");
const hintText = document.getElementById("hintText");
const actionText = document.getElementById("actionText");
const statusHero = document.getElementById("statusHero");

const serialState = document.getElementById("serialState");
const modelState = document.getElementById("modelState");
const recognitionState = document.getElementById("recognitionState");
const heard = document.getElementById("heard");
const lastCommand = document.getElementById("lastCommand");
const statusEl = document.getElementById("status");
const uartReceivedAscii = document.getElementById("uartReceivedAscii");
const uartReceivedHex = document.getElementById("uartReceivedHex");
const meterBars = Array.from(document.querySelectorAll(".meter-bar"));

let audioContext = null;
let analyserNode = null;
let burstTimerId = 0;
let connectInFlight = false;
let isListening = false;
let isSerialConnected = false;
let mediaStream = null;
let meterFrameId = 0;
let modelErrorCount = 0;
let modelsLoading = false;
let processorNode = null;
let silenceGainNode = null;
let sourceNode = null;
let lastCommandName = "";
let lastCommandAt = 0;
let removeSerialDataListener = null;

const modelRegistry = new Map();
const modelPromiseRegistry = new Map();
const recognizerRegistry = new Map();

function setStatus(value) {
  statusEl.textContent = value;
}

function setHint(value) {
  hintText.textContent = value;
}

function setHeroStatus(value) {
  statusHero.textContent = value;
}

function renderTranscript(text, options = {}) {
  const { animated = false, command = false, muted = false } = options;
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);

  transcriptLine.classList.toggle("muted", muted);
  transcriptLine.innerHTML = "";

  if (!words.length) {
    const fallback = document.createElement("span");
    fallback.className = "transcript-token";
    fallback.textContent = text || "";
    transcriptLine.appendChild(fallback);
    return;
  }

  words.forEach((word, index) => {
    const token = document.createElement("span");
    token.className = "transcript-token";

    if (animated) {
      token.classList.add("live");
      token.style.setProperty("--delay", `${index * 55}ms`);
    }

    if (command) {
      token.classList.add("command");
    }

    token.textContent = word;
    transcriptLine.appendChild(token);
  });
}

function showBurst(text, command = false) {
  window.clearTimeout(burstTimerId);
  spokenBurst.classList.remove("active");
  spokenBurst.innerHTML = "";

  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) {
    return;
  }

  words.forEach((word, index) => {
    const token = document.createElement("span");
    token.className = "spoken-burst-word";
    token.style.setProperty("--delay", `${index * 70}ms`);
    if (command) {
      token.classList.add("command");
    }
    token.textContent = word;
    spokenBurst.appendChild(token);
  });

  void spokenBurst.offsetWidth;
  spokenBurst.classList.add("active");

  burstTimerId = window.setTimeout(() => {
    spokenBurst.classList.remove("active");
  }, 1200);
}

function setListeningState(active) {
  isListening = active;
  document.body.dataset.listening = String(active);
  promptLabel.textContent = active ? "Dinliyorum" : "Komut algilamaya hazir";
  actionText.textContent = active ? "Dinlemeyi durdur" : "Dinlemeyi baslat";
  recognitionState.textContent = active ? "Dinliyor" : "Beklemede";

  if (active) {
    setHeroStatus("Canli dinleme");
  } else if (modelRegistry.size > 0) {
    setHeroStatus("Model hazir");
  } else if (modelsLoading) {
    setHeroStatus("Model yukleniyor");
  }
}

function updateSerialUi() {
  connectBtn.disabled = isSerialConnected || connectInFlight;
  disconnectBtn.disabled = !isSerialConnected;
  serialState.textContent = isSerialConnected ? "Bagli" : "Bagli degil";
}

function updateModelUi() {
  const loadedKeys = MODEL_CONFIGS
    .filter((config) => modelRegistry.has(config.key))
    .map((config) => config.key.toUpperCase());

  if (loadedKeys.length === MODEL_CONFIGS.length) {
    document.body.dataset.ready = "true";
    modelState.textContent = "EN + TR hazir";
  } else if (loadedKeys.length > 0) {
    document.body.dataset.ready = "true";
    modelState.textContent = `${loadedKeys.join(" + ")} hazir`;
  } else if (modelsLoading) {
    document.body.dataset.ready = "false";
    modelState.textContent = "Yukleniyor...";
  } else if (modelErrorCount > 0) {
    document.body.dataset.ready = "false";
    modelState.textContent = "Yuklenemedi";
  } else {
    document.body.dataset.ready = "false";
    modelState.textContent = "Hazir degil";
  }

  if (isListening) {
    setHeroStatus("Canli dinleme");
  } else if (loadedKeys.length > 0) {
    setHeroStatus("Model hazir");
  } else if (modelsLoading) {
    setHeroStatus("Model yukleniyor");
  } else if (modelErrorCount > 0) {
    setHeroStatus("Model hatasi");
  }
}

function resetMeter() {
  document.documentElement.style.setProperty("--voice-level", "0.04");

  for (const bar of meterBars) {
    bar.style.transform = "scaleY(0.22)";
    bar.style.opacity = "0.55";
  }
}

function animateMeter() {
  if (!analyserNode) {
    resetMeter();
    return;
  }

  const buffer = new Uint8Array(analyserNode.fftSize);
  analyserNode.getByteTimeDomainData(buffer);

  let sum = 0;
  for (const sample of buffer) {
    const normalized = (sample - 128) / 128;
    sum += normalized * normalized;
  }

  const rms = Math.sqrt(sum / buffer.length);
  const level = Math.min(1, rms * 6.5);

  document.documentElement.style.setProperty("--voice-level", level.toFixed(3));

  meterBars.forEach((bar, index) => {
    const offset = Math.abs(index - Math.floor(meterBars.length / 2));
    const shape = Math.max(0.28, level * (1.35 - offset * 0.13));
    bar.style.transform = `scaleY(${shape.toFixed(3)})`;
    bar.style.opacity = String(Math.max(0.5, shape));
  });

  meterFrameId = window.requestAnimationFrame(animateMeter);
}

function stopMeter() {
  if (meterFrameId) {
    window.cancelAnimationFrame(meterFrameId);
    meterFrameId = 0;
  }

  resetMeter();
}

function matchCommand(text) {
  const normalized = normalizeSpeech(text);

  for (const command of COMMANDS) {
    if (command.normalizedAliases.some((alias) => normalized.includes(alias))) {
      return command;
    }
  }

  return null;
}

async function loadPorts() {
  const ports = await window.api.listPorts();
  const currentValue = portSelect.value;

  portSelect.innerHTML = "";

  if (!ports.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Port bulunamadi";
    portSelect.appendChild(option);
    return;
  }

  for (const portInfo of ports) {
    const option = document.createElement("option");
    option.value = portInfo.path;
    option.textContent = `${portInfo.path}${portInfo.manufacturer ? ` - ${portInfo.manufacturer}` : ""}`;
    portSelect.appendChild(option);
  }

  if (currentValue) {
    portSelect.value = currentValue;
  }
}

async function connectSerial() {
  const portPath = portSelect.value;

  if (!portPath) {
    setStatus("Bir COM portu sec.");
    return;
  }

  try {
    connectInFlight = true;
    updateSerialUi();
    setStatus("Serial baglanti baslatiliyor...");

    const result = await window.api.connectSerial({ baudRate: 2400, portPath });

    if (!result.ok) {
      const message = result.hint
        ? `Serial baglanti hatasi: ${result.error}. ${result.hint}`
        : `Serial baglanti hatasi: ${result.error}`;
      setStatus(message);
      return;
    }

    isSerialConnected = true;
    updateSerialUi();
    setStatus(`Arduino baglandi: ${portPath}`);
  } catch (error) {
    setStatus(`Beklenmeyen baglanti hatasi: ${error.message}`);
  } finally {
    connectInFlight = false;
    updateSerialUi();
  }
}

async function disconnectSerial(silent = false) {
  await window.api.disconnectSerial();
  isSerialConnected = false;
  updateSerialUi();

  if (!silent) {
    setStatus("Serial baglanti kapatildi.");
  }
}

async function sendCommand(command) {
  const now = Date.now();
  if (lastCommandName === command.label && now - lastCommandAt < COMMAND_COOLDOWN_MS) {
    return;
  }

  lastCommandName = command.label;
  lastCommandAt = now;
  lastCommand.textContent = `${command.label} -> ${command.signal}`;

  if (!isSerialConnected) {
    setStatus(`Komut algilandi ama serial bagli degil: ${command.label}`);
    return;
  }

  const result = await window.api.sendSerial({ value: command.signal });
  if (!result.ok) {
    setStatus(`Komut gonderilemedi: ${result.error}`);
    return;
  }

  setStatus(`Komut gonderildi: ${command.label} -> ${command.signal}`);
}

async function sendManualCommand() {
  const text = String(manualCommandInput.value || "").trim();
  if (!text) {
    setStatus("Bir manuel komut yaz.");
    return;
  }

  const result = await window.api.sendTextCommand({ text });
  if (!result.ok) {
    setStatus(`Manuel komut hatasi: ${result.error}`);
    return;
  }

  heard.textContent = result.text || text;
  renderTranscript(result.text || text, {
    animated: true,
    command: Boolean(result.command),
    muted: false
  });
  showBurst(result.text || text, Boolean(result.command));

  if (result.command) {
    lastCommand.textContent = `${result.command.label} -> ${result.command.signal}`;
    setStatus(`Manuel komut islendi: ${result.command.label}`);
  } else {
    setStatus("Metin alindi ama komut eslesmedi.");
  }

  manualCommandInput.value = "";
}

async function ensureSingleModel(config) {
  if (modelRegistry.has(config.key)) {
    return modelRegistry.get(config.key);
  }

  if (!window.Vosk?.createModel) {
    throw new Error("Vosk kutuphanesi yuklenemedi.");
  }

  if (!modelPromiseRegistry.has(config.key)) {
    modelPromiseRegistry.set(
      config.key,
      window.Vosk.createModel(config.url, -1)
        .then((loadedModel) => {
          modelRegistry.set(config.key, loadedModel);
          updateModelUi();
          return loadedModel;
        })
        .catch((error) => {
          modelErrorCount += 1;
          updateModelUi();
          throw error;
        })
    );
  }

  return modelPromiseRegistry.get(config.key);
}

async function ensureModels() {
  modelsLoading = true;
  updateModelUi();
  modelState.textContent = "Yukleniyor...";
  recognitionState.textContent = "Model bekleniyor";
  setStatus("Speech modelleri yukleniyor...");

  const results = await Promise.allSettled(MODEL_CONFIGS.map((config) => ensureSingleModel(config)));
  modelsLoading = false;
  updateModelUi();

  const loadedModels = results
    .map((result, index) => ({ config: MODEL_CONFIGS[index], result }))
    .filter(({ result }) => result.status === "fulfilled")
    .map(({ config, result }) => ({ config, model: result.value }));

  if (!loadedModels.length) {
    const message = results
      .filter((result) => result.status === "rejected")
      .map((result) => result.reason?.message || "Bilinmeyen model hatasi")
      .join(" | ");
    throw new Error(message || "Hicbir speech modeli yuklenemedi.");
  }

  setHint("Mikrofona bas ve open, close, up, down, left, right veya dance de.");
  setStatus("Speech modelleri hazir.");
  return loadedModels;
}

function createRecognizers(sampleRate) {
  recognizerRegistry.clear();

  for (const config of MODEL_CONFIGS) {
    if (!modelRegistry.has(config.key)) {
      continue;
    }

    const model = modelRegistry.get(config.key);
    const recognizer = new model.KaldiRecognizer(sampleRate, JSON.stringify(config.grammar));
    recognizer.setWords(true);

    recognizer.on("partialresult", (message) => {
      const partial = message?.result?.partial?.trim();
      if (!partial || !isListening) {
        return;
      }

      heard.textContent = partial;
      renderTranscript(partial, { muted: false });
    });

    recognizer.on("result", async (message) => {
      const text = message?.result?.text?.trim().toLowerCase();
      if (!text) {
        return;
      }

      heard.textContent = text;

      const command = matchCommand(text);
      renderTranscript(text, { animated: true, command: Boolean(command), muted: false });
      showBurst(text, Boolean(command));

      if (command) {
        await sendCommand(command);
        return;
      }

      setStatus(`Metin algilandi ama komut eslesmedi: ${text}`);
    });

    recognizerRegistry.set(config.key, recognizer);
  }
}

async function teardownAudio() {
  stopMeter();

  if (processorNode) {
    processorNode.onaudioprocess = null;
    processorNode.disconnect();
    processorNode = null;
  }

  if (sourceNode) {
    sourceNode.disconnect();
    sourceNode = null;
  }

  if (analyserNode) {
    analyserNode.disconnect();
    analyserNode = null;
  }

  if (silenceGainNode) {
    silenceGainNode.disconnect();
    silenceGainNode = null;
  }

  if (mediaStream) {
    for (const track of mediaStream.getTracks()) {
      track.stop();
    }
    mediaStream = null;
  }

  if (audioContext) {
    const currentContext = audioContext;
    audioContext = null;
    await currentContext.close();
  }
}

function teardownRecognizers() {
  for (const recognizer of recognizerRegistry.values()) {
    recognizer.remove();
  }

  recognizerRegistry.clear();
}

async function startListening() {
  if (isListening) {
    return;
  }

  try {
    await ensureModels();

    setStatus("Mikrofon izni bekleniyor...");
    setHint("Tarayici sana mikrofon izni sorabilir.");

    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        autoGainControl: true,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true
      },
      video: false
    });

    audioContext = new AudioContext();
    await audioContext.resume();

    analyserNode = audioContext.createAnalyser();
    analyserNode.fftSize = 256;

    processorNode = audioContext.createScriptProcessor(4096, 1, 1);
    silenceGainNode = audioContext.createGain();
    silenceGainNode.gain.value = 0;

    createRecognizers(audioContext.sampleRate);

    sourceNode = audioContext.createMediaStreamSource(mediaStream);
    sourceNode.connect(analyserNode);
    sourceNode.connect(processorNode);
    processorNode.connect(silenceGainNode);
    silenceGainNode.connect(audioContext.destination);

    processorNode.onaudioprocess = (event) => {
      const floatData = event.inputBuffer.getChannelData(0);

      for (const recognizer of recognizerRegistry.values()) {
        try {
          recognizer.acceptWaveformFloat(floatData, audioContext.sampleRate);
        } catch (error) {
          setStatus(`Ses isleme hatasi: ${error.message}`);
        }
      }
    };

    setListeningState(true);
    renderTranscript("Dinliyorum...", { muted: true });
    showBurst("Dinliyorum");
    setHint("Net sekilde open, close, up, down, left, right veya dance de.");
    setStatus("Dinleme basladi.");
    animateMeter();
  } catch (error) {
    teardownRecognizers();
    await teardownAudio();
    setListeningState(false);
    setHint("Mikrofon veya model kullanilamadi. Windows izinlerini kontrol et.");
    setStatus(`Dinleme baslatilamadi: ${error.message}`);
  }
}

async function stopListening() {
  if (!isListening && !audioContext && recognizerRegistry.size === 0) {
    return;
  }

  setListeningState(false);
  teardownRecognizers();
  await teardownAudio();
  showBurst("Durdu");
  setHint("Mikrofona tekrar basarak dinlemeyi yeniden acabilirsin.");
  setStatus("Dinleme durduruldu.");

  if (!heard.textContent || heard.textContent === "-") {
    renderTranscript("Mikrofona bas ve komut soyle.", { muted: true });
  }
}

async function toggleListening() {
  if (isListening) {
    await stopListening();
  } else {
    await startListening();
  }
}

async function shutdown() {
  await stopListening();
  await disconnectSerial(true);

  if (removeSerialDataListener) {
    removeSerialDataListener();
    removeSerialDataListener = null;
  }

  for (const model of modelRegistry.values()) {
    model.terminate();
  }

  modelRegistry.clear();
  modelPromiseRegistry.clear();
}

refreshBtn.addEventListener("click", () => {
  void loadPorts();
});

connectBtn.addEventListener("click", () => {
  void connectSerial();
});

disconnectBtn.addEventListener("click", () => {
  void disconnectSerial();
});

micBtn.addEventListener("click", () => {
  void toggleListening();
});

manualCommandBtn.addEventListener("click", () => {
  void sendManualCommand();
});

manualCommandInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    void sendManualCommand();
  }
});

window.addEventListener("beforeunload", () => {
  void shutdown();
});

async function initialize() {
  updateSerialUi();
  updateModelUi();
  resetMeter();
  renderTranscript("Mikrofona bas ve komut soyle.", { muted: true });
  setHint("Model arka planda yukleniyor.");
  setStatus("Uygulama hazirlaniyor...");
  uartReceivedAscii.textContent = "-";
  uartReceivedHex.textContent = "-";

  if (window.api?.onSerialData) {
    removeSerialDataListener = window.api.onSerialData((payload) => {
      uartReceivedAscii.textContent = payload.ascii && payload.ascii.length ? payload.ascii : "(bos)";
      uartReceivedHex.textContent = payload.hex && payload.hex.length ? payload.hex : "-";
      setStatus(`UART veri alindi (${payload.length} byte).`);
    });
  }

  await loadPorts();

  try {
    await ensureModels();
  } catch (error) {
    setHint("Speech model yuklenemedi. Model dosyalarini kontrol et.");
    setStatus(`Model yukleme hatasi: ${error.message}`);
  }
}

void initialize();
