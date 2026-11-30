/**
 * Límite simple en memoria por clave (ventana deslizante). Se usa como capa
 * extra por IP en endpoints públicos; los límites del contrato (OTP por
 * teléfono/IP) se cuentan en BD para que valgan entre instancias (blue/green).
 */
export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly limit: number, private readonly windowMs: number) { }

  /** Registra un intento; false si la clave ya superó el límite. */
  hit(key: string, now = Date.now()): boolean {
    const from = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > from);
    if (list.length >= this.limit) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 10_000) this.prune(now);
    return true;
  }

  private prune(now: number) {
    const from = now - this.windowMs;
    for (const [key, list] of this.hits) {
      if (!list.some((t) => t > from)) this.hits.delete(key);
    }
  }
}
