import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiProduces } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public, Roles } from '../auth/auth.guard.js';
import {
  ConfigureDeviceDto,
  DeviceConfigurationQuery,
  MoveDevicesDto,
} from '../devices/devices.dto.js';
import {
  CreateGroupDto,
  CreateProfileDto,
  GroupPolicyDto,
  UpdateGroupDto,
  UpdateProfileDto,
} from './config.dto.js';
import { ConfigService } from './config.service.js';
import {
  AssetRef,
  Configuration,
  GroupSummary,
  Preview,
  ProfileSummary,
} from './config.types.js';

const actor = (request: Request) => request.session!.user.id;

/**
 * Groups, profiles and effective configuration: every role reads, admins change. Each `preview` route
 * takes the body of its PATCH and returns what saving it would do, without saving.
 */
@Controller()
export class ConfigController {
  constructor(private readonly config: ConfigService) {}

  /** An image for the configuration (the wallpaper): PNG or JPEG up to 5 MB, named by its SHA-256. */
  @Roles('admin')
  @Post('assets')
  @ApiConsumes('image/png', 'image/jpeg')
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  uploadAsset(@Body() data: unknown): Promise<AssetRef> {
    return this.config.uploadAsset(data);
  }

  /**
   * Public, by hash: the agent downloads the image its configuration names and checks the hash; the console
   * shows it. An image is not a secret, and its name cannot be guessed.
   */
  @Public()
  @Get('agent/assets/:sha256')
  @ApiProduces('image/png', 'image/jpeg')
  @Header('Cache-Control', 'public, max-age=31536000, immutable')
  async asset(@Param('sha256') sha256: string): Promise<StreamableFile> {
    const { data, contentType } = await this.config.asset(sha256);
    return new StreamableFile(data, { type: contentType });
  }

  /** The whole tree, flat; the root is the company. */
  @Get('groups')
  listGroups(): Promise<GroupSummary[]> {
    return this.config.listGroups();
  }

  @Roles('admin')
  @Post('groups')
  @HttpCode(204)
  createGroup(
    @Req() request: Request,
    @Body() dto: CreateGroupDto,
  ): Promise<void> {
    return this.config.createGroup(actor(request), dto);
  }

  @Roles('admin')
  @Post('groups/:id/preview')
  @HttpCode(200)
  previewGroup(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGroupDto,
  ): Promise<Preview> {
    return this.config.updateGroup(actor(request), id, dto, true);
  }

  @Roles('admin')
  @Patch('groups/:id')
  @HttpCode(204)
  async updateGroup(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGroupDto,
  ): Promise<void> {
    await this.config.updateGroup(actor(request), id, dto, false);
  }

  @Roles('admin')
  @Post('groups/:id/devices/preview')
  @HttpCode(200)
  previewMoveDevices(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveDevicesDto,
  ): Promise<Preview> {
    return this.config.moveDevices(actor(request), id, dto, true);
  }

  /** Sposta (#64): the selected devices into this group. */
  @Roles('admin')
  @Patch('groups/:id/devices')
  @HttpCode(204)
  async moveDevices(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveDevicesDto,
  ): Promise<void> {
    await this.config.moveDevices(actor(request), id, dto, false);
  }

  @Roles('admin')
  @Delete('groups/:id')
  @HttpCode(204)
  deleteGroup(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.config.deleteGroup(actor(request), id);
  }

  /** With `policyMode` (and `profileId`): what the group would inherit with that policy. */
  @Get('groups/:id/configuration')
  groupConfiguration(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() draft: GroupPolicyDto,
  ): Promise<Configuration> {
    return this.config.groupConfiguration(id, draft);
  }

  @Get('profiles')
  listProfiles(): Promise<ProfileSummary[]> {
    return this.config.listProfiles();
  }

  @Get('profiles/:id')
  getProfile(@Param('id', ParseUUIDPipe) id: string): Promise<ProfileSummary> {
    return this.config.getProfile(id);
  }

  @Roles('admin')
  @Post('profiles')
  async createProfile(
    @Req() request: Request,
    @Body() dto: CreateProfileDto,
  ): Promise<ProfileSummary> {
    return this.config.getProfile(
      await this.config.createProfile(actor(request), dto),
    );
  }

  @Roles('admin')
  @Post('profiles/:id/preview')
  @HttpCode(200)
  previewProfile(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProfileDto,
  ): Promise<Preview> {
    return this.config.updateProfile(actor(request), id, dto, true);
  }

  @Roles('admin')
  @Patch('profiles/:id')
  async updateProfile(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProfileDto,
  ): Promise<ProfileSummary> {
    await this.config.updateProfile(actor(request), id, dto, false);
    return this.config.getProfile(id);
  }

  @Roles('admin')
  @Delete('profiles/:id')
  @HttpCode(204)
  deleteProfile(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.config.deleteProfile(actor(request), id);
  }

  @Get('devices/:id/configuration')
  deviceConfiguration(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() { groupId }: DeviceConfigurationQuery,
  ): Promise<Configuration> {
    return this.config.deviceConfiguration(id, groupId);
  }

  @Roles('admin')
  @Post('devices/:id/configuration/preview')
  @HttpCode(200)
  previewDevice(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfigureDeviceDto,
  ): Promise<Preview> {
    return this.config.configureDevice(actor(request), id, dto, true);
  }

  @Roles('admin')
  @Patch('devices/:id/configuration')
  @HttpCode(204)
  async configureDevice(
    @Req() request: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfigureDeviceDto,
  ): Promise<void> {
    await this.config.configureDevice(actor(request), id, dto, false);
  }
}
