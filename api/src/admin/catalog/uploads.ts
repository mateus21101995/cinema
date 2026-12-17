import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Controller, HttpStatus, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { AuditService } from '../../audit/audit.service.js';
import { Auth, CurrentUser } from '../../auth/auth.guard.js';
import type { Principal } from '../../auth/principal.js';
import { BusinessError } from '../../common/errors.js';
import { ADMIN_ONLY, BACKOFFICE } from './common.js';

/** Pasta onde ficam as imagens enviadas; em Docker é um volume (ver docker-compose.yml). */
export const uploadDir = () => resolve(process.env.UPLOAD_DIR || join(process.cwd(), 'uploads'));
/** Caminho público: a api serve a pasta em /uploads (ver setup.ts e nginx). */
export const UPLOAD_PREFIX = '/uploads';
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * O tipo vem dos primeiros bytes, não do nome nem do Content-Type do navegador. Sem SVG: pode
 * levar scripts.
 */
export function imageType(buf: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

interface UploadedImage {
  buffer: Buffer;
  size: number;
}

@ApiTags('Backoffice: filmes')
@Controller('admin/uploads')
export class AdminUploadsController {
  constructor(private readonly audit: AuditService) {}

  /** Cartaz ou imagem de fundo de um filme. Devolve o endereço a gravar em posterUrl/backdropUrl. */
  @Post('images')
  @Auth({ audience: BACKOFFICE, roles: ADMIN_ONLY })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } }))
  async image(@UploadedFile() file: UploadedImage | undefined, @CurrentUser() user: Principal) {
    if (!file?.size) throw new BusinessError('FILE_REQUIRED', 'Escolhe uma imagem.', HttpStatus.BAD_REQUEST);
    const ext = imageType(file.buffer);
    if (!ext) throw new BusinessError('INVALID_IMAGE', 'A imagem tem de ser JPG, PNG ou WebP.', HttpStatus.BAD_REQUEST);

    const name = `${Date.now().toString(36)}-${randomBytes(8).toString('hex')}.${ext}`;
    const dir = join(uploadDir(), 'filmes');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, name), file.buffer, { flag: 'wx' });
    const url = `${UPLOAD_PREFIX}/filmes/${name}`;
    await this.audit.log(user, { action: 'upload.image', entity: 'Upload', entityId: url, after: { url, bytes: file.size } });
    return { url };
  }
}
