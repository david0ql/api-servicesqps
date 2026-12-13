export interface FixedShareholderConfig {
  name: string;
  percentage: number;
}

export interface PayoutReserveSplitConfig {
  paymentRatio: number;
  reserveRatio: number;
}

/**
 * Vendedor global: gana `rate` de lo facturado (servicios + extras) de TODOS los
 * complex, sin tener complex asignados, para servicios con fecha >= `from`.
 */
export interface GlobalVendorConfig {
  vendorUserId: string;
  rate: number;
  from: string;
}

interface TenantReportsConfig {
  logoPath: string;
  shareholderModel: 'main-dynamic' | 'fixed';
  fixedShareholders?: FixedShareholderConfig[];
  payoutReserveSplit?: PayoutReserveSplitConfig;
  netProfitColumnLabel?: string;
  globalVendors?: GlobalVendorConfig[];
  /**
   * HISTÓRICO: el % ahora se pone en cada complex (community_vendors). Esto solo se usa
   * para pasar los complex del modelo anterior y para pestañas viejas de la web.
   * Puede ser un historial [{ from: 'YYYY-MM-DD', rate }] para no tocar reportes pasados.
   */
  vendorRates?: Record<string, number | Array<{ from: string; rate: number }>>;
}

export interface TenantConfig {
  id: string;
  reports: TenantReportsConfig;
}

const MAIN_TENANT_CONFIG: TenantConfig = {
  id: 'main',
  reports: {
    logoPath: 'src/assets/brands/main/logo.png',
    shareholderModel: 'main-dynamic',
    // Diego Pinto (Vendedor, user 249): 20% de lo facturado, solo de los complex
    // que tenga asignados como vendedor. Reemplaza el 20% como accionista.
    // Felix Estevez (Vendedor, user 250): 10% (por defecto) hasta el 06/12/2026 y
    // 20% desde la semana del 07/12/2026 (pedido de Felix). Los reportes pasados no cambian.
    vendorRates: {
      '249': 0.20,
      '250': [
        { from: '2026-09-07', rate: 0.10 },
        { from: '2026-12-07', rate: 0.20 },
      ],
    },
  },
};

const VENTPRO_TENANT_CONFIG: TenantConfig = {
  id: 'ventpro',
  reports: {
    logoPath: 'src/assets/brands/ventpro/logo.png',
    shareholderModel: 'fixed',
    fixedShareholders: [
      { name: 'Diego Pinto', percentage: 0.3333 },
      { name: 'Felix Estevez', percentage: 0.3333 },
      { name: 'Felix Mendoza', percentage: 0.3334 },
    ],
    payoutReserveSplit: {
      paymentRatio: 0.6,
      reserveRatio: 0.4,
    },
    netProfitColumnLabel: 'Ganancia Neta (33.33%)',
  },
};

const TENANT_CONFIGS: Record<string, TenantConfig> = {
  main: MAIN_TENANT_CONFIG,
  servicesqps: MAIN_TENANT_CONFIG,
  default: MAIN_TENANT_CONFIG,
  ventpro: VENTPRO_TENANT_CONFIG,
};

export function getTenantConfig(rawTenantId?: string): TenantConfig {
  const tenantId = String(rawTenantId || 'main').trim().toLowerCase();
  return TENANT_CONFIGS[tenantId] ?? MAIN_TENANT_CONFIG;
}
