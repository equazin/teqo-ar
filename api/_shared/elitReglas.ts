/**
 * Reglas de ELIT que comparten la sincronización automática (api/_shared/elitServidor.ts) y la del panel
 * (src/lib/api/elitSync.ts), sin red ni entorno.
 *
 * ELIT informa el precio de cada producto sin impuestos y, aparte, el IVA y el impuesto interno, los dos en
 * porcentaje. El IVA queda como la alícuota del producto. El impuesto interno es parte del costo, porque no se
 * recupera como el IVA: se suma al precio, igual que en AIR (api/_shared/airReglas.ts). Es cero en casi todo el
 * catálogo y pesa en parlantes y otros electrónicos; sin sumarlo, esos productos salen a la venta por debajo de
 * lo que cuestan.
 */

/**
 * La alícuota del impuesto interno como fracción del precio. ELIT la manda en porcentaje, como el IVA (23.46 es el
 * 23,46 %); por si llegara como fracción, un valor menor que 1 se toma tal cual. Fuera de 0 a 100 no es una
 * alícuota y no se suma nada.
 */
export function impuestoInternoDeElit(valor: number): number {
  if (!Number.isFinite(valor) || valor <= 0 || valor > 100) return 0;
  return valor < 1 ? valor : valor / 100;
}

/** El costo sin IVA de un producto, en la moneda de su precio: el precio más su impuesto interno. */
export function costoDeElit(precio: number, impuestoInterno: number): number {
  const interno = impuestoInternoDeElit(impuestoInterno);
  return interno > 0 ? Number((precio * (1 + interno)).toFixed(4)) : precio;
}

/** Horas sin que ELIT confirme un producto para dejarlo sin stock cuando tampoco lo encuentra por su id. Igual que AIR. */
export const HORAS_SIN_NOTICIAS_DE_ELIT = 48;

/**
 * Qué hacer con una fila vinculada cuando ELIT contesta que no tiene ese producto: la consulta por id volvió sin
 * él. Una fila llega a esa consulta cuando ELIT lleva más de 20 horas sin informarla entre sus cambios.
 * - Ya está sin stock: "sin_stock". Solo se anota la revisión, para volver a preguntar recién en el próximo repaso.
 * - Tiene stock y lleva más de 48 horas sin confirmarse, o nunca se confirmó: "sin_stock". Conserva el costo y deja
 *   de ofrecerse, para no vender algo que ELIT dejó de informar. Si ELIT lo vuelve a informar, se actualiza como
 *   cualquier otro.
 * - Tiene stock y la última confirmación es reciente: "esperar". No se toca y se pregunta de nuevo en la próxima
 *   corrida.
 */
export function alNoEncontrarEnElit(
  fila: { stock_available?: number | null; last_synced_at?: string | null },
  ahora: Date,
): "sin_stock" | "esperar" {
  if ((fila.stock_available ?? 0) <= 0) return "sin_stock";
  const confirmada = fila.last_synced_at ? Date.parse(fila.last_synced_at) : Number.NaN;
  if (!Number.isFinite(confirmada)) return "sin_stock";
  return ahora.getTime() - confirmada > HORAS_SIN_NOTICIAS_DE_ELIT * 60 * 60_000 ? "sin_stock" : "esperar";
}

/**
 * Las filas vinculadas, agrupadas por su código de ELIT. Dos productos de la tienda pueden estar vinculados al mismo
 * producto de ELIT (repetidos, o cargados dos veces): cada lectura se aplica a todas las filas de ese código. Con
 * una sola fila por código, la otra quedaría para siempre con el costo y el stock de la última vez.
 */
export function filasPorCodigoDeElit<T extends { external_id: string | null }>(filas: readonly T[]): Map<string, T[]> {
  const porCodigo = new Map<string, T[]>();
  for (const fila of filas) {
    if (!fila.external_id) continue;
    const codigo = String(fila.external_id);
    const mismas = porCodigo.get(codigo);
    if (mismas) mismas.push(fila);
    else porCodigo.set(codigo, [fila]);
  }
  return porCodigo;
}
