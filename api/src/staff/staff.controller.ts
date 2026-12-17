import { Body, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Auth, cinemaScope, CurrentUser } from '../auth/auth.guard.js';
import { AuthService, cookieName } from '../auth/auth.service.js';
import type { Principal } from '../auth/principal.js';
import { RateLimit } from '../common/rate-limit.js';
import { OfflineService } from './offline.service.js';
import { AdmissionDto, ChangePostDto, ConflictsQuery, DeliverSnacksDto, OfflineSyncDto, ScanDto, SessionsTodayQuery } from './staff.dto.js';
import { StaffService } from './staff.service.js';

const ALL_STAFF = ['STAFF_DOOR', 'STAFF_BAR', 'MANAGER', 'ADMIN'] as const;

/** Painel de validação /staff (cap. 3.4, 5.3, 9.3, 11). O token traz o cinema, o posto e a sala. */
@ApiTags('Funcionários (/staff)')
@Controller()
export class StaffController {
  constructor(
    private readonly staff: StaffService,
    private readonly offline: OfflineService,
    private readonly auth: AuthService,
  ) {}

  @Post('staff/scan')
  @HttpCode(200)
  @RateLimit(240) // cap. 12: leituras de QR
  @Auth({ audience: ['staff'], roles: ALL_STAFF })
  scan(@CurrentUser() user: Principal, @Body() dto: ScanDto) {
    return this.staff.scan(user, dto);
  }

  /** O Bar não confirma entradas na sala (cap. 1.3). */
  @Post('staff/admissions')
  @HttpCode(200)
  @RateLimit(240)
  @Auth({ audience: ['staff'], roles: ['STAFF_DOOR', 'MANAGER', 'ADMIN'] })
  admit(@CurrentUser() user: Principal, @Body() dto: AdmissionDto) {
    return this.staff.admit(user, dto);
  }

  @Post('staff/snacks/deliver')
  @HttpCode(200)
  @RateLimit(240)
  @Auth({ audience: ['staff'], roles: ['STAFF_BAR', 'MANAGER', 'ADMIN'] })
  deliver(@CurrentUser() user: Principal, @Body() dto: DeliverSnacksDto) {
    return this.staff.deliverSnacks(user, dto);
  }

  @Get('staff/sessions/today')
  @Auth({ audience: ['staff'], roles: ALL_STAFF })
  sessionsToday(@CurrentUser() user: Principal, @Query() q: SessionsTodayQuery) {
    return this.staff.sessionsToday(user, q.all);
  }

  @Get('staff/rooms')
  @Auth({ audience: ['staff'], roles: ALL_STAFF })
  rooms(@CurrentUser() user: Principal) {
    return this.staff.rooms(user);
  }

  /** RN-58: lista do dia, sem a chave de assinatura. */
  @Get('staff/offline-pack')
  @RateLimit(30)
  @Auth({ audience: ['staff'], roles: ALL_STAFF })
  offlinePack(@CurrentUser() user: Principal) {
    return this.offline.pack(user);
  }

  @Post('staff/offline-sync')
  @HttpCode(200)
  @RateLimit(60)
  @Auth({ audience: ['staff'], roles: ALL_STAFF })
  offlineSync(@CurrentUser() user: Principal, @Body() dto: OfflineSyncDto) {
    return this.offline.sync(user, dto.scans);
  }

  /** Relatório de conflitos do modo sem internet, para o gestor (no /staff ou no backoffice). */
  @Get('staff/conflicts')
  @Auth({ audience: ['staff', 'backoffice'], roles: ['MANAGER', 'ADMIN'] })
  conflicts(@CurrentUser() user: Principal, @Query() q: ConflictsQuery) {
    return this.offline.conflicts(cinemaScope(user, user.audience === 'staff' ? user.cinemaId : null), q.days);
  }

  /**
   * Muda o posto ou a sala sem voltar a pedir o PIN. Fica em /auth porque precisa do cookie de
   * refresh (o cookie só é enviado para /api/v1/auth); a sessão continua limitada a 8 horas.
   */
  @Post('auth/staff/post')
  @HttpCode(200)
  @RateLimit(30)
  @Auth({ audience: ['staff'], roles: ALL_STAFF })
  changePost(@CurrentUser() user: Principal, @Body() dto: ChangePostDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookie: unknown = req.cookies?.[cookieName('staff')];
    return this.auth.changeStaffPost(user, typeof cookie === 'string' ? cookie : undefined, { post: dto.post, roomId: dto.roomId ?? null }, res);
  }
}
