import { TypeOrmModule } from '@nestjs/typeorm';
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { CommunitiesModule } from './api/communities/communities.module';
import { MapsModule } from './api/maps/maps.module';
import { CompaniesModule } from './api/companies/companies.module';
import { ServicesModule } from './api/services/services.module';
import { CalendarModule } from './api/calendar/calendar.module';
import { StatusesModule } from './api/statuses/statuses.module';
import { ExtrasModule } from './api/extras/extras.module';
import { TypesModule } from './api/types/types.module';
import { UsersModule } from './api/users/users.module';
import { CostsModule } from './api/costs/costs.module';
import { RecurringCostsModule } from './api/recurring-costs/recurring-costs.module';
import { RecurringServicesModule } from './api/recurring-services/recurring-services.module';
import { AuthModule } from './api/auth/auth.module';
import { ReportsModule } from './api/reports/reports.module';
import { PrinterModule } from './printer/printer.module';
import { PermissionsModule } from './api/permissions/permissions.module';
import { ReviewsModule } from './api/reviews/reviews.module';
import { OfficeChatModule } from './api/office-chat/office-chat.module';
import { ServiceChatModule } from './api/service-chat/service-chat.module';
import { CommunityBlackoutsModule } from './api/community-blackouts/community-blackouts.module';
import { NewsModule } from './api/news/news.module';
import { ApprovalsModule } from './api/approvals/approvals.module';
import { OnboardingModule } from './api/onboarding/onboarding.module';
import { LegalModule } from './api/legal/legal.module';

import envVars from './config/env';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    TypeOrmModule.forRoot({
      type: "mysql",
      host: envVars.DB_HOST,
      port: envVars.DB_PORT,
      username: envVars.DB_USERNAME,
      password: envVars.DB_PASSWORD,
      database: envVars.DB_DATABASE,
      entities: [__dirname + '/entities/*.entity{.ts,.js}'],
      subscribers: [__dirname + '/entities/*.subscriber{.ts,.js}'],
      synchronize: true,
      autoLoadEntities: true,
      timezone: 'Z',
      extra: {
        dateStrings: ['DATE'],
      },
    }),

    AuthModule,
    ServicesModule,
    UsersModule,
    CompaniesModule,
    CommunitiesModule,
    MapsModule,
    CostsModule,
    RecurringCostsModule,
    RecurringServicesModule,
    ExtrasModule,
    StatusesModule,
    TypesModule,
    CalendarModule,
    ReportsModule,
    PrinterModule,
    PermissionsModule,
    ReviewsModule,
    ServiceChatModule,
    OfficeChatModule,
    CommunityBlackoutsModule,
    NewsModule,
    ApprovalsModule,
    OnboardingModule,
    LegalModule,
  ],
  controllers: [],
  providers: [],
})

export class AppModule { }
