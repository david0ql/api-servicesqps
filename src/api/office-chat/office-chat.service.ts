import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Expo } from 'expo-server-sdk';
import { In, IsNull, LessThan, MoreThan, Not, Repository } from 'typeorm';

import { OfficeChatMessagesEntity } from '../../entities/office_chat_messages.entity';
import { UsersEntity } from '../../entities/users.entity';
import { PushNotificationsService } from '../../push-notification/push-notification.service';
import { ServiceChatGateway } from '../service-chat/service-chat.gateway';
import { hasOfficeChat, isAdminLike, OFFICE_CHAT_ROLE_IDS, ROLE_ADMIN_PAPEL, ROLE_CLEANER, ROLE_MANAGER, ROLE_QA, ROLE_SUPER_ADMIN, ROLE_SUPERVISOR } from '../../constants/roles';
import { MAX_OFFICE_MESSAGE } from './dto/send-office-message.dto';

const PAGE = 50;
/** Si el otro tiene el chat abierto lo lee enseguida y no hace falta avisarle. */
export const NOTIFY_DELAY_MS = 6000;
/** Un solo SMS por tanda de mensajes sin leer; el push sale siempre. */
export const SMS_QUIET_MS = 30 * 60 * 1000;

export type ChatUser = Pick<UsersEntity, 'id' | 'name' | 'roleId'>;

export interface OfficeAttachment {
  path: string;
  type: string;
  mime: string;
}

const short = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

/** Cómo se nombra el cargo en el aviso a la oficina (la cleaner va sin cargo). */
const ROLE_NAMES: Record<string, string> = { [ROLE_MANAGER]: 'Manager', [ROLE_SUPERVISOR]: 'Supervisor', [ROLE_QA]: 'QA' };

/**
 * Chat libre entre la oficina (admins) y cada cleaner, manager o supervisor,
 * dentro de la app. Empezó solo con cleaners: `cleanerId` es esa persona.
 */
@Injectable()
export class OfficeChatService implements OnModuleInit {
  private readonly logger = new Logger(OfficeChatService.name);

  constructor(
    @InjectRepository(OfficeChatMessagesEntity)
    private readonly messages: Repository<OfficeChatMessagesEntity>,
    @InjectRepository(UsersEntity)
    private readonly users: Repository<UsersEntity>,
    private readonly push: PushNotificationsService,
    private readonly gateway: ServiceChatGateway,
  ) { }

  /** Lo que ya se habló respondiendo noticias también aparece en el chat. */
  async onModuleInit() {
    await this.syncNewsReplies(true).catch((error) =>
      this.logger.error(`No se pudieron copiar las respuestas de noticias al chat: ${error.message}`));
  }

  // ----------------------------------------------------------- permisos

  /** Cada persona solo entra a su conversación ("me" o su id); la oficina, a la de cualquiera. */
  async resolve(param: string, user: ChatUser): Promise<{ cleaner: UsersEntity; fromOffice: boolean }> {
    const fromOffice = isAdminLike(user?.roleId);
    if (!fromOffice) {
      const own = param === 'me' || String(param) === String(user?.id);
      if (!hasOfficeChat(user?.roleId) || !own) {
        throw new ForbiddenException('Este chat es solo con la oficina.');
      }
    }
    const id = fromOffice ? String(param) : String(user.id);
    const cleaner = /^\d{1,18}$/.test(id)
      ? await this.users.findOne({
        where: { id, roleId: In([...OFFICE_CHAT_ROLE_IDS]), isActive: true },
        select: ['id', 'name', 'roleId', 'token', 'phoneNumber', 'isActive'],
      })
      : null;
    if (!cleaner) throw new NotFoundException('Contacto no encontrado.');
    return { cleaner, fromOffice };
  }

  // ------------------------------------------------------------ lectura

  /** Cleaners, managers y supervisores activos: primero las conversaciones más recientes, luego por nombre. */
  async contacts(user: ChatUser) {
    if (!isAdminLike(user?.roleId)) throw new ForbiddenException('Solo la oficina ve los contactos.');
    const cleaners = await this.users.find({
      where: { roleId: In([...OFFICE_CHAT_ROLE_IDS]), isActive: true },
      select: ['id', 'name', 'roleId', 'onboardingStatus'],
    });
    const stats = await this.messages.createQueryBuilder('m')
      .select('m.cleanerId', 'cleanerId')
      .addSelect('MAX(m.id)', 'lastId')
      .addSelect('SUM(CASE WHEN m.senderId = m.cleanerId AND m.readAt IS NULL THEN 1 ELSE 0 END)', 'unread')
      .groupBy('m.cleanerId')
      .getRawMany<{ cleanerId: string; lastId: string; unread: string }>();
    const last = stats.length ? await this.messages.find({ where: { id: In(stats.map((s) => s.lastId)) } }) : [];
    return cleaners
      .map((c) => {
        const stat = stats.find((s) => String(s.cleanerId) === String(c.id));
        const message = stat && last.find((m) => String(m.id) === String(stat.lastId));
        return {
          id: String(c.id),
          name: c.name,
          roleId: String(c.roleId),
          // Mientras no termine la capacitación no puede abrir la app completa.
          ready: !c.onboardingStatus || c.onboardingStatus === 'active',
          unread: Number(stat?.unread ?? 0),
          lastMessage: message
            ? {
              id: String(message.id),
              message: message.message,
              hasAttachment: Boolean(message.attachmentPath),
              fromOffice: String(message.senderId) !== String(c.id),
              createdAt: message.createdAt,
            }
            : null,
        };
      })
      .sort((a, b) => Number(b.lastMessage?.id ?? 0) - Number(a.lastMessage?.id ?? 0) || a.name.localeCompare(b.name));
  }

  async unread(user: ChatUser): Promise<{ unread: number }> {
    if (hasOfficeChat(user?.roleId)) {
      return { unread: await this.messages.count({ where: { cleanerId: user.id, senderId: Not(user.id), readAt: IsNull() } }) };
    }
    if (!isAdminLike(user?.roleId)) return { unread: 0 };
    const contacts = await this.contacts(user);
    return { unread: contacts.reduce((sum, c) => sum + c.unread, 0) };
  }

  /** Página de 50, el más reciente primero. `before` = id del más viejo ya cargado. */
  async history(param: string, user: ChatUser, before?: string) {
    const { cleaner } = await this.resolve(param, user);
    const rows = await this.messages.find({
      where: { cleanerId: cleaner.id, ...(before && /^\d{1,18}$/.test(before) ? { id: LessThan(before) } : {}) },
      order: { id: 'DESC' },
      take: PAGE + 1,
    });
    const page = rows.slice(0, PAGE);
    const ids = [...new Set(page.map((m) => String(m.senderId)))];
    const people = ids.length ? await this.users.find({ where: { id: In(ids) }, select: ['id', 'name'] }) : [];
    const names = new Map(people.map((p) => [String(p.id), p.name]));
    return {
      cleaner: { id: String(cleaner.id), name: cleaner.name },
      hasMore: rows.length > PAGE,
      messages: page.map((m) => this.toDto(m, names.get(String(m.senderId)))),
    };
  }

  private toDto(m: OfficeChatMessagesEntity, senderName?: string | null) {
    return {
      id: String(m.id),
      cleanerId: String(m.cleanerId),
      senderId: String(m.senderId),
      senderName: senderName ?? '',
      fromOffice: String(m.senderId) !== String(m.cleanerId),
      message: m.message,
      topic: m.topic ?? null,
      attachmentType: m.attachmentPath ? m.attachmentType : null,
      readAt: m.readAt ?? null,
      createdAt: m.createdAt,
    };
  }

  async attachment(param: string, messageId: string, user: ChatUser) {
    const { cleaner } = await this.resolve(param, user);
    const message = /^\d{1,18}$/.test(messageId)
      ? await this.messages.findOne({ where: { id: messageId, cleanerId: cleaner.id } })
      : null;
    if (!message?.attachmentPath) throw new NotFoundException('Archivo no encontrado.');
    return { path: message.attachmentPath, mime: message.attachmentMime };
  }

  // ----------------------------------------------------------- escritura

  async send(param: string, user: ChatUser, text: unknown, options: { topic?: string; attachment?: OfficeAttachment } = {}) {
    const { cleaner, fromOffice } = await this.resolve(param, user);
    const message = String(text ?? '').trim() || null;
    if (!message && !options.attachment) throw new BadRequestException('El mensaje está vacío.');
    if (message && message.length > MAX_OFFICE_MESSAGE) throw new BadRequestException(`El mensaje no puede pasar de ${MAX_OFFICE_MESSAGE} caracteres.`);

    const { id } = await this.messages.save(this.messages.create({
      cleanerId: cleaner.id,
      senderId: user.id,
      message,
      topic: options.topic?.trim() || null,
      attachmentPath: options.attachment?.path ?? null,
      attachmentType: options.attachment?.type ?? null,
      attachmentMime: options.attachment?.mime ?? null,
      readAt: null,
      newsReplyId: null,
    }));
    const saved = await this.messages.findOneOrFail({ where: { id } });
    const dto = this.toDto(saved, user.name);
    this.gateway.emitToUsers([cleaner.id, ...(await this.officeIds())], 'officeChat:new', dto);

    setTimeout(() => {
      this.notify(saved, cleaner, user, fromOffice).catch((error) =>
        this.logger.error(`No se pudo avisar el mensaje ${saved.id}: ${error.message}`));
    }, NOTIFY_DELAY_MS).unref?.();
    return dto;
  }

  /** Marca leído lo que escribió el otro lado. */
  async markRead(param: string, user: ChatUser) {
    const { cleaner, fromOffice } = await this.resolve(param, user);
    const result = await this.messages.update(
      { cleanerId: cleaner.id, senderId: fromOffice ? cleaner.id : Not(cleaner.id), readAt: IsNull() },
      { readAt: new Date() },
    );
    if (result.affected) {
      if (fromOffice) await this.linkRead('r.read_by_office_at', 'm.read_at', cleaner.id);
      this.gateway.emitToUsers([cleaner.id, ...(await this.officeIds())], 'officeChat:read', { cleanerId: String(cleaner.id), byOffice: fromOffice });
    }
    return { ok: true };
  }

  /** La web marcó leídas unas respuestas de noticias: también quedan leídas en el chat. */
  async readFromNews() {
    await this.linkRead('m.read_at', 'r.read_by_office_at');
  }

  private linkRead(target: 'r.read_by_office_at' | 'm.read_at', source: 'm.read_at' | 'r.read_by_office_at', cleanerId?: string) {
    return this.messages.query(
      `UPDATE office_chat_messages m JOIN news_replies r ON r.id = m.news_reply_id
       SET ${target} = ${source}
       WHERE r.sender_id = r.user_id AND ${target} IS NULL AND ${source} IS NOT NULL${cleanerId ? ' AND m.cleaner_id = ?' : ''}`,
      cleanerId ? [cleanerId] : [],
    );
  }

  private async officeIds(): Promise<string[]> {
    const admins = await this.users.find({ where: { roleId: In([ROLE_SUPER_ADMIN, ROLE_ADMIN_PAPEL]), isActive: true }, select: ['id'] });
    return admins.map((a) => String(a.id));
  }

  // -------------------------------------------------------------- avisos

  async notify(message: OfficeChatMessagesEntity, cleaner: UsersEntity, sender: ChatUser, fromOffice: boolean) {
    const fresh = await this.messages.findOne({ where: { id: message.id }, select: ['id', 'readAt'] });
    if (!fresh || fresh.readAt) return;

    // ¿Ya se le avisó por SMS de otro mensaje de este lado que sigue sin leer?
    const pending = await this.messages.count({
      where: {
        id: LessThan(message.id),
        cleanerId: cleaner.id,
        senderId: fromOffice ? Not(cleaner.id) : cleaner.id,
        readAt: IsNull(),
        createdAt: MoreThan(new Date(Date.now() - SMS_QUIET_MS)),
      },
    });

    const recipients = fromOffice
      ? [cleaner]
      : await this.users.find({ where: { roleId: ROLE_SUPER_ADMIN, isActive: true }, select: ['id', 'name', 'token', 'phoneNumber'] });
    const preview = message.message ? short(message.message, 140) : (message.attachmentType === 'video' ? '🎥 Video' : '📷 Foto');
    const smsBody = fromOffice
      ? (String(cleaner.roleId) === ROLE_CLEANER
        ? 'QPS: tienes un mensaje pendiente de la oficina. Ábrelo y responde en la app, en "Mensajes".'
        : 'QPS: you have a pending message from the office. Open the app and reply in "Messages".')
      : `QPS: ${sender.name}${ROLE_NAMES[String(cleaner.roleId)] ? ` (${ROLE_NAMES[String(cleaner.roleId)]})` : ''} te escribió: ${preview}\nRespóndele en la app, en "Contactos".`;

    await this.push.sendNotification({
      title: !fromOffice ? sender.name : String(cleaner.roleId) === ROLE_CLEANER ? 'Oficina QPS' : 'QPS Office',
      body: preview,
      data: { context: 'office-chat', cleanerId: String(cleaner.id), cleanerName: cleaner.name },
      skipSms: pending > 0,
      tokensNotification: {
        tokens: [...new Set(recipients.map((r) => r.token).filter((t) => t && Expo.isExpoPushToken(t)))],
        users: recipients.filter((r) => r.phoneNumber?.trim()).map((r) => Object.assign(r, { smsBody })),
      },
    });
  }

  // ------------------------------------------------- respuestas a noticias

  /**
   * Copia al chat las respuestas a Last News que falten. Lo ya
   * leído por la oficina se copia leído. Al arrancar (`historic`) lo que escribió
   * la oficina se da por leído: la cleaner ya lo recibió por SMS.
   */
  async syncNewsReplies(historic = false) {
    await this.messages.query(
      `INSERT IGNORE INTO office_chat_messages (cleaner_id, sender_id, message, topic, read_at, news_reply_id, created_at)
       SELECT r.user_id, r.sender_id, r.message, LEFT(n.title, 160),
              CASE WHEN r.sender_id = r.user_id THEN r.read_by_office_at WHEN ? THEN r.created_at ELSE NULL END,
              r.id, r.created_at
       FROM news_replies r
       JOIN users u ON u.id = r.user_id AND u.role_id IN (?)
       LEFT JOIN news n ON n.id = r.news_id
       LEFT JOIN office_chat_messages m ON m.news_reply_id = r.id
       WHERE m.id IS NULL
       ORDER BY r.id`,
      [historic ? 1 : 0, OFFICE_CHAT_ROLE_IDS],
    );
  }
}
