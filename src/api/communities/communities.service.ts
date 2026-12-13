import { InjectRepository } from '@nestjs/typeorm';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';

import { Brackets, In, IsNull, Not, Repository } from 'typeorm';
import moment from 'moment-timezone';

import { CreateCommunityDto } from './dto/create-community.dto';
import { UpdateCommunityDto } from './dto/update-community.dto';
import { CommunitiesEntity } from '../../entities/communities.entity';
import { CommunityVendorsEntity } from '../../entities/community_vendors.entity';
import { UsersEntity } from '../../entities/users.entity';
import envVars from '../../config/env';
import { getTenantConfig } from '../../config/tenant-config';
import { TASA_COMISION_POR_DEFECTO, tasaVigente } from '../reports/vendor-commissions.util';
import { applyVendors, DesiredVendor, sameSegments, segmentsFromLegacy, VendorSegment } from './community-vendors.util';
import { SearchDto } from '../../dto/search.dto';
import { CommunitiesPageOptionsDto } from './dto/communities-page-options.dto';
import { PageDto } from '../../dto/page.dto';
import { PageMetaDto } from '../../dto/page-meta.dto';
import { normalizeCommunityContacts } from './community-contacts.util';
import { PushNotificationsService } from '../../push-notification/push-notification.service';

/** Super admin y Admin Papel: los únicos que ven y cambian comisiones. */
const OFFICE_ROLES = new Set(['1', '9']);
const VENDOR_ROLE = '8';

@Injectable()
export class CommunitiesService implements OnModuleInit {
  private readonly logger = new Logger(CommunitiesService.name);

  constructor(
    @InjectRepository(CommunitiesEntity)
    private readonly communitiesRepository: Repository<CommunitiesEntity>,
    @InjectRepository(CommunityVendorsEntity)
    private readonly vendorsRepository: Repository<CommunityVendorsEntity>,
    @InjectRepository(UsersEntity)
    private readonly usersRepository: Repository<UsersEntity>,
  ) { }

  /** TypeORM expone las columnas `decimal` como string, y el DTO las recibe como
   *  number (para poder validarlas con @IsLatitude/@IsLongitude). Esta funcion
   *  traduce entre ambos mundos; `null` explicito significa "quitar la ubicacion". */
  private conCoordenadas<T extends { latitude?: number | null; longitude?: number | null }>(dto: T) {
    const { latitude, longitude, ...resto } = dto;

    return {
      ...resto,
      ...(latitude !== undefined ? { latitude: latitude === null ? null : String(latitude) } : {}),
      ...(longitude !== undefined ? { longitude: longitude === null ? null : String(longitude) } : {}),
    };
  }

  /** Al arrancar: los complex con el vendedor del modelo anterior pasan a community_vendors (una sola vez). */
  async onModuleInit() {
    try {
      const legacy = await this.communitiesRepository.find({
        where: { vendorUserId: Not(IsNull()) },
        select: ['id', 'communityName', 'vendorUserId', 'vendorAssignedAt', 'vendorCommissionRate'],
      });
      const rates = getTenantConfig(envVars.TENANT_ID).reports.vendorRates ?? {};
      for (const community of legacy) {
        if (await this.vendorsRepository.count({ where: { communityId: community.id } })) continue;
        const segments = segmentsFromLegacy(community, rates[String(community.vendorUserId)]);
        await this.vendorsRepository.save(segments.map((s) => this.toRow(community.id, s)));
        this.logger.log(`Vendedor de ${community.communityName} pasado a community_vendors (${segments.length} tramo/s).`);
      }
    } catch (error) {
      this.logger.error(`No se pudieron pasar los vendedores a community_vendors: ${error.message}`);
    }
  }

  private toRow(communityId: string, s: VendorSegment) {
    return { communityId, vendorUserId: s.vendorUserId, rate: s.rate.toFixed(4), fromDate: s.from, toDate: s.to };
  }

  private async segmentsOf(communityId: string): Promise<VendorSegment[]> {
    const rows = await this.vendorsRepository.find({ where: { communityId } });
    return rows.map((r) => ({ vendorUserId: String(r.vendorUserId), rate: Number(r.rate), from: r.fromDate, to: r.toDate }));
  }

  /**
   * Vendedores que pide el formulario, o undefined si no hay nada que cambiar.
   * Una pestaña vieja de la web solo manda `vendorUserId`: cuenta si es otro.
   */
  private desiredVendors(dto: Partial<CreateCommunityDto>, user: UsersEntity, currentVendorId?: string | null): DesiredVendor[] | undefined {
    if (!OFFICE_ROLES.has(String(user?.roleId))) {
      if (dto.vendors !== undefined) throw new ForbiddenException('Solo la oficina puede cambiar los vendedores del complex.');
      return undefined;
    }
    if (dto.vendors !== undefined) {
      const ids = dto.vendors.map((v) => String(v.vendorUserId));
      if (new Set(ids).size !== ids.length) throw new BadRequestException('El mismo vendedor está dos veces en el complex.');
      return dto.vendors.map((v) => ({ vendorUserId: String(v.vendorUserId), rate: Number(v.rate), from: v.from }));
    }
    if (dto.vendorUserId === undefined || String(dto.vendorUserId || '') === String(currentVendorId || '')) return undefined;
    if (!dto.vendorUserId) return [];
    const rates = getTenantConfig(envVars.TENANT_ID).reports.vendorRates ?? {};
    const today = moment().format('YYYY-MM-DD');
    return [{
      vendorUserId: String(dto.vendorUserId),
      rate: tasaVigente(rates[String(dto.vendorUserId)], today) ?? TASA_COMISION_POR_DEFECTO,
    }];
  }

  /** Comprueba que los nuevos sean vendedores (rol 8); los que ya estaban se respetan. */
  private async assertVendors(desired: DesiredVendor[], current: VendorSegment[]) {
    const known = new Set(current.map((s) => s.vendorUserId));
    const fresh = desired.map((d) => d.vendorUserId).filter((id) => !known.has(id));
    if (!fresh.length) return;
    const found = await this.usersRepository.count({ where: { id: In(fresh), roleId: VENDOR_ROLE } });
    if (found !== fresh.length) throw new BadRequestException('Uno de los vendedores elegidos no existe o no es vendedor.');
  }

  /** Guarda los tramos y deja en `communities` al vendedor principal (listados y pestañas viejas). */
  private async saveVendors(community: CommunitiesEntity, current: VendorSegment[], desired: DesiredVendor[]) {
    const next = applyVendors(current, desired, moment().format('YYYY-MM-DD'));
    const open = next.filter((s) => s.to === null);
    const main = open.find((s) => s.vendorUserId === String(community.vendorUserId)) ?? open[0] ?? null;
    await this.communitiesRepository.manager.transaction(async (manager) => {
      if (!sameSegments(current, next)) {
        await manager.delete(CommunityVendorsEntity, { communityId: community.id });
        if (next.length) await manager.insert(CommunityVendorsEntity, next.map((s) => this.toRow(community.id, s)));
      }
      await manager.update(CommunitiesEntity, { id: community.id }, {
        vendorUserId: main?.vendorUserId ?? null,
        vendorAssignedAt: main?.from ?? null,
        vendorCommissionRate: null,
      });
    });
  }

  /** Agrega `vendors` (con %) a cada complex. Solo para la oficina: el resto no ve comisiones. */
  async withVendors<T extends { data: CommunitiesEntity[] }>(page: T, user: UsersEntity): Promise<T> {
    if (!OFFICE_ROLES.has(String(user?.roleId)) || !page.data.length) return page;
    const rows = await this.vendorsRepository.find({
      where: { communityId: In(page.data.map((c) => c.id)), toDate: IsNull() },
      order: { id: 'ASC' },
    });
    const users = rows.length
      ? await this.usersRepository.find({ where: { id: In([...new Set(rows.map((r) => r.vendorUserId))]) }, select: ['id', 'name'] })
      : [];
    for (const community of page.data) {
      (community as any).vendors = rows
        .filter((r) => String(r.communityId) === String(community.id))
        .map((r) => ({
          vendorUserId: String(r.vendorUserId),
          name: users.find((u) => String(u.id) === String(r.vendorUserId))?.name ?? 'Vendedor',
          rate: Number(r.rate),
          from: r.fromDate,
        }));
    }
    return page;
  }

  /** Los campos de vendedor no se guardan sueltos: pasan por saveVendors. */
  private withoutVendorFields<T extends Partial<CreateCommunityDto>>(dto: T) {
    const { vendors, vendorUserId, vendorCommissionRate, ...rest } = dto;
    return rest;
  }

  async create(createCommunityDto: CreateCommunityDto, user: UsersEntity) {
    const desired = this.desiredVendors(createCommunityDto, user);
    if (desired) await this.assertVendors(desired, []);
    const community = this.communitiesRepository.create(
      this.conCoordenadas(normalizeCommunityContacts(this.withoutVendorFields(createCommunityDto))) as any,
    ) as unknown as CommunitiesEntity;

    await this.communitiesRepository.save(community);
    if (desired?.length) await this.saveVendors(community, [], desired);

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

  async update(id: string, updateCommunityDto: UpdateCommunityDto, user: UsersEntity) {
    const anterior = await this.communitiesRepository.findOne({
      where: { id },
      select: ['id', 'vendorUserId'],
    });

    const desired = this.desiredVendors(updateCommunityDto, user, anterior?.vendorUserId);
    const segments = desired ? await this.segmentsOf(id) : [];
    if (desired) await this.assertVendors(desired, segments);

    const community = await this.communitiesRepository.preload({
      id,
      ...this.conCoordenadas(normalizeCommunityContacts(this.withoutVendorFields(updateCommunityDto))),
    } as any);

    if (!community) {
      throw new NotFoundException(`Community with ID ${id} not found`);
    }

    // Se guarda la entidad precargada (fila real + cambios), no el DTO suelto:
    // el DTO no lleva id, y guardarlo tal cual dependia de que el front lo
    // mandara en el body para no terminar insertando una comunidad nueva.
    await this.communitiesRepository.save(community);
    if (desired) await this.saveVendors(community, segments, desired);

    return community;
  }

  async remove(id: string) {
    const community = await this.communitiesRepository.findOne({
      where: { id },
    });

    if (!community) {
      throw new NotFoundException(`Community with ID ${id} not found`);
    }

    const removed = await this.communitiesRepository.remove(community);
    await this.vendorsRepository.delete({ communityId: id });
    return removed;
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
