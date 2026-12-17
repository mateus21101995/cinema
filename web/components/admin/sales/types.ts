import type { Role } from "@/lib/auth";
import type { Format, OrderStatus, SeatKind, TicketType } from "@/lib/types";

/** Respostas da API do backoffice de vendas (api/src/admin/sales). */
export type Channel = "ONLINE" | "BOX_OFFICE";
export type Method = "MULTICAIXA_EXPRESS" | "MULTICAIXA_REFERENCE" | "CARD" | "WALLET" | "CASH" | "TPA" | "CREDIT" | "POINTS";

export interface Page<T> {
  page: number;
  pageSize: number;
  total: number;
  items: T[];
}

export interface Dashboard {
  period: { from: string; to: string };
  totals: { revenue: number; orders: number; tickets: number; occupancy: number; sessions: number; pendingRefunds: number };
  byChannel: { channel: Channel; label: string; revenue: number; orders: number; tickets: number }[];
  series: { day: string; revenue: number; tickets: number; online: number; boxOffice: number }[];
  topMovies: { title: string; revenue: number; tickets: number }[];
  byMethod: { method: Method; label: string; amount: number; count: number }[];
  today: { id: string; startsAt: string; status: string; format: Format; movie: string; room: string; cinema: string; capacity: number; sold: number }[];
}

export interface BoxSession {
  id: string;
  startsAt: string;
  format: Format;
  status: string;
  movie: { title: string; ageRating: number; posterUrl: string; durationMin: number };
  room: string;
  cinema: { id: string; name: string };
  capacity: number;
  sold: number;
  open: boolean;
}

export type SeatState = "free" | "sold" | "held" | "mine" | "blocked";
export interface BoxSeat {
  id: string;
  row: string;
  number: number;
  x: number;
  y: number;
  kind: SeatKind;
  state: SeatState;
}

export interface BoxSeatMap {
  session: {
    id: string;
    startsAt: string;
    format: Format;
    room: string;
    noSingleGap: boolean;
    cinema: { id: string; name: string };
    movie: { title: string; ageRating: number; posterUrl: string };
    open: boolean;
    closesAt: string;
  };
  seats: BoxSeat[];
  prices: { standard: Partial<Record<TicketType, number>>; vip: Partial<Record<TicketType, number>> };
  snacks: { id: string; name: string; emoji: string; price: number; available: number | null }[];
  hold: { id: string; seatIds: string[]; expiresAt: string } | null;
}

export interface OrderRow {
  id: string;
  code: string;
  status: OrderStatus;
  channel: Channel;
  reservation: boolean;
  email: string;
  phone: string;
  total: number;
  tickets: number;
  method: Method | null;
  createdAt: string;
  movie: string;
  startsAt: string;
  room: string;
  cinema: string;
}

export interface OrderDetail {
  id: string;
  code: string;
  status: OrderStatus;
  channel: Channel;
  reservation: boolean;
  email: string;
  phone: string;
  nif: string | null;
  createdAt: string;
  paidAt: string | null;
  holdExpiresAt: string;
  ticketEmailedAt: string | null;
  cancelReason: string | null;
  subtotal: number;
  discount: number;
  pointsDiscount: number;
  creditUsed: number;
  serviceFee: number;
  total: number;
  promoCode: string | null;
  customer: { id: string; name: string; email: string; points: number; credit: number } | null;
  seller: { id: string; name: string } | null;
  session: { id: string; startsAt: string; format: Format; status: string; movie: string; ageRating: number; room: string; cinema: { id: string; name: string } };
  items: { id: string; seat: string; kind: SeatKind; ticketType: TicketType; price: number; admittedAt: string | null }[];
  snacks: { name: string; emoji: string; quantity: number; unitPrice: number; deliveredAt: string | null }[];
  payments: { id: string; method: Method; status: string; amount: number; provider: string; createdAt: string; confirmedAt: string | null }[];
  refunds: { id: string; amount: number; destination: string; status: string; reason: string; requestedBy: string | null; approvedBy: string | null; createdAt: string }[];
  scans: { id: string; kind: string; result: string; admitted: number; post: string; staff: string; offline: boolean; conflict: boolean; scannedAt: string }[];
  audit: { id: string; action: string; actor: string; reason: string | null; createdAt: string }[];
}

export interface RefundRow {
  id: string;
  status: "PENDING_APPROVAL" | "APPROVED" | "DONE" | "REJECTED";
  amount: number;
  destination: string;
  reason: string;
  method: Method | null;
  requestedBy: string;
  approvedBy: string | null;
  createdAt: string;
  processedAt: string | null;
  order: { id: string; code: string; total: number; status: OrderStatus; channel: Channel; movie: string; startsAt: string; cinema: string };
}

export interface CustomerRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  points: number;
  credit: number;
  blockedAt: string | null;
  createdAt: string;
  orders: number;
}

export interface CustomerDetail {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  createdAt: string;
  credit: number;
  blockedAt: string | null;
  blockReason: string | null;
  points: {
    points: number;
    valueKz: number;
    level: string;
    earnedLast12Months: number;
    expiringIn30Days: number;
    history: { id: string; delta: number; reason: string; orderId: string | null; createdAt: string; expiresAt: string | null }[];
  };
  orders: { id: string; code: string; status: OrderStatus; channel: Channel; total: number; tickets: number; createdAt: string; movie: string; startsAt: string; cinema: string }[];
}

export interface StaffUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  cinema: { id: string; name: string } | null;
  active: boolean;
  hasPin: boolean;
  hasPassword: boolean;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  canManage: boolean;
}

export interface StaffDetail extends StaffUser {
  activity: { id: string; action: string; entity: string; entityId: string; reason: string | null; createdAt: string }[];
  scans: { id: string; kind: string; result: string; admitted: number; post: string; offline: boolean; conflict: boolean; code: string | null; scannedAt: string }[];
}

export interface ReportColumn {
  key: string;
  label: string;
  kind: "text" | "int" | "kz" | "pct";
}
export interface Report {
  title: string;
  from: string;
  to: string;
  cinema: string;
  groupBy: string;
  columns: ReportColumn[];
  rows: Record<string, string | number>[];
  totals: Record<string, string | number>;
}

export interface AuditRow {
  id: string;
  action: string;
  entity: string;
  entityId: string;
  before: unknown;
  after: unknown;
  reason: string | null;
  createdAt: string;
  actor: { id: string; name: string; email: string | null; role: Role | null };
}
