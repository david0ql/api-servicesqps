import { BadRequestException } from '@nestjs/common';

/**
 * Para iniciar un servicio la cleaner debe estar en el complex: a 0.5 millas o
 * menos de su ubicación (pedido de Felix, 13/12/2026). START_MAX_MILES lo
 * cambia; 0 lo apaga.
 */
export const DEFAULT_START_MAX_MILES = 0.5;
const METERS_PER_MILE = 1609.344;
/** El GPS informa su propio error: se descuenta, con tope para que no sea una puerta abierta. */
const MAX_ACCURACY_METERS = 150;

export const startMaxMiles = (): number => {
  const raw = (process.env.START_MAX_MILES ?? '').trim();
  const n = Number(raw);
  return raw === '' || !Number.isFinite(n) || n < 0 ? DEFAULT_START_MAX_MILES : n;
};

export const distanceMeters = (a: { lat: number; lng: number }, b: { lat: number; lng: number }): number => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** null si el complex no tiene ubicación puesta: no hay contra qué comparar. */
const communityPoint = (community?: { latitude?: unknown; longitude?: unknown } | null) => {
  const lat = Number(community?.latitude ?? NaN);
  const lng = Number(community?.longitude ?? NaN);
  return Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0) ? { lat, lng } : null;
};

export const assertNearCommunity = (
  position: { latitude: number; longitude: number; accuracy?: number | null },
  community?: { latitude?: unknown; longitude?: unknown; communityName?: string | null } | null,
  maxMiles = startMaxMiles(),
): void => {
  const point = communityPoint(community);
  if (!point || maxMiles <= 0) return;
  const meters = distanceMeters({ lat: position.latitude, lng: position.longitude }, point);
  const margin = Math.min(Math.max(Number(position.accuracy) || 0, 0), MAX_ACCURACY_METERS);
  if (meters - margin <= maxMiles * METERS_PER_MILE) return;

  const miles = Math.round((meters / METERS_PER_MILE) * 10) / 10;
  throw new BadRequestException({
    statusCode: 400,
    code: 'TOO_FAR_TO_START',
    distanceMiles: miles,
    maxMiles,
    // Las apps viejas muestran este texto tal cual.
    message: `Estás a ${miles} millas de ${community?.communityName || 'el complex'}. Debes estar en el complex para iniciar el servicio.`,
  });
};
