import { time } from "../format";
import type { TicketType } from "../types";
import { sha256 } from "./vault";
import type { OfflinePack, PackOrder, ScanKind, ScanResult, ScanView } from "./types";

/**
 * Validação no dispositivo, sem internet (RN-58): o QR lido é comparado pelo hash com a lista do
 * dia. São as mesmas regras da API (api/src/staff/scan-rules.ts), em versão local.
 */
const OPENS_BEFORE_MIN = 60;
const CLOSES_AFTER_MIN = 30;
const MIN = 60_000;
const luandaDay = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);

export function normalizeCode(raw: string): string | null {
  const clean = raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
  const body = clean.startsWith("ZC") ? clean.slice(2) : clean;
  return /^[0-9A-Z]{5,8}$/.test(body) ? `ZC-${body}` : null;
}

const verdict = (kind: ScanKind, result: ScanResult, reason: string, title: string, detail?: string): ScanView => ({
  kind,
  result,
  reason,
  title,
  detail,
  order: null,
  offline: true,
});

export function warningsFor(ageRating: number, types: TicketType[]) {
  const out: { code: string; message: string }[] = [];
  const count = (t: TicketType) => types.filter((x) => x === t).length;
  const many = (n: number) => (n > 1 ? ` (${n} bilhetes)` : "");
  if (count("STUDENT")) out.push({ code: "STUDENT", message: `Estudante: pedir o cartão de estudante válido${many(count("STUDENT"))}.` });
  if (count("CHILD")) out.push({ code: "CHILD", message: `Criança: até 12 anos${many(count("CHILD"))}.` });
  if (count("SENIOR")) out.push({ code: "SENIOR", message: `Sénior: a partir de 65 anos${many(count("SENIOR"))}.` });
  if (ageRating >= 16 && count("CHILD")) out.push({ code: "CHILD_NOT_ALLOWED", message: `Filme M/${ageRating}: bilhetes de criança não são permitidos (RN-22).` });
  if (ageRating >= 12) out.push({ code: "AGE_RATING", message: `Filme M/${ageRating}: confirmar a idade em caso de dúvida.` });
  return out;
}

export async function findOrder(pack: OfflinePack, input: { token?: string; code?: string }): Promise<PackOrder | null> {
  if (input.token?.startsWith("ZC1.")) {
    const hash = await sha256(input.token);
    return pack.orders.find((o) => o.hash === hash) ?? null;
  }
  const code = normalizeCode(input.code ?? input.token ?? "");
  if (!code) return null;
  const hash = await sha256(code);
  return pack.orders.find((o) => o.codeHash === hash) ?? null;
}

export async function evaluateOffline(
  pack: OfflinePack,
  input: { token?: string; code?: string },
  post: { kind: ScanKind; roomId: string | null },
  now = new Date(),
): Promise<ScanView> {
  const { kind } = post;
  const order = await findOrder(pack, input);
  if (!order) {
    return input.token?.startsWith("ZC1.")
      ? verdict(kind, "INVALID_SIGNATURE", "BAD_SIGNATURE", "QR inválido", "Não está na lista do dia: QR alterado, de outro dia ou substituído. Não entra.")
      : verdict(kind, "INVALID_SIGNATURE", "UNKNOWN_CODE", "Código não encontrado", "Não está na lista do dia. Confirma o código escrito no bilhete.");
  }
  const session = pack.sessions.find((s) => s.id === order.sessionId)!;
  const startsAt = new Date(session.startsAt);
  const view: Omit<ScanView, "result" | "reason" | "title"> = {
    kind,
    offline: true,
    order: { id: order.id, status: order.status },
    movie: session.movie,
    session: { id: session.id, startsAt: session.startsAt, endsAt: session.endsAt, format: session.format, roomId: session.room.id, room: session.room.name, cinema: pack.cinema.name },
    items: order.items.map((i) => ({ ...i, post: i.post ?? null })),
    snacks: order.snacks,
    warnings: warningsFor(session.movie.ageRating, order.items.map((i) => i.ticketType)),
  };
  const out = (result: ScanResult, reason: string, title: string, detail?: string): ScanView => ({ ...view, result, reason, title, detail });

  if (order.status === "REFUNDED" || order.status === "PARTIALLY_REFUNDED") return out("CANCELLED", "REFUNDED", "Reembolsado", order.cancelReason ?? undefined);
  if (order.status === "CANCELLED") return out("CANCELLED", "CANCELLED", "Cancelado", order.cancelReason ?? undefined);
  if (session.status === "CANCELLED") return out("CANCELLED", "SESSION_CANCELLED", "Sessão cancelada", "Encaminha para a bilheteira.");
  if (luandaDay(startsAt) !== luandaDay(now)) return out("WRONG_SESSION", "OTHER_DAY", "Sessão de outro dia");
  if (kind === "DOOR" && post.roomId && post.roomId !== session.room.id) {
    return out("WRONG_ROOM", "OTHER_ROOM", "Sala errada", `O bilhete é da ${session.room.name}, às ${time(session.startsAt)}.`);
  }
  const opens = new Date(startsAt.getTime() - OPENS_BEFORE_MIN * MIN);
  const closes = kind === "BAR" ? new Date(session.endsAt) : new Date(startsAt.getTime() + CLOSES_AFTER_MIN * MIN);
  if (now < opens) return out("OUT_OF_WINDOW", "TOO_EARLY", "Ainda é cedo", `Entrada a partir das ${time(opens.toISOString())} (sessão às ${time(session.startsAt)}, ${session.room.name}).`);
  if (now > closes) {
    return kind === "BAR"
      ? out("OUT_OF_WINDOW", "TOO_LATE", "A sessão já terminou")
      : out("OUT_OF_WINDOW", "TOO_LATE", `A sessão começou há mais de ${CLOSES_AFTER_MIN} min`, `Começou às ${time(session.startsAt)}. Não entra.`);
  }
  if (kind === "BAR") {
    if (!order.snacks.length) return out("VALID", "NO_SNACKS", "Sem snacks", "Este pedido não tem snacks.");
    const done = order.snacks.find((s) => s.deliveredAt);
    if (order.snacks.every((s) => s.deliveredAt)) return out("ALREADY_USED", "USED", "Snacks já entregues", done?.deliveredAt ? `Entregues às ${time(done.deliveredAt)}` : undefined);
    return out("VALID", "OK", "Snacks por entregar");
  }
  const admitted = order.items.filter((i) => i.admittedAt);
  if (admitted.length === order.items.length) {
    const first = admitted.slice().sort((a, b) => a.admittedAt!.localeCompare(b.admittedAt!))[0];
    return out("ALREADY_USED", "USED", "Já utilizado", [`Entrou às ${time(first.admittedAt!)}`, first.post, first.staff].filter(Boolean).join(" · "));
  }
  if (admitted.length) return out("VALID", "PARTIAL", "Válido", `${admitted.length} de ${order.items.length} já entraram. Faltam ${order.items.length - admitted.length}.`);
  return out("VALID", "OK", "Válido");
}

/** Marca no pacote local as entradas e entregas feitas sem rede, para a leitura seguinte. */
export function applyLocally(pack: OfflinePack, orderId: string, change: { itemIds?: string[]; snackIds?: string[] }, by: { staff: string; post: string }, at: string): OfflinePack {
  return {
    ...pack,
    orders: pack.orders.map((o) =>
      o.id !== orderId
        ? o
        : {
            ...o,
            items: o.items.map((i) => (change.itemIds?.includes(i.id) && !i.admittedAt ? { ...i, admittedAt: at, staff: by.staff, post: by.post } : i)),
            snacks: o.snacks.map((s) => (change.snackIds?.includes(s.id) && !s.deliveredAt ? { ...s, deliveredAt: at, staff: by.staff, post: by.post } : s)),
          },
    ),
  };
}
