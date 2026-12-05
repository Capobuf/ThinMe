import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { Public, Roles } from '../auth/auth.guard.js';
import { GeneralSettingsDto, SetupDto } from './settings.dto.js';
import { GeneralSettings } from './settings.types.js';
import { SettingsService } from './settings.service.js';

@Controller()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Public()
  @Get('setup')
  async setupStatus(): Promise<{ required: boolean }> {
    return { required: await this.settings.setupRequired() };
  }

  @Public()
  @Post('setup')
  @HttpCode(204)
  setup(@Body() dto: SetupDto): Promise<void> {
    return this.settings.setup(dto);
  }

  @Get('settings/general')
  general(): Promise<GeneralSettings> {
    return this.settings.general();
  }

  @Roles('admin')
  @Patch('settings/general')
  updateGeneral(
    @Req() request: Request,
    @Body() dto: GeneralSettingsDto,
  ): Promise<GeneralSettings> {
    return this.settings.updateGeneral(request.session!.user.id, dto);
  }
}
