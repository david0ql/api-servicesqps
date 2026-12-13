import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';


import { CreateCommunityDto } from './dto/create-community.dto';
import { UpdateCommunityDto } from './dto/update-community.dto';

import { CommunitiesService } from './communities.service';
import { CommunitiesPageOptionsDto } from './dto/communities-page-options.dto';
import { CommunitiesEntity } from '../../entities/communities.entity';
import { UsersEntity } from '../../entities/users.entity';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { SearchDto } from '../../dto/search.dto';
import { PageDto } from '../../dto/page.dto';
import { ApiPaginatedResponse } from '../../decorators/api-paginated-response.decorator';
import { SkipApproval } from '../../decorators/skip-approval.decorator';


@ApiBearerAuth()
@ApiTags('communities')
@Controller('communities')
export class CommunitiesController {
  constructor(private readonly communitiesService: CommunitiesService) { }

  @Post()
  @UseGuards(AuthGuard('jwt'))
  create(@Body() createCommunityDto: CreateCommunityDto, @GetUser() user: UsersEntity) {
    return this.communitiesService.create(createCommunityDto, user);
  }

  // Lectura: no modifica datos.
  @Post('/search')
  @SkipApproval()
  @ApiPaginatedResponse(CommunitiesEntity)
  @UseGuards(AuthGuard('jwt'))
  searchByWord(@Query() pageOptionsDto: CommunitiesPageOptionsDto, @Body() searchDto: SearchDto, @GetUser() user: UsersEntity): Promise<PageDto<CommunitiesEntity>> {
    return this.communitiesService.searchByWord(searchDto, pageOptionsDto).then((page) => this.communitiesService.withVendors(page, user));
  }

  @Get()
  @ApiPaginatedResponse(CommunitiesEntity)
  @UseGuards(AuthGuard('jwt'))
  findAll(@Query() pageOptionsDto: CommunitiesPageOptionsDto, @GetUser() user: UsersEntity): Promise<PageDto<CommunitiesEntity>> {
    return this.communitiesService.findAll(pageOptionsDto).then((page) => this.communitiesService.withVendors(page, user));
  }

  @Get(':id')
  @UseGuards(AuthGuard('jwt'))
  async findOne(@Param('id') id: string, @GetUser() user: UsersEntity) {
    const community = await this.communitiesService.findOne(id);
    await this.communitiesService.withVendors({ data: [community] }, user);
    return community;
  }

  @Get('/by-manager/:id')
  @UseGuards(AuthGuard('jwt'))
  findAllByManager(@Param('id') id: string) {
    return this.communitiesService.findAllByManager(id);
  }

  @Patch(':id')
  @UseGuards(AuthGuard('jwt'))
  update(@Param('id') id: string, @Body() updateCommunityDto: UpdateCommunityDto, @GetUser() user: UsersEntity) {
    return this.communitiesService.update(id, updateCommunityDto, user);
  }

  @Delete(':id')
  @UseGuards(AuthGuard('jwt'))
  remove(@Param('id') id: string) {
    return this.communitiesService.remove(id);
  }
}
