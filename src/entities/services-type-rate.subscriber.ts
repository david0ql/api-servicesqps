import { EntitySubscriberInterface, EventSubscriber } from 'typeorm';

import { ServicesEntity } from './services.entity';
import { applyTypeRateSnapshot } from '../api/types/type-rate-history.util';

/**
 * Todo el código (informes, app, web) lee service.type.price / .commission.
 * Al cargar un servicio con su tipo, si tiene precio/comisión congelados
 * (type_price_snapshot / type_commission_snapshot) se usan esos: así un cambio
 * de valores del tipo no altera servicios ni informes anteriores.
 */
@EventSubscriber()
export class ServicesTypeRateSubscriber implements EntitySubscriberInterface<ServicesEntity> {
  listenTo() {
    return ServicesEntity;
  }

  afterLoad(entity: ServicesEntity) {
    applyTypeRateSnapshot(entity);
  }
}
