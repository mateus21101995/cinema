import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { formatLuanda } from '../common/luanda.js';
import type { OrderDetails } from '../orders/orders.service.js';

const RAINBOW = ['#DA2439', '#73308F', '#005FAD', '#00A6E8', '#00AC74', '#93C849', '#F1E807'];
const FORMAT = { F2D: '2D', F3D: '3D', VIP: 'VIP' };
export const TICKET_LABEL = { NORMAL: 'Normal', STUDENT: 'Estudante', CHILD: 'Criança', SENIOR: 'Sénior' };

/** Bilhete A5 em PDF. Fundo branco para imprimir bem. */
export async function ticketPdf(order: OrderDetails, token: string): Promise<Buffer> {
  const { session } = order;
  const qr = await QRCode.toBuffer(token, { width: 600, margin: 1, errorCorrectionLevel: 'M' });
  const doc = new PDFDocument({ size: 'A5', margin: 36, info: { Title: `Bilhete ${order.code}` } });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const width = doc.page.width;
  const stripe = doc.linearGradient(0, 0, width, 0);
  RAINBOW.forEach((color, i) => stripe.stop(i / (RAINBOW.length - 1), color));
  doc.rect(0, 0, width, 8).fill(stripe);

  const text = (value: string, size: number, color = '#0B1220', bold = false) =>
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color).text(value, 36);

  doc.y = 30;
  text('CINEMA', 11, '#005FAD', true);
  doc.moveDown(0.6);
  text(session.movie.title, 20, '#0B1220', true);
  text(`M/${session.movie.ageRating} · ${FORMAT[session.format]} · ${session.movie.language}`, 10, '#5B6578');
  doc.moveDown(0.8);
  text(formatLuanda(session.startsAt), 14, '#0B1220', true);
  text(`${session.room.cinema.name} · ${session.room.name}`, 11);
  text(session.room.cinema.address, 9, '#5B6578');
  doc.moveDown(0.8);

  const seats = [...order.items].sort((a, b) => a.seat.y - b.seat.y || a.seat.x - b.seat.x);
  for (const i of seats) text(`Lugar ${i.seat.row}${i.seat.number} · ${TICKET_LABEL[i.ticketType]}`, 11);
  for (const s of order.snacks) text(`${s.quantity} × ${s.snack.name} (levantar no bar)`, 10, '#5B6578');
  if (order.items.some((i) => i.ticketType === 'STUDENT')) {
    doc.moveDown(0.4);
    text('Apresenta o cartão de estudante à entrada.', 10, '#B45309', true); // RN-21
  }

  const size = 170;
  const top = Math.min(doc.y + 14, doc.page.height - size - 70);
  doc.image(qr, (width - size) / 2, top, { width: size });
  doc
    .font('Helvetica-Bold')
    .fontSize(14)
    .fillColor('#0B1220')
    .text(order.code, 36, top + size + 6, { width: width - 72, align: 'center' });
  doc.end();
  return done;
}
