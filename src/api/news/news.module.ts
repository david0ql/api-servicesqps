import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { OfficeChatModule } from '../office-chat/office-chat.module';
import { AuthModule } from '../auth/auth.module';
import { NewsController } from './news.controller';
import { NewsService } from './news.service';
import { NewsRepliesService } from './news-replies.service';
import { NewsReplyController } from './news-reply.controller';
import { NewsRepliesEntity } from '../../entities/news_replies.entity';
import { NewsEntity } from '../../entities/news.entity';
import { NewsReadsEntity } from '../../entities/news_reads.entity';
import { UsersEntity } from '../../entities/users.entity';
import { NotificationsModule } from '../../push-notification/push-notification.module';

@Module({
  imports: [
    AuthModule,
    OfficeChatModule,
    NotificationsModule,
    TypeOrmModule.forFeature([NewsEntity, NewsReadsEntity, NewsRepliesEntity, UsersEntity]),
  ],
  controllers: [NewsController, NewsReplyController],
  providers: [NewsService, NewsRepliesService],
})
export class NewsModule { }
