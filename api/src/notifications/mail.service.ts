import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type SendMailOptions } from 'nodemailer';
import { appUrl } from '../common/env.js';
import { formatLuanda } from '../common/luanda.js';
import { PrismaService } from '../infra/prisma.service.js';
import { OrdersService, ticketTokenFor, type OrderDetails } from '../orders/orders.service.js';
import { ticketPdf } from '../tickets/ticket-pdf.js';
import { orderAccessToken } from '../tickets/ticket-token.js';
import { SmsService } from './sms.service.js';

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const kz = (n: number) => `${String(n).replace(/\B(?=(\d{3})+$)/g, '.')} Kz`;

/** Moldura comum dos emails, com as cores do site. */
const layout = (title: string, body: string) => `<!doctype html><html lang="pt"><body style="margin:0;background:#060a12;font-family:Arial,sans-serif;color:#e5e7eb">
<div style="height:4px;background:linear-gradient(90deg,#da2439,#73308f,#00a6e8,#00ac74,#93c849,#f1e807)"></div>
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
<p style="color:#00a6e8;font-weight:bold;letter-spacing:1px;margin:0 0 18px">CINEMA</p>
<div style="background:#111826;border-radius:16px;padding:24px">
<h1 style="font-size:22px;margin:0 0 14px;color:#fff">${title}</h1>${body}</div>
<p style="font-size:12px;color:#94a3b8;margin-top:18px">Recebeste este email por causa de uma compra no Cinema.</p>
</div></body></html>`;
const button = (href: string, label: string) =>
  `<p style="margin:22px 0 4px"><a href="${href}" style="background:#00a6e8;color:#060a12;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:bold">${label}</a></p>`;

export type OrderNotice = 'reference' | 'reminder' | 'cancelled' | 'session-cancelled';

/** Notificações do cap. 3.6: email sempre; SMS onde o documento pede e o cliente não desligou. */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport = process.env.SMTP_HOST
    ? nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: Number(process.env.SMTP_PORT) === 465,
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      })
    : null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly sms: SmsService,
  ) {}

  private link(order: { id: string; code: string }) {
    return `${appUrl()}/pedido/${order.code}?t=${orderAccessToken(order.id)}`;
  }

  private summary(order: OrderDetails) {
    const { session } = order;
    return `<p style="line-height:1.6"><strong style="color:#fff">${escapeHtml(session.movie.title)}</strong><br>
      ${formatLuanda(session.startsAt)}<br>
      ${escapeHtml(session.room.cinema.name)} · ${escapeHtml(session.room.name)}<br>
      Lugares: ${order.items.map((i) => `${i.seat.row}${i.seat.number}`).join(', ')}<br>
      Pedido <strong style="color:#fff">${order.code}</strong></p>`;
  }

  private async wantsSms(order: OrderDetails) {
    if (!order.userId) return true;
    const user = await this.prisma.user.findUnique({ where: { id: order.userId }, select: { notifySms: true } });
    return user?.notifySms ?? true;
  }

  /** Compra confirmada: email com PDF + SMS com o link (cap. 3.6). */
  async sendTicket(orderId: string, opts: { resend?: boolean } = {}) {
    const order = await this.orders.findDetails(orderId);
    // `resend`: reenvio pedido no backoffice, mesmo que já tenha sido enviado.
    if (order.ticketEmailedAt && !opts.resend) return;
    const sent = await this.deliver({
      to: order.email,
      subject: `O teu bilhete: ${order.session.movie.title}`,
      html: layout('Compra confirmada', `${this.summary(order)}
        <p>O bilhete vai em anexo. À entrada, mostra o QR code no telemóvel ou impresso.</p>
        ${button(this.link(order), 'Ver o bilhete')}
        <p style="font-size:13px;color:#94a3b8">Com conta, o bilhete também fica em "Os meus bilhetes": ${appUrl()}/conta/bilhetes</p>`),
      attachments: [{ filename: `bilhete-${order.code}.pdf`, content: await ticketPdf(order, ticketTokenFor(order)) }],
    });
    if (sent) await this.prisma.order.update({ where: { id: orderId }, data: { ticketEmailedAt: new Date() } });
    if (order.phone && (await this.wantsSms(order))) {
      await this.sms.send(order.phone, `Cinema: ${order.session.movie.title}, ${formatLuanda(order.session.startsAt)}. Pedido ${order.code}. Bilhete: ${this.link(order)}`);
    }
  }

  async sendOrderNotice(orderId: string, notice: OrderNotice) {
    const order = await this.orders.findDetails(orderId);
    const refund = await this.prisma.refund.findFirst({ where: { orderId }, orderBy: { createdAt: 'desc' } });
    const payment = order.payments.find((p) => p.instructions);
    const ins = (payment?.instructions ?? {}) as Record<string, string>;
    const templates: Record<OrderNotice, { subject: string; title: string; body: string; sms?: string }> = {
      reference: {
        subject: `Referência para pagamento: pedido ${order.code}`,
        title: 'Paga com a Referência Multicaixa',
        body: `${this.summary(order)}<p>Entidade <strong>${escapeHtml(ins.entity ?? '')}</strong><br>Referência <strong>${escapeHtml(ins.reference ?? '')}</strong><br>
          Valor <strong>${kz(order.total)}</strong><br>Pagar até ${payment?.expiresAt ? formatLuanda(payment.expiresAt) : ''}</p>
          <p>Depois desse prazo, os lugares ficam livres.</p>`,
        sms: `Cinema: paga ${kz(order.total)} com Entidade ${ins.entity ?? ''}, Ref. ${ins.reference ?? ''}, até ${payment?.expiresAt ? formatLuanda(payment.expiresAt) : ''}.`,
      },
      reminder: {
        subject: `Daqui a pouco: ${order.session.movie.title}`,
        title: 'A tua sessão começa em breve',
        body: `${this.summary(order)}<p>A entrada abre 60 minutos antes. Tem o QR code à mão.</p>${button(this.link(order), 'Ver o bilhete')}`,
      },
      cancelled: {
        subject: `Pedido ${order.code} cancelado`,
        title: 'Pedido cancelado',
        body: `${this.summary(order)}${this.refundText(refund)}`,
      },
      'session-cancelled': {
        subject: `Sessão cancelada: ${order.session.movie.title}`,
        title: 'Pedimos desculpa: a sessão foi cancelada',
        body: `${this.summary(order)}<p>O cinema teve de cancelar esta sessão${order.session.cancelReason ? ` (${escapeHtml(order.session.cancelReason)})` : ''}.</p>
          ${this.refundText(refund)}<p>Se preferires ver o filme noutra sessão, compra o novo bilhete e responde a este email, ou fala com a bilheteira.</p>
          ${button(`${appUrl()}/filmes/${order.session.movie.slug}`, 'Ver outras sessões')}`,
        sms: `Cinema: a sessão de ${order.session.movie.title} (${formatLuanda(order.session.startsAt)}) foi cancelada. O valor de ${kz(refund?.amount ?? order.total)} vai ser devolvido. Pedido ${order.code}.`,
      },
    };
    const t = templates[notice];
    await this.deliver({ to: order.email, subject: t.subject, html: layout(t.title, t.body) });
    if (t.sms && (await this.wantsSms(order))) await this.sms.send(order.phone, t.sms);
    if (notice === 'reminder') await this.prisma.order.update({ where: { id: orderId }, data: { remindedAt: new Date() } });
  }

  private refundText(refund: { amount: number; destination: string } | null) {
    if (!refund || refund.amount === 0) return '<p>Este cancelamento não tem valor a devolver.</p>';
    return refund.destination === 'ACCOUNT_CREDIT'
      ? `<p>Devolvemos <strong>${kz(refund.amount)}</strong> em crédito na tua conta. Usa-o na próxima compra.</p>`
      : `<p>Devolvemos <strong>${kz(refund.amount)}</strong> pelo mesmo método de pagamento. Pode demorar alguns dias a aparecer.</p>`;
  }

  /** RN-33: pagamento recebido sem lugares para vender. */
  async sendRefund(paymentId: string) {
    const payment = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { order: true } });
    await this.deliver({
      to: payment.order.email,
      subject: `Reembolso do pedido ${payment.order.code}`,
      html: layout('Reembolso processado', `<p>Recebemos um pagamento de <strong>${kz(payment.amount)}</strong> para o pedido
        ${payment.order.code} que não pôde ser usado para emitir bilhetes: os lugares foram vendidos entretanto.
        O valor foi devolvido na totalidade pelo mesmo método de pagamento. Pedimos desculpa pelo incómodo.</p>`),
    });
  }

  /** "Avisar-me": a venda de um filme brevemente abriu (cap. 3.1). */
  async sendComingSoon(movieId: string) {
    const movie = await this.prisma.movie.findUniqueOrThrow({ where: { id: movieId } });
    const alerts = await this.prisma.comingSoonAlert.findMany({ where: { movieId, notifiedAt: null }, take: 500 });
    for (const alert of alerts) {
      await this.deliver({
        to: alert.email,
        subject: `Já há bilhetes para ${movie.title}`,
        html: layout(escapeHtml(movie.title), `<p>Pediste para te avisarmos: a venda de bilhetes abriu.</p>${button(`${appUrl()}/filmes/${movie.slug}`, 'Escolher sessão')}`),
      });
      await this.prisma.comingSoonAlert.update({ where: { id: alert.id }, data: { notifiedAt: new Date() } });
    }
  }

  /** Envia já. Sem SMTP configurado, só regista no log. */
  async deliver(message: SendMailOptions) {
    if (!message.to) return false; // vendas ao balcão sem email
    if (!this.transport) {
      this.logger.warn(`SMTP não configurado: email "${String(message.subject)}" para ${String(message.to)} não enviado.`);
      return false;
    }
    await this.transport.sendMail({ from: process.env.MAIL_FROM, ...message });
    return true;
  }
}
