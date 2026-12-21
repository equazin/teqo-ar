import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { avisoDeEnvios, diaEnArgentina, etapaDelDia, fechaCorta, fechaLarga, mensajeDeLaFranja, normalizarFiestas, type DatosDeFiestas } from "@/lib/tienda/fiestas";
import { RANGOS_DE_REGALO, estaEnElRango, resumirPorRango, type FilaParaRegalar } from "@/lib/tienda/regalos";

const SIN_FECHAS: DatosDeFiestas = { limite_navidad: null, despachos_desde: null, limite_reyes: null, ideas_de_regalo: [] };
const CON_FECHAS: DatosDeFiestas = { limite_navidad: "2026-12-19", despachos_desde: "2026-12-29", limite_reyes: "2026-12-30", ideas_de_regalo: [] };

describe("las etapas de las fiestas", () => {
  it("cambian solas por fecha y se apagan el 7 de enero", () => {
    expect(etapaDelDia("2026-12-15")).toBeNull();
    expect(etapaDelDia("2026-12-16")).toBe("navidad");
    expect(etapaDelDia("2026-12-24")).toBe("navidad");
    expect(etapaDelDia("2026-12-25")).toBe("anio");
    expect(etapaDelDia("2026-12-31")).toBe("anio");
    expect(etapaDelDia("2027-01-01")).toBe("reyes");
    expect(etapaDelDia("2027-01-06")).toBe("reyes");
    expect(etapaDelDia("2027-01-07")).toBeNull();
  });

  it("toman el día de la Argentina, no el de quien mira", () => {
    // 25/12 a las 02:30 en UTC todavía es 24/12 a las 23:30 en la Argentina.
    expect(diaEnArgentina(new Date("2026-12-25T02:30:00Z"))).toBe("2026-12-24");
    expect(diaEnArgentina(new Date("2026-12-25T03:00:00Z"))).toBe("2026-12-25");
  });

  it("escriben las fechas como se leen", () => {
    expect(fechaLarga("2026-12-19")).toBe("19 de diciembre");
    expect(fechaLarga("2027-01-03")).toBe("3 de enero");
    expect(fechaCorta("2027-01-03")).toBe("3/1");
  });
});

describe("lo que la tienda dice de los envíos", () => {
  it("sin fechas cargadas no nombra ningún plazo ni muestra el aviso", () => {
    for (const etapa of ["navidad", "anio", "reyes"] as const) {
      const franja = mensajeDeLaFranja(etapa, SIN_FECHAS, "2026-12-20");
      expect(franja.largo).toBe("6 cuotas sin interés con tarjeta de crédito");
      expect(franja.corto).toBe("6 cuotas sin interés");
      expect(avisoDeEnvios(etapa, SIN_FECHAS, "2026-12-20")).toBeNull();
    }
  });

  it("en Navidad dice hasta cuándo pagar y, pasado el plazo, que llega después", () => {
    expect(mensajeDeLaFranja("navidad", CON_FECHAS, "2026-12-17").largo).toBe("Pedidos pagados hasta el 19 de diciembre llegan antes de Navidad");
    expect(mensajeDeLaFranja("navidad", CON_FECHAS, "2026-12-19").corto).toBe("Pedí hasta el 19/12");
    expect(avisoDeEnvios("navidad", CON_FECHAS, "2026-12-19")).toBe("Los pedidos pagados hasta el 19 de diciembre llegan antes de Navidad.");
    // El 20 ya no se llega: la franja vuelve a las cuotas y el aviso lo dice.
    expect(mensajeDeLaFranja("navidad", CON_FECHAS, "2026-12-20").largo).toBe("6 cuotas sin interés con tarjeta de crédito");
    expect(avisoDeEnvios("navidad", CON_FECHAS, "2026-12-20")).toBe("Los pedidos pagados después del 19 de diciembre llegan después de Navidad.");
  });

  it("en fin de año anuncia la fecha de Reyes y desde cuándo se despacha después de Año Nuevo", () => {
    expect(mensajeDeLaFranja("anio", CON_FECHAS, "2026-12-26").largo).toBe("Para Reyes, pedí hasta el 30 de diciembre");
    expect(avisoDeEnvios("anio", CON_FECHAS, "2026-12-26")).toBe("Los pedidos pagados desde el 29 de diciembre salen después de Año Nuevo. Para Reyes, pedí hasta el 30 de diciembre.");
    expect(avisoDeEnvios("anio", { ...SIN_FECHAS, limite_reyes: "2026-12-30" }, "2026-12-26")).toBe("Para Reyes, pedí hasta el 30 de diciembre.");
  });

  it("en Reyes dice hasta cuándo pagar para que llegue antes del 6", () => {
    const datos = { ...SIN_FECHAS, limite_reyes: "2027-01-02" };
    expect(mensajeDeLaFranja("reyes", datos, "2027-01-01").largo).toBe("Pedidos pagados hasta el 2 de enero llegan antes del 6 de enero");
    expect(avisoDeEnvios("reyes", datos, "2027-01-03")).toBe("Los pedidos pagados después del 2 de enero llegan después del 6 de enero.");
  });

  it("descarta lo que no es una fecha o un id", () => {
    expect(normalizarFiestas({ limite_navidad: "pronto", despachos_desde: "2026-12-29", limite_reyes: null, ideas_de_regalo: [12, "x", 3.5, 88] })).toEqual({
      limite_navidad: null,
      despachos_desde: "2026-12-29",
      limite_reyes: null,
      ideas_de_regalo: [12, 88],
    });
    expect(normalizarFiestas(null)).toEqual(SIN_FECHAS);
  });
});

describe("la guía de regalos por presupuesto", () => {
  const fila = (id: number, precio: number, categoria: number, extras: Partial<FilaParaRegalar> = {}): FilaParaRegalar => ({ id, precio_final_ars: precio, categoria_id: categoria, destacado: false, oferta: false, ...extras });

  it("reparte cada precio en un solo rango, con el tope incluido", () => {
    const [hasta50, hasta100, , , masDe500] = RANGOS_DE_REGALO;
    expect(estaEnElRango(50_000, hasta50)).toBe(true);
    expect(estaEnElRango(50_000, hasta100)).toBe(false);
    expect(estaEnElRango(50_001, hasta100)).toBe(true);
    expect(estaEnElRango(500_000, masDe500)).toBe(false);
    expect(estaEnElRango(500_001, masDe500)).toBe(true);
    for (const precio of [1, 49_999, 50_000, 100_000, 250_000, 250_001, 500_000, 9_000_000]) {
      expect(RANGOS_DE_REGALO.filter((r) => estaEnElRango(precio, r))).toHaveLength(1);
    }
  });

  it("cuenta todo lo que hay en el rango y elige muestras de categorías distintas", () => {
    const filas = [
      fila(1, 40_000, 10, { destacado: true }),
      fila(2, 45_000, 10, { destacado: true }),
      fila(3, 30_000, 11),
      fila(4, 20_000, 99), // no es de lo que se suele regalar
      fila(5, 70_000, 10),
    ];
    const [hasta50, hasta100] = resumirPorRango(filas, { paraRegalar: new Set([10, 11]), ideas: [], porRango: 2 });
    expect(hasta50.total).toBe(4);
    // El destacado de mayor precio primero, y después otra categoría antes que repetir la misma.
    expect(hasta50.muestras).toEqual([2, 3]);
    expect(hasta100.total).toBe(1);
    expect(hasta100.muestras).toEqual([5]);
  });

  it("pone primero las ideas de regalo elegidas en el panel", () => {
    const filas = [fila(1, 40_000, 10, { destacado: true, oferta: true }), fila(2, 10_000, 99), fila(3, 12_000, 99)];
    const [hasta50] = resumirPorRango(filas, { paraRegalar: new Set([10]), ideas: [3, 2], porRango: 2 });
    expect(hasta50.muestras).toEqual([3, 2]);
  });

  it("completa con lo que haya cuando no alcanzan las categorías", () => {
    const filas = [fila(1, 40_000, 10), fila(2, 30_000, 10), fila(3, 20_000, 10)];
    const [hasta50] = resumirPorRango(filas, { paraRegalar: new Set([10]), ideas: [], porRango: 3 });
    expect(hasta50.muestras).toEqual([1, 2, 3]);
  });
});
