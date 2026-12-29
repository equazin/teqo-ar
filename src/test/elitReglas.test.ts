import { describe, expect, it } from "vitest";

import { costoDeElit, impuestoInternoDeElit } from "../../api/_shared/elitReglas";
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
