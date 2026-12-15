import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { DataSource, Repository } from 'typeorm';
import { ServicesEntity } from 'src/entities/services.entity';
import { rateChanged, todayYmd } from './type-rate-history.util';

import { PageOptionsDto } from 'src/dto/page-options.dto';
import { CreateTypeDto } from './dto/create-type.dto';
import { UpdateTypeDto } from './dto/update-type.dto';
import { PageMetaDto } from 'src/dto/page-meta.dto';
import { PageDto } from 'src/dto/page.dto';

import { TypesEntity } from 'src/entities/types.entity';
import { SearchDto } from 'src/dto/search.dto';

@Injectable()
export class TypesService {
  constructor(
    @InjectRepository(TypesEntity)
    private typesRepository: Repository<TypesEntity>,
    private readonly dataSource: DataSource,
  ) { }

  async create(createTypeDto: CreateTypeDto) {
    const type = this.typesRepository.create(createTypeDto);

    await this.typesRepository.save(type);

    return type;
  }

  async searchByWord(searchDto: SearchDto, pageOptionsDto: PageOptionsDto): Promise<PageDto<TypesEntity>> {
    const searchedItemsByWord = this.typesRepository.createQueryBuilder('types')
      .innerJoinAndSelect('types.community', 'community')
      .orderBy('types.createdAt', pageOptionsDto.order)
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take)
      .select([
        'types.id',
        'types.description',
        'types.cleaningType',
        'types.price',
        'types.commission',
        'types.showInMobile',
        'types.communityId',
        'types.createdAt',
        'types.updatedAt',
        'community.id',
        'community.communityName',
      ])
      .where('types.description LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
      .orWhere('types.cleaningType LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
      .orWhere('types.price LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
      .orWhere('types.commission LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` })
      .orWhere('community.communityName LIKE :searchWord', { searchWord: `%${searchDto.searchWord}%` });

    const [items, totalCount] = await searchedItemsByWord.getManyAndCount();

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    return new PageDto(items, pageMetaDto);
  }

  async findAll(pageOptionsDto: PageOptionsDto): Promise<PageDto<TypesEntity>> {
    const queryBuilder = this.typesRepository.createQueryBuilder('types')
      .innerJoinAndSelect('types.community', 'community')
      .orderBy('types.createdAt', pageOptionsDto.order)
      .skip(pageOptionsDto.skip)
      .take(pageOptionsDto.take)
      .select([
        'types.id',
        'types.description',
        'types.cleaningType',
        'types.price',
        'types.commission',
        'types.showInMobile',
        'types.communityId',
        'types.createdAt',
        'types.updatedAt',
        'community.id',
        'community.communityName',
      ]);

    const [items, totalCount] = await queryBuilder.getManyAndCount();

    const pageMetaDto = new PageMetaDto({ totalCount, pageOptionsDto });

    return new PageDto(items, pageMetaDto);
  }

  async findOne(id: string) {
    const type = await this.typesRepository.createQueryBuilder('types')
      .innerJoinAndSelect('types.community', 'community')
      .where('types.id = :id', { id })
      .select([
        'types.id',
        'types.description',
        'types.cleaningType',
        'types.price',
        'types.commission',
        'types.showInMobile',
        'types.communityId',
        'types.createdAt',
        'types.updatedAt',
        'community.id',
        'community.communityName',
      ])
      .getOne();

    if (!type) {
      throw new NotFoundException(`Type with ID ${id} not found`);
    }

    return type;
  }

  async findByCommunities(id: string) {
    const type = await this.typesRepository.createQueryBuilder('types')
      .innerJoinAndSelect('types.community', 'community')
      .where('types.communityId = :id', { id })
      .andWhere('types.showInMobile = :showInMobile', { showInMobile: true })
      .select([
        'types.id',
        'types.description',
        'types.cleaningType',
        'types.price',
        'types.commission',
        'types.showInMobile',
        'types.communityId',
        'types.createdAt',
        'types.updatedAt',
        'community.id',
        'community.communityName',
      ])
      .getMany();

    if (!type) {
      throw new NotFoundException(`Type with ID ${id} not found`);
    }

    return type;
  }

  async findAllByCommunities(id: string) {
    const type = await this.typesRepository.createQueryBuilder('types')
      .innerJoinAndSelect('types.community', 'community')
      .where('types.communityId = :id', { id })
      .select([
        'types.id',
        'types.description',
        'types.cleaningType',
        'types.price',
        'types.commission',
        'types.showInMobile',
        'types.communityId',
        'types.createdAt',
        'types.updatedAt',
        'community.id',
        'community.communityName',
      ])
      .getMany();

    if (!type) {
      throw new NotFoundException(`Type with ID ${id} not found`);
    }

    return type;
  }

  /**
   * Si cambia el precio o la comisión, el cambio rige desde effectiveFrom
   * (por defecto hoy, hora de Florida): los servicios anteriores conservan los
   * valores viejos (ver type-rate-history.util) y los informes pasados no cambian.
   */
  async update(id: string, updateTypeDto: UpdateTypeDto, effectiveFrom: string = todayYmd()) {
    const current = await this.typesRepository.findOne({ where: { id } });
    if (!current) {
      throw new NotFoundException(`Type with ID ${id} not found`);
    }

    const type = await this.typesRepository.preload({
      id,
      ...updateTypeDto,
    });

    if (!type) {
      throw new NotFoundException(`Status with ID ${id} not found`);
    }

    if (!rateChanged(current, updateTypeDto)) {
      await this.typesRepository.save(type);
      return type;
    }

    await this.dataSource.transaction(async (manager) => {
      // Servicios anteriores a la vigencia: congelar los valores viejos.
      await manager
        .createQueryBuilder()
        .update(ServicesEntity)
        .set({ typePriceSnapshot: current.price, typeCommissionSnapshot: current.commission })
        .where('type_id = :id', { id })
        .andWhere('date < :from', { from: effectiveFrom })
        .andWhere('type_price_snapshot IS NULL')
        .andWhere('type_commission_snapshot IS NULL')
        .execute();
      // Desde la vigencia: sin congelar, toman los valores nuevos del tipo.
      await manager
        .createQueryBuilder()
        .update(ServicesEntity)
        .set({ typePriceSnapshot: null, typeCommissionSnapshot: null })
        .where('type_id = :id', { id })
        .andWhere('date >= :from', { from: effectiveFrom })
        .execute();
      type.ratesEffectiveFrom = effectiveFrom;
      type.previousPrice = current.price;
      type.previousCommission = current.commission;
      await manager.save(TypesEntity, type);
    });

    return type;
  }

  async remove(id: string) {
    const type = await this.typesRepository.findOne({
      where: { id },
    });

    if (!type) {
      throw new NotFoundException(`Status with ID ${id} not found`);
    }

    return this.typesRepository.remove(type);
  }
}
