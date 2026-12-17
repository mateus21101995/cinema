"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type DetectorClass = { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };

/** BarcodeDetector nativo (Chrome Android, Safari recente); senão, jsQR. */
async function nativeDetector(): Promise<Detector | null> {
  const Native = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (!Native) return null;
  try {
    const formats = (await Native.getSupportedFormats?.()) ?? ["qr_code"];
    return formats.includes("qr_code") ? new Native({ formats: ["qr_code"] }) : null;
  } catch {
    return null;
  }
}

type CameraState = "starting" | "on" | "denied" | "unavailable";

/**
 * Leitura contínua pela câmara traseira (cap. 11.2). Enquanto `paused`, a câmara continua ligada
 * (volta a ler sem esperar) mas as imagens não são analisadas.
 */
export function CameraScanner({ paused, onCode }: { paused: boolean; onCode: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const pausedRef = useRef(paused);
  const [state, setState] = useState<CameraState>("starting");
  const [torch, setTorch] = useState({ supported: false, on: false });
  const [engine, setEngine] = useState<"nativo" | "jsQR" | null>(null);
  const handle = useEffectEvent(onCode);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;

    async function start() {
      await Promise.resolve();
      if (!navigator.mediaDevices?.getUserMedia) {
        setState("unavailable");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch (error) {
        setState(error instanceof DOMException && error.name === "NotAllowedError" ? "denied" : "unavailable");
        return;
      }
      const v = video.current;
      if (stopped || !v) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      v.srcObject = stream;
      await v.play().catch(() => undefined);
      const t = stream.getVideoTracks()[0];
      track.current = t;
      const caps = (t.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean };
      setTorch({ supported: Boolean(caps.torch), on: false });
      setState("on");

      const detector = await nativeDetector();
      const jsQR = detector ? null : (await import("jsqr")).default;
      setEngine(detector ? "nativo" : "jsQR");
      const canvas = document.createElement("canvas");
      const c2d = canvas.getContext("2d", { willReadFrequently: true });

      const tick = async () => {
        if (stopped) return;
        if (!pausedRef.current && v.readyState >= 2 && v.videoWidth) {
          try {
            let text: string | null = null;
            if (detector) {
              text = (await detector.detect(v))[0]?.rawValue ?? null;
            } else if (jsQR && c2d) {
              // Imagem reduzida: chega para um QR a 20-40 cm e mantém a leitura rápida.
              const scale = Math.min(1, 720 / v.videoWidth);
              canvas.width = Math.round(v.videoWidth * scale);
              canvas.height = Math.round(v.videoHeight * scale);
              c2d.drawImage(v, 0, 0, canvas.width, canvas.height);
              const img = c2d.getImageData(0, 0, canvas.width, canvas.height);
              text = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" })?.data ?? null;
            }
            if (text && !pausedRef.current && !stopped) handle(text);
          } catch {
            // Imagem ainda não pronta; tenta na seguinte.
          }
        }
        timer = window.setTimeout(() => void tick(), 120);
      };
      void tick();
    }

    void start();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      track.current = null;
    };
  }, []);

  async function toggleTorch() {
    const t = track.current;
    if (!t) return;
    const on = !torch.on;
    try {
      await t.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
      setTorch({ supported: true, on });
    } catch {
      setTorch({ supported: false, on: false });
    }
  }

  return (
    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-line bg-black">
      <video ref={video} muted playsInline aria-label="Imagem da câmara" className="h-full w-full object-cover" />
      {state === "on" && (
        <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className={`aspect-square w-3/5 max-w-72 rounded-3xl border-4 ${paused ? "border-white/20" : "border-zap/90"}`} />
        </div>
      )}
      {state !== "on" && (
        <div role="status" className="absolute inset-0 grid place-items-center p-6 text-center">
          <div>
            <p className="font-display text-lg font-bold">
              {state === "starting" ? "A ligar a câmara…" : state === "denied" ? "Sem acesso à câmara" : "Câmara indisponível"}
            </p>
            {state !== "starting" && (
              <p className="mt-2 text-sm text-muted">
                {state === "denied" ? "Autoriza a câmara nas definições do navegador. " : ""}
                Podes usar o leitor USB/Bluetooth ou escrever o código do bilhete.
              </p>
            )}
          </div>
        </div>
      )}
      {state === "on" && (
        <p className="absolute top-3 left-3 rounded-lg bg-black/60 px-2 py-1 text-xs text-slate-200">
          {paused ? "Leitura em pausa" : "Aponta para o QR code"}
          <span className="sr-only"> (leitor {engine})</span>
        </p>
      )}
      {torch.supported && (
        <button
          type="button"
          onClick={() => void toggleTorch()}
          aria-pressed={torch.on}
          className="btn absolute right-3 bottom-3 min-h-14 bg-black/60 px-4"
        >
          {torch.on ? "Desligar lanterna" : "Lanterna"}
        </button>
      )}
    </div>
  );
}
