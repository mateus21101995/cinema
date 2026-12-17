import { Injectable, Logger } from '@nestjs/common';

/** Fornecedor de SMS. O documento não define qual (cap. 16): fica isolado nesta interface. */
export interface SmsProvider {
  send(phone: string, text: string): Promise<void>;
}

/** SMS_PROVIDER=http: POST JSON { to, text, from } para SMS_API_URL com "Authorization: Bearer SMS_API_KEY". */
class HttpSmsProvider implements SmsProvider {
  async send(phone: string, text: string) {
    const res = await fetch(process.env.SMS_API_URL!, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.SMS_API_KEY ?? ''}` },
      body: JSON.stringify({ to: phone, text, from: process.env.SMS_SENDER || 'CINEMA' }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Fornecedor de SMS respondeu ${res.status}`);
  }
}

@Injectable()
export class SmsService {
  private readonly logger = new Logger('Sms');
  private readonly provider: SmsProvider | null =
    process.env.SMS_PROVIDER === 'http' && process.env.SMS_API_URL ? new HttpSmsProvider() : null;

  get enabled() {
    return this.provider !== null;
  }

  /** Sem fornecedor configurado, a mensagem só fica no log (útil em desenvolvimento). */
  async send(phone: string, text: string) {
    if (!this.provider) {
      this.logger.log(`[SMS não enviado, sem fornecedor] para ${phone}: ${text}`);
      return false;
    }
    await this.provider.send(phone, text);
    return true;
  }
}
