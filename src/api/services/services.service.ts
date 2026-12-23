import { sanitizeStaffCreate, sanitizeStaffUpdate } from './staff-edit-guard.util';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { shouldClearUserComment } from './user-comment.util';
import { assertNearCommunity } from './start-distance.util';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Not, IsNull, In, Brackets } from 'typeorm';
import moment from 'moment-timezone';

import { ServicesByManagerDto } from './dto/services-by-manager.dto';
import { CreateServiceDto } from './dto/create-service.dto';
import { UpdateServiceDto } from './dto/update-service.dto';

import { ServicesEntity } from '../../entities/services.entity';
import { ExtrasByServiceEntity } from '../../entities/extras_by_service.entity';
import { SearchDto } from '../../dto/search.dto';
import { PageOptionsDto } from '../../dto/page-options.dto';
import { PageDto } from '../../dto/page.dto';
import { PageMetaDto } from '../../dto/page-meta.dto';
import { PushNotificationsService } from '../../push-notification/push-notification.service';
import { UsersEntity } from '../../entities/users.entity';
import { CommunitiesEntity } from '../../entities/communities.entity';
import { ServiceStatusId } from '../../constants/service-status.enum';
import { TrackServiceLocationDto } from './dto/track-service-location.dto';
import { ReviewsByServiceEntity } from '../../entities/reviews_by_service.entity';
import { EventoServicio, ServiceNotifierService } from './service-notifier.service';
import { aplicaBloqueoDeHora, edicionInvolucraHora, HORA_BLOQUEADA, rolSujetoABloqueoDeHora } from './schedule-lock.util';
import { CommunityBlackoutsService } from '../community-blackouts/community-blackouts.service';
import { isAdminLike } from '../../constants/roles';
import { canSkipBlackouts } from './blackout-bypass.util';
import { CleanerZonesService } from '../users/cleaner-zones.service';
import { TypesEntity } from '../../entities/types.entity';
import { snapshotForDate } from '../types/type-rate-history.util';
import { normalizeUnit, ServiceDuplicateException } from './service-duplicate.util';

export interface ServicesDashboard extends ServicesEntity {
  totalCleaner: number;
  totalParner: any;
  total: any;
}

export interface ServicesDailyTrackingResponse {
  date: string;
  summary: {
    totalAssigned: number;
    started: number;
    notStarted: number;
    finished: number;
  };
  services: ServicesEntity[];
}

@Injectable()
export class ServicesService {
  private readonly logger = new Logger(ServicesService.name);

  constructor(
    @InjectRepository(ServicesEntity)
    private readonly servicesRepository: Repository<ServicesEntity>,
    @InjectRepository(ExtrasByServiceEntity)
    private readonly extrasByServiceRepository: Repository<ExtrasByServiceEntity>,
    @InjectRepository(UsersEntity)
    private readonly usersRepository: Repository<UsersEntity>,
    @InjectRepository(CommunitiesEntity)
    private readonly communitiesRepository: Repository<CommunitiesEntity>,
    private readonly pushNotificationsService: PushNotificationsService,
    private readonly notifier: ServiceNotifierService,
    private readonly blackouts: CommunityBlackoutsService,
    // Zona de trabajo de las cleaners. Opcional para no romper los tests que
    // construyen el servicio a mano; en Nest siempre se inyecta.
    private readonly cleanerZones?: CleanerZonesService,
  ) { }

  private addActiveRecurringFilter(queryBuilder: any) {
    return queryBuilder
      .leftJoin('recurring_services', 'recurring', 'recurring.id = services.recurring_service_id')
      .andWhere('(services.recurringServiceId IS NULL OR recurring.is_active = 1)');
  }

  async searchByWord(searchDto: SearchDto, pageOptionsDto: PageOptionsDto): Promise<PageDto<ServicesEntity>> {
    const searchedItemsByWord = this.servicesRepository.createQueryBuilder('services')
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .leftJoinAndSelect('services.extrasByServices', 'extrasByServices')
      .leftJoinAndSelect('extrasByServices.extra', 'extra');
    this.addActiveRecurringFilter(searchedItemsByWord);
    searchedItemsByWord
      .orderBy('services.createdAt', 'DESC')
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take)
      .andWhere(new Brackets((qb) => {
        qb.where('services.date LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('services.schedule LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('services.comment LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('services.userComment LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('services.unitySize LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('services.unitNumber LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` });
      }))

    const [items, totalCount] = await searchedItemsByWord.getManyAndCount()

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    return new PageDto(items, pageMetaDto);
  }

  async searchByWordByCommunities(
    searchDto: SearchDto,
    userId: string,
    pageOptionsDto: PageOptionsDto,
  ): Promise<PageDto<ServicesEntity>> {
    const communities = await this.communitiesRepository.find({
      where: [{ supervisorUserId: userId }, { managerUserId: userId }],
      select: ['id'],
    });

    const communityIds = communities.map((community) => community.id);
    if (!communityIds.length) {
      const pageMetaDto = new PageMetaDto({ totalCount: 0, pageOptionsDto });
      return new PageDto([], pageMetaDto);
    }

    const queryBuilder = this.servicesRepository.createQueryBuilder('services')
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .leftJoinAndSelect('services.extrasByServices', 'extrasByServices')
      .leftJoinAndSelect('extrasByServices.extra', 'extra');
    this.addActiveRecurringFilter(queryBuilder);
    queryBuilder
      .orderBy('services.createdAt', 'DESC')
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take)
      .andWhere('services.communityId IN (:...communityIds)', { communityIds })
      .andWhere(new Brackets((qb) => {
        qb.where('services.date LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('services.schedule LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('services.comment LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('services.userComment LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('services.unitySize LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('services.unitNumber LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` });
      }));

    const [items, totalCount] = await queryBuilder.getManyAndCount();

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    return new PageDto(items, pageMetaDto);
  }

  async findAll(pageOptionsDto: PageOptionsDto): Promise<PageDto<ServicesDashboard>> {
    const queryBuilder = this.servicesRepository.createQueryBuilder('services')

    queryBuilder
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .leftJoinAndSelect('services.extrasByServices', 'extrasByServices')
      .leftJoinAndSelect('extrasByServices.extra', 'extra');
    this.addActiveRecurringFilter(queryBuilder);
    queryBuilder
      .orderBy('services.createdAt', 'DESC')
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take)

    const [items, totalCount] = await queryBuilder.getManyAndCount()

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    const servicesDashboard = items.map(service => {
      const totalExtrasByService = service.extrasByServices?.reduce((acc, extraByService) => {
        const commission = extraByService.extra?.commission;
        return acc + (commission ? Number(commission) : 0);
      }, 0) ?? 0;
    
      const typeCommission = service.type?.commission ?? 0;
      const typePrice = service.type?.price ?? 0;
    
      const totalCleaner = Number(totalExtrasByService) + Number(typeCommission);
      const totalNotAdjusted = Number(typePrice) - Number(typeCommission) - Number(totalExtrasByService);
    
      const totalParner = totalNotAdjusted * 0.4;
      const total = totalNotAdjusted * 0.6;
    
      return {
        ...service,
        totalCleaner,
        totalParner,
        total,
      };
    });
    

    return new PageDto(servicesDashboard, pageMetaDto);
  }

  async findAllByStatusID(statusID: string, pageOptionsDto: PageOptionsDto): Promise<PageDto<ServicesEntity>> {
    const queryBuilder = this.servicesRepository.createQueryBuilder('services')

    queryBuilder
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .leftJoinAndSelect('services.extrasByServices', 'extrasByServices')
      .leftJoinAndSelect('extrasByServices.extra', 'extra');
    this.addActiveRecurringFilter(queryBuilder);
    queryBuilder
      .orderBy('services.createdAt', 'DESC')
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take)
      .andWhere('services.statusId = :statusID', { statusID })

    const [items, totalCount] = await queryBuilder.getManyAndCount()

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    return new PageDto(items, pageMetaDto);
  }

  async findAllByUserIDStatusID(userID: string, statusID: string, pageOptionsDto: PageOptionsDto): Promise<PageDto<ServicesEntity>> {
    const queryBuilder = this.servicesRepository.createQueryBuilder('services')

    queryBuilder
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .leftJoinAndSelect('services.extrasByServices', 'extrasByServices')
      .leftJoinAndSelect('extrasByServices.extra', 'extra');
    this.addActiveRecurringFilter(queryBuilder);
    queryBuilder
      .orderBy('services.createdAt', 'DESC')
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take)
      .andWhere('services.statusId = :statusID', { statusID })
      .andWhere('services.userId = :userID', { userID })

    const [items, totalCount] = await queryBuilder.getManyAndCount()

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    return new PageDto(items, pageMetaDto);
  }

  async findOne(id: string) {
    const queryBuilder = await this.servicesRepository.createQueryBuilder('services')
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .leftJoinAndSelect('services.extrasByServices', 'extrasByServices')
      .leftJoinAndSelect('extrasByServices.extra', 'extra')
      .where('services.id = :id', { id })
      .getOne()

    if (!queryBuilder) {
      throw new NotFoundException(`Service with ID ${id} not found`);
    }

    return queryBuilder;
  }

  async findByCleaner(userId: string, pageOptionsDto: PageOptionsDto): Promise<PageDto<ServicesEntity>> {
    const queryBuilder = this.servicesRepository.createQueryBuilder('services')
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .leftJoinAndSelect('services.extrasByServices', 'extrasByServices')
      .leftJoinAndSelect('extrasByServices.extra', 'extra');
    this.addActiveRecurringFilter(queryBuilder);
    queryBuilder
      .andWhere('services.userId = :userId', { userId })
      .orderBy('services.createdAt', 'DESC')
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take)

    const [items, totalCount] = await queryBuilder.getManyAndCount()

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    return new PageDto(items, pageMetaDto);
  }

  async findByCommunities(
    servicesByManagerDto: ServicesByManagerDto,
    pageOptionsDto: PageOptionsDto,
  ): Promise<PageDto<ServicesEntity>> {
    const queryBuilder = this.servicesRepository.createQueryBuilder('services')
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .leftJoinAndSelect('services.extrasByServices', 'extrasByServices')
      .leftJoinAndSelect('extrasByServices.extra', 'extra');
    this.addActiveRecurringFilter(queryBuilder);
    queryBuilder
      .andWhere('services.communityId IN (:...communities)', { communities: servicesByManagerDto.communities })
      .orderBy('services.createdAt', 'DESC')
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take);

    if (servicesByManagerDto.statusID !== undefined) {
      if (servicesByManagerDto.statusID === '2') {
        queryBuilder.andWhere('services.statusId IN (:...statusIDs)', { statusIDs: ['2', '3'] });
      } else {
        queryBuilder.andWhere('services.statusId = :statusID', { statusID: servicesByManagerDto.statusID });
      }
    }

    const [items, totalCount] = await queryBuilder.getManyAndCount();
    
    // Set commission to 0 if it exists in type and modify statusId for status 2 and 3
    const modifiedItems = items.map(service => {
      // Modificar commission si existe en type
      if (service.type && service.type.commission !== undefined) {
        service.type = {
          ...service.type,
          commission: 0
        };
      }
      
      // Si el statusId es 2 o 3, cambiar el statusId a "2" pero mantener el name original
      if (service.statusId === '2' || service.statusId === '3') {
        service.statusId = '2';
      }
      
      return service;
    });

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    return new PageDto(modifiedItems, pageMetaDto);
  }

  async findByStatus(
    servicesByManagerDto: ServicesByManagerDto,
    statusID: string,
    pageOptionsDto: PageOptionsDto
  ): Promise<PageDto<ServicesEntity>> {
    const queryBuilder = this.servicesRepository.createQueryBuilder('services')
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .leftJoinAndSelect('services.extrasByServices', 'extrasByServices')
      .leftJoinAndSelect('extrasByServices.extra', 'extra');
    this.addActiveRecurringFilter(queryBuilder);
    queryBuilder
      .andWhere('services.communityId IN (:...communities)', { communities: servicesByManagerDto.communities })
      .andWhere('services.statusId = :statusID', { statusID })
      .orderBy('services.createdAt', 'DESC')
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take)

    const [items, totalCount] = await queryBuilder.getManyAndCount()

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    return new PageDto(items, pageMetaDto);
  }

  async findByCleanerAndDate(userId: string, date: string) {
    const startOfWeek = moment(date).startOf('isoWeek').format('YYYY-MM-DD');
    const endOfWeek = moment(date).endOf('isoWeek').format('YYYY-MM-DD');

    const queryBuilder = this.servicesRepository.createQueryBuilder('services')
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .leftJoinAndSelect('services.extrasByServices', 'extrasByServices')
      .leftJoinAndSelect('extrasByServices.extra', 'extra')
      .andWhere('services.userId = :userId', { userId })
      .andWhere('services.date BETWEEN :startOfWeek AND :endOfWeek', { startOfWeek, endOfWeek })

    return queryBuilder.getMany();
  }

  async findByCommunityDateRange(communityId: string, startDate: string, endDate: string): Promise<ServicesEntity[]> {
    this.assertDateRange(startDate, endDate);

    return this.createCommunityDateRangeQuery(communityId, startDate, endDate)
      .orderBy('services.date', 'ASC')
      .addOrderBy('services.schedule', 'ASC')
      .addOrderBy('services.unitNumber', 'ASC')
      .getMany();
  }

  async trackServiceStart(id: string, payload: TrackServiceLocationDto, currentUser: UsersEntity) {
    const service = await this.servicesRepository.findOne({
      where: { id },
      select: ['id', 'userId', 'statusId', 'date', 'startedAt', 'finishedAt', 'refreshCount', 'communityId'],
    });

    if (!service) {
      throw new NotFoundException(`Service with ID ${id} not found`);
    }

    this.assertTrackingPermissions(service, currentUser);
    this.assertServiceDateForStart(service.date, Number(service.refreshCount) > 0);

    if (service.startedAt) {
      throw new BadRequestException('Service start has already been marked.');
    }

    if (service.statusId !== ServiceStatusId.Approved) {
      throw new BadRequestException('Only approved services can be started.');
    }

    // Debe estar en el complex: a más de 0.5 millas no puede iniciar.
    const community = service.communityId
      ? await this.communitiesRepository.findOne({
          where: { id: service.communityId },
          select: ['id', 'communityName', 'latitude', 'longitude'],
        })
      : null;
    try {
      assertNearCommunity(payload, community);
    } catch (error) {
      this.logger.log(`Servicio ${id}: usuario ${currentUser.id} intentó iniciar lejos del complex (${error?.getResponse?.()?.distanceMiles} mi).`);
      throw error;
    }

    await this.servicesRepository.update(id, {
      startedAt: new Date(),
      startLatitude: payload.latitude.toString(),
      startLongitude: payload.longitude.toString(),
      startAccuracy: this.toDecimalString(payload.accuracy),
      startAltitude: this.toDecimalString(payload.altitude),
      startAltitudeAccuracy: this.toDecimalString(payload.altitudeAccuracy),
      startHeading: this.toDecimalString(payload.heading),
      startSpeed: this.toDecimalString(payload.speed),
      startLocationMeta: this.toMetaString(payload.capturedAt, payload.meta),
    });

    return this.findOne(id);
  }

  async trackServiceFinish(id: string, payload: TrackServiceLocationDto, currentUser: UsersEntity) {
    const service = await this.servicesRepository.findOne({
      where: { id },
      select: ['id', 'userId', 'statusId', 'date', 'startedAt', 'finishedAt'],
    });

    if (!service) {
      throw new NotFoundException(`Service with ID ${id} not found`);
    }

    this.assertTrackingPermissions(service, currentUser);

    if (!service.startedAt) {
      throw new BadRequestException('Service must be started before marking finish.');
    }

    if (service.finishedAt) {
      throw new BadRequestException('Service finish has already been marked.');
    }

    if (service.statusId !== ServiceStatusId.Approved && service.statusId !== ServiceStatusId.Completed) {
      throw new BadRequestException('Only active approved services can be finished.');
    }

    await this.servicesRepository.update(id, {
      finishedAt: new Date(),
      finishLatitude: payload.latitude.toString(),
      finishLongitude: payload.longitude.toString(),
      finishAccuracy: this.toDecimalString(payload.accuracy),
      finishAltitude: this.toDecimalString(payload.altitude),
      finishAltitudeAccuracy: this.toDecimalString(payload.altitudeAccuracy),
      finishHeading: this.toDecimalString(payload.heading),
      finishSpeed: this.toDecimalString(payload.speed),
      finishLocationMeta: this.toMetaString(payload.capturedAt, payload.meta),
      statusId: ServiceStatusId.Completed,
    });

    const serviceAfterUpdate = await this.servicesRepository.findOne({
      where: { id },
      relations: ['community', 'status', 'user', 'type'],
    });

    if (!serviceAfterUpdate) {
      throw new NotFoundException(`Service with ID ${id} not found`);
    }

    await this.notifier.notificar('completado', serviceAfterUpdate);

    return this.findOne(id);
  }

  async getDailyTracking(date: string, currentUser: UsersEntity): Promise<ServicesDailyTrackingResponse> {
    const targetDate = moment(date, 'YYYY-MM-DD', true);
    if (!targetDate.isValid()) {
      throw new BadRequestException('date must be in YYYY-MM-DD format.');
    }

    const queryBuilder = this.servicesRepository.createQueryBuilder('services')
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .where('services.date = :date', { date: targetDate.format('YYYY-MM-DD') })
      .andWhere('services.userId IS NOT NULL')
      .andWhere('services.statusId IN (:...statusIds)', {
        statusIds: [ServiceStatusId.Approved, ServiceStatusId.Completed, ServiceStatusId.Finished],
      })
      .orderBy('services.schedule', 'ASC');

    if (currentUser.roleId === '3' || currentUser.roleId === '6') {
      const communities = await this.communitiesRepository.find({
        where: [{ supervisorUserId: currentUser.id }, { managerUserId: currentUser.id }],
        select: ['id'],
      });

      const communityIds = communities.map((community) => community.id);
      if (!communityIds.length) {
        return {
          date: targetDate.format('YYYY-MM-DD'),
          summary: { totalAssigned: 0, started: 0, notStarted: 0, finished: 0 },
          services: [],
        };
      }

      queryBuilder.andWhere('services.communityId IN (:...communityIds)', { communityIds });
    }

    if (currentUser.roleId === '4' || currentUser.roleId === '7') {
      queryBuilder.andWhere('services.userId = :userId', { userId: currentUser.id });
    }

    const services = await queryBuilder.getMany();
    const started = services.filter((service) => Boolean(service.startedAt)).length;
    const finished = services.filter((service) => Boolean(service.finishedAt)).length;

    return {
      date: targetDate.format('YYYY-MM-DD'),
      summary: {
        totalAssigned: services.length,
        started,
        notStarted: services.length - started,
        finished,
      },
      services,
    };
  }

  /** 409 si ya hay un servicio con la misma comunidad, unidad, fecha y tipo. */
  private async assertNotDuplicate(dto: { communityId?: string | null; unitNumber?: string | null; date?: string | null; typeId?: string | null }) {
    const unit = normalizeUnit(dto.unitNumber);
    if (!dto.communityId || !dto.typeId || !dto.date || !unit) return;
    const existing = await this.servicesRepository
      .createQueryBuilder('s')
      .leftJoin('s.type', 't')
      .select(['s.id', 's.unitNumber', 's.date', 't.description'])
      .where('s.communityId = :communityId', { communityId: dto.communityId })
      .andWhere('s.typeId = :typeId', { typeId: dto.typeId })
      .andWhere('s.date = :date', { date: String(dto.date).slice(0, 10) })
      .andWhere('LOWER(TRIM(s.unitNumber)) = :unit', { unit })
      .orderBy('s.id', 'ASC')
      .getOne();
    if (existing) {
      throw new ServiceDuplicateException({
        id: String(existing.id),
        unitNumber: existing.unitNumber,
        date: String(existing.date).slice(0, 10),
        typeName: (existing as any).type?.description ?? null,
      });
    }
  }

  async create(
    createServiceDto: CreateServiceDto,
    currentUser?: UsersEntity,
    recurringAssignedByUserId?: string | null,
    options: { approvedReplay?: boolean } = {},
  ) {
    // Managers/supervisores: el servicio se crea sin cleaner y en estado Created.
    createServiceDto = sanitizeStaffCreate(currentUser?.roleId, createServiceDto);
    const { extraId, ...createServiceDtoCopy } = createServiceDto;

    if (createServiceDto.userId) {
      await this.assertAssignableUser(createServiceDto.userId);
      // Desde CLEANER_ZONE_ENFORCE_FROM: 400 si la comunidad no esta en su zona.
      await this.cleanerZones?.assertEligible(createServiceDto.userId, createServiceDtoCopy.communityId);
    }
    
    // Log detallado del DTO
    console.log('=== Create Service DTO Details ===');
    console.log('Full DTO:', JSON.stringify(createServiceDto, null, 2));
    console.log('ExtraId:', extraId);
    console.log('DTO without extraId:', JSON.stringify(createServiceDtoCopy, null, 2));
    console.log('===============================');

    if (await this.debeBloquearHora(createServiceDtoCopy.communityId, currentUser)) {
      createServiceDtoCopy.schedule = HORA_BLOQUEADA;
    }

    // Dias/horarios fuera de servicio de la comunidad (festividades): 400.
    // Se valida con la hora efectiva (ya forzada a 00:00 si aplica el bloqueo).
    // El super admin puede crear igual (ej. apartamentos vacíos en Thanksgiving);
    // a los demás el controller les manda la creación a aprobación del admin.
    if (!canSkipBlackouts(currentUser, options.approvedReplay)) {
      await this.blackouts.assertServiceAllowed({ ...createServiceDto, schedule: createServiceDtoCopy.schedule });
    }

    // Mismo apartamento, mismo día y mismo tipo: no se crea otro igual. Felix
    // (super admin) sí puede; a los demás el controller se lo manda a aprobar.
    // Los recurrentes (sin usuario) no pasan por aquí.
    if (currentUser && !canSkipBlackouts(currentUser, options.approvedReplay)) {
      await this.assertNotDuplicate(createServiceDtoCopy);
    }

    const isAssigned = Boolean(
      createServiceDtoCopy.userId && createServiceDtoCopy.statusId === ServiceStatusId.Pending,
    );
    const service = this.servicesRepository.create({
      ...createServiceDtoCopy,
      assignedAt: isAssigned ? new Date() : null,
      assignedByUserId: isAssigned
        ? (recurringAssignedByUserId ?? (isAdminLike(currentUser?.roleId) ? currentUser.id : null))
        : null,
      assignmentReminderStage: 0,
      assignmentExpiredAt: null,
    });
    await this.servicesRepository.save(service);

    // Manejar extras
    let extras = [];
    if (Array.isArray(extraId) && extraId.length > 0) {
      extras = extraId.map(id =>
        this.extrasByServiceRepository.create({ serviceId: service.id, extraId: id })
      );
      await this.extrasByServiceRepository.save(extras);
    }

    const fullService = await this.servicesRepository.findOne({
      where: { id: service.id },
      relations: ['community', 'status', 'type', 'user'],
    });

    // Obtener el usuario que está creando el servicio
    await this.notifier.notificar('creado', fullService);
    if (isAssigned) {
      await this.notifier.notificar('asignado', fullService);
    }

    return {
      service: fullService,
      extras,
    };
  }

  async update(id: string, updateServiceDto: UpdateServiceDto, currentUser?: UsersEntity, options: { approvedReplay?: boolean } = {}) {
    const existingService = await this.servicesRepository.findOne({
      where: { id },
      select: [
        'id',
        'userId',
        'statusId',
        'assignedAt',
        'assignedByUserId',
        'assignmentReminderStage',
        'assignmentExpiredAt',
        'communityId',
        'date',
        'typeId',
        'userComment',
        'typePriceSnapshot',
        'typeCommissionSnapshot',
      ],
    });

    if (!existingService) {
      throw new NotFoundException(`Service with ID ${id} not found`);
    }

    // Managers/supervisores: no cambian la fecha (403) y se ignoran cleaner/estado.
    updateServiceDto = sanitizeStaffUpdate(currentUser?.roleId, updateServiceDto, existingService.date);

    if (currentUser?.roleId === '7') {
      const isAssignedToCurrentUser = existingService.userId === currentUser.id;
      const isStatusChange =
        typeof updateServiceDto.statusId !== 'undefined' &&
        updateServiceDto.statusId !== existingService.statusId;
      const isReassignment =
        typeof updateServiceDto.userId !== 'undefined' &&
        updateServiceDto.userId !== existingService.userId;

      if ((isStatusChange || isReassignment) && !isAssignedToCurrentUser) {
        throw new ForbiddenException('QA users can only update services assigned to them.');
      }
    }

    if (updateServiceDto.userId) {
      await this.assertAssignableUser(updateServiceDto.userId);
      // Solo se valida si cambia el cleaner o la comunidad: editar otros campos
      // de un servicio ya asignado no debe bloquearse.
      const nextCommunityId = updateServiceDto.communityId ?? existingService.communityId;
      const changesAssignment = String(updateServiceDto.userId) !== String(existingService.userId ?? '')
        || String(nextCommunityId ?? '') !== String(existingService.communityId ?? '');
      if (changesAssignment) {
        await this.cleanerZones?.assertEligible(updateServiceDto.userId, nextCommunityId);
      }
    }

    const nextUserId = typeof updateServiceDto.userId !== 'undefined'
      ? updateServiceDto.userId
      : existingService.userId;
    const nextStatusId = typeof updateServiceDto.statusId !== 'undefined'
      ? updateServiceDto.statusId
      : existingService.statusId;
    const isNewAssignment = Boolean(
      nextUserId
      && nextStatusId === ServiceStatusId.Pending
      && (
        nextUserId !== existingService.userId
        || existingService.statusId !== ServiceStatusId.Pending
        || !existingService.assignedAt
      ),
    );
    const isManualUnassignment = typeof updateServiceDto.userId !== 'undefined' && !updateServiceDto.userId;
    // La nota de la cleaner (p. ej. el motivo por el que rechazó) es de la
    // asignación anterior: al reasignar o desasignar no debe verla la nueva.
    const clearUserComment = shouldClearUserComment(isNewAssignment, isManualUnassignment, existingService.userComment);
    if (clearUserComment) {
      this.logger.log(`Servicio ${id}: se borra la nota de la cleaner anterior (${existingService.userId ?? '-'}) al reasignar: "${String(existingService.userComment).slice(0, 200)}"`);
    }

    const bloquearHora = edicionInvolucraHora(updateServiceDto) && await this.debeBloquearHora(
      updateServiceDto.communityId ?? existingService.communityId,
      currentUser,
    );

    // Solo valida si se mueve el servicio (fecha, hora o comunidad), con la hora efectiva.
    if (!canSkipBlackouts(currentUser, options.approvedReplay)) {
      await this.blackouts.assertServiceUpdateAllowed(
        id,
        bloquearHora ? { ...updateServiceDto, schedule: HORA_BLOQUEADA } : updateServiceDto,
      );
    }

    const service = await this.servicesRepository.preload({
      id,
      ...updateServiceDto,
      ...(bloquearHora ? { schedule: HORA_BLOQUEADA } : {}),
      ...(isNewAssignment
        ? {
            assignedAt: new Date(),
            assignedByUserId: isAdminLike(currentUser?.roleId) ? currentUser.id : null,
            assignmentReminderStage: 0,
            assignmentExpiredAt: null,
          }
        : {}),
      ...(clearUserComment ? { userComment: null } : {}),
      ...(isManualUnassignment
        ? {
            assignedAt: null,
            assignedByUserId: null,
            assignmentReminderStage: 0,
          }
        : {}),
    });
  
    if (!service) {
      throw new NotFoundException(`Service with ID ${id} not found`);
    }

    // Cambió el tipo: los valores congelados eran del tipo anterior.
    if (updateServiceDto.typeId !== undefined && String(updateServiceDto.typeId ?? '') !== String(existingService.typeId ?? '')) {
      service.typePriceSnapshot = null;
      service.typeCommissionSnapshot = null;
    } else if (updateServiceDto.date && String(updateServiceDto.date).slice(0, 10) !== String(existingService.date ?? '').slice(0, 10)) {
      // Cambió la fecha: el valor congelado debe ser el de la nueva fecha. Un
      // servicio que pasaba de antes a después de un aumento se quedaba con la
      // comisión vieja.
      const type = existingService.typeId
        ? await this.servicesRepository.manager.getRepository(TypesEntity).findOne({ where: { id: existingService.typeId } })
        : null;
      Object.assign(service, snapshotForDate(type, updateServiceDto.date, {
        typePriceSnapshot: existingService.typePriceSnapshot,
        typeCommissionSnapshot: existingService.typeCommissionSnapshot,
      }));
    }
  
    if (updateServiceDto.extraId) {
      const existingExtras = await this.extrasByServiceRepository.find({
        where: { serviceId: id },
      });
  
      const extrasToRemove = existingExtras.filter(
        extra => !updateServiceDto.extraId.includes(extra.extraId)
      );
  
      if (extrasToRemove.length > 0) {
        await this.extrasByServiceRepository.remove(extrasToRemove);
      }
  
      const extrasToAdd = updateServiceDto.extraId.filter(
        extraId => !existingExtras.some(extra => extra.extraId === extraId)
      );
  
      if (extrasToAdd.length > 0) {
        const newExtras = extrasToAdd.map(extraId =>
          this.extrasByServiceRepository.create({ serviceId: id, extraId })
        );
        await this.extrasByServiceRepository.save(newExtras);
      }
    }
  
    await this.servicesRepository.save(service);
  
    const fullService = await this.servicesRepository.findOne({
      where: { id },
      relations: ['community', 'status', 'user', 'type'],
    });
  
    if (!fullService) {
      throw new NotFoundException(`Service with ID ${id} not found after update`);
    }
  
    // Cada cambio de estado es un evento distinto y va a destinatarios
    // distintos (flujo confirmado por Felix el 05/09/2026).
    const eventoPorEstado: Record<string, EventoServicio> = {
      '2': 'asignado',
      '3': 'aceptado',
      '4': 'rechazado',
      '5': 'completado',
      '6': 'finalizado',
    };

    const statusChanged = existingService.statusId !== fullService.statusId;
    const evento = isNewAssignment
      ? 'asignado'
      : (statusChanged ? eventoPorEstado[fullService.status?.id] : undefined);
    if (evento) {
      await this.notifier.notificar(evento, fullService);
    }
  
    return fullService;
  }

  async remove(id: string) {
    const service = await this.servicesRepository.findOne({
      where: { id },
      relations: ['community'],
    });

    if (!service) {
      throw new NotFoundException(`Service with ID ${id} not found`);
    }

    const communityName = service.community?.communityName ?? 'Unknown Community';
    await this.notifier.notificar('eliminado', service);

    await this.servicesRepository.manager.transaction(async (manager) => {
      await manager.delete(ReviewsByServiceEntity, { serviceId: id });
      await manager.delete(ServicesEntity, { id });
    });

    return service;
  }

  async removeByCommunityDateRange(communityId: string, startDate: string, endDate: string) {
    this.assertDateRange(startDate, endDate);

    const serviceIds = await this.createCommunityDateRangeQuery(communityId, startDate, endDate)
      .select('services.id', 'id')
      .getRawMany<{ id: string }>()
      .then((rows) => rows.map((row) => row.id));

    if (!serviceIds.length) {
      return { deletedCount: 0 };
    }

    await this.servicesRepository.manager.transaction(async (manager) => {
      await manager.delete(ReviewsByServiceEntity, { serviceId: In(serviceIds) });
      await manager.delete(ServicesEntity, { id: In(serviceIds) });
    });

    return { deletedCount: serviceIds.length };
  }

  async getActiveAssignees(months: number = 3) {
    const sanitizedMonths = Number.isFinite(months) && months > 0 ? months : 3;
    const since = moment().subtract(sanitizedMonths, 'months').format('YYYY-MM-DD');

    const rows = await this.servicesRepository
      .createQueryBuilder('services')
      .leftJoin('services.user', 'user')
      .select('DISTINCT user.id', 'id')
      .where('services.userId IS NOT NULL')
      .andWhere('services.date >= :since', { since })
      .andWhere('user.roleId IN (:...roles)', { roles: ['4', '7'] })
      .getRawMany();

    const userIds = rows
      .map((row) => row.id)
      .filter((id) => id !== null && id !== undefined)
      .map((id) => String(id));

    return {
      months: sanitizedMonths,
      since,
      userIds,
    };
  }

  private assertTrackingPermissions(service: ServicesEntity, currentUser?: UsersEntity) {
    if (!currentUser?.id) {
      throw new ForbiddenException('User not found in request context.');
    }

    if (currentUser.roleId !== '4' && currentUser.roleId !== '7') {
      throw new ForbiddenException('Only cleaners can register service checkpoints.');
    }

    if (service.userId !== currentUser.id) {
      throw new ForbiddenException('You can only mark your own assigned services.');
    }
  }

  // Ver schedule-lock.util.ts. Solo consulta la comunidad si el rol aplica.
  private async debeBloquearHora(communityId?: string | null, currentUser?: UsersEntity): Promise<boolean> {
    if (!communityId || !rolSujetoABloqueoDeHora(currentUser?.roleId)) {
      return false;
    }
    const community = await this.communitiesRepository.findOne({
      where: { id: communityId },
      select: ['id', 'lockScheduleForStaff'],
    });
    return aplicaBloqueoDeHora(currentUser.roleId, community?.lockScheduleForStaff);
  }

  private createCommunityDateRangeQuery(communityId: string, startDate: string, endDate: string) {
    return this.servicesRepository
      .createQueryBuilder('services')
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .leftJoinAndSelect('services.extrasByServices', 'extrasByServices')
      .leftJoinAndSelect('extrasByServices.extra', 'extra')
      .where('services.communityId = :communityId', { communityId })
      .andWhere('services.date BETWEEN :startDate AND :endDate', { startDate, endDate });
  }

  private assertDateRange(startDate: string, endDate: string) {
    const isValidStart = moment(startDate, 'YYYY-MM-DD', true).isValid();
    const isValidEnd = moment(endDate, 'YYYY-MM-DD', true).isValid();

    if (!isValidStart || !isValidEnd) {
      throw new BadRequestException('startDate and endDate must use YYYY-MM-DD format');
    }

    if (moment(startDate).isAfter(moment(endDate))) {
      throw new BadRequestException('startDate must be before or equal to endDate');
    }
  }

  /**
   * Un servicio normal solo se inicia el dia programado. Un refresh (la QA lo
   * devolvio) puede llegar el mismo dia o despues, asi que se permite iniciarlo
   * desde la fecha programada en adelante, nunca antes.
   */
  private assertServiceDateForStart(serviceDate: string, isRefresh = false) {
    const today = moment().format('YYYY-MM-DD');
    const scheduledDate = moment(serviceDate).format('YYYY-MM-DD');

    if (isRefresh) {
      if (today < scheduledDate) {
        throw new BadRequestException('Service can only be started on or after its scheduled date.');
      }
      return;
    }

    if (today !== scheduledDate) {
      throw new BadRequestException('Service can only be started on its scheduled date.');
    }
  }

  private toDecimalString(value?: number): string | null {
    if (typeof value !== 'number' || Number.isNaN(value)) {
      return null;
    }

    return value.toString();
  }

  private toMetaString(capturedAt?: string, meta?: Record<string, any>): string | null {
    const payload: Record<string, any> = {};

    if (capturedAt) {
      payload.capturedAt = capturedAt;
    }

    if (meta && Object.keys(meta).length > 0) {
      payload.meta = meta;
    }

    if (!Object.keys(payload).length) {
      return null;
    }

    return JSON.stringify(payload);
  }

  async getKdsWeek(weekOf: string, currentUser?: UsersEntity) {
    const requestedWeekStart = moment(weekOf, 'YYYY-MM-DD', true);
    const isQaUser = currentUser?.roleId === '7';

    if (!isQaUser && !requestedWeekStart.isValid()) {
      throw new BadRequestException('weekOf must be in YYYY-MM-DD format (Monday of the week).');
    }

    const startDate = isQaUser
      ? moment().startOf('isoWeek')
      : requestedWeekStart.startOf('isoWeek');
    const endDate = startDate.clone().add(6, 'days');

    const services = await this.servicesRepository
      .createQueryBuilder('services')
      .leftJoinAndSelect('services.community', 'community')
      .leftJoinAndSelect('services.type', 'type')
      .leftJoinAndSelect('services.status', 'status')
      .leftJoinAndSelect('services.user', 'user')
      .where(
        new Brackets((qb) => {
          qb.where('services.kdsWeekOf = :weekOf', {
            weekOf: startDate.format('YYYY-MM-DD'),
          }).orWhere('services.kdsWeekOf IS NULL AND services.date BETWEEN :start AND :end', {
            start: startDate.format('YYYY-MM-DD'),
            end: endDate.format('YYYY-MM-DD'),
          });
        }),
      )
      .andWhere('services.statusId IN (:...statusIds)', {
        statusIds: [ServiceStatusId.Approved, ServiceStatusId.Completed],
      })
      .andWhere('services.qaFinishedAt IS NULL')
      .orderBy('services.kdsDay IS NULL', 'ASC')
      .addOrderBy('services.kdsDay', 'ASC')
      .addOrderBy('services.kdsOrder IS NULL', 'ASC')
      .addOrderBy('services.kdsOrder', 'ASC')
      .addOrderBy('services.date', 'ASC')
      .addOrderBy('services.schedule', 'ASC')
      .getMany();

    const assigned = services.filter(s => s.kdsDay !== null);
    const unassigned = services.filter(s => s.kdsDay === null);

    let limbo: ServicesEntity[] = [];
    if (!isQaUser) {
      limbo = await this.servicesRepository
        .createQueryBuilder('services')
        .leftJoinAndSelect('services.community', 'community')
        .leftJoinAndSelect('services.type', 'type')
        .leftJoinAndSelect('services.status', 'status')
        .leftJoinAndSelect('services.user', 'user')
        .where('services.statusId IN (:...statusIds)', {
          statusIds: [ServiceStatusId.Approved, ServiceStatusId.Completed],
        })
        .andWhere('services.qaFinishedAt IS NULL')
        .andWhere(
          new Brackets((qb) => {
            qb.where('services.kdsWeekOf IS NOT NULL AND services.kdsWeekOf < :start', {
              start: startDate.format('YYYY-MM-DD'),
            }).orWhere('services.kdsWeekOf IS NULL AND services.date < :start', {
              start: startDate.format('YYYY-MM-DD'),
            });
          }),
        )
        .orderBy('COALESCE(services.kdsWeekOf, services.date)', 'ASC')
        .addOrderBy('services.kdsDay IS NULL', 'ASC')
        .addOrderBy('services.kdsDay', 'ASC')
        .addOrderBy('services.kdsOrder IS NULL', 'ASC')
        .addOrderBy('services.kdsOrder', 'ASC')
        .addOrderBy('services.date', 'ASC')
        .addOrderBy('services.schedule', 'ASC')
        .getMany();
    }

    return {
      weekOf: startDate.format('YYYY-MM-DD'),
      assigned,
      unassigned,
      limbo,
      limboCount: limbo.length,
    };
  }

  async updateKdsAssignment(
    id: string,
    body: { kdsDay: string | null; kdsOrder?: number | null; kdsWeekOf?: string | null },
    currentUser?: UsersEntity,
  ) {
    const isAdmin = isAdminLike(currentUser?.roleId);
    if (!isAdmin) {
      throw new ForbiddenException('Only admins can update KDS assignments.');
    }

    const service = await this.servicesRepository.findOne({ where: { id } });
    if (!service) {
      throw new NotFoundException(`Service with ID ${id} not found`);
    }

    const validDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', null];
    if (!validDays.includes(body.kdsDay as any)) {
      throw new BadRequestException('kdsDay must be monday, tuesday, wednesday, thursday, friday, or null.');
    }

    if (body.kdsDay === null) {
      service.kdsDay = null;
      service.kdsOrder = null;
      service.kdsWeekOf = null;
    } else {
      let normalizedWeekOf: string;
      if (body.kdsWeekOf == null) {
        normalizedWeekOf = moment().startOf('isoWeek').format('YYYY-MM-DD');
      } else {
        const parsedWeek = moment(body.kdsWeekOf, 'YYYY-MM-DD', true);
        if (!parsedWeek.isValid()) {
          throw new BadRequestException('kdsWeekOf must be in YYYY-MM-DD format when kdsDay is set.');
        }
        normalizedWeekOf = parsedWeek.startOf('isoWeek').format('YYYY-MM-DD');
      }

      let order = body.kdsOrder;
      if (order == null) {
        const { maxOrder } = await this.servicesRepository
          .createQueryBuilder('services')
          .select('MAX(services.kdsOrder)', 'maxOrder')
          .where('services.kdsWeekOf = :weekOf', { weekOf: normalizedWeekOf })
          .andWhere('services.kdsDay = :day', { day: body.kdsDay })
          .getRawOne();
        order = (Number(maxOrder) || 0) + 1;
      } else if (!Number.isInteger(order) || order < 1) {
        throw new BadRequestException('kdsOrder must be an integer greater than 0 when kdsDay is set.');
      }

      service.kdsDay = body.kdsDay as any;
      service.kdsOrder = order;
      service.kdsWeekOf = normalizedWeekOf;
    }

    service.qaFlagged = service.kdsDay !== null;

    await this.servicesRepository.save(service);
    return {
      id,
      kdsDay: service.kdsDay,
      kdsOrder: service.kdsOrder,
      kdsWeekOf: service.kdsWeekOf,
      qaFlagged: service.qaFlagged,
    };
  }

  async updateQaFlag(id: string, qaFlagged: boolean, currentUser?: UsersEntity) {
    const isAdmin = isAdminLike(currentUser?.roleId);
    if (!isAdmin) {
      throw new ForbiddenException('Only admins can update the QA flag.');
    }

    const service = await this.servicesRepository.findOne({ where: { id } });
    if (!service) {
      throw new NotFoundException(`Service with ID ${id} not found`);
    }

    service.qaFlagged = Boolean(qaFlagged);
    await this.servicesRepository.save(service);
    return { id, qaFlagged: service.qaFlagged };
  }

  private async assertAssignableUser(userId: string) {
    const user = await this.usersRepository.findOne({
      where: { id: userId },
      select: ['id', 'roleId'],
    });

    if (!user) {
      throw new BadRequestException('Assigned user not found.');
    }

    if (user.roleId !== '4' && user.roleId !== '7') {
      throw new BadRequestException('Assigned user must be a Cleaner or QA.');
    }
  }
}
