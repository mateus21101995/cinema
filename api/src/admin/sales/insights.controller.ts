import { Controller, Get, Param, ParseEnumPipe, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AuditService } from '../../audit/audit.service.js';
import { Auth, CurrentUser } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { RateLimit } from '../../common/rate-limit.js';
import { MANAGERS, PeriodQuery } from './common.js';
import { AuditQuery, ReportQuery } from './insights.dto.js';
import { InsightsService } from './insights.service.js';
import { reportCsv, reportPdf } from './report-format.js';

enum ReportKind {
  sales = 'sales',
  occupancy = 'occupancy',
  payments = 'payments',
  conflicts = 'conflicts',
}

/** Painel, relatórios (`/admin/reports/*`, ?format=csv|pdf) e auditoria: gestores e administradores. */
@ApiTags('Backoffice: relatórios')
@Controller('admin')
@Auth({ audience: ['backoffice'], roles: MANAGERS })
export class AdminInsightsController {
  constructor(
    private readonly insights: InsightsService,
    private readonly audit: AuditService,
  ) {}

  @Get('dashboard')
  dashboard(@CurrentUser() user: Principal, @Query() q: PeriodQuery) {
    return this.insights.dashboard(user, q);
  }

  @Get('reports/:kind')
  @RateLimit(60)
  async report(
    @CurrentUser() user: Principal,
    @Param('kind', new ParseEnumPipe(ReportKind)) kind: ReportKind,
    @Query() q: ReportQuery,
    @Res() res: Response,
  ) {
    const report = await this.insights.report(user, kind, q);
    if (!q.format || q.format === 'json') {
      res.json(report);
      return;
    }
    // Exportações ficam registadas: saem dados do sistema (cap. 12).
    await this.audit.log(user, { action: 'report.exported', entity: 'Report', entityId: kind, after: { format: q.format, from: report.from, to: report.to, groupBy: report.groupBy }, cinemaId: q.cinemaId ?? user.cinemaId });
    const name = `zap-${kind}-${report.groupBy}-${report.from}-a-${report.to}.${q.format}`;
    const body = q.format === 'csv' ? reportCsv(report) : await reportPdf(report);
    res
      .setHeader('Content-Type', q.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf')
      .setHeader('Content-Disposition', `attachment; filename="${name}"`)
      .setHeader('Cache-Control', 'private, no-store');
    res.end(body);
  }

  @Get('audit')
  auditLog(@CurrentUser() user: Principal, @Query() q: AuditQuery) {
    return this.insights.auditLog(user, q);
  }
}
