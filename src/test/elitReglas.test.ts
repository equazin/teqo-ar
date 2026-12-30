import { describe, expect, it } from "vitest";

import {
  alNoEncontrarEnElit,
  costoDeElit,
  filasPorCodigoDeElit,
  HORAS_SIN_NOTICIAS_DE_ELIT,
  impuestoInternoDeElit,
} from "../../api/_shared/elitReglas";
import { camposDeElit } from "../../api/_shared/elitServidor";

// Los números de estas pruebas son inventados: no son precios ni costos de ningún producto real.

describe("el impuesto interno de ELIT", () => {
  it("llega en porcentaje y se lee como fracción del precio", () => {
    expect(impuestoInternoDeElit(23.46)).toBeCloseTo(0.2346, 6);
    expect(impuestoInternoDeElit(10.5)).toBeCloseTo(0.105, 6);
  });

  it("si llegara como fracción vale tal cual", () => {
    expect(impuestoInternoDeElit(0.2346)).toBeCloseTo(0.2346, 6);
  });

  it("sin dato, en cero, negativo o fuera de rango no suma nada", () => {
    for (const valor of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, 100.01, 2346]) {
      expect(impuestoInternoDeElit(valor)).toBe(0);
    }
  });
});

describe("el costo de un producto de ELIT", () => {
  it("es el precio más el impuesto interno, sin IVA", () => {
    expect(costoDeElit(100, 23.46)).toBe(123.46);
    expect(costoDeElit(200, 10.5)).toBe(221);
  });

  it("sin impuesto interno es el precio, sin tocarlo", () => {
    expect(costoDeElit(12.345678, 0)).toBe(12.345678);
  });

  it("pasa a la fila del proveedor en dólares", () => {
    const campos = camposDeElit({ id: 1, precio: 100, impuesto_interno: 23.46, moneda: 2, stock_total: 3 });
    expect(campos.cost_price).toBe(123.46);
    expect(campos.source_cost_price).toBe(123.46);
    expect(campos.source_currency).toBe("USD");
  });

  it("con el precio en pesos suma el impuesto antes de pasar a dólares", () => {
    const campos = camposDeElit({ id: 2, precio: 150000, impuesto_interno: "10,5", moneda: 1, cotizacion: 1500, stock_total: 1 });
    expect(campos.source_cost_price).toBe(165750);
    expect(campos.cost_price).toBe(110.5);
    expect(campos.source_currency).toBe("ARS");
  });

  it("un producto sin impuesto interno queda como antes", () => {
    const campos = camposDeElit({ id: 3, precio: 80, moneda: 2, stock_total: 0, nivel_stock: "alto" });
    expect(campos.cost_price).toBe(80);
    expect(campos.source_cost_price).toBe(80);
    expect(campos.stock_available).toBe(1);
  });
});

describe("un producto que ELIT ya no encuentra", () => {
  const ahora = new Date("2026-03-10T12:00:00Z");
  const hace = (horas: number) => new Date(ahora.getTime() - horas * 60 * 60_000).toISOString();

  it("con stock y confirmado hace poco se deja como está", () => {
    expect(alNoEncontrarEnElit({ stock_available: 5, last_synced_at: hace(21) }, ahora)).toBe("esperar");
    expect(alNoEncontrarEnElit({ stock_available: 5, last_synced_at: hace(HORAS_SIN_NOTICIAS_DE_ELIT) }, ahora)).toBe("esperar");
  });

  it("con stock y más de 48 horas sin confirmarse queda sin stock", () => {
    expect(alNoEncontrarEnElit({ stock_available: 5, last_synced_at: hace(HORAS_SIN_NOTICIAS_DE_ELIT + 1) }, ahora)).toBe("sin_stock");
    expect(alNoEncontrarEnElit({ stock_available: 1, last_synced_at: hace(24 * 15) }, ahora)).toBe("sin_stock");
  });

  it("si nunca se confirmó, o la fecha no se puede leer, queda sin stock", () => {
    expect(alNoEncontrarEnElit({ stock_available: 3, last_synced_at: null }, ahora)).toBe("sin_stock");
    expect(alNoEncontrarEnElit({ stock_available: 3 }, ahora)).toBe("sin_stock");
    expect(alNoEncontrarEnElit({ stock_available: 3, last_synced_at: "sin fecha" }, ahora)).toBe("sin_stock");
  });

  it("si ya estaba sin stock solo se anota la revisión, aunque sea reciente", () => {
    expect(alNoEncontrarEnElit({ stock_available: 0, last_synced_at: hace(21) }, ahora)).toBe("sin_stock");
    expect(alNoEncontrarEnElit({ stock_available: null, last_synced_at: hace(1) }, ahora)).toBe("sin_stock");
  });
});

describe("productos vinculados al mismo código de ELIT", () => {
  it("quedan juntos, sin que uno tape al otro", () => {
    const grupos = filasPorCodigoDeElit([
      { product_id: 1, external_id: "500" },
      { product_id: 2, external_id: "501" },
      { product_id: 3, external_id: "500" },
      { product_id: 4, external_id: null },
    ]);
    expect(grupos.size).toBe(2);
    expect(grupos.get("500")?.map((f) => f.product_id)).toEqual([1, 3]);
    expect(grupos.get("501")?.map((f) => f.product_id)).toEqual([2]);
  });
});
