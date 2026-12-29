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
