import { BadRequestException, Body, Controller, Get, HttpCode, Logger, NotFoundException, Param, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import convert from 'heic-convert';
import { createReadStream, existsSync, mkdirSync } from 'fs';
import { readFile, unlink, writeFile } from 'fs/promises';
import { randomUUID } from 'crypto';
import { diskStorage } from 'multer';
import { extname, join, resolve, sep } from 'path';

import { SkipApproval } from '../../decorators/skip-approval.decorator';
import { UsersEntity } from '../../entities/users.entity';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { SendOfficeMessageDto } from './dto/send-office-message.dto';
import { OfficeChatService } from './office-chat.service';

const MAX_FILE_SIZE = 50 * 1024 * 1024;
/** Fuera de `uploads`, que se sirve sin sesión: estos archivos solo salen por el API. */
const FOLDER = join('private-uploads', 'office-chat');
const isHeic = (file: Express.Multer.File) => /^image\/hei[cf]$/i.test(file.mimetype) || /\.hei[cf]$/i.test(file.originalname);

/** `:cleanerId` = id de la cleaner, o "me" cuando es ella quien llama. */
@ApiBearerAuth()
@ApiTags('office-chat')
@Controller('office-chat')
@UseGuards(AuthGuard('jwt'))
export class OfficeChatController {
  private readonly logger = new Logger(OfficeChatController.name);

  constructor(private readonly chat: OfficeChatService) { }

  @Get('contacts')
  contacts(@GetUser() user: UsersEntity) {
    return this.chat.contacts(user);
  }

  @Get('unread')
  unread(@GetUser() user: UsersEntity) {
    return this.chat.unread(user);
  }

  @Get(':cleanerId/messages')
  history(@Param('cleanerId') cleanerId: string, @GetUser() user: UsersEntity, @Query('before') before?: string) {
    return this.chat.history(cleanerId, user, before);
  }

  // Chat: es comunicación, no un cambio de datos que deba aprobarse (Admin Papel).
  @Post(':cleanerId/messages')
  @SkipApproval()
  send(@Param('cleanerId') cleanerId: string, @Body() dto: SendOfficeMessageDto, @GetUser() user: UsersEntity) {
    return this.chat.send(cleanerId, user, dto.message, { topic: dto.topic });
  }

  @Post(':cleanerId/read')
  @SkipApproval()
  @HttpCode(200)
  read(@Param('cleanerId') cleanerId: string, @GetUser() user: UsersEntity) {
    return this.chat.markRead(cleanerId, user);
  }

  @Post(':cleanerId/files')
  @SkipApproval()
  @UseInterceptors(FileInterceptor('file', {
    storage: diskStorage({
      destination: (_req, _file, cb) => {
        const target = join(process.cwd(), FOLDER);
        mkdirSync(target, { recursive: true });
        cb(null, target);
      },
      filename: (_req, file, cb) => cb(null, `${randomUUID()}${extname(file.originalname).replace(/[^.\w]/g, '').slice(0, 8)}`),
    }),
    limits: { fileSize: MAX_FILE_SIZE },
  }))
  async upload(
    @Param('cleanerId') cleanerId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('message') message: string | undefined,
    @GetUser() user: UsersEntity,
  ) {
    if (!file) throw new BadRequestException('Falta el archivo.');
    try {
      await this.chat.resolve(cleanerId, user);
      if (!/^(image|video)\//.test(file.mimetype) && !isHeic(file)) throw new BadRequestException('Solo se permiten fotos y videos.');
      let { filename, mimetype: mime } = file;
      if (isHeic(file)) {
        const jpeg = await convert({ buffer: await readFile(file.path), format: 'JPEG', quality: 0.9 })
          .catch(() => { throw new BadRequestException('No se pudo procesar la foto.'); });
        filename = `${randomUUID()}.jpg`;
        mime = 'image/jpeg';
        await writeFile(join(file.destination, filename), jpeg);
        await unlink(file.path);
      }
      return await this.chat.send(cleanerId, user, message, {
        attachment: { path: `/${FOLDER}/${filename}`, type: mime.startsWith('image/') ? 'image' : 'video', mime },
      });
    } catch (error) {
      await unlink(file.path).catch(() => undefined);
      this.logger.warn(`Archivo rechazado en el chat de la oficina: ${error.message}`);
      throw error;
    }
  }

  @Get(':cleanerId/files/:messageId')
  async file(
    @Param('cleanerId') cleanerId: string,
    @Param('messageId') messageId: string,
    @GetUser() user: UsersEntity,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { path, mime } = await this.chat.attachment(cleanerId, messageId, user);
    const absolute = resolve(process.cwd(), path.replace(/^\/+/, ''));
    if (!absolute.startsWith(join(process.cwd(), FOLDER) + sep) || !existsSync(absolute)) throw new NotFoundException('Archivo no encontrado.');
    // nosniff + tipo guardado: lo subido nunca se interpreta como página.
    res.setHeader('Content-Type', mime ?? 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    return new StreamableFile(createReadStream(absolute));
  }
}
