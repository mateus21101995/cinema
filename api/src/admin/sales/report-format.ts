import PDFDocument from 'pdfkit';

export interface ReportColumn {
  key: string;
  label: string;
  kind: 'text' | 'int' | 'kz' | 'pct';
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

const cell = (c: ReportColumn, v: string | number | undefined) => {
  if (v === undefined || v === null) return '';
  if (c.kind === 'pct') return String(v).replace('.', ','); // Excel em português usa vírgula decimal
  return String(v);
};

const quote = (s: string) => (/[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV para o Excel em português: UTF-8 com BOM, separador ";" e fim de linha CRLF. */
export function reportCsv(r: Report): Buffer {
  const lines = [
    r.columns.map((c) => quote(c.label)).join(';'),
    ...r.rows.map((row) => r.columns.map((c) => quote(cell(c, row[c.key]))).join(';')),
    r.columns.map((c) => quote(cell(c, r.totals[c.key]))).join(';'),
  ];
  return Buffer.from(`﻿${lines.join('\r\n')}\r\n`, 'utf8');
}

const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, '.');
const pretty = (c: ReportColumn, v: string | number | undefined) => {
  if (v === undefined || v === '') return '';
  if (c.kind === 'kz' || c.kind === 'int') return thousands(Number(v));
  if (c.kind === 'pct') return `${String(v).replace('.', ',')}%`;
  return String(v);
};

const RAINBOW = ['#DA2439', '#73308F', '#005FAD', '#00A6E8', '#00AC74', '#93C849', '#F1E807'];

/** PDF A4 horizontal com a tabela do relatório e os totais. */
export function reportPdf(r: Report): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, info: { Title: r.title } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = 36;
  const width = doc.page.width - 72;
  const first = r.columns[0];
  const others = r.columns.slice(1);
  const firstWidth = Math.max(width * 0.34, width - others.length * 95);
  const otherWidth = others.length ? (width - firstWidth) / others.length : 0;
  const widths = [firstWidth, ...others.map(() => otherWidth)];
  const xs = widths.map((_, i) => left + widths.slice(0, i).reduce((s, w) => s + w, 0));

  const stripe = () => {
    const g = doc.linearGradient(0, 0, doc.page.width, 0);
    RAINBOW.forEach((color, i) => g.stop(i / (RAINBOW.length - 1), color));
    doc.rect(0, 0, doc.page.width, 6).fill(g);
  };
  const header = () => {
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#5B6578');
    const y = doc.y;
    r.columns.forEach((c, i) => doc.text(c.label, xs[i] + 4, y, { width: widths[i] - 8, align: i === 0 ? 'left' : 'right' }));
    doc.y = y + 22;
    doc.moveTo(left, doc.y - 6).lineTo(left + width, doc.y - 6).strokeColor('#CBD5E1').lineWidth(0.6).stroke();
  };
  const row = (values: Record<string, string | number>, bold: boolean, shade: boolean) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    const heights = r.columns.map((c, i) => doc.heightOfString(pretty(c, values[c.key]), { width: widths[i] - 8 }));
    const h = Math.max(...heights) + 8;
    if (doc.y + h > doc.page.height - 50) {
      doc.addPage();
      stripe();
      doc.y = 30;
      header();
    }
    const y = doc.y;
    if (shade) doc.rect(left, y - 3, width, h).fill('#F1F5F9');
    doc.fillColor('#0B1220');
    r.columns.forEach((c, i) => doc.text(pretty(c, values[c.key]), xs[i] + 4, y + 1, { width: widths[i] - 8, align: i === 0 ? 'left' : 'right' }));
    doc.y = y + h;
  };

  stripe();
  doc.y = 28;
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#005FAD').text('CINEMA', left);
  doc.font('Helvetica-Bold').fontSize(18).fillColor('#0B1220').text(r.title, left);
  doc.font('Helvetica').fontSize(10).fillColor('#5B6578').text(`${r.cinema} · ${r.from} a ${r.to}`, left);
  doc.moveDown(1);
  header();
  if (!r.rows.length) doc.font('Helvetica').fontSize(10).fillColor('#5B6578').text('Sem dados neste período.', left);
  r.rows.forEach((values, i) => row(values, false, i % 2 === 1));
  doc.moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor('#0B1220').lineWidth(0.8).stroke();
  doc.y += 5;
  row({ ...r.totals, [first.key]: r.totals[first.key] ?? 'Total' }, true, false);
  doc.page.margins.bottom = 0; // o rodapé fica abaixo da margem sem abrir outra página
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#5B6578')
    .text(`Gerado em ${new Date(Date.now() + 3_600_000).toISOString().slice(0, 16).replace('T', ' ')} (Luanda)`, left, doc.page.height - 40, { lineBreak: false });
  doc.end();
  return done;
}
