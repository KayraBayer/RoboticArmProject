import { useEffect, useRef, useState } from "react";

const SpeechRecognition =
  window.SpeechRecognition || window.webkitSpeechRecognition;

export default function App() {
  const [isListening, setIsListening] = useState(false);
  const [lastHeard, setLastHeard] = useState("");
  const [status, setStatus] = useState("Idle");
  const [serialConnected, setSerialConnected] = useState(false);

  const recognitionRef = useRef(null);
  const portRef = useRef(null);
  const writerRef = useRef(null);

  useEffect(() => {
    return () => {
      stopListening();
      void disconnectSerial();
    };
  }, []);

  const connectSerial = async () => {
    if (!("serial" in navigator)) {
      setStatus("Web Serial API desteklenmiyor (Chrome/Edge kullan). ");
      return;
    }

    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 2400 });
      const writer = port.writable.getWriter();

      portRef.current = port;
      writerRef.current = writer;
      setSerialConnected(true);
      setStatus("Serial bağlandı.");
    } catch (error) {
      setStatus(`Serial bağlantı hatası: ${error.message}`);
    }
  };

  const disconnectSerial = async () => {
    try {
      if (writerRef.current) {
        writerRef.current.releaseLock();
        writerRef.current = null;
      }
      if (portRef.current) {
        await portRef.current.close();
        portRef.current = null;
      }
    } catch {
      // no-op
    } finally {
      setSerialConnected(false);
    }
  };

  const sendToArduino = async (value) => {
    if (!writerRef.current) {
      setStatus("Önce serial bağla.");
      return;
    }

    const encoder = new TextEncoder();
    await writerRef.current.write(encoder.encode(value));
    setStatus(`Sent: ${value}`);
  };

  const setupRecognition = () => {
    if (!SpeechRecognition) {
      setStatus("Web Speech API desteklenmiyor.");
      return null;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    recognition.continuous = true;

    recognition.onstart = () => {
      setStatus("Listening...");
      setIsListening(true);
    };

    recognition.onresult = async (event) => {
      const result = event.results[event.results.length - 1][0].transcript
        .toLowerCase()
        .trim();

      setLastHeard(result);

      if (result.includes("open")) {
        await sendToArduino("O");
      } else if (result.includes("close")) {
        await sendToArduino("C");
      }
    };

    recognition.onerror = (event) => {
      setStatus(`Speech error: ${event.error}`);
    };

    recognition.onend = () => {
      setIsListening(false);
      if (recognitionRef.current) {
        recognitionRef.current.start();
      }
    };

    return recognition;
  };

  const startListening = async () => {
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
      const recognition = setupRecognition();
      if (!recognition) {
        return;
      }
      recognitionRef.current = recognition;
      recognition.start();
    } catch (error) {
      setStatus(`Mikrofon izni/erişim hatası: ${error.message}`);
    }
  };

  const stopListening = () => {
    if (recognitionRef.current) {
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      recognition.onend = null;
      recognition.stop();
    }
    setIsListening(false);
    setStatus("Stopped.");
  };

  return (
    <main style={{ maxWidth: 560, margin: "40px auto", fontFamily: "Segoe UI, sans-serif" }}>
      <h1>Voice Control</h1>
      <p>Komutlar: <b>open</b> / <b>close</b></p>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <button onClick={connectSerial} disabled={serialConnected}>Serial Bağlan</button>
        <button onClick={disconnectSerial} disabled={!serialConnected}>Serial Ayır</button>
        <button onClick={startListening} disabled={isListening}>Dinlemeyi Başlat</button>
        <button onClick={stopListening} disabled={!isListening}>Durdur</button>
      </div>

      <p style={{ marginTop: 20 }}><b>Serial:</b> {serialConnected ? "Bağlı" : "Bağlı değil"}</p>
      <p><b>Son duyulan:</b> {lastHeard || "-"}</p>
      <p><b>Durum:</b> {status}</p>
    </main>
  );
}
