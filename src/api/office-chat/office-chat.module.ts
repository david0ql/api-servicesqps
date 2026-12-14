import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { OfficeChatMessagesEntity } from '../../entities/office_chat_messages.entity';
import { UsersEntity } from '../../entities/users.entity';
import { NotificationsModule } from '../../push-notification/push-notification.module';
import { AuthModule } from '../auth/auth.module';
import { ServiceChatModule } from '../service-chat/service-chat.module';
import { OfficeChatController } from './office-chat.controller';
import { OfficeChatService } from './office-chat.service';

@Module({
  imports: [AuthModule, NotificationsModule, ServiceChatModule, TypeOrmModule.forFeature([OfficeChatMessagesEntity, UsersEntity])],
  controllers: [OfficeChatController],
  providers: [OfficeChatService],
  exports: [OfficeChatService],
})
export class OfficeChatModule { }
