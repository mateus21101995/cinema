export type Format = "F2D" | "F3D" | "VIP";
export type SeatKind = "STANDARD" | "VIP" | "ACCESSIBLE" | "BLOCKED";
export type TicketType = "NORMAL" | "STUDENT" | "CHILD" | "SENIOR";
export type PaymentMethod = "MULTICAIXA_EXPRESS" | "MULTICAIXA_REFERENCE";
export type OrderStatus =
  | "PENDING"
  | "AWAITING_PAYMENT"
  | "PAID"
  | "ISSUED"
  | "EXPIRED"
  | "FAILED"
  | "CANCELLED"
  | "REFUNDED"
  | "PARTIALLY_REFUNDED";

export interface Movie {
  id: string;
  title: string;
  slug: string;
  synopsis: string;
  durationMin: number;
  ageRating: number;
  genres: string[];
  cast: string[];
  language: string;
  posterUrl: string;
  backdropUrl: string | null;
  trailerUrl: string | null;
  rating: number | null;
  releaseDate: string;
  featured: boolean;
}

export interface MovieNow extends Movie {
  nextSessions: { id: string; startsAt: string; format: Format }[];
}

export interface Cinema {
  id: string;
  name: string;
  address: string;
  city: string;
  rooms: { id: string; name: string; formats: Format[]; _count: { seats: number } }[];
}

export interface Session {
  id: string;
  startsAt: string;
  format: Format;
  room: string;
  cinema: { id: string; name: string; address: string };
  priceFrom: number | null;
  availability: "AVAILABLE" | "ALMOST_FULL" | "SOLD_OUT";
}

export interface Seat {
  id: string;
  row: string;
  number: number;
  x: number;
  y: number;
  kind: SeatKind;
  taken: boolean;
}

export type PriceTable = Partial<Record<TicketType, number>>;

export interface SeatMap {
  session: {
    id: string;
    startsAt: string;
    format: Format;
    room: string;
    cinema: { id: string; name: string };
    movie: { title: string; slug: string; ageRating: number; posterUrl: string; language: string };
    onSale: boolean;
  };
  seats: Seat[];
  prices: { standard: PriceTable; vip: PriceTable };
  serviceFee: number;
  maxSeats: number;
  accessibleRestricted: boolean;
  hold: Hold | null;
}

export interface Hold {
  id: string;
  seatIds: string[];
  expiresAt: string;
}

export interface Snack {
  id: string;
  name: string;
  description: string;
  emoji: string;
  price: number;
  available: number;
}

export interface Quote {
  items: { seatId: string; ticketType: TicketType; price: number }[];
  snacks: { snackId: string; quantity: number; unitPrice: number }[];
  subtotal: number;
  discount: number;
  /** RN-71: pontos ZAP Fã usados e o desconto que dão (só com sessão iniciada). */
  pointsUsed: number;
  pointsDiscount: number;
  /** Crédito da conta usado. */
  creditUsed: number;
  serviceFee: number;
  total: number;
  /** O que falta pagar depois do crédito. */
  toPay: number;
  account: QuoteAccount | null;
}

export interface QuoteAccount {
  points: number;
  credit: number;
  /** Máximo de pontos que este pedido aceita (múltiplo de pointsBlock). */
  maxPoints: number;
  pointsBlock: number;
  pointsBlockValue: number;
  serviceFee: number;
}

export interface CreatedOrder {
  id: string;
  code: string;
  accessToken: string;
  status?: OrderStatus;
  toPay?: number;
}

export interface Order {
  id: string;
  code: string;
  status: OrderStatus;
  reservation: boolean;
  email: string;
  emailed: boolean;
  subtotal: number;
  discount: number;
  pointsDiscount?: number;
  creditUsed?: number;
  serviceFee: number;
  total: number;
  /** Total menos o crédito da conta: o valor do pagamento Multicaixa. */
  toPay?: number;
  holdExpiresAt: string;
  session: {
    id: string;
    startsAt: string;
    endsAt: string;
    format: Format;
    room: string;
    cinema: string;
    address: string;
  };
  movie: { title: string; ageRating: number; language: string; durationMin: number; posterUrl: string };
  items: { seat: string; ticketType: TicketType; price: number }[];
  snacks: { name: string; quantity: number; unitPrice: number }[];
  payment: {
    method: PaymentMethod;
    status: string;
    expiresAt: string | null;
    instructions: { entity?: string; reference?: string } | null;
  } | null;
  qrSvg: string | null;
}
