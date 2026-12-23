import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards, Query, Request, HttpException, HttpStatus, ForbiddenException, Logger } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import moment from 'moment-timezone';

import { UpdateServiceDto } from './dto/update-service.dto';
import { TrackServiceLocationDto } from './dto/track-service-location.dto';

import { ServicesDashboard, ServicesService } from './services.service';
import { CreateServiceDto } from './dto/create-service.dto';
import { ServicesByManagerDto } from './dto/services-by-manager.dto';
import { PageOptionsDto } from '../../dto/page-options.dto';
import { SearchDto } from '../../dto/search.dto';
import { ServicesEntity } from '../../entities/services.entity';
import { ApiPaginatedResponse } from '../../decorators/api-paginated-response.decorator';
import { PageDto } from '../../dto/page.dto';
import { SkipApproval } from '../../decorators/skip-approval.decorator';
import { ApprovalsService } from '../approvals/approvals.service';
import { ServiceBlockedByBlackoutException } from '../community-blackouts/community-blackouts.service';
import { isAdminPapel, ROLE_SUPER_ADMIN } from '../../constants/roles';
import { serviceDeleteDecision } from './service-delete-policy.util';
import { ServiceDuplicateException } from './service-duplicate.util';

@ApiBearerAuth()
@ApiTags('services')
@Controller('services')
export class ServicesController {
  private readonly logger = new Logger(ServicesController.name);

  constructor(
    private readonly servicesService: ServicesService,
    private readonly approvalsService: ApprovalsService,
  ) { }

  // Lectura: no modifica datos.
  @Post('/search')
  @SkipApproval()
  @ApiPaginatedResponse(ServicesEntity)
  @UseGuards(AuthGuard('jwt'))
  searchByWord(@Query() pageOptionsDto: PageOptionsDto, @Body() searchDto: SearchDto): Promise<PageDto<ServicesEntity>> {
    return this.servicesService.searchByWord(searchDto, pageOptionsDto);
  }

  // Lectura: no modifica datos.
  @Post('/search/by-communities')
  @SkipApproval()
  @ApiPaginatedResponse(ServicesEntity)
  @UseGuards(AuthGuard('jwt'))
  searchByWordByCommunities(
    @Query() pageOptionsDto: PageOptionsDto,
    @Body() searchDto: SearchDto,
    @Request() req: any,
  ): Promise<PageDto<ServicesEntity>> {
    return this.servicesService.searchByWordByCommunities(searchDto, req.user.user.id, pageOptionsDto);
  }

  @Get('')
  @ApiPaginatedResponse(ServicesEntity)
  @UseGuards(AuthGuard('jwt'))
  findAll(@Query() pageOptionsDto: PageOptionsDto): Promise<PageDto<ServicesDashboard>> {
    return this.servicesService.findAll(pageOptionsDto);
  }

  @Get('/active-assignees')
  @UseGuards(AuthGuard('jwt'))
  getActiveAssignees(@Query('months') months?: string) {
    const parsedMonths = months ? Number.parseInt(months, 10) : undefined;
    return this.servicesService.getActiveAssignees(parsedMonths ?? 3);
  }

  @Get('/by-status/:statusID')
  @ApiPaginatedResponse(ServicesEntity)
  @UseGuards(AuthGuard('jwt'))
  findAllByStatusID(
    @Param('statusID') statusID: string,
    @Query() pageOptionsDto: PageOptionsDto
  ): Promise<PageDto<ServicesEntity>> {
    return this.servicesService.findAllByStatusID(statusID, pageOptionsDto);
  }

  @Get('/by-user/:userID/:statusID')
  @ApiPaginatedResponse(ServicesEntity)
  @UseGuards(AuthGuard('jwt'))
  findAllByUserIDStatusID(
    @Param('userID') userID: string,
    @Param('statusID') statusID: string,
    @Query() pageOptionsDto: PageOptionsDto
  ): Promise<PageDto<ServicesEntity>> {
    return this.servicesService.findAllByUserIDStatusID(userID, statusID, pageOptionsDto);
  }

  @Get('/kds/week')
  @UseGuards(AuthGuard('jwt'))
  @ApiQuery({ name: 'weekOf', required: true, example: '2026-04-07' })
  getKdsWeek(@Query('weekOf') weekOf: string, @Request() req: any) {
    return this.servicesService.getKdsWeek(weekOf, req.user.user);
  }

  @Patch(':id/qa-flag')
  @UseGuards(AuthGuard('jwt'))
  updateQaFlag(
    @Param('id') id: string,
    @Body() body: { qaFlagged: boolean },
    @Request() req: any,
  ) {
    return this.servicesService.updateQaFlag(id, body.qaFlagged, req.user.user);
  }

  @Patch(':id/kds')
  @UseGuards(AuthGuard('jwt'))
  updateKdsAssignment(
    @Param('id') id: string,
    @Body() body: { kdsDay: string | null; kdsOrder: number | null; kdsWeekOf: string | null },
    @Request() req: any,
  ) {
    return this.servicesService.updateKdsAssignment(id, body, req.user.user);
  }

  @Get(':id')
  @UseGuards(AuthGuard('jwt'))
  findOne(@Param('id') id: string) {
    return this.servicesService.findOne(id);
  }

  // Lectura: no modifica datos.
  @Post('/by-cleaner/:userId')
  @SkipApproval()
  @UseGuards(AuthGuard('jwt'))
  findByCleaner(
    @Param('userId') userId: string,
    @Query() pageOptionsDto: PageOptionsDto,
  ) {
    return this.servicesService.findByCleaner(userId, pageOptionsDto);
  }

  // Lectura: no modifica datos.
  @Post('/by-cleaner-and-date/:userId/:date')
  @SkipApproval()
  @UseGuards(AuthGuard('jwt'))
  findByCleanerAndDate(
    @Param('userId') userId: string,
    @Param('date') date: string,
  ) {
    return this.servicesService.findByCleanerAndDate(userId, date);
  }

  @Get('/community/:communityId/range')
  @UseGuards(AuthGuard('jwt'))
  @ApiQuery({ name: 'startDate', required: true, example: '2026-05-01' })
  @ApiQuery({ name: 'endDate', required: true, example: '2026-05-31' })
  findByCommunityDateRange(
    @Param('communityId') communityId: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
  ) {
    return this.servicesService.findByCommunityDateRange(communityId, startDate, endDate);
  }

  @Get('/tracking/daily')
  @UseGuards(AuthGuard('jwt'))
  @ApiQuery({ name: 'date', required: false, example: '2026-03-08' })
  getDailyTracking(@Query('date') date?: string, @Request() req?: any) {
    const targetDate = date ?? moment().format('YYYY-MM-DD');
    return this.servicesService.getDailyTracking(targetDate, req.user.user);
  }

  @Post(':id/start')
  @UseGuards(AuthGuard('jwt'))
  trackServiceStart(
    @Param('id') id: string,
    @Body() trackServiceLocationDto: TrackServiceLocationDto,
    @Request() req: any,
  ) {
    return this.servicesService.trackServiceStart(id, trackServiceLocationDto, req.user.user);
  }

  @Post(':id/finish')
  @UseGuards(AuthGuard('jwt'))
  trackServiceFinish(
    @Param('id') id: string,
    @Body() trackServiceLocationDto: TrackServiceLocationDto,
    @Request() req: any,
  ) {
    return this.servicesService.trackServiceFinish(id, trackServiceLocationDto, req.user.user);
  }

  // Lectura: no modifica datos.
  @Post('/by-communities')
  @SkipApproval()
  @ApiPaginatedResponse(ServicesEntity)
  @UseGuards(AuthGuard('jwt'))
  findByCommunities(
    @Query() pageOptionsDto: PageOptionsDto,
    @Body() servicesByManagerDto: ServicesByManagerDto,
  ): Promise<PageDto<ServicesEntity>> {
    return this.servicesService.findByCommunities(servicesByManagerDto, pageOptionsDto);
  }

  // Lectura: no modifica datos.
  @Post('/by-status/:statusID')
  @SkipApproval()
  @ApiPaginatedResponse(ServicesEntity)
  @UseGuards(AuthGuard('jwt'))
  findByStatus(
    @Param('statusID') statusID: string,
    @Query() pageOptionsDto: PageOptionsDto,
    @Body() servicesByManagerDto: ServicesByManagerDto,
  ): Promise<PageDto<ServicesEntity>> {
    return this.servicesService.findByStatus(servicesByManagerDto, statusID, pageOptionsDto);
  }

  @Post()
  @UseGuards(AuthGuard('jwt'))
  async create(@Body() createServiceDto: CreateServiceDto, @Request() req: any) {
    const user = req.user.user;
    try {
      return await this.servicesService.create(createServiceDto, user, null, { approvedReplay: req.approvedReplay === true });
    } catch (error) {
      // Día feriado / fuera de servicio, o el mismo servicio ya existe: en vez
      // de solo rechazar, la creación queda como solicitud que un super admin
      // aprueba por SMS o en la web.
      const duplicate = error instanceof ServiceDuplicateException;
      if (!(error instanceof ServiceBlockedByBlackoutException || duplicate) || req.approvedReplay || isAdminPapel(user?.roleId)) {
        throw error;
      }
      const change = await this.approvalsService.queueRequest({
        method: req.method,
        url: req.originalUrl ?? req.url,
        body: req.body,
        user,
        reason: duplicate ? `DUPLICADO (ya existe #${(error as ServiceDuplicateException).existing.id})` : undefined,
      });
      throw new HttpException(
        {
          pendingApproval: true,
          id: change.id,
          code: change.code,
          summary: change.summary,
          message: `${error.message} Se envió al administrador para aprobación (código ${change.code}). Te avisaremos por SMS.`,
        },
        HttpStatus.ACCEPTED,
      );
    }
  }

  @Patch(':id')
  @UseGuards(AuthGuard('jwt'))
  update(@Param('id') id: string, @Body() updateServiceDto: UpdateServiceDto, @Request() req: any) {
    return this.servicesService.update(id, updateServiceDto, req.user.user, { approvedReplay: req.approvedReplay === true });
  }

  @Delete(':id')
  @UseGuards(AuthGuard('jwt'))
  async remove(@Param('id') id: string, @Request() req: any) {
    const user = req.user.user;
    const decision = serviceDeleteDecision(user?.roleId, req.approvedReplay === true);

    if (decision === 'forbidden') {
      throw new ForbiddenException('You are not allowed to delete services.');
    }

    if (decision === 'approval') {
      // Manager / supervisor: el borrado queda pendiente hasta que un super
      // admin lo apruebe (SMS con enlace o "Solicitudes de aprobación").
      const change = await this.approvalsService.queueRequest({
        method: req.method,
        url: req.originalUrl ?? req.url,
        body: null,
        user,
      });
      throw new HttpException(
        {
          pendingApproval: true,
          id: change.id,
          code: change.code,
          summary: change.summary,
          message: `Para eliminar un servicio se necesita la aprobación del administrador. Se envió la solicitud (código ${change.code}); te avisaremos por SMS.`,
        },
        HttpStatus.ACCEPTED,
      );
    }

    const result = await this.servicesService.remove(id);
    // Rastro de quién borra (los borrados son físicos: sin esto no queda registro).
    this.logger.log(
      `Servicio ${id} eliminado por usuario ${user?.id} (${user?.name ?? '?'}, rol ${user?.roleId})` +
        (req.approvedReplay ? ' con aprobación' : ''),
    );
    return result;
  }

  @Delete('/community/:communityId/range')
  @UseGuards(AuthGuard('jwt'))
  @ApiQuery({ name: 'startDate', required: true, example: '2026-05-01' })
  @ApiQuery({ name: 'endDate', required: true, example: '2026-05-31' })
  removeByCommunityDateRange(
    @Param('communityId') communityId: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Request() req: any,
  ) {
    // Borrado masivo: solo super admin (Admin Papel pasa por el interceptor).
    const roleId = String(req.user?.user?.roleId ?? '');
    if (!req.approvedReplay && roleId !== ROLE_SUPER_ADMIN && !isAdminPapel(roleId)) {
      throw new ForbiddenException('Only administrators can delete services in bulk.');
    }
    this.logger.log(
      `Servicios de la comunidad ${communityId} (${startDate}..${endDate}) eliminados por usuario ${req.user?.user?.id}`,
    );
    return this.servicesService.removeByCommunityDateRange(communityId, startDate, endDate);
  }
}
