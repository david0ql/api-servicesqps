import { TypeOrmModule } from '@nestjs/typeorm';
import { Module } from '@nestjs/common';

import { CommunitiesController } from './communities.controller';
import { CommunitiesService } from './communities.service';
import { CommunitiesEntity } from '../../entities/communities.entity';
import { CommunityVendorsEntity } from '../../entities/community_vendors.entity';
import { UsersEntity } from '../../entities/users.entity';


@Module({
  controllers: [CommunitiesController],
  providers: [CommunitiesService],
  imports: [TypeOrmModule.forFeature([CommunitiesEntity, CommunityVendorsEntity, UsersEntity])],
})

export class CommunitiesModule { }
