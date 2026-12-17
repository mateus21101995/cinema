import type { TicketType } from "../types";

export type ScanKind = "DOOR" | "BAR";
export type ScanResult = "VALID" | "ALREADY_USED" | "WRONG_SESSION" | "WRONG_ROOM" | "OUT_OF_WINDOW" | "CANCELLED" | "INVALID_SIGNATURE";
export type SeatKind = "STANDARD" | "VIP" | "ACCESSIBLE" | "BLOCKED";
export type OrderStatus = "PENDING" | "AWAITING_PAYMENT" | "PAID" | "ISSUED" | "EXPIRED" | "FAILED" | "CANCELLED" | "REFUNDED" | "PARTIALLY_REFUNDED";

export interface ScanItem {
  id: string;
  seat: string;
  seatKind: SeatKind;
  ticketType: TicketType;
  admittedAt: string | null;
  staff: string | null;
  post: string | null;
}

export interface ScanSnack {
  id: string;
  name: string;
  emoji: string;
  quantity: number;
  deliveredAt: string | null;
  staff?: string | null;
  post?: string | null;
}

export interface Counters {
  sessionId: string;
  sold: number;
  admitted: number;
}

/** Resposta de POST /staff/scan (ou o mesmo calculado no dispositivo, sem internet). */
export interface ScanView {
  scanId?: string;
  kind: ScanKind;
  result: ScanResult;
  reason: string;
  title: string;
  detail?: string;
  order: { id: string; code?: string; status: OrderStatus } | null;
  movie?: { title: string; ageRating: number; posterUrl?: string };
  session?: { id: string; startsAt: string; endsAt: string; format: string; roomId: string; room: string; cinema?: string };
  items?: ScanItem[];
  snacks?: ScanSnack[];
  warnings?: { code: string; message: string }[];
  counters?: Counters;
  /** Calculado no dispositivo com o pacote do dia (RN-58). */
  offline?: boolean;
}

export interface TodaySession {
  id: string;
  startsAt: string;
  endsAt: string;
  format: string;
  status: string;
  movie: { title: string; ageRating: number; posterUrl: string };
  room: { id: string; name: string };
  capacity: number;
  sold: number;
  admitted: number;
}

export interface PackOrder {
  id: string;
  sessionId: string;
  status: OrderStatus;
  cancelReason: string | null;
  cancelledAt: string | null;
  hash: string;
  codeHash: string;
  items: (Omit<ScanItem, "post"> & { post?: string | null })[];
  snacks: ScanSnack[];
}

/** GET /staff/offline-pack: pedidos das sessões do dia, sem a chave de assinatura. */
export interface OfflinePack {
  generatedAt: string;
  validUntil: string;
  cinema: { id: string; name: string };
  sessions: { id: string; startsAt: string; endsAt: string; format: string; status: string; movie: { title: string; ageRating: number }; room: { id: string; name: string } }[];
  orders: PackOrder[];
}

/** Leitura feita sem internet, à espera de sincronização. */
export interface QueuedScan {
  clientId: string;
  kind: ScanKind;
  result: ScanResult;
  scannedAt: string;
  orderId?: string;
  itemIds?: string[];
  snackIds?: string[];
}

export interface Conflict {
  id: string;
  scannedAt: string;
  kind: ScanKind;
  post: string;
  staff: string;
  order: { id: string; code: string; status: string; movie: string; room: string; startsAt: string; seats: string[] } | null;
  admissions: { at: string; post: string; staff: string; offline: boolean; admitted: number; kind: ScanKind }[];
}
