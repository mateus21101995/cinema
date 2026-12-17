/**
 * Sons do resultado (cap. 11.1), gerados com WebAudio: não precisam de ficheiros nem de rede.
 * O navegador só deixa tocar depois de um toque no ecrã; `unlock()` é chamado no primeiro toque.
 */
let ctx: AudioContext | null = null;

export function unlock() {
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
}

function tone(freq: number, startMs: number, lengthMs: number, type: OscillatorType = "square") {
  if (!ctx) return;
  const t = ctx.currentTime + startMs / 1000;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + lengthMs / 1000);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + lengthMs / 1000 + 0.02);
}

export type Tone = "ok" | "error" | "warn";

export function beep(kind: Tone) {
  try {
    unlock();
    if (kind === "ok") tone(1320, 0, 120, "sine"); // bip curto
    else if (kind === "error") {
      tone(300, 0, 160); // bip duplo
      tone(300, 240, 160);
    } else tone(660, 0, 300, "triangle");
  } catch {
    // Sem som (ex.: navegador sem WebAudio): o ecrã de cor chega.
  }
}
