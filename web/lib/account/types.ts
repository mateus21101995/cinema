import type { Format, OrderStatus, TicketType } from "../types";

/** GET /me */
export interface Profile {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  favoriteCinemaId: string | null;
  notifyEmail: boolean;
  notifySms: boolean;
  points: number;
  credit: number;
  createdAt: string;
}

/** GET /me/orders (o mesmo contrato da app móvel). */
export interface MyOrder {
  id: string;
  code: string;
  status: OrderStatus;
  reservation: boolean;
  accessToken: string;
  qr: string | null;
  qrSvg: string | null;
  session: {
    id: string;
    startsAt: string;
    endsAt: string;
    format: Format;
    status: string;
    room: string;
    cinema: string;
    cinemaId: string;
    address: string;
  };
  movie: { title: string; slug: string; posterUrl: string; ageRating: number };
  items: { seat: string; seatId: string; ticketType: TicketType; price: number; admitted: boolean }[];
  snacks: { name: string; quantity: number; delivered: boolean }[];
  subtotal: number;
  discount: number;
  pointsDiscount: number;
  creditUsed: number;
  serviceFee: number;
  total: number;
  exchanged: boolean;
  canExchange: boolean;
  canCancel: boolean;
  exchangeDeadline: string;
  cancelDeadline: string;
  cancelRefund: { amount: number; destination: "ACCOUNT_CREDIT" | "ORIGINAL_METHOD" };
}

/** GET /me/points */
export interface PointsSummary {
  points: number;
  valueKz: number;
  level: string;
  earnedLast12Months: number;
  nextLevel: { name: string; pointsMissing: number } | null;
  expiringIn30Days: number;
  credit: number;
  rules: { block: number; blockValue: number; perKz: number; validityMonths: number };
  history: {
    id: string;
    delta: number;
    reason: "EARN" | "REDEEM" | "EARN_REVERSED" | "REDEEM_RETURNED" | "EXPIRED" | string;
    orderId: string | null;
    orderCode: string | null;
    createdAt: string;
    expiresAt: string | null;
  }[];
}

/** POST /me/orders/:id/exchange/quote */
export interface ExchangeQuote {
  newSession: { id: string; startsAt: string; format: Format; room: string; cinema: string; movie: string };
  items: { seatId: string; ticketType: TicketType; price: number }[];
  oldTickets: number;
  newTickets: number;
  extra: number;
  creditBack: number;
  newTotal: number;
  credit: number;
  methods: ("MULTICAIXA_EXPRESS" | "MULTICAIXA_REFERENCE")[];
  canPayWithCredit: boolean;
}

export type ExchangeResult =
  | { status: "DONE"; creditBack: number; paid?: number }
  | {
      status: "PAYMENT_PENDING";
      paymentId: string;
      amount: number;
      method: string;
      expiresAt: string | null;
      instructions: { entity?: string; reference?: string } | null;
    };
