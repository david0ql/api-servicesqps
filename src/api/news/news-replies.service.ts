import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThan, Repository } from 'typeorm';
import { Expo } from 'expo-server-sdk';

import { NewsEntity } from '../../entities/news.entity';
import { NewsRepliesEntity } from '../../entities/news_replies.entity';
import { UsersEntity } from '../../entities/users.entity';
import { ROLE_CLEANER } from '../../constants/roles';
import { PushNotificationsService } from '../../push-notification/push-notification.service';
import { OfficeChatService } from '../office-chat/office-chat.service';
import { isNewsVisibleFor, speaksSpanish } from './news.service';
import { newsRepliesAdminUrl, newsReplyUrl, parseNewsReplyToken } from './news-reply-link.util';

const MAX_LENGTH = 1000;
const MAX_PER_HOUR = 20;

/** Respuestas a Last News: el usuario escribe desde su link y la oficina desde la web. */
@Injectable()
export class NewsRepliesService {
  private readonly logger = new Logger(NewsRepliesService.name);

  constructor(
    @InjectRepository(NewsEntity)
    private readonly news: Repository<NewsEntity>,
    @InjectRepository(NewsRepliesEntity)
    private readonly replies: Repository<NewsRepliesEntity>,
    @InjectRepository(UsersEntity)
    private readonly users: Repository<UsersEntity>,
    private readonly push: PushNotificationsService,
    private readonly officeChat: OfficeChatService,
  ) { }

  // ------------------------------------------------------- link personal

  private async resolve(token: string) {
    const ids = parseNewsReplyToken(token);
    const [news, user] = ids
      ? await Promise.all([
        this.news.findOne({ where: { id: ids.newsId } }),
        this.users.findOne({ where: { id: ids.userId }, select: ['id', 'name', 'roleId', 'isActive'] }),
      ])
      : [null, null];
    if (!news?.isPublished || !user?.isActive || !isNewsVisibleFor(news.audienceRoles, news.audienceUsers, user)) {
      throw new NotFoundException('This link is not available.');
    }
    return { news, user };
  }

  private async thread(newsId: string, userId: string) {
    const rows = await this.replies.find({ where: { newsId, userId }, order: { id: 'ASC' } });
    return rows.map((r) => ({ id: r.id, message: r.message, createdAt: r.createdAt, fromOffice: String(r.senderId) !== String(userId) }));
  }

  async view(token: string) {
    const { news, user } = await this.resolve(token);
    return {
      title: news.title,
      body: news.body,
      imageUrl: news.imageUrl,
      publishedAt: news.publishedAt,
      userName: user.name,
      language: speaksSpanish(user.roleId) ? 'es' : 'en',
      messages: await this.thread(news.id, user.id),
    };
  }

  async replyFromLink(token: string, message: unknown) {
    const { news, user } = await this.resolve(token);
    const text = this.clean(message);
    const recent = await this.replies.count({
      where: { newsId: news.id, userId: user.id, senderId: user.id, createdAt: MoreThan(new Date(Date.now() - 60 * 60 * 1000)) },
    });
    if (recent >= MAX_PER_HOUR) throw new HttpException('Too many messages. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    await this.replies.save(this.replies.create({ newsId: news.id, userId: user.id, senderId: user.id, message: text, readByOfficeAt: null }));
    await this.copyToChat(user);
    void this.notifyOffice(news, user, text);
    return this.thread(news.id, user.id);
  }

  // ------------------------------------------------------------ oficina

  /** Total y sin leer por noticia, para la tabla de la web. */
  async counts(newsIds: string[]): Promise<Map<string, { total: number; unread: number }>> {
    const map = new Map<string, { total: number; unread: number }>();
    if (!newsIds.length) return map;
    const rows = await this.replies.createQueryBuilder('r')
      .select('r.newsId', 'newsId')
      .addSelect('SUM(CASE WHEN r.senderId = r.userId THEN 1 ELSE 0 END)', 'total')
      .addSelect('SUM(CASE WHEN r.senderId = r.userId AND r.readByOfficeAt IS NULL THEN 1 ELSE 0 END)', 'unread')
      .where('r.newsId IN (:...newsIds)', { newsIds })
      .groupBy('r.newsId')
      .getRawMany<{ newsId: string; total: string; unread: string }>();
    for (const r of rows) map.set(String(r.newsId), { total: Number(r.total), unread: Number(r.unread) });
    return map;
  }

  /** Conversaciones de una noticia, la más reciente primero. Al abrirlas quedan leídas. */
  async threads(newsId: string) {
    const rows = await this.replies.find({ where: { newsId }, order: { id: 'ASC' } });
    const ids = Array.from(new Set(rows.flatMap((r) => [String(r.userId), String(r.senderId)])));
    const people = ids.length ? await this.users.find({ where: { id: In(ids) }, select: ['id', 'name', 'roleId'] }) : [];
    const person = new Map(people.map((u) => [String(u.id), u]));
    const threads = new Map<string, any>();
    for (const r of rows) {
      const key = String(r.userId);
      const thread = threads.get(key) ?? { userId: key, userName: person.get(key)?.name ?? `#${key}`, roleId: person.get(key)?.roleId ?? null, unread: 0, lastId: 0, messages: [] };
      const fromOffice = String(r.senderId) !== key;
      if (!fromOffice && !r.readByOfficeAt) thread.unread++;
      thread.lastId = Number(r.id);
      thread.messages.push({ id: r.id, message: r.message, createdAt: r.createdAt, fromOffice, senderName: person.get(String(r.senderId))?.name ?? '' });
      threads.set(key, thread);
    }
    const unreadIds = rows.filter((r) => !r.readByOfficeAt && String(r.senderId) === String(r.userId)).map((r) => r.id);
    if (unreadIds.length) {
      await this.replies.update({ id: In(unreadIds) }, { readByOfficeAt: new Date() });
      await this.officeChat.readFromNews().catch(() => undefined);
    }
    return [...threads.values()].sort((a, b) => b.lastId - a.lastId);
  }

  async replyFromOffice(newsId: string, userId: string, message: unknown, actor: Pick<UsersEntity, 'id'>) {
    const [news, user, started] = await Promise.all([
      this.news.findOne({ where: { id: newsId } }),
      this.users.findOne({ where: { id: userId }, select: ['id', 'name', 'roleId', 'token', 'phoneNumber', 'isActive'] }),
      this.replies.count({ where: { newsId, userId } }),
    ]);
    if (!news || !user || !started) throw new NotFoundException('Conversation not found');
    const text = this.clean(message);
    await this.replies.save(this.replies.create({ newsId, userId, senderId: actor.id, message: text, readByOfficeAt: new Date() }));
    await this.copyToChat(user);
    if (user.isActive) void this.notifyUser(news, user, text);
    return this.threads(newsId);
  }

  // ------------------------------------------------------------- avisos

  private clean(message: unknown): string {
    const text = String(message ?? '').trim();
    if (!text) throw new BadRequestException('Message cannot be empty.');
    if (text.length > MAX_LENGTH) throw new BadRequestException(`Message cannot exceed ${MAX_LENGTH} characters.`);
    return text;
  }

  private async send(users: UsersEntity[], title: string, body: string, data: Record<string, any>) {
    try {
      const tokens = Array.from(new Set(users.map((u) => u.token).filter((t) => t && Expo.isExpoPushToken(t))));
      await this.push.sendNotification({
        title,
        body,
        data,
        tokensNotification: { tokens, users: users.filter((u) => u.phoneNumber?.trim()) as any },
      });
    } catch (error) {
      this.logger.error(`No se pudo avisar la respuesta de una noticia: ${(error as any)?.message}`);
    }
  }

  /** Las cleaners tienen chat con la oficina en la app: la conversación sigue allí. */
  private async copyToChat(user: Pick<UsersEntity, 'roleId'>) {
    if (String(user.roleId) !== ROLE_CLEANER) return;
    await this.officeChat.syncNewsReplies().catch((error) =>
      this.logger.error(`No se copió la respuesta al chat: ${error.message}`));
  }

  private chatData(user: Pick<UsersEntity, 'id' | 'name' | 'roleId'>) {
    return String(user.roleId) === ROLE_CLEANER
      ? { context: 'office-chat', cleanerId: String(user.id), cleanerName: user.name }
      : { context: 'news-reply' };
  }

  private async notifyOffice(news: NewsEntity, user: UsersEntity, text: string) {
    const admins = await this.users.find({ where: { roleId: '1', isActive: true }, select: ['id', 'name', 'token', 'phoneNumber'] }).catch(() => []);
    const cleaner = String(user.roleId) === ROLE_CLEANER;
    const url = cleaner ? null : newsRepliesAdminUrl(news.id);
    const how = cleaner ? '\nRespóndele en la app, en "Contactos".' : url ? `\nResponder: ${url}` : '';
    await this.send(admins, 'Last News', `QPS: ${user.name} respondió a "${short(news.title, 60)}": ${short(text, 300)}${how}`, this.chatData(user));
  }

  private async notifyUser(news: NewsEntity, user: UsersEntity, text: string) {
    const es = speaksSpanish(user.roleId);
    const cleaner = String(user.roleId) === ROLE_CLEANER;
    const url = cleaner ? null : newsReplyUrl(news.id, user.id);
    const how = cleaner ? '\nResponde en la app, en "Mensajes".' : url ? `\n${es ? 'Responde aquí' : 'Reply here'}: ${url}` : '';
    const head = es ? `QPS: la oficina te respondió sobre "${short(news.title, 60)}"` : `QPS: the office replied about "${short(news.title, 60)}"`;
    await this.send([user], 'QPS', `${head}: ${short(text, 300)}${how}`, this.chatData(user));
  }
}

const short = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};
