import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SettingsService } from './infra/settings.service.js';

@ApiTags('Textos legais')
@Controller('legal')
export class LegalController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  async texts() {
    const [version, terms, privacy] = await Promise.all([
      this.settings.get('legal.termsVersion'),
      this.settings.get('legal.terms'),
      this.settings.get('legal.privacy'),
    ]);
    return { version, terms, privacy };
  }
}
