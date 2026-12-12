import { InjectRepository } from '@nestjs/typeorm';
import { Injectable, NotFoundException } from '@nestjs/common';

import { Brackets, Repository } from 'typeorm';
import moment from 'moment-timezone';

import { CreateCommunityDto } from './dto/create-community.dto';
import { UpdateCommunityDto } from './dto/update-community.dto';
import { CommunitiesEntity } from '../../entities/communities.entity';
import { SearchDto } from '../../dto/search.dto';
import { CommunitiesPageOptionsDto } from './dto/communities-page-options.dto';
import { PageDto } from '../../dto/page.dto';
import { PageMetaDto } from '../../dto/page-meta.dto';
import { normalizeCommunityContacts } from './community-contacts.util';
import { PushNotificationsService } from '../../push-notification/push-notification.service';

@Injectable()
export class CommunitiesService {

  constructor(
    @InjectRepository(CommunitiesEntity)
    private readonly communitiesRepository: Repository<CommunitiesEntity>,
  ) { }

  /** TypeORM expone las columnas `decimal` como string, y el DTO las recibe como
   *  number (para poder validarlas con @IsLatitude/@IsLongitude). Esta funcion
   *  traduce entre ambos mundos; `null` explicito significa "quitar la ubicacion". */
  /** Sella la fecha desde la que aplica la comision la primera vez que se le
   *  asigna vendedor al complex. Felix: "las comisiones aplican desde que creen
   *  una comunidad que haya traido el broker". */
  private conFechaDeVendedor<T extends { vendorUserId?: string | null }>(
    dto: T,
    anterior?: CommunitiesEntity | null,
  ) {
    if (dto.vendorUserId === undefined) return dto;

    if (!dto.vendorUserId) {
      return { ...dto, vendorAssignedAt: null };
    }

    const cambioDeVendedor = anterior?.vendorUserId !== dto.vendorUserId;
    if (cambioDeVendedor || !anterior?.vendorAssignedAt) {
      return { ...dto, vendorAssignedAt: moment().format('YYYY-MM-DD') };
    }

    return dto;
  }

  private conCoordenadas<T extends { latitude?: number | null; longitude?: number | null }>(dto: T) {
    const { latitude, longitude, ...resto } = dto;

    return {
      ...resto,
      ...(latitude !== undefined ? { latitude: latitude === null ? null : String(latitude) } : {}),
      ...(longitude !== undefined ? { longitude: longitude === null ? null : String(longitude) } : {}),
    };
  }

  async create(createCommunityDto: CreateCommunityDto) {
    const community = this.communitiesRepository.create(
      this.conFechaDeVendedor(this.conCoordenadas(normalizeCommunityContacts(createCommunityDto))) as any,
    );

    await this.communitiesRepository.save(community);

    return community;
  }

  async searchByWord(searchDto: SearchDto, pageOptionsDto: CommunitiesPageOptionsDto): Promise<PageDto<CommunitiesEntity>> {
    const searchedItemsByWord = this.communitiesRepository.createQueryBuilder('communities')
      .leftJoinAndSelect('communities.supervisorUser', 'supervisorUser')
      .leftJoinAndSelect('communities.managerUser', 'managerUser')
      .leftJoinAndSelect('communities.company', 'company')
      .leftJoinAndSelect('communities.vendorUser', 'vendorUser')
      .leftJoinAndSelect('supervisorUser.role', 'supervisorRole')
      .leftJoinAndSelect('managerUser.role', 'managerRole')
      .orderBy('communities.createdAt', pageOptionsDto.order)
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take)
      .select([
        'communities.id',
        'communities.communityName',
        'communities.showInReports',
        'communities.useWax',
        'communities.isActive',
        'communities.vendorUserId',
        'communities.vendorAssignedAt',
        'communities.vendorCommissionRate',
        'communities.latitude',
        'communities.longitude',
        'communities.maintenanceSupervisorName',
        'communities.maintenanceSupervisorPhone',
        'communities.technicianName',
        'communities.technicianPhone',
        'communities.managerContactName',
        'communities.managerContactPhone',
        'communities.showContactsInApp',
        'communities.gateCode',
        'communities.buildingCode',
        'communities.wifiName',
        'communities.wifiPassword',
        'communities.lockScheduleForStaff',
        'communities.createdAt',
        'communities.updatedAt',
        'supervisorUser.id',
        'supervisorUser.name',
        'supervisorUser.email',
        'supervisorUser.phoneNumber',
        'managerUser.id',
        'managerUser.name',
        'managerUser.email',
        'managerUser.phoneNumber',
        'company.id',
        'company.companyName',
        'vendorUser.id',
        'vendorUser.name',
        'supervisorRole.id',
        'supervisorRole.name',
        'managerRole.id',
        'managerRole.name',
      ])
      .where(new Brackets((qb) => {
        qb.where('communities.communityName like :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('supervisorUser.name like :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('supervisorUser.email like :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('supervisorUser.phoneNumber like :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('managerUser.name like :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('managerUser.email like :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('managerUser.phoneNumber like :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('company.companyName like :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('supervisorRole.name like :searchWord', { searchWord: `%${searchDto.searchWord}%` })
          .orWhere('managerRole.name like :searchWord', { searchWord: `%${searchDto.searchWord}%` });
      }));

    this.applyStatusFilter(searchedItemsByWord, pageOptionsDto);

    const [items, totalCount] = await searchedItemsByWord.getManyAndCount();

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    return new PageDto(items, pageMetaDto);
  }

  /**
   * Por defecto devuelve SOLO comunidades activas. Es a proposito: la app movil
   * consume este mismo endpoint sin poder mandar parametros nuevos, y asi
   * respeta el filtro sin publicar una version nueva en las tiendas.
   * El listado de administracion pide includeInactive=true para verlas todas.
   */
  async findAll(pageOptionsDto: CommunitiesPageOptionsDto): Promise<PageDto<CommunitiesEntity>> {
    const queryBuilder = this.communitiesRepository.createQueryBuilder('communities')
      .leftJoinAndSelect('communities.supervisorUser', 'supervisorUser')
      .leftJoinAndSelect('communities.managerUser', 'managerUser')
      .leftJoinAndSelect('communities.company', 'company')
      .leftJoinAndSelect('communities.vendorUser', 'vendorUser')
      .leftJoinAndSelect('supervisorUser.role', 'supervisorRole')
      .leftJoinAndSelect('managerUser.role', 'managerRole')
      .orderBy('communities.createdAt', pageOptionsDto.order)
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take)
      .select([
        'communities.id',
        'communities.communityName',
        'communities.showInReports',
        'communities.useWax',
        'communities.isActive',
        'communities.vendorUserId',
        'communities.vendorAssignedAt',
        'communities.vendorCommissionRate',
        'communities.latitude',
        'communities.longitude',
        'communities.maintenanceSupervisorName',
        'communities.maintenanceSupervisorPhone',
        'communities.technicianName',
        'communities.technicianPhone',
        'communities.managerContactName',
        'communities.managerContactPhone',
        'communities.showContactsInApp',
        'communities.gateCode',
        'communities.buildingCode',
        'communities.wifiName',
        'communities.wifiPassword',
        'communities.lockScheduleForStaff',
        'communities.createdAt',
        'communities.updatedAt',
        'supervisorUser.id',
        'supervisorUser.name',
        'supervisorUser.email',
        'supervisorUser.phoneNumber',
        'managerUser.id',
        'managerUser.name',
        'managerUser.email',
        'managerUser.phoneNumber',
        'company.id',
        'company.companyName',
        'vendorUser.id',
        'vendorUser.name',
        'supervisorRole.id',
        'supervisorRole.name',
        'managerRole.id',
        'managerRole.name',
      ]);

    this.applyStatusFilter(queryBuilder, pageOptionsDto);

    const [items, totalCount] = await queryBuilder.getManyAndCount();

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    return new PageDto(items, pageMetaDto);
  }

  /**
   * NO filtra por activas a proposito: este endpoint alimenta tambien el
   * listado de servicios del manager (services/by-communities). Si filtrara,
   * se le esconderian los servicios historicos de un complex desactivado.
   */
  async findAllByManager(id: string) {
    const queryBuilder = this.communitiesRepository.createQueryBuilder('communities')
      .leftJoinAndSelect('communities.supervisorUser', 'supervisorUser')
      .leftJoinAndSelect('communities.managerUser', 'managerUser')
      .leftJoinAndSelect('communities.company', 'company')
      .leftJoinAndSelect('communities.vendorUser', 'vendorUser')
      .leftJoinAndSelect('supervisorUser.role', 'supervisorRole')
      .leftJoinAndSelect('managerUser.role', 'managerRole')
      .where('communities.supervisorUserId = :id OR communities.managerUserId = :id', { id })
      .select([
        'communities.id',
        'communities.communityName',
        'communities.showInReports',
        'communities.useWax',
        'communities.isActive',
        'communities.vendorUserId',
        'communities.vendorAssignedAt',
        'communities.vendorCommissionRate',
        'communities.latitude',
        'communities.longitude',
        'communities.maintenanceSupervisorName',
        'communities.maintenanceSupervisorPhone',
        'communities.technicianName',
        'communities.technicianPhone',
        'communities.managerContactName',
        'communities.managerContactPhone',
        'communities.showContactsInApp',
        'communities.gateCode',
        'communities.buildingCode',
        'communities.wifiName',
        'communities.wifiPassword',
        'communities.lockScheduleForStaff',
        'communities.createdAt',
        'communities.updatedAt',
        'supervisorUser.id',
        'supervisorUser.name',
        'supervisorUser.email',
        'supervisorUser.phoneNumber',
        'managerUser.id',
        'managerUser.name',
        'managerUser.email',
        'managerUser.phoneNumber',
        'company.id',
        'company.companyName',
        'vendorUser.id',
        'vendorUser.name',
        'supervisorRole.id',
        'supervisorRole.name',
        'managerRole.id',
        'managerRole.name',
      ]);

    const communities = await queryBuilder.getMany();

    if (!communities || communities.length === 0) {
      throw new NotFoundException(`Community with ID ${id} not found`);
    }

    return communities;
  }

  async findOne(id: string) {
    const community = await this.communitiesRepository.createQueryBuilder('communities')
      .leftJoinAndSelect('communities.supervisorUser', 'supervisorUser')
      .leftJoinAndSelect('communities.managerUser', 'managerUser')
      .leftJoinAndSelect('communities.company', 'company')
      .leftJoinAndSelect('communities.vendorUser', 'vendorUser')
      .leftJoinAndSelect('supervisorUser.role', 'supervisorRole')
      .leftJoinAndSelect('managerUser.role', 'managerRole')
      .where('communities.id = :id', { id })
      .select([
        'communities.id',
        'communities.communityName',
        'communities.showInReports',
        'communities.useWax',
        'communities.isActive',
        'communities.vendorUserId',
        'communities.vendorAssignedAt',
        'communities.vendorCommissionRate',
        'communities.latitude',
        'communities.longitude',
        'communities.maintenanceSupervisorName',
        'communities.maintenanceSupervisorPhone',
        'communities.technicianName',
        'communities.technicianPhone',
        'communities.managerContactName',
        'communities.managerContactPhone',
        'communities.showContactsInApp',
        'communities.gateCode',
        'communities.buildingCode',
        'communities.wifiName',
        'communities.wifiPassword',
        'communities.lockScheduleForStaff',
        'communities.createdAt',
        'communities.updatedAt',
        'supervisorUser.id',
        'supervisorUser.name',
        'supervisorUser.email',
        'supervisorUser.phoneNumber',
        'managerUser.id',
        'managerUser.name',
        'managerUser.email',
        'managerUser.phoneNumber',
        'company.id',
        'company.companyName',
        'vendorUser.id',
        'vendorUser.name',
        'supervisorRole.id',
        'supervisorRole.name',
        'managerRole.id',
        'managerRole.name',
      ])
      .getOne();

    if (!community) {
      throw new NotFoundException(`Community with ID ${id} not found`);
    }

    return community;
  }

  async update(id: string, updateCommunityDto: UpdateCommunityDto) {
    const anterior = await this.communitiesRepository.findOne({
      where: { id },
      select: ['id', 'vendorUserId', 'vendorAssignedAt'],
    });

    const community = await this.communitiesRepository.preload({
      id,
      ...this.conFechaDeVendedor(this.conCoordenadas(normalizeCommunityContacts(updateCommunityDto)), anterior),
    } as any);

    if (!community) {
      throw new NotFoundException(`Community with ID ${id} not found`);
    }

    // Se guarda la entidad precargada (fila real + cambios), no el DTO suelto:
    // el DTO no lleva id, y guardarlo tal cual dependia de que el front lo
    // mandara en el body para no terminar insertando una comunidad nueva.
    await this.communitiesRepository.save(community);

    return community;
  }

  async remove(id: string) {
    const community = await this.communitiesRepository.findOne({
      where: { id },
    });

    if (!community) {
      throw new NotFoundException(`Community with ID ${id} not found`);
    }

    return this.communitiesRepository.remove(community);
  }

  /**
   * status=active / inactive filtra por estado. Sin status se mantiene el
   * comportamiento anterior: solo activas, salvo includeInactive=true (todas).
   */
  private applyStatusFilter(qb: any, pageOptionsDto: CommunitiesPageOptionsDto) {
    if (pageOptionsDto.status === 'active') {
      qb.andWhere('communities.isActive = :isActive', { isActive: true });
    } else if (pageOptionsDto.status === 'inactive') {
      qb.andWhere('communities.isActive = :isActive', { isActive: false });
    } else if (pageOptionsDto.status !== 'all' && !pageOptionsDto.includeInactive) {
      qb.andWhere('communities.isActive = :isActive', { isActive: true });
    }
  }
}
