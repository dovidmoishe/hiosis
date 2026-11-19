import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { PrincipalGuard, principal } from '../common/principal';
import type { PrincipalRequest } from '../common/principal';
import { StorageService } from './storage.service';

@Controller('media')
@UseGuards(PrincipalGuard)
export class MediaController {
  constructor(private readonly storage: StorageService) {}
  @Post()
  upload(
    @Req() request: PrincipalRequest,
    @Body() body: Buffer,
    @Headers('content-type') contentType: string,
  ) {
    return this.storage.put(
      principal(request),
      body,
      contentType?.split(';')[0],
    );
  }
  @Get(':id')
  async download(
    @Req() request: PrincipalRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() response: Response,
  ) {
    const file = await this.storage.get(principal(request), id);
    response.setHeader('content-type', file.contentType);
    response.setHeader('content-disposition', `attachment; filename="${id}"`);
    response.setHeader(
      'content-security-policy',
      "default-src 'none'; sandbox",
    );
    response.send(file.bytes);
  }
}
