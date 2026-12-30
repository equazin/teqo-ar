import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { DEPOSITOS_DE_AIR } from "../../api/_shared/airReglas";
import { claveDerivada, claveDesdeBase64, firmaCon, valorAlAzar } from "../../api/_shared/cifrado";
import * as reglas from "../../api/_shared/mercadolibreReglas";
import {
  buscarPrecioSugerido,
  calcularGanancia,
  costoDeAirEnPesos,
  faltantesDe,
  gananciaDeLaCotizacion,
  precioInicial,
  PrecioInvalido,
  proximoPrecio,
  redondearHaciaArriba,
  sePuedeCotizar,
  type AjustesDeMercadoLibre,
  type ContextoDeLosProductos,
  type CostoDeAir,
  type CotizacionDeVenta,
  type DatosDeGanancia,
  type DatosDelPrecio,
  type DatosDelProducto,
  type DatosDeStock,
  type FilaDeCuenta,
  type FilaDeProducto,
  type Ganancia,
  type MedidasDeEnvio,
  type PedidoDeCotizacion,
  type PedidoGuardado,
  type ProductoParaPublicar,
} from "../../api/_shared/mercadolibreReglas";

/**
 * La ganancia de Mercado Libre (docs/plan-mercadolibre.md, sección 4): la cuenta con y sin IVA, que los términos cierren
 * con "Te queda", los estados contra objetivo y mínima, el precio sugerido y qué le falta a un producto. Más abajo, el
 * stock publicable, el state, los lectores de Mercado Libre, el producto como lo ve el panel y los pedidos del módulo.
 */

/** US$ 40 a $ 1.500: $ 60.000 sin IVA, $ 72.600 con 21 % y $ 66.300 con 10,5 %. */
const COSTO: CostoDeAir = { costo: 40, interno: 0, moneda: "USD", ivaPct: 21, dolar: 1500 };

/** Precio de $ 100.000 con cargo de $ 13.000, envío de $ 5.000, 3 % + 1 % de impuestos y $ 500 de embalaje. */
const DATOS: DatosDeGanancia = {
  precio: 10_000_000,
  cargo: 1_300_000,
  envio: 500_000,
  costo: COSTO,
  criterio: "con_iva",
  iibbPct: 3,
  otrosImpuestosPct: 1,
  publicidadPct: 0,
  embalaje: 50_000,
  objetivoPct: 20,
  minimaPct: 10,
};

const cierra = (g: Ganancia) => g.ingreso - g.cargo - g.envio - g.impuestos - g.publicidad - g.costo - g.embalaje;

describe("calcularGanancia", () => {
  it("con IVA: el ingreso es el precio, los cargos van como se cobran y el costo lleva el IVA de Air", () => {
    expect(calcularGanancia(DATOS)).toEqual({
      criterio: "con_iva",
      ingreso: 10_000_000,
      cargo: 1_300_000,
      envio: 500_000,
      impuestos: 400_000,
      publicidad: 0,
      costo: 7_260_000,
      embalaje: 50_000,
      ganancia: 490_000,
      gananciaPct: 4.9,
      estado: "bajo_la_minima",
    });
  });

  it("sin IVA: precio y costo sin el IVA del producto; cargo, envío y embalaje sin 21 %", () => {
    expect(calcularGanancia({ ...DATOS, criterio: "sin_iva" })).toEqual({
      criterio: "sin_iva",
      ingreso: 8_264_463,
      cargo: 1_074_380,
      envio: 413_223,
      impuestos: 400_000,
      publicidad: 0,
      costo: 6_000_000,
      embalaje: 41_322,
      ganancia: 335_538,
      gananciaPct: 4.06,
      estado: "bajo_la_minima",
    });
  });

  it("con IVA de 10,5 % cambia el costo con IVA y el precio sin IVA, no los cargos", () => {
    const costo = { ...COSTO, ivaPct: 10.5 };
    const conIva = calcularGanancia({ ...DATOS, costo });
    expect(conIva.costo).toBe(6_630_000);
    expect(conIva.ganancia).toBe(1_120_000);
    expect(conIva.gananciaPct).toBe(11.2);
    expect(conIva.estado).toBe("bajo_el_objetivo");

    const sinIva = calcularGanancia({ ...DATOS, costo, criterio: "sin_iva" });
    expect(sinIva.ingreso).toBe(9_049_774);
    expect(sinIva.costo).toBe(6_000_000);
    expect(sinIva.cargo).toBe(1_074_380);
    expect(sinIva.envio).toBe(413_223);
    expect(sinIva.ganancia).toBe(9_049_774 - 1_074_380 - 413_223 - 400_000 - 6_000_000 - 41_322);
  });

  it("los impuestos estimados van sobre el precio con IVA en los dos criterios", () => {
    expect(calcularGanancia({ ...DATOS, iibbPct: 3.5, otrosImpuestosPct: 1.2 }).impuestos).toBe(470_000);
    expect(calcularGanancia({ ...DATOS, iibbPct: 3.5, otrosImpuestosPct: 1.2, criterio: "sin_iva" }).impuestos).toBe(470_000);
    expect(calcularGanancia({ ...DATOS, iibbPct: 0, otrosImpuestosPct: 0 }).impuestos).toBe(0);
  });

  it("el impuesto interno se suma sin IVA en los dos criterios", () => {
    // US$ 40 más US$ 8 de interno a $ 1.500: el IVA va solo sobre los 40.
    const costo = { ...COSTO, interno: 8 };
    expect(costoDeAirEnPesos(costo, "con_iva")).toBe(8_460_000);
    expect(costoDeAirEnPesos(costo, "sin_iva")).toBe(7_200_000);
    expect(calcularGanancia({ ...DATOS, costo }).costo).toBe(8_460_000);
  });

  it("un costo en pesos no pasa por el dólar", () => {
    const costo: CostoDeAir = { costo: 60_000, interno: 1_000.5, moneda: "ARS", ivaPct: 21, dolar: null };
    expect(costoDeAirEnPesos(costo, "con_iva")).toBe(7_360_050);
    expect(costoDeAirEnPesos(costo, "sin_iva")).toBe(6_100_050);
    expect(costoDeAirEnPesos({ ...costo, dolar: 1500 }, "con_iva")).toBe(7_360_050);
  });

  it("un costo en dólares sin cotización no se calcula", () => {
    for (const dolar of [null, 0, -1, Number.NaN]) expect(() => costoDeAirEnPesos({ ...COSTO, dolar }, "con_iva")).toThrow(/^dolar:/);
    expect(() => costoDeAirEnPesos({ ...COSTO, moneda: "EUR" as "USD" }, "con_iva")).toThrow(/^moneda:/);
  });

  it("usa los cuatro decimales del costo", () => {
    // US$ 21,5312 a $ 1.500 son $ 32.296,80.
    expect(costoDeAirEnPesos({ ...COSTO, costo: 21.5312 }, "sin_iva")).toBe(3_229_680);
  });

  describe("la publicidad", () => {
    it("en 0 la cuenta da lo mismo que sin ella", () => {
      for (const criterio of ["con_iva", "sin_iva"] as const) {
        const g = calcularGanancia({ ...DATOS, criterio, publicidadPct: 0 });
        expect(g.publicidad).toBe(0);
        expect(g.ganancia).toBe(g.ingreso - g.cargo - g.envio - g.impuestos - g.costo - g.embalaje);
      }
    });

    it("con un porcentaje se resta como un costo más, en su propio campo", () => {
      const sin = calcularGanancia(DATOS);
      const con = calcularGanancia({ ...DATOS, publicidadPct: 2.5 });
      expect(con).toEqual({ ...sin, publicidad: 250_000, ganancia: sin.ganancia - 250_000, gananciaPct: 2.4 });
      expect(cierra(con)).toBe(con.ganancia);
      // Puede hacer que un producto que ganaba pierda.
      expect(calcularGanancia({ ...DATOS, publicidadPct: 5 })).toMatchObject({ publicidad: 500_000, ganancia: -10_000, estado: "pierde" });
    });

    it("sin IVA se trata como el cargo por venta: se le quita el 21 %", () => {
      const g = calcularGanancia({ ...DATOS, criterio: "sin_iva", publicidadPct: 2.5 });
      expect(g.publicidad).toBe(206_612);
      expect(cierra(g)).toBe(g.ganancia);
    });

    it("un porcentaje negativo se rechaza", () => {
      expect(() => calcularGanancia({ ...DATOS, publicidadPct: -1 })).toThrow(/^publicidadPct:/);
    });
  });

  it("el costo en pesos se redondea al centavo", () => {
    // US$ 12,34 con 10,5 % son 1363,57 centavos de dólar; a $ 1.560,50 dan 2.127.851,0 centavos.
    expect(costoDeAirEnPesos({ costo: 12.34, interno: 0, moneda: "USD", ivaPct: 10.5, dolar: 1560.5 }, "con_iva")).toBe(2_127_851);
    expect(costoDeAirEnPesos({ costo: 12.33, interno: 0, moneda: "USD", ivaPct: 21, dolar: 1560.55 }, "sin_iva")).toBe(1_924_158);
  });

  it("los términos devueltos suman exacto a la ganancia, con cualquier combinación", () => {
    let casos = 0;
    for (const criterio of ["con_iva", "sin_iva"] as const) {
      for (const ivaPct of [10.5, 21]) {
        for (const precio of [99_999, 1_234_567, 10_000_001, 87_654_321]) {
          for (const cargo of [0, 12_345, 1_600_049]) {
            for (const envio of [0, 733_333]) {
              for (const iibbPct of [0, 3.5, 4.75]) {
                const g = calcularGanancia({
                  ...DATOS,
                  criterio,
                  precio,
                  cargo,
                  envio,
                  iibbPct,
                  otrosImpuestosPct: 1.2,
                  publicidadPct: 1.75,
                  embalaje: 33_333,
                  costo: { costo: 12.37, interno: 0.13, moneda: "USD", ivaPct, dolar: 1560.55 },
                });
                expect(cierra(g)).toBe(g.ganancia);
                for (const termino of [g.ingreso, g.cargo, g.envio, g.impuestos, g.publicidad, g.costo, g.embalaje, g.ganancia]) {
                  expect(Number.isSafeInteger(termino)).toBe(true);
                }
                casos += 1;
              }
            }
          }
        }
      }
    }
    expect(casos).toBe(288);
  });

  describe("estados contra un objetivo de 20 % y una mínima de 10 %", () => {
    // Precio de $ 10.000 y costo de $ 6.050 con IVA: quedan $ 3.950 menos el cargo.
    const base: DatosDeGanancia = {
      ...DATOS,
      precio: 1_000_000,
      envio: 0,
      embalaje: 0,
      iibbPct: 0,
      otrosImpuestosPct: 0,
      costo: { costo: 5, interno: 0, moneda: "USD", ivaPct: 21, dolar: 1000 },
    };
    const casos: [string, number, number, number, Ganancia["estado"]][] = [
      ["justo el objetivo cumple", 195_000, 200_000, 20, "cumple"],
      ["por encima del objetivo cumple", 100_000, 295_000, 29.5, "cumple"],
      ["un centavo menos que el objetivo queda bajo el objetivo", 195_001, 199_999, 19.99, "bajo_el_objetivo"],
      ["justo la mínima queda bajo el objetivo", 295_000, 100_000, 10, "bajo_el_objetivo"],
      ["un centavo menos que la mínima queda bajo la mínima", 295_001, 99_999, 9.99, "bajo_la_minima"],
      ["quedar en cero no es perder", 395_000, 0, 0, "bajo_la_minima"],
      ["un centavo abajo de cero pierde", 395_001, -1, -0.01, "pierde"],
      ["una ganancia negativa pierde", 500_000, -105_000, -10.5, "pierde"],
    ];
    it.each(casos)("%s", (_nombre, cargo, ganancia, gananciaPct, estado) => {
      const g = calcularGanancia({ ...base, cargo });
      expect(g.ganancia).toBe(ganancia);
      expect(g.gananciaPct).toBe(gananciaPct);
      expect(g.estado).toBe(estado);
    });

    it("usa el objetivo y la mínima que llegan, no valores fijos", () => {
      expect(calcularGanancia({ ...base, cargo: 295_000, objetivoPct: 10, minimaPct: 5 }).estado).toBe("cumple");
      expect(calcularGanancia({ ...base, cargo: 195_000, objetivoPct: 25, minimaPct: 20 }).estado).toBe("bajo_el_objetivo");
      expect(calcularGanancia({ ...base, cargo: 195_000, objetivoPct: 30, minimaPct: 20.5 }).estado).toBe("bajo_la_minima");
    });

    it("el porcentaje se corta hacia abajo: nunca muestra un objetivo que no se cumple", () => {
      // $ 1.999,96 sobre $ 10.000 son 19,9996 %.
      const g = calcularGanancia({ ...base, cargo: 195_004 });
      expect(g.gananciaPct).toBe(19.99);
      expect(g.estado).toBe("bajo_el_objetivo");
    });

    it("justo el porcentaje pedido cumple con cualquier porcentaje de dos decimales", () => {
      // 0,07 × 10.000 en coma flotante da más que 700: comparar así dejaría afuera una ganancia que llega justo.
      for (let centesimos = 1; centesimos < 10_000; centesimos += 1) {
        const g = calcularGanancia({ ...base, costo: { ...base.costo, costo: 0 }, cargo: 1_000_000 - centesimos * 100, objetivoPct: centesimos / 100, minimaPct: 0 });
        if (g.estado !== "cumple" || g.gananciaPct !== centesimos / 100) throw new Error(`no cumple justo en ${centesimos / 100} %`);
      }
    });

    it("sin IVA, el porcentaje es sobre el precio sin IVA", () => {
      // Ingreso de $ 8.264,46; costo de $ 5.000; cargo de $ 1.000 con IVA, $ 826,45 sin IVA.
      const g = calcularGanancia({ ...base, criterio: "sin_iva", cargo: 100_000 });
      expect(g.ingreso).toBe(826_446);
      expect(g.ganancia).toBe(826_446 - 82_645 - 500_000);
      // 2.438,01 sobre 8.264,46 son 29,4999 %.
      expect(g.gananciaPct).toBe(29.49);
      expect(g.estado).toBe("cumple");
    });
  });

  it("rechaza datos que no son montos o porcentajes", () => {
    expect(() => calcularGanancia({ ...DATOS, precio: 0 })).toThrow(PrecioInvalido);
    expect(() => calcularGanancia({ ...DATOS, precio: 1000.5 })).toThrow(/^precio:/);
    expect(() => calcularGanancia({ ...DATOS, cargo: -1 })).toThrow(/^cargo:/);
    expect(() => calcularGanancia({ ...DATOS, envio: Number.NaN })).toThrow(/^envio:/);
    expect(() => calcularGanancia({ ...DATOS, iibbPct: -3 })).toThrow(/^iibbPct:/);
    expect(() => calcularGanancia({ ...DATOS, costo: { ...COSTO, costo: -1 } })).toThrow(/^costo:/);
    expect(() => calcularGanancia({ ...DATOS, costo: { ...COSTO, interno: Number.NaN } })).toThrow(/^interno:/);
  });
});

/** Costo de $ 6.050 con IVA ($ 5.000 sin IVA), sin impuestos ni embalaje, objetivo de 20 %. */
const PRECIO: DatosDelPrecio = {
  costo: { costo: 5, interno: 0, moneda: "USD", ivaPct: 21, dolar: 1000 },
  criterio: "con_iva",
  iibbPct: 0,
  otrosImpuestosPct: 0,
  publicidadPct: 0,
  embalaje: 0,
  objetivoPct: 20,
  minimaPct: 10,
  redondeoPesos: 1,
};

/** El redondeo de la tienda es un número de pesos (`redondeo_pesos`), de 1 a 100.000. */
const REDONDEOS = [1, 10, 100, 1000, 2500];

describe("redondearHaciaArriba", () => {
  it("lleva al múltiplo de arriba y deja quieto el que ya lo es", () => {
    expect(redondearHaciaArriba(902_985, 1)).toBe(903_000);
    expect(redondearHaciaArriba(903_000, 1)).toBe(903_000);
    expect(redondearHaciaArriba(903_001, 2500)).toBe(1_000_000);
    expect(redondearHaciaArriba(1, 100_000)).toBe(10_000_000);
  });

  it("rechaza un redondeo que la tienda no admite", () => {
    for (const redondeo of [0, -10, 1.5, 100_001, Number.NaN]) expect(() => redondearHaciaArriba(1, redondeo)).toThrow(/^redondeoPesos:/);
  });
});

describe("precioInicial", () => {
  it("sin cargos ni envío, es el costo sobre lo que no se lleva el objetivo", () => {
    // 6.050 ÷ 0,80 = 7.562,50
    expect(precioInicial(PRECIO)).toBe(756_300);
  });

  it("redondea hacia arriba con el redondeo de la tienda", () => {
    // 6.050 ÷ (1 − 0,13 − 0,20) = 9.029,85
    const supuestos = { cargoPct: 13, cargoFijo: 0, envio: 0 };
    expect(precioInicial({ ...PRECIO, redondeoPesos: 1 }, supuestos)).toBe(903_000);
    expect(precioInicial({ ...PRECIO, redondeoPesos: 10 }, supuestos)).toBe(903_000);
    expect(precioInicial({ ...PRECIO, redondeoPesos: 100 }, supuestos)).toBe(910_000);
    expect(precioInicial({ ...PRECIO, redondeoPesos: 1000 }, supuestos)).toBe(1_000_000);
  });

  it("una cuenta que da justo no sube un escalón de más", () => {
    // (6.050 + 650) ÷ 0,67 = 10.000 exactos
    for (const redondeoPesos of REDONDEOS) {
      expect(precioInicial({ ...PRECIO, redondeoPesos }, { cargoPct: 13, cargoFijo: 0, envio: 65_000 })).toBe(1_000_000);
    }
    expect(calcularGanancia({ ...PRECIO, precio: 1_000_000, cargo: 130_000, envio: 65_000 }).estado).toBe("cumple");
  });

  it("suma el cargo fijo, el envío, el embalaje y los impuestos", () => {
    // (6.050 + 650 + 300 + 100) ÷ (1 − 0,13 − 0,035 − 0,012 − 0,20) = 7.100 ÷ 0,623 = 11.396,47
    const datos = { ...PRECIO, embalaje: 10_000, iibbPct: 3.5, otrosImpuestosPct: 1.2 };
    expect(precioInicial(datos, { cargoPct: 13, cargoFijo: 30_000, envio: 65_000 })).toBe(1_139_700);
  });

  it("la publicidad sube el precio como un porcentaje más del cargo", () => {
    // 6.050 ÷ (1 − 0,13 − 0,05 − 0,20) = 9.758,06
    const datos = { ...PRECIO, publicidadPct: 5 };
    expect(precioInicial(datos, { cargoPct: 13, cargoFijo: 0, envio: 0 })).toBe(975_900);
    expect(calcularGanancia({ ...datos, precio: 975_900, cargo: 126_867, envio: 0 }).estado).toBe("cumple");
    expect(calcularGanancia({ ...datos, precio: 975_800, cargo: 126_854, envio: 0 }).estado).toBe("bajo_el_objetivo");
    // Sin IVA, a la publicidad se le quita el 21 % igual que al cargo: 5.000 × 1,21 ÷ 0,62.
    expect(precioInicial({ ...datos, criterio: "sin_iva" }, { cargoPct: 13, cargoFijo: 0, envio: 0 })).toBe(975_900);
  });

  it("sin IVA despeja con el precio sin el IVA del producto y los cargos sin 21 %", () => {
    // 5.000 ÷ (0,80 ÷ 1,21 − 0,13 ÷ 1,21) = 5.000 × 1,21 ÷ 0,67 = 9.029,85
    expect(precioInicial({ ...PRECIO, criterio: "sin_iva" }, { cargoPct: 13, cargoFijo: 0, envio: 0 })).toBe(903_000);
    // Con 10,5 %: 5.000 ÷ (0,80 ÷ 1,105 − 0,13 ÷ 1,21) = 8.109,79
    const costo = { ...PRECIO.costo, ivaPct: 10.5 };
    expect(precioInicial({ ...PRECIO, costo, criterio: "sin_iva" }, { cargoPct: 13, cargoFijo: 0, envio: 0 })).toBe(811_000);
  });

  it("es el menor precio que cumple cuando los cargos son los supuestos", () => {
    let casos = 0;
    for (const redondeoPesos of REDONDEOS) {
      for (const costo of [1.37, 5, 43.21, 987.65]) {
        for (const cargoPct of [0, 13, 29]) {
          for (const iibbPct of [0, 4]) {
            for (const envio of [0, 733_300]) {
              const datos: DatosDelPrecio = { ...PRECIO, redondeoPesos, iibbPct, embalaje: 20_000, costo: { ...PRECIO.costo, costo, dolar: 1560 } };
              const precio = precioInicial(datos, { cargoPct, cargoFijo: 90_000, envio });
              const a = (p: number) => calcularGanancia({ ...datos, precio: p, cargo: (p * cargoPct) / 100 + 90_000, envio });
              const paso = redondeoPesos * 100;
              expect(precio % paso).toBe(0);
              expect(a(precio).estado).toBe("cumple");
              expect(a(precio - paso).estado).not.toBe("cumple");
              casos += 1;
            }
          }
        }
      }
    }
    expect(casos).toBe(240);
  });

  it("avisa cuando ningún precio alcanza", () => {
    expect(() => precioInicial(PRECIO, { cargoPct: 80, cargoFijo: 0, envio: 0 })).toThrow(PrecioInvalido);
    expect(() => precioInicial({ ...PRECIO, iibbPct: 50 }, { cargoPct: 31, cargoFijo: 0, envio: 0 })).toThrow(/ningún precio alcanza/);
    expect(() => precioInicial({ ...PRECIO, objetivoPct: 100 })).toThrow(PrecioInvalido);
  });

  it("no calcula sin costo", () => {
    expect(() => precioInicial({ ...PRECIO, costo: { ...PRECIO.costo, costo: 0 } })).toThrow(/^costo:/);
  });
});

describe("proximoPrecio", () => {
  it("con el porcentaje del cargo de la cotización, despeja el precio que cumple", () => {
    // A $ 7.563 cobran 13 % ($ 983,19): 6.050 ÷ 0,67 = 9.029,85
    expect(proximoPrecio(PRECIO, { precio: 756_300, cargo: 98_319, envio: 0, cargoPct: 13 })).toBe(903_000);
  });

  it("lo que el cargo tiene de más sobre el porcentaje cuenta como fijo", () => {
    // 13 % de $ 7.563 son $ 983,19; cobran $ 1.283,19: $ 300 fijos. (6.050 + 300) ÷ 0,67 = 9.477,61
    expect(proximoPrecio(PRECIO, { precio: 756_300, cargo: 128_319, envio: 0, cargoPct: 13 })).toBe(947_800);
  });

  it("sin porcentaje informado usa el cargo sobre el precio", () => {
    // 1.300 sobre 10.000 es 13 %, sin fijo.
    expect(proximoPrecio(PRECIO, { precio: 1_000_000, cargo: 130_000, envio: 65_000 })).toBe(1_000_000);
    expect(proximoPrecio(PRECIO, { precio: 1_000_000, cargo: 130_000, envio: 65_000, cargoPct: null })).toBe(1_000_000);
  });

  it("si la cotización cumple con resto, propone un precio más bajo", () => {
    const cotizacion = { precio: 1_200_000, cargo: 156_000, envio: 65_000, cargoPct: 13 };
    expect(gananciaDeLaCotizacion(PRECIO, cotizacion).estado).toBe("cumple");
    expect(proximoPrecio(PRECIO, cotizacion)).toBe(1_000_000);
  });

  it("si la cotización no cumple, el precio que sigue siempre es mayor", () => {
    let casos = 0;
    let cumplen = 0;
    for (const criterio of ["con_iva", "sin_iva"] as const) {
      for (const redondeoPesos of REDONDEOS) {
        for (const ivaPct of [10.5, 21]) {
          for (let i = 0; i < 400; i += 1) {
            const datos: DatosDelPrecio = { ...PRECIO, criterio, redondeoPesos, iibbPct: 3.5, publicidadPct: 1.5, embalaje: 17_777, costo: { ...PRECIO.costo, ivaPct, costo: (400 + i * 7) / 100 } };
            const precio = 900_000 + i * 12_300;
            const cotizacion: CotizacionDeVenta = { precio, cargo: Math.round(precio * 0.1337) + 33_333, envio: 51_111, cargoPct: i % 2 === 0 ? 13.37 : null };
            const estado = gananciaDeLaCotizacion(datos, cotizacion).estado;
            const siguiente = proximoPrecio(datos, cotizacion);
            const paso = redondeoPesos * 100;
            expect(siguiente % paso).toBe(0);
            if (estado !== "cumple") {
              expect(siguiente).toBeGreaterThan(precio);
              casos += 1;
            } else {
              // Si ya cumple, nunca propone más que ese precio llevado al escalón de arriba.
              expect(siguiente).toBeLessThanOrEqual(Math.ceil(precio / paso) * paso);
              cumplen += 1;
            }
          }
        }
      }
    }
    expect(casos).toBeGreaterThan(1000);
    expect(cumplen).toBeGreaterThan(1000);
  });

  it("si no cumple por el redondeo de los centavos, sube un escalón", () => {
    const { datos, cotizacion } = CASO_DE_REDONDEO;
    expect(gananciaDeLaCotizacion(datos, cotizacion).estado).toBe("bajo_el_objetivo");
    // La cuenta sin redondear dice que ese mismo precio alcanza.
    expect(precioInicial(datos, { cargoPct: 13, cargoFijo: cotizacion.cargo - cotizacion.precio * 0.13, envio: cotizacion.envio })).toBeLessThanOrEqual(cotizacion.precio);
    expect(proximoPrecio(datos, cotizacion)).toBe(cotizacion.precio + 100);
  });
});

/** Un caso buscado a propósito: la suma de los términos redondeados queda un centavo abajo del objetivo. */
const CASO_DE_REDONDEO: { datos: DatosDelPrecio; cotizacion: CotizacionDeVenta } = {
  datos: { ...PRECIO, criterio: "sin_iva" },
  cotizacion: { precio: 903_000, cargo: 117_390, envio: 10, cargoPct: 13 },
};

describe("buscarPrecioSugerido", () => {
  it("con cargos que no cambian, converge en una vuelta", async () => {
    const cotizar = vi.fn((precio: number): CotizacionDeVenta => ({ precio, cargo: Math.round(precio * 0.13), envio: 65_000, cargoPct: 13 }));
    const sugerido = await buscarPrecioSugerido(PRECIO, cotizar);
    expect(cotizar.mock.calls).toEqual([[756_300], [1_000_000]]);
    expect(sugerido).toEqual({
      ok: true,
      converge: true,
      precio: 1_000_000,
      cotizacion: { precio: 1_000_000, cargo: 130_000, envio: 65_000, cargoPct: 13 },
      ganancia: expect.objectContaining({ ganancia: 200_000, gananciaPct: 20, estado: "cumple" }),
      vueltas: 1,
    });
  });

  it("acepta un cotizador asincrónico", async () => {
    const cotizar = async (precio: number): Promise<CotizacionDeVenta> => ({ precio, cargo: Math.round(precio * 0.13), envio: 65_000, cargoPct: 13 });
    const sugerido = await buscarPrecioSugerido(PRECIO, cotizar);
    expect(sugerido).toMatchObject({ ok: true, converge: true, precio: 1_000_000, vueltas: 1 });
  });

  it("si el envío aparece al subir el precio, vuelve a cotizar y converge", async () => {
    // Desde $ 9.000 el envío gratis corre por cuenta de quien vende.
    const cotizar = vi.fn((precio: number): CotizacionDeVenta => ({ precio, cargo: Math.round(precio * 0.13), envio: precio >= 900_000 ? 65_000 : 0, cargoPct: 13 }));
    const sugerido = await buscarPrecioSugerido(PRECIO, cotizar);
    expect(cotizar.mock.calls).toEqual([[756_300], [903_000], [1_000_000]]);
    expect(sugerido).toMatchObject({ ok: true, converge: true, precio: 1_000_000, vueltas: 2 });
  });

  it("la cotización que devuelve es la del precio sugerido final", async () => {
    const cotizar = (precio: number): CotizacionDeVenta => ({ precio, cargo: Math.round(precio * 0.13) + (precio >= 950_000 ? 20_000 : 0), envio: precio >= 900_000 ? 65_000 : 0, cargoPct: 13 });
    const sugerido = await buscarPrecioSugerido(PRECIO, cotizar);
    if (sugerido.ok === false) throw new Error(sugerido.motivo);
    expect(sugerido.cotizacion).toEqual(cotizar(sugerido.precio));
    expect(sugerido.ganancia).toEqual(gananciaDeLaCotizacion(PRECIO, sugerido.cotizacion));
    expect(sugerido.converge).toBe(true);
    // (6.050 + 650 + 200) ÷ 0,67 = 10.298,51
    expect(sugerido.precio).toBe(1_029_900);
    expect(sugerido.vueltas).toBe(3);
  });

  describe("con cargos que cambian de un lado y del otro de un monto", () => {
    // US$ 14,47 de Air con 21 % de IVA a $ 1.500: $ 26.263,05 de costo. Los montos del escalón son de la prueba.
    const DATOS: DatosDelPrecio = { ...PRECIO, costo: { costo: 14.47, interno: 0, moneda: "USD", ivaPct: 21, dolar: 1500 } };
    /** 13 % de cargo, $ 6.000 de envío y un costo fijo de $ 2.810 que solo corre por debajo de `hasta`. */
    const conCostoFijoHasta = (hasta: number) => vi.fn((precio: number): CotizacionDeVenta => ({ precio, cargo: Math.round(precio * 0.13) + (precio < hasta ? 281_000 : 0), envio: 600_000, cargoPct: 13 }));

    it("no se queda con el primer precio que cumple: vuelve a despejar y baja hasta el menor", async () => {
      const cotizar = conCostoFijoHasta(3_300_000);
      const sugerido = await buscarPrecioSugerido(DATOS, cotizar);
      // La partida cae donde corre el costo fijo y despeja $ 52.348; ahí ya no corre y sobra ganancia (25,36 %).
      expect(cotizar.mock.calls).toEqual([[3_282_900], [5_234_800], [4_815_400]]);
      expect(gananciaDeLaCotizacion(DATOS, cotizar(5_234_800)).gananciaPct).toBe(25.36);
      expect(sugerido).toMatchObject({ ok: true, converge: true, precio: 4_815_400, cotizacion: { precio: 4_815_400, cargo: 626_002, envio: 600_000 }, ganancia: { gananciaPct: 20, estado: "cumple" }, vueltas: 2 });
      // Es el menor: con un peso menos ya no llega.
      expect(gananciaDeLaCotizacion(DATOS, cotizar(4_815_300)).estado).toBe("bajo_el_objetivo");
    });

    it("si al bajar el precio deja de cumplir, se queda con el menor que sí cumplió", async () => {
      // El costo fijo corre hasta $ 50.000: el precio despejado ($ 48.154) cae donde se cobra y ya no alcanza.
      const cotizar = conCostoFijoHasta(5_000_000);
      const sugerido = await buscarPrecioSugerido(DATOS, cotizar);
      expect(cotizar.mock.calls).toEqual([[3_282_900], [5_234_800], [4_815_400]]);
      expect(gananciaDeLaCotizacion(DATOS, cotizar(4_815_400)).estado).toBe("bajo_el_objetivo");
      expect(sugerido).toMatchObject({ ok: true, converge: true, precio: 5_234_800, ganancia: { estado: "cumple" }, vueltas: 2 });
      if (sugerido.ok === false) throw new Error(sugerido.motivo);
      expect(sugerido.cotizacion).toEqual(cotizar.mock.results[1]?.value);
    });

    it("sin el porcentaje del cargo informado, con un costo fijo adentro, también baja", async () => {
      // Sin `cargoPct` la pendiente sale de cargo ÷ precio, que cuenta el costo fijo como si creciera con el precio.
      const cotizar = vi.fn((precio: number): CotizacionDeVenta => ({ precio, cargo: Math.round(precio * 0.13) + 100_000, envio: 612_300 }));
      const datos: DatosDelPrecio = { ...DATOS, costo: { ...DATOS.costo, costo: 8 } };
      const sugerido = await buscarPrecioSugerido(datos, cotizar);
      if (sugerido.ok === false) throw new Error(sugerido.motivo);
      const [, primeroQueCumple] = cotizar.mock.calls.map(([precio]) => precio);
      expect(gananciaDeLaCotizacion(datos, cotizar(primeroQueCumple)).gananciaPct).toBeGreaterThan(22);
      expect(sugerido).toMatchObject({ converge: true, vueltas: 3, ganancia: { gananciaPct: 20, estado: "cumple" } });
      expect(sugerido.precio).toBeLessThan(primeroQueCumple);
      // Queda a menos de $ 100 del menor precio que cumple.
      expect(gananciaDeLaCotizacion(datos, cotizar(sugerido.precio - 10_000)).estado).toBe("bajo_el_objetivo");
    });
  });

  it("si los cargos corren detrás del precio, corta a las tres vueltas y dice que no converge", async () => {
    // Un cargo que siempre deja 19 % del precio: ningún precio llega al objetivo.
    const cotizar = vi.fn((precio: number): CotizacionDeVenta => ({ precio, cargo: Math.round(precio * 0.81) - 605_000, envio: 0, cargoPct: 13 }));
    const sugerido = await buscarPrecioSugerido(PRECIO, cotizar);
    expect(cotizar).toHaveBeenCalledTimes(4);
    if (sugerido.ok === false) throw new Error(sugerido.motivo);
    expect(sugerido.converge).toBe(false);
    expect(sugerido.vueltas).toBe(3);
    expect(sugerido.ganancia.estado).toBe("bajo_el_objetivo");
    expect(sugerido.ganancia.gananciaPct).toBe(19);
    const precios = cotizar.mock.calls.map(([precio]) => precio);
    expect(precios).toEqual([...precios].sort((a, b) => a - b));
    expect(new Set(precios).size).toBe(4);
    expect(sugerido.precio).toBe(precios[3]);
    expect(sugerido.cotizacion).toEqual(cotizar.mock.results[3]?.value);
  });

  it("respeta la cantidad de vueltas que se le pide", async () => {
    const cotizar = vi.fn((precio: number): CotizacionDeVenta => ({ precio, cargo: Math.round(precio * 0.81) - 605_000, envio: 0, cargoPct: 13 }));
    const sugerido = await buscarPrecioSugerido(PRECIO, cotizar, { vueltas: 1 });
    expect(cotizar).toHaveBeenCalledTimes(2);
    expect(sugerido).toMatchObject({ ok: true, converge: false, vueltas: 1 });
  });

  it("con una primera cotización ya leída no cotiza el precio de partida", async () => {
    const cotizar = vi.fn((precio: number): CotizacionDeVenta => ({ precio, cargo: Math.round(precio * 0.13), envio: 65_000, cargoPct: 13 }));
    const sugerido = await buscarPrecioSugerido(PRECIO, cotizar, { primera: { precio: 1_500_000, cargo: 195_000, envio: 65_000, cargoPct: 13 } });
    expect(cotizar.mock.calls).toEqual([[1_000_000]]);
    expect(sugerido).toMatchObject({ ok: true, converge: true, precio: 1_000_000, vueltas: 1 });
  });

  it("si la primera cotización ya es la del precio que cumple, no cotiza nada", async () => {
    const cotizar = vi.fn((precio: number): CotizacionDeVenta => ({ precio, cargo: 0, envio: 0 }));
    const primera = { precio: 1_000_000, cargo: 130_000, envio: 65_000, cargoPct: 13 };
    const sugerido = await buscarPrecioSugerido(PRECIO, cotizar, { primera });
    expect(cotizar).not.toHaveBeenCalled();
    expect(sugerido).toMatchObject({ ok: true, converge: true, precio: 1_000_000, cotizacion: primera, vueltas: 0 });
  });

  it("sin IVA también converge, y el precio de abajo no cumple", async () => {
    const datos: DatosDelPrecio = { ...PRECIO, criterio: "sin_iva", iibbPct: 3.5, otrosImpuestosPct: 1.2, embalaje: 30_000, redondeoPesos: 100, costo: { ...PRECIO.costo, ivaPct: 10.5 } };
    const cotizar = (precio: number): CotizacionDeVenta => ({ precio, cargo: Math.round(precio * 0.145) + 25_000, envio: 81_234, cargoPct: 14.5 });
    const sugerido = await buscarPrecioSugerido(datos, cotizar);
    if (sugerido.ok === false) throw new Error(sugerido.motivo);
    expect(sugerido.converge).toBe(true);
    expect(sugerido.precio % 10_000).toBe(0);
    expect(sugerido.ganancia.estado).toBe("cumple");
    expect(gananciaDeLaCotizacion(datos, cotizar(sugerido.precio - 10_000)).estado).toBe("bajo_el_objetivo");
  });

  it("si ningún precio alcanza, lo dice sin tirar", async () => {
    const cotizar = vi.fn((precio: number): CotizacionDeVenta => ({ precio, cargo: Math.round(precio * 0.85), envio: 0, cargoPct: 85 }));
    const sugerido = await buscarPrecioSugerido(PRECIO, cotizar);
    expect(sugerido).toEqual({ ok: false, motivo: expect.stringContaining("ningún precio alcanza") });
    expect(cotizar).toHaveBeenCalledTimes(1);

    const sinCuenta = await buscarPrecioSugerido({ ...PRECIO, objetivoPct: 100 }, cotizar);
    expect(sinCuenta.ok).toBe(false);
    expect(cotizar).toHaveBeenCalledTimes(1);
  });

  it("un error del cotizador pasa de largo", async () => {
    const cotizar = () => {
      throw new Error("Mercado Libre no responde");
    };
    await expect(buscarPrecioSugerido(PRECIO, cotizar)).rejects.toThrow("Mercado Libre no responde");
  });
});

const MEDIDAS: MedidasDeEnvio = { altoCm: 8, anchoCm: 30, largoCm: 40, origen: "categoria" };

describe("faltantesDe", () => {
  const LISTO: ProductoParaPublicar = {
    codigoDeBarras: "7790000000017",
    fotos: 3,
    pesoKg: 1.2,
    medidas: MEDIDAS,
    marca: "[MARCA]",
    modelo: "[MODELO]",
    categoriaId: "MLA1652",
  };

  it("un producto completo no tiene faltantes", () => {
    expect(faltantesDe(LISTO)).toEqual([]);
    expect(sePuedeCotizar([])).toBe(true);
    // Las medidas de la categoría padre también valen.
    expect(faltantesDe({ ...LISTO, medidas: { ...MEDIDAS, origen: "categoria_padre" } })).toEqual([]);
  });

  it.each([
    ["sin_codigo_de_barras", { codigoDeBarras: null }],
    ["sin_codigo_de_barras", { codigoDeBarras: "  " }],
    ["sin_fotos", { fotos: 0 }],
    ["sin_peso", { pesoKg: null }],
    ["sin_peso", { pesoKg: 0 }],
    ["sin_medidas", { medidas: null }],
    ["sin_medidas", { medidas: { ...MEDIDAS, anchoCm: 0 } }],
    ["sin_marca", { marca: "" }],
    ["sin_marca", { marca: null }],
    ["sin_modelo", { modelo: " " }],
    ["sin_categoria", { categoriaId: null }],
  ] as [string, Partial<ProductoParaPublicar>][])("%s cuando falta %j", (faltante, cambio) => {
    expect(faltantesDe({ ...LISTO, ...cambio })).toEqual([faltante]);
  });

  it("la caja por defecto de la tienda cuenta como que le faltan las medidas", () => {
    const porDefecto: MedidasDeEnvio = { altoCm: 15, anchoCm: 25, largoCm: 30, origen: "por_defecto" };
    expect(faltantesDe({ ...LISTO, medidas: porDefecto })).toEqual(["sin_medidas"]);
    expect(reglas.paqueteDe(1.2, porDefecto)).toBeNull();
  });

  it("devuelve todos los faltantes, en orden fijo", () => {
    expect(faltantesDe({ codigoDeBarras: null, fotos: 0, pesoKg: null, medidas: null, marca: null, modelo: null, categoriaId: null })).toEqual([...reglas.FALTANTES]);
    expect(faltantesDe({ ...LISTO, modelo: null, codigoDeBarras: null })).toEqual(["sin_codigo_de_barras", "sin_modelo"]);
  });

  it("solo el peso, las medidas o la categoría impiden cotizar", () => {
    expect(sePuedeCotizar(["sin_codigo_de_barras", "sin_fotos", "sin_marca", "sin_modelo"])).toBe(true);
    for (const faltante of ["sin_peso", "sin_medidas", "sin_categoria"] as const) expect(sePuedeCotizar([faltante])).toBe(false);
  });
});

describe("el paquete", () => {
  it("va en centímetros y gramos enteros, redondeado hacia arriba", () => {
    const paquete = reglas.paqueteDe(1.2004, { altoCm: 7.1, anchoCm: 30, largoCm: 40.01, origen: "categoria_padre" });
    expect(paquete).toEqual({ altoCm: 8, anchoCm: 30, largoCm: 41, pesoGramos: 1201, medidasDe: "categoria_padre" });
    expect(reglas.dimensionesDe(paquete)).toBe("8x30x41,1201");
    // 0,07 × 1000 en coma flotante da 70,00000000000001: no suma un gramo.
    expect(reglas.paqueteDe(0.07, MEDIDAS)).toMatchObject({ pesoGramos: 70 });
  });

  it("sin peso o sin medidas no hay paquete", () => {
    expect(reglas.paqueteDe(null, MEDIDAS)).toBeNull();
    expect(reglas.paqueteDe(0, MEDIDAS)).toBeNull();
    expect(reglas.paqueteDe(1, null)).toBeNull();
  });
});

const AHORA = new Date("2026-12-30T12:00:00.000Z");
const hace = (horas: number) => new Date(AHORA.getTime() - horas * 3_600_000).toISOString();

describe("stockPublicable", () => {
  const STOCK: DatosDeStock = {
    stockPorDeposito: { ros: 10, lug: 50, cba: 3, mza: 0 },
    impuestoInterno: 0,
    sucursal: "ros",
    reservadoEnLaTienda: 2,
    reservadoEnLaFila: 1,
    unidadesDeSeguridad: 1,
    ultimaLectura: hace(1),
    antiguedadMaximaHoras: 24,
    activa: true,
    ahora: AHORA,
  };

  it("es lo de Rosario menos lo reservado y las unidades de seguridad; los otros depósitos no cuentan", () => {
    expect(reglas.stockPublicable(STOCK)).toEqual({ publicable: 6, enLaSucursal: 10, reservado: 3, estado: "al_dia" });
    expect(reglas.stockPublicable({ ...STOCK, stockPorDeposito: { ros: 0, lug: 50 } })).toMatchObject({ publicable: 0, enLaSucursal: 0, estado: "al_dia" });
    expect(reglas.stockPublicable({ ...STOCK, stockPorDeposito: { lug: 50 } })).toMatchObject({ publicable: 0, enLaSucursal: 0 });
  });

  it("nunca es menos de cero", () => {
    expect(reglas.stockPublicable({ ...STOCK, reservadoEnLaTienda: 40 }).publicable).toBe(0);
    expect(reglas.stockPublicable({ ...STOCK, stockPorDeposito: { ros: 1 }, reservadoEnLaTienda: 0, reservadoEnLaFila: 0 }).publicable).toBe(0);
  });

  it("sin reservas cargadas resta solo las unidades de seguridad", () => {
    expect(reglas.stockPublicable({ ...STOCK, reservadoEnLaTienda: null, reservadoEnLaFila: null }).publicable).toBe(9);
    expect(reglas.stockPublicable({ ...STOCK, unidadesDeSeguridad: 0 }).publicable).toBe(7);
  });

  it("con el dato de AIR en nulo es cero y dice que falta leer", () => {
    for (const falta of [{ stockPorDeposito: null }, { impuestoInterno: null }]) {
      expect(reglas.stockPublicable({ ...STOCK, ...falta })).toEqual({ publicable: 0, enLaSucursal: null, reservado: 3, estado: "falta_leer_air" });
    }
  });

  it("con el dato vencido es cero; justo en el tope todavía sirve", () => {
    expect(reglas.stockPublicable({ ...STOCK, ultimaLectura: hace(24) })).toMatchObject({ publicable: 6, estado: "al_dia" });
    expect(reglas.stockPublicable({ ...STOCK, ultimaLectura: hace(24.01) })).toMatchObject({ publicable: 0, enLaSucursal: 10, estado: "dato_vencido" });
    for (const ultimaLectura of [null, "ayer", hace(-1)]) expect(reglas.stockPublicable({ ...STOCK, ultimaLectura })).toMatchObject({ publicable: 0, estado: "dato_vencido" });
  });

  it("una fila inactiva es cero", () => {
    expect(reglas.stockPublicable({ ...STOCK, activa: false })).toMatchObject({ publicable: 0, enLaSucursal: 10, estado: "fila_inactiva" });
  });

  it("los depósitos son los que lee la sincronización de AIR", () => {
    expect([...reglas.SUCURSALES_DE_AIR]).toEqual(DEPOSITOS_DE_AIR.map((d) => d.clave));
  });
});

describe("el state de la autorización", () => {
  const clave = claveDesdeBase64(Buffer.alloc(32, 1).toString("base64"));
  const firma = firmaCon(claveDerivada(clave, reglas.USO_DE_LA_CLAVE_DEL_STATE));
  const usuarioId = "3f0c1b9a-4d2e-4f6a-8b7c-0123456789ab";
  const intento = valorAlAzar();
  const venceEn = reglas.vencimientoDelState(AHORA);
  const state = reglas.armarState(firma, { usuarioId, venceEn, intento });

  it("vale para quien lo pidió durante diez minutos", () => {
    expect(venceEn.getTime() - AHORA.getTime()).toBe(10 * 60_000);
    expect(reglas.leerState(firma, state, AHORA)).toEqual({ usuarioId, intento, venceEn });
    expect(reglas.leerState(firma, state, new Date(venceEn.getTime() - 1))).toEqual({ usuarioId, intento, venceEn });
    expect(reglas.leerState(firma, state, venceEn)).toBeNull();
  });

  it("uno tocado en cualquiera de sus partes no se lee", () => {
    const partes = state.split(".");
    const cambios = ["v2", "3f0c1b9a-4d2e-4f6a-8b7c-0123456789ac", String(venceEn.getTime() + 60_000), valorAlAzar(), firma.firmar("otra cosa")];
    cambios.forEach((cambio, i) => {
      const tocado = partes.map((parte, j) => (i === j ? cambio : parte)).join(".");
      expect(reglas.leerState(firma, tocado, AHORA)).toBeNull();
    });
  });

  it("uno de otra clave no se lee, ni uno firmado con la clave que cifra los tokens", () => {
    const deOtraClave = firmaCon(claveDerivada(Buffer.alloc(32, 2), reglas.USO_DE_LA_CLAVE_DEL_STATE));
    expect(reglas.leerState(firma, reglas.armarState(deOtraClave, { usuarioId, venceEn, intento }), AHORA)).toBeNull();
    expect(reglas.leerState(firma, reglas.armarState(firmaCon(clave), { usuarioId, venceEn, intento }), AHORA)).toBeNull();
  });

  it("lo que no es un state nuestro no se lee", () => {
    for (const malo of ["", "v1", "v1....", `${state}.mas`, "a".repeat(3000), null, undefined, 7, [state], { state }]) {
      expect(reglas.leerState(firma, malo, AHORA)).toBeNull();
    }
  });

  it("no se arma sin usuario, sin intento o sin vencimiento", () => {
    expect(() => reglas.armarState(firma, { usuarioId: "nico", venceEn, intento })).toThrow(/usuario/);
    expect(() => reglas.armarState(firma, { usuarioId, venceEn, intento: "corto" })).toThrow(/intento/);
    expect(() => reglas.armarState(firma, { usuarioId, venceEn: new Date("no"), intento })).toThrow(/vencimiento/);
  });

  it("lleva el valor del intento, con el que la base lo acepta una sola vez", () => {
    // El segundo uso y el de quien ya no es administrador los rechaza el módulo (mercadolibre_usar_intento y el rol).
    expect(reglas.FORMA_DEL_INTENTO.test(intento)).toBe(true);
    expect(reglas.armarState(firma, { usuarioId, venceEn, intento: valorAlAzar() })).not.toBe(state);
  });
});

describe("las direcciones para vincular", () => {
  it("la de retorno es la de la tienda más la ruta, con o sin barra final", () => {
    expect(reglas.direccionDeRetorno("https://teqo.com.ar")).toBe("https://teqo.com.ar/api/mercadolibre/retorno");
    expect(reglas.direccionDeRetorno("https://teqo.com.ar/")).toBe("https://teqo.com.ar/api/mercadolibre/retorno");
  });

  it("la de Mercado Libre lleva la de retorno codificada y no lleva la clave secreta", () => {
    const direccion = new URL(reglas.direccionParaVincular({ appId: "123", direccionDeRetorno: "https://teqo.com.ar/api/mercadolibre/retorno", state: "v1.a.b" }));
    expect(direccion.origin + direccion.pathname).toBe("https://auth.mercadolibre.com.ar/authorization");
    expect(Object.fromEntries(direccion.searchParams)).toEqual({ response_type: "code", client_id: "123", redirect_uri: "https://teqo.com.ar/api/mercadolibre/retorno", state: "v1.a.b" });
    expect(reglas.direccionParaVincular({ authUrl: "http://localhost:9/", appId: "1", direccionDeRetorno: "x", state: "y" })).toMatch(/^http:\/\/localhost:9\/authorization\?/);
  });

  it("compara dominios sin esquema, ruta ni mayúsculas", () => {
    expect(reglas.dominioDe("https://Teqo.com.ar/admin?x=1")).toBe("teqo.com.ar");
    expect(reglas.dominioDe("teqo-tienda.vercel.app")).toBe("teqo-tienda.vercel.app");
    expect(reglas.dominioDe("")).toBeNull();
    expect(reglas.dominioDe(undefined)).toBeNull();
  });
});

describe("el último intento de vincular, como lo muestra Ajustes", () => {
  const fila = { creado_en: hace(0.05), vence_en: hace(-0.1), usado_en: null, resultado: null };
  it.each([
    ["pendiente", fila],
    ["vencido", { ...fila, vence_en: hace(0.01) }],
    ["vinculada", { ...fila, usado_en: hace(0), resultado: "vinculada" }],
    ["otro_sitio", { ...fila, usado_en: hace(0), resultado: "otro_sitio" }],
    // Usado y sin resultado: el servidor se cortó en el medio. Un código que no conocemos se lee igual.
    ["error", { ...fila, usado_en: hace(0) }],
    ["error", { ...fila, usado_en: hace(0), resultado: "algo_nuevo" }],
  ])("%s", (resultado, intento) => {
    const leido = reglas.intentoDelPanel(intento, AHORA);
    expect(leido.resultado).toBe(resultado);
    expect(leido.mensaje).not.toBe("");
  });

  it("los códigos que se guardan entran en la columna", () => {
    for (const codigo of Object.keys(reglas.RESULTADOS_DEL_INTENTO)) expect(codigo).toMatch(/^[a-z0-9_]{1,40}$/);
  });
});

describe("la renovación del token", () => {
  it("se renueva cuando faltan menos de diez minutos", () => {
    expect(reglas.hayQueRenovar(new Date(AHORA.getTime() + 10 * 60_000), AHORA)).toBe(false);
    expect(reglas.hayQueRenovar(new Date(AHORA.getTime() + 10 * 60_000 - 1), AHORA)).toBe(true);
    expect(reglas.hayQueRenovar(hace(1), AHORA)).toBe(true);
    expect(reglas.hayQueRenovar("no es una fecha", AHORA)).toBe(true);
  });

  it("solo se reintenta 429, 5xx y un corte de red", () => {
    for (const estado of [null, 429, 500, 503]) expect(reglas.seReintenta(estado)).toBe(true);
    for (const estado of [400, 401, 403, 404]) expect(reglas.seReintenta(estado)).toBe(false);
  });

  it.each([
    [400, "invalid_grant", "caida"],
    [400, "unauthorized_client", "caida"],
    [401, "invalid_client", "aplicacion_bloqueada"],
    [401, "unauthorized_application", "aplicacion_bloqueada"],
    [500, null, "transitorio"],
    [429, "local_rate_limited", "transitorio"],
    [null, null, "transitorio"],
    [400, "invalid_request", "otro"],
  ] as [number | null, string | null, string][])("%s %s es %s", (estado, codigo, esperado) => {
    expect(reglas.errorDeRenovacion(estado, codigo)).toBe(esperado);
  });
});

describe("los lectores de Mercado Libre", () => {
  it("los tokens: avisa si falta el de acceso o cuánto dura, y deja pasar que falte el de renovación", () => {
    const respuesta = { access_token: "APP_USR-1", token_type: "bearer", expires_in: 21600, scope: "offline_access read write", user_id: 8035443, refresh_token: "TG-1" };
    expect(reglas.leerTokens(respuesta)).toEqual({ acceso: "APP_USR-1", renovacion: "TG-1", duraSegundos: 21600, vendedorId: "8035443", permisos: "offline_access read write" });
    expect(reglas.leerTokens({ ...respuesta, refresh_token: undefined }).renovacion).toBeNull();
    expect(() => reglas.leerTokens({ ...respuesta, access_token: "" })).toThrow(reglas.RespuestaInesperada);
    expect(() => reglas.leerTokens({ ...respuesta, expires_in: 0 })).toThrow(/cuánto dura/);
    expect(() => reglas.leerTokens(null)).toThrow(/Respuesta inesperada/);
  });

  it("la cuenta y la reputación, con el período de cada métrica", () => {
    const cuenta = {
      id: 8035443,
      nickname: "TEQO",
      site_id: "MLA",
      seller_reputation: {
        level_id: "5_green",
        power_seller_status: "platinum",
        transactions: { completed: 6211 },
        metrics: { claims: { rate: 0.0912, period: "60 days" }, delayed_handling_time: { rate: 0.015, period: "365 days" }, cancellations: { rate: 0, period: "60 days" } },
      },
    };
    expect(reglas.leerUsuario(cuenta)).toEqual({ id: "8035443", apodo: "TEQO", sitio: "MLA" });
    expect(reglas.leerReputacion(cuenta)).toEqual({
      nivel: "5_green",
      estado_de_vendedor: "platinum",
      ventas_completadas: 6211,
      metricas: [
        { clave: "reclamos", porcentaje: 9.12, periodo: "60 days" },
        { clave: "demoras", porcentaje: 1.5, periodo: "365 days" },
        { clave: "cancelaciones", porcentaje: 0, periodo: "60 days" },
      ],
    });
    expect(() => reglas.leerUsuario({ nickname: "TEQO" })).toThrow(reglas.RespuestaInesperada);
    // Una respuesta incompleta (206) o una cuenta sin color no son un error.
    expect(reglas.leerReputacion({ id: 1, nickname: "A" })).toBeNull();
    expect(reglas.leerReputacion({ seller_reputation: { level_id: null, transactions: { completed: 0 } } })).toMatchObject({ nivel: null, ventas_completadas: 0 });
  });

  it("la modalidad es el tipo activo por defecto del modo me2", () => {
    const preferencias = (types: object[]) => ({ logistics: [{ mode: "custom", types: [{ type: "custom", default: true, status: "active" }] }, { mode: "me2", types }] });
    expect(reglas.leerModalidad(preferencias([{ type: "self_service", default: false, status: "active" }, { type: "drop_off", default: true, status: "active" }]))).toBe("drop_off");
    expect(reglas.leerModalidad(preferencias([{ type: "xd_drop_off", default: true, status: "inactive" }, { type: "cross_docking", default: false, status: "active" }]))).toBe("cross_docking");
    // Sin ninguna activa, o sin Mercado Envíos, la respuesta está completa: la cuenta no tiene modalidad.
    expect(reglas.leerModalidad(preferencias([]))).toBeNull();
    expect(reglas.leerModalidad(preferencias([{ type: "drop_off", default: true, status: "inactive" }]))).toBeNull();
    expect(reglas.leerModalidad({ logistics: [] })).toBeNull();
    // Una incompleta (206) o que no se entiende no dice que no tenga.
    for (const rara of [{}, null, { logistics: null }, { logistics: [{ mode: "me2" }] }, preferencias([{ type: "Otra Cosa", default: true }]), preferencias([{ default: true, status: "active" }])]) {
      expect(() => reglas.leerModalidad(rara)).toThrow(reglas.RespuestaInesperada);
    }
  });

  it("las sugerencias de categoría, sin repetir y sin códigos que no son de Argentina", () => {
    const sugerencias = [
      { domain_id: "MLA-COMPUTER_MICE", domain_name: "Mouses para computadoras", category_id: "MLA1714", category_name: "Mouses" },
      { domain_id: "MLA-COMPUTER_MICE", domain_name: "Mouses para computadoras", category_id: "MLA1714", category_name: "Mouses" },
      { category_id: "MLB1" },
      { category_id: "MLA6049" },
    ];
    expect(reglas.leerSugerencias(sugerencias)).toEqual([
      { categoria_id: "MLA1714", categoria_nombre: "Mouses", dominio_id: "MLA-COMPUTER_MICE", dominio_nombre: "Mouses para computadoras" },
      { categoria_id: "MLA6049", categoria_nombre: "MLA6049", dominio_id: null, dominio_nombre: null },
    ]);
    expect(reglas.leerSugerencias(sugerencias, 1)).toHaveLength(1);
    expect(reglas.leerSugerencias({ message: "sin resultados" })).toEqual([]);
  });

  it("una categoría con subcategorías o que no deja publicar no sirve", () => {
    const hoja = { id: "MLA1714", name: "Mouses", children_categories: [], settings: { listing_allowed: true } };
    expect(reglas.leerCategoria(hoja)).toEqual({ id: "MLA1714", nombre: "Mouses", sePublica: true });
    expect(reglas.leerCategoria({ ...hoja, children_categories: [{ id: "MLA1" }] }).sePublica).toBe(false);
    expect(reglas.leerCategoria({ ...hoja, settings: { listing_allowed: false } }).sePublica).toBe(false);
    expect(() => reglas.leerCategoria({ message: "not found" })).toThrow(/Respuesta inesperada/);
  });

  it("el envío en centavos con el peso facturable; un cero es dato faltante", () => {
    const leido = reglas.leerEnvio({ coverage: { all_country: { list_cost: 8106.49, currency_id: "ARS", billable_weight: 5828 }, discount: { rate: 0.4 } } });
    expect(leido).toMatchObject({ costo: 810_649, pesoFacturable: 5828, detalle: { discount: { rate: 0.4 } } });
    expect(reglas.leerEnvio({ coverage: { all_country: { list_cost: "100", billable_weight: "462" } } })).toMatchObject({ costo: 10_000, pesoFacturable: 462 });
    expect(() => reglas.leerEnvio({ coverage: { all_country: { list_cost: 0, billable_weight: 462 } } })).toThrow(/vino en 0/);
    expect(() => reglas.leerEnvio({ coverage: { all_country: { billable_weight: 462 } } })).toThrow(/falta el costo/);
    expect(() => reglas.leerEnvio({ coverage: { all_country: { list_cost: 100 } } })).toThrow(/peso facturable/);
    expect(() => reglas.leerEnvio({})).toThrow(reglas.RespuestaInesperada);
  });

  it("el cargo por vender, de un arreglo o de un objeto suelto; si falta o viene en cero, falla", () => {
    const premium = { listing_type_id: "gold_pro", sale_fee_amount: 2000, sale_fee_details: { fixed_fee: 200, percentage_fee: 36 } };
    const clasica = { listing_type_id: "gold_special", sale_fee_amount: 1500.5, sale_fee_details: { fixed_fee: 200, percentage_fee: 13 } };
    const esperado = { cargo: 200_000, cargoPct: 36, costoFijo: 20_000 };
    expect(reglas.leerCargo([clasica, premium], "gold_pro")).toMatchObject(esperado);
    expect(reglas.leerCargo(premium, "gold_pro")).toMatchObject(esperado);
    expect(reglas.leerCargo([clasica, premium], "gold_special")).toMatchObject({ cargo: 150_050, cargoPct: 13 });
    expect(reglas.leerCargo({ sale_fee_amount: 2000 }, "gold_pro")).toMatchObject({ cargo: 200_000, cargoPct: null, costoFijo: null });
    expect(() => reglas.leerCargo([premium], "gold_special")).toThrow(/no vino el tipo de publicación gold_special/);
    expect(() => reglas.leerCargo([], "gold_pro")).toThrow(reglas.RespuestaInesperada);
    expect(() => reglas.leerCargo([{ listing_type_id: "gold_pro" }], "gold_pro")).toThrow(/falta el monto/);
    expect(() => reglas.leerCargo([{ listing_type_id: "gold_pro", sale_fee_amount: 0 }], "gold_pro")).toThrow(/vino en 0/);
  });

  it("los errores se leen cortos y sin secretos; una página que no es JSON no se cita", () => {
    const error = reglas.leerErrorDeMercadoLibre(JSON.stringify({ error: "invalid_grant", error_description: "el token TG-abcdefgh12345 de clave-secreta no sirve" }), ["clave-secreta"]);
    expect(error).toEqual({ codigo: "invalid_grant", detalle: "invalid_grant: el token *** de *** no sirve" });
    expect(reglas.leerErrorDeMercadoLibre("<html>APP_USR-12345678</html>")).toEqual({ codigo: reglas.RESPUESTA_NO_JSON, detalle: "" });
    expect(reglas.leerErrorDeMercadoLibre(JSON.stringify({ message: "x".repeat(500) })).detalle.length).toBeLessThanOrEqual(201);
  });

  it("lo que se guarda de una respuesta va recortado y sin tokens", () => {
    expect(reglas.recortar({ a: "x".repeat(300), b: { c: { d: { e: { f: 1 } } } }, f: Array(20).fill(1), t: "APP_USR-123456789" })).toEqual({
      a: `${"x".repeat(200)}…`,
      b: { c: { d: { e: "{…}" } } },
      f: Array(10).fill(1),
      t: "***",
    });
  });
});

const PEDIDO: PedidoDeCotizacion = {
  vendedorId: "8035443",
  precio: 10_000_050,
  categoriaId: "MLA1652",
  opcion: "sin_cuotas",
  modalidad: "drop_off",
  paquete: { altoCm: 8, anchoCm: 30, largoCm: 40, pesoGramos: 1200, medidasDe: "categoria" },
};

describe("con qué se cotiza", () => {
  it("el envío va con categoría, modalidad, condición nuevo, detalle y envío gratis", () => {
    expect(reglas.consultaDeEnvio(PEDIDO)).toEqual({
      dimensions: "8x30x40,1200",
      item_price: "100000.5",
      category_id: "MLA1652",
      listing_type_id: "gold_special",
      mode: "me2",
      logistic_type: "drop_off",
      condition: "new",
      free_shipping: "True",
      verbose: "true",
    });
  });

  it("el cargo lleva el peso facturable, y la campaña de cuotas solo si la opción tiene una", () => {
    expect(reglas.consultaDeCargo(PEDIDO, 5828)).toEqual({
      price: "100000.5",
      currency_id: "ARS",
      category_id: "MLA1652",
      listing_type_id: "gold_special",
      logistic_type: "drop_off",
      shipping_mode: "me2",
      billable_weight: "5828",
    });
    expect(reglas.consultaDeCargo({ ...PEDIDO, opcion: "cuotas_12" }, 1)).toMatchObject({ listing_type_id: "gold_pro", tags: "12x_campaign" });
    expect(reglas.consultaDeCargo({ ...PEDIDO, opcion: "cuotas_6" }, 1)).not.toHaveProperty("tags");
  });

  it("vale lo elegido para el producto y, si no eligió, el tipo de los ajustes con su opción por defecto", () => {
    expect(reglas.publicacionElegida(null, { tipo_de_publicacion: "clasica" })).toMatchObject({ tipo: "clasica", opcion: "sin_cuotas", porDefecto: true });
    expect(reglas.publicacionElegida({ tipo_de_publicacion: null, opcion_de_cuotas: null }, { tipo_de_publicacion: "premium" })).toMatchObject({ opcion: "cuotas_6", tag: null, porDefecto: true });
    expect(reglas.publicacionElegida({ tipo_de_publicacion: "premium", opcion_de_cuotas: "cuotas_3" }, { tipo_de_publicacion: "clasica" })).toEqual({ tipo: "premium", opcion: "cuotas_3", listingTypeId: "gold_pro", tag: "3x_campaign", porDefecto: false });
    // Una opción de otro tipo no se usa.
    expect(reglas.publicacionElegida({ tipo_de_publicacion: "clasica", opcion_de_cuotas: "cuotas_3" }, { tipo_de_publicacion: "premium" })).toMatchObject({ opcion: "sin_cuotas" });
  });
});

describe("costoDeLaFila", () => {
  const fila = { source_cost_price: 48, source_currency: "USD", impuesto_interno: 8, stock_por_deposito: { ros: 1 } };

  it("separa el interno del costo de AIR y usa la moneda de la fila", () => {
    expect(reglas.costoDeLaFila(fila, 10.5, 1500)).toEqual({ ok: true, costo: { costo: 40, interno: 8, moneda: "USD", ivaPct: 10.5, dolar: 1500 } });
    expect(reglas.costoDeLaFila({ ...fila, source_currency: "ARS" }, 21, null)).toMatchObject({ ok: true, costo: { moneda: "ARS", dolar: null } });
    // 21,53 − 1,13 en coma flotante deja decimales sueltos.
    expect(reglas.costoDeLaFila({ ...fila, source_cost_price: 21.53, impuesto_interno: 1.13 }, 21, 1500)).toMatchObject({ costo: { costo: 20.4 } });
  });

  it("sin IVA cargado vale 21, y un IVA en cero se respeta", () => {
    expect(reglas.costoDeLaFila(fila, null, 1500)).toMatchObject({ costo: { ivaPct: 21 } });
    expect(reglas.costoDeLaFila(fila, 0, 1500)).toMatchObject({ costo: { ivaPct: 0 } });
  });

  it("dice por qué no hay costo", () => {
    expect(reglas.costoDeLaFila({ ...fila, impuesto_interno: null }, 21, 1500)).toEqual({ ok: false, motivo: "falta_leer_air" });
    expect(reglas.costoDeLaFila({ ...fila, stock_por_deposito: null }, 21, 1500)).toEqual({ ok: false, motivo: "falta_leer_air" });
    expect(reglas.costoDeLaFila({ ...fila, source_cost_price: null }, 21, 1500)).toEqual({ ok: false, motivo: "sin_costo" });
    expect(reglas.costoDeLaFila({ ...fila, source_cost_price: 8 }, 21, 1500)).toEqual({ ok: false, motivo: "sin_costo" });
    expect(reglas.costoDeLaFila(fila, 21, null)).toEqual({ ok: false, motivo: "sin_dolar" });
  });
});

const AJUSTES: AjustesDeMercadoLibre = { ...reglas.AJUSTES_POR_DEFECTO, actualizado_en: hace(10) };

describe("armarProducto", () => {
  const LECTURA = reglas.columnasDeLaLectura(
    {
      pedido: { ...PEDIDO, precio: 10_000_000 },
      envio: { costo: 500_000, pesoFacturable: 1300, detalle: {} },
      cargo: { cargo: 1_300_000, cargoPct: 13, costoFijo: null, detalle: {} },
      dolar: 1500,
      origen: "precio_guardado",
    },
    AHORA,
  );
  const GUARDADO: FilaDeProducto = {
    product_id: 7,
    categoria_id: "MLA1652",
    categoria_nombre: "Notebooks",
    modelo: "[MODELO]",
    tipo_de_publicacion: null,
    opcion_de_cuotas: null,
    precio_ars: 100_000,
    ...LECTURA,
    sugerencia: null,
    actualizado_en: hace(0),
    actualizado_por: null,
  };
  const PEDIDO_GUARDADO = LECTURA.lectura_pedido as PedidoGuardado;
  const DATOS: DatosDelProducto = {
    producto: { id: 7, nombre: "[NOMBRE]", sku: "SKU-7", marca: "[MARCA]", imagen: null, fotos: 2, codigoDeBarras: "7790000000017", pesoKg: 1.2, ivaPct: 21, stockReservado: 1, multiplicador: 1 },
    fila: { external_id: "37312", source_cost_price: 40, source_currency: "USD", impuesto_interno: 0, impuesto_interno_alicuota: 0, stock_por_deposito: { ros: 5, lug: 9 }, stock_reserved: 0, price_multiplier: 1, active: true, last_synced_at: hace(2) },
    medidas: MEDIDAS,
    guardado: GUARDADO,
  };
  const CONTEXTO: ContextoDeLosProductos = { ajustes: { ...AJUSTES, iibb_pct: 3, otros_impuestos_pct: 1, embalaje_ars: 500, publicidad_pct: 2.5 }, dolar: 1500, vendedorId: "8035443", modalidad: "drop_off", ahora: AHORA };
  const con = (cambio: Partial<FilaDeProducto>) => reglas.armarProducto({ ...DATOS, guardado: { ...GUARDADO, ...cambio } }, CONTEXTO);

  it("arma la cuenta con la última lectura, el dólar y los ajustes de hoy, y los términos suman Te queda", () => {
    const p = reglas.armarProducto(DATOS, CONTEXTO);
    expect(p.ganancia).toEqual({
      criterio: "con_iva",
      estado: "bajo_la_minima",
      precio_ars: 100_000,
      ingreso_ars: 100_000,
      cargo_ars: 13_000,
      envio_ars: 5_000,
      impuestos_ars: 4_000,
      publicidad_ars: 2_500,
      costo_ars: 72_600,
      embalaje_ars: 500,
      ganancia_ars: 2_400,
      ganancia_pct: 2.4,
    });
    expect(p).toMatchObject({ sin_ganancia: null, faltantes: [], se_puede_cotizar: true, codigo_de_air: "37312", stock: { publicable: 3, en_la_sucursal: 5, reservado: 1 }, lectura: { estado: "al_dia", peso_facturable_g: 1300 } });
    // Con otro dólar cambia el costo sin volver a leer los cargos.
    expect(reglas.armarProducto(DATOS, { ...CONTEXTO, dolar: 1600 }).ganancia?.costo_ars).toBe(77_440);
  });

  it("la lectura guarda lo que se mandó", () => {
    expect(LECTURA.lectura_pedido).toMatchObject({ vendedor_id: "8035443", precio_ars: 100_000, categoria_id: "MLA1652", opcion_de_cuotas: "sin_cuotas", modalidad: "drop_off", modo: "me2", dimensiones: "8x30x40,1200", medidas_de: "categoria", envio_gratis: true, dolar: 1500 });
    expect(LECTURA).toMatchObject({ lectura_precio_ars: 100_000, cargo_ars: 13_000, envio_ars: 5_000, peso_facturable_g: 1300, lectura_error: null });
  });

  it("si cambió algo desde la lectura no hay ganancia, y dice por qué", () => {
    expect(con({ precio_ars: 120_000 })).toMatchObject({ ganancia: null, sin_ganancia: "lectura_de_otro_precio" });
    expect(con({ categoria_id: "MLA1" })).toMatchObject({ ganancia: null, sin_ganancia: "lectura_de_otros_datos" });
    expect(con({ tipo_de_publicacion: "premium" })).toMatchObject({ ganancia: null, sin_ganancia: "lectura_de_otros_datos", opcion_de_cuotas: "cuotas_6" });
    expect(reglas.armarProducto({ ...DATOS, producto: { ...DATOS.producto, pesoKg: 3 } }, CONTEXTO).sin_ganancia).toBe("lectura_de_otros_datos");
    // Al desvincular la cuenta se va la modalidad: no cambió ningún dato del producto, y el motivo lo dice.
    expect(reglas.armarProducto(DATOS, { ...CONTEXTO, modalidad: null })).toMatchObject({ ganancia: null, sin_ganancia: "sin_modalidad" });
    expect(reglas.armarProducto({ ...DATOS, guardado: null }, { ...CONTEXTO, modalidad: null }).sin_ganancia).toBe("sin_lectura");
    // La misma modalidad, pero de otra cuenta: los cargos pueden ser otros.
    expect(reglas.armarProducto(DATOS, { ...CONTEXTO, vendedorId: "777" })).toMatchObject({ ganancia: null, sin_ganancia: "lectura_de_otros_datos" });
    // Sin precio guardado vale el de la lectura si es el sugerido; si se leyó al precio que después borraron, no.
    expect(con({ precio_ars: null, lectura_pedido: { ...PEDIDO_GUARDADO, origen: "precio_sugerido" } }).ganancia?.precio_ars).toBe(100_000);
    expect(con({ precio_ars: null })).toMatchObject({ ganancia: null, sin_ganancia: "lectura_de_otro_precio", sugerido: null });
  });

  describe("el precio sugerido", () => {
    // Costo de 40 dólares a 1.500 con IVA: 72.600. Cargo de 13 %, envío de 5.000 y sin otros costos: a 115.900 queda el 20,01 %.
    const EN_CERO = { ...CONTEXTO, ajustes: AJUSTES };
    const { lectura_error: _error, lectura_error_en: _en, ...lectura } = reglas.columnasDeLaLectura(
      { pedido: { ...PEDIDO, precio: 11_590_000 }, envio: { costo: 500_000, pesoFacturable: 1300, detalle: {} }, cargo: { cargo: 1_506_700, cargoPct: 13, costoFijo: null, detalle: {} }, dolar: 1500, origen: "precio_sugerido", converge: true },
      AHORA,
    );
    const conSugerencia = (contexto: Partial<ContextoDeLosProductos>, cambio: Partial<FilaDeProducto> = {}) => reglas.armarProducto({ ...DATOS, guardado: { ...GUARDADO, sugerencia: lectura, ...cambio } }, { ...EN_CERO, ...contexto });

    it("va aparte de la lectura del precio guardado, con lo que deja hoy", () => {
      const p = conSugerencia({});
      expect(p.lectura?.precio_ars).toBe(100_000);
      expect(p.ganancia?.precio_ars).toBe(100_000);
      expect(p.sugerido).toMatchObject({ precio_ars: 115_900, converge: true, leido_en: AHORA.toISOString(), ganancia: { estado: "cumple", precio_ars: 115_900 } });
      // El que ya es el precio guardado no se sugiere.
      expect(conSugerencia({}, { precio_ars: 115_900 }).sugerido).toBeNull();
    });

    it("se mide con el dólar y los ajustes de hoy, no con los de cuando se buscó", () => {
      expect(conSugerencia({ dolar: 1800 }).sugerido?.ganancia.estado).toBe("bajo_la_minima");
      expect(conSugerencia({ ajustes: { ...AJUSTES, ganancia_objetivo_pct: 30 } }).sugerido?.ganancia.estado).toBe("bajo_el_objetivo");
      const noLlegaba = { ...lectura, lectura_pedido: { ...(lectura.lectura_pedido as PedidoGuardado), converge: false } };
      expect(conSugerencia({ ajustes: { ...AJUSTES, ganancia_objetivo_pct: 15 } }, { sugerencia: noLlegaba }).sugerido).toMatchObject({ converge: false, ganancia: { estado: "cumple" } });
    });

    it("con otros datos u otra cuenta no hay sugerido", () => {
      expect(conSugerencia({}, { categoria_id: "MLA1" }).sugerido).toBeNull();
      expect(conSugerencia({ vendedorId: "777" }).sugerido).toBeNull();
      expect(conSugerencia({ modalidad: null }).sugerido).toBeNull();
      expect(conSugerencia({ dolar: null }).sugerido).toBeNull();
    });

    it("una búsqueda va a la lectura solo si el precio es el mismo o no hay precio", () => {
      const encontrada = { ...lectura, lectura_error: null, lectura_error_en: null };
      expect(reglas.columnasDelSugerido(encontrada, 100_000)).toEqual({ sugerencia: lectura, lectura_error: null, lectura_error_en: null });
      for (const precio of [null, 115_900]) expect(reglas.columnasDelSugerido(encontrada, precio)).toEqual({ ...encontrada, sugerencia: null });
    });
  });

  it("sin leer AIR no hay stock ni ganancia; sin lectura de cargos tampoco hay ganancia", () => {
    const sinAir = reglas.armarProducto({ ...DATOS, fila: { ...DATOS.fila, stock_por_deposito: null } }, CONTEXTO);
    expect(sinAir).toMatchObject({ ganancia: null, sin_ganancia: "falta_leer_air", se_puede_cotizar: false, air: { estado: "falta_leer_air", costo: null, costo_ars: null }, stock: { publicable: 0, en_la_sucursal: null } });
    expect(reglas.armarProducto({ ...DATOS, guardado: null }, CONTEXTO)).toMatchObject({ lectura: null, sin_ganancia: "sin_lectura", faltantes: ["sin_modelo", "sin_categoria"], se_puede_cotizar: false });
  });

  it("avisa si algún multiplicador no vale 1, y no lo aplica", () => {
    expect(reglas.armarProducto(DATOS, CONTEXTO).air.multiplicador_distinto_de_uno).toBe(false);
    const p = reglas.armarProducto({ ...DATOS, fila: { ...DATOS.fila, price_multiplier: 1.1 } }, CONTEXTO);
    expect(p.air).toMatchObject({ multiplicador_distinto_de_uno: true, costo_ars: 72_600 });
  });

  it("un error de lectura se muestra sin tokens y sin borrar la lectura anterior", () => {
    const p = con(reglas.columnasDelError("falló con APP_USR-123456789", AHORA));
    expect(p.lectura_error).toEqual({ mensaje: "falló con ***", en: AHORA.toISOString() });
    expect(p.ganancia).not.toBeNull();
  });
});

describe("la cuenta como sale por el módulo", () => {
  it("nunca lleva los tokens ni el turno", () => {
    const fila: FilaDeCuenta = {
      id: 1,
      vendedor_id: "8035443",
      apodo: "TEQO",
      sitio: "MLA",
      acceso_cifrado: "v1:secreto:a:b",
      renovacion_cifrada: "v1:secreto:c:d",
      acceso_vence_en: hace(-5),
      renovada_en: null,
      permisos: "offline_access read  write",
      vinculada_por: "3f0c1b9a-4d2e-4f6a-8b7c-0123456789ab",
      vinculada_en: hace(1),
      estado: "vinculada",
      estado_motivo: null,
      estado_en: hace(1),
      reputacion: null,
      reputacion_leida_en: null,
      modalidad_de_envio: "drop_off",
      modalidad_leida_en: hace(1),
      renovando_hasta: null,
      turno_de_renovacion: "un-turno",
      actualizado_en: hace(1),
    };
    const cuenta = reglas.cuentaDelPanel(fila);
    expect(cuenta.permisos).toEqual(["offline_access", "read", "write"]);
    expect(JSON.stringify(cuenta)).not.toMatch(/secreto|cifrad|turno|vence/);
  });
});

describe("los pedidos del módulo", () => {
  it("los ajustes se validan enteros aunque llegue uno solo", () => {
    expect(reglas.validarAjustes(AJUSTES, { publicidad_pct: 3.5 })).toEqual({ ok: true, ajustes: { ...AJUSTES, publicidad_pct: 3.5 }, cambios: { publicidad_pct: 3.5 } });
    for (const [cuerpo, mensaje] of [
      [{ ganancia_minima_pct: 25 }, /^Revisá la ganancia mínima: no puede ser mayor/],
      [{ ganancia_objetivo_pct: 5 }, /^Revisá la ganancia mínima: no puede ser mayor/],
      [{ ganancia_objetivo_pct: 100 }, /no puede pasar de 99,99/],
      [{ publicidad_pct: -1 }, /^Revisá la publicidad: no puede ser negativo/],
      [{ iibb_pct: 3.555 }, /hasta dos decimales/],
      [{ embalaje_ars: "500" }, /tiene que ser un número/],
      [{ antiguedad_maxima_horas: 0 }, /va de 1 a 168 horas/],
      // La sucursal es una decisión tomada: no se edita.
      [{ sucursal_de_retiro: "lug" }, /hay un campo que no es un ajuste/],
      [{}, /no hay nada para cambiar/],
      [undefined, /no hay nada para cambiar/],
      [[], /tiene que ser un objeto/],
    ] as [unknown, RegExp][]) {
      expect(reglas.validarAjustes(AJUSTES, cuerpo)).toEqual({ ok: false, error: expect.stringMatching(mensaje) });
    }
  });

  it("acepta cualquier porcentaje de dos decimales", () => {
    for (let c = 0; c <= 10_000; c += 1) if (!reglas.esquemaDeAjustes.safeParse({ iibb_pct: c / 100 }).success) throw new Error(`rechazó ${c / 100}`);
  });

  it("los ajustes de la fila salen como números, aunque la base los mande como texto", () => {
    const fila = { ...reglas.AJUSTES_POR_DEFECTO, id: 1, ganancia_objetivo_pct: "22.50", publicidad_pct: "4", actualizado_en: hace(1), actualizado_por: "x" };
    const ajustes = reglas.ajustesDeLaFila(fila);
    expect(ajustes).toEqual({ ...AJUSTES, ganancia_objetivo_pct: 22.5, publicidad_pct: 4, actualizado_en: hace(1) });
    expect(reglas.reglasDe(ajustes)).toEqual({ criterio: "con_iva", iibbPct: 0, otrosImpuestosPct: 0, publicidadPct: 4, embalaje: 0, objetivoPct: 22.5, minimaPct: 10 });
  });

  describe("guardar un producto", () => {
    const guardado = { categoria_id: "MLA1", tipo_de_publicacion: "premium", opcion_de_cuotas: "cuotas_3" } as const;

    it("devuelve solo las columnas que cambian", () => {
      expect(reglas.validarProducto(null, { product_id: 7, precio_ars: 1999.99, modelo: " X1 " })).toEqual({ ok: true, productId: 7, columnas: { precio_ars: 1999.99, modelo: "X1" } });
    });

    it("al cambiar la categoría no queda el nombre de la anterior", () => {
      expect(reglas.validarProducto(guardado, { product_id: 7, categoria_id: "MLA2" })).toMatchObject({ columnas: { categoria_id: "MLA2", categoria_nombre: null } });
      expect(reglas.validarProducto(guardado, { product_id: 7, categoria_id: null })).toMatchObject({ columnas: { categoria_id: null, categoria_nombre: null } });
      expect(reglas.validarProducto(guardado, { product_id: 7, categoria_id: "MLA2", categoria_nombre: "Mouses" })).toMatchObject({ columnas: { categoria_nombre: "Mouses" } });
      expect(reglas.validarProducto(guardado, { product_id: 7, categoria_id: "MLA1" })).toEqual({ ok: true, productId: 7, columnas: { categoria_id: "MLA1" } });
    });

    it("la opción de cuotas tiene que ser del tipo de publicación", () => {
      expect(reglas.validarProducto(guardado, { product_id: 7, tipo_de_publicacion: "clasica" })).toMatchObject({ columnas: { tipo_de_publicacion: "clasica", opcion_de_cuotas: null } });
      expect(reglas.validarProducto(guardado, { product_id: 7, opcion_de_cuotas: "cuotas_12" })).toMatchObject({ ok: true });
      expect(reglas.validarProducto(guardado, { product_id: 7, opcion_de_cuotas: "interes_bajo" })).toEqual({ ok: false, error: "Revisá las cuotas: no es una opción de la publicación Premium" });
      expect(reglas.validarProducto(null, { product_id: 7, opcion_de_cuotas: "cuotas_3" })).toEqual({ ok: false, error: expect.stringContaining("primero elegí el tipo") });
    });

    it.each([
      [{ precio_ars: 100 }, /falta el producto/],
      [{ product_id: 7 }, /no hay nada para cambiar/],
      [{ product_id: 7, precio_ars: 0 }, /tiene que ser mayor a cero/],
      [{ product_id: 7, precio_ars: 0.0000001 }, /tiene que ser mayor a cero/],
      [{ product_id: 7, categoria_id: "MLB12" }, /^Revisá la categoría: tiene que ser un código de categoría/],
      [{ product_id: 7, cargo_ars: 1 }, /no se puede guardar/],
    ] as [unknown, RegExp][])("rechaza %j", (cuerpo, mensaje) => {
      expect(reglas.validarProducto(null, cuerpo)).toEqual({ ok: false, error: expect.stringMatching(mensaje) });
    });
  });

  it("cotizar acepta hasta veinte productos", () => {
    const ids = Array.from({ length: reglas.MAXIMO_POR_LECTURA }, (_, i) => i + 1);
    expect(reglas.esquemaDeCotizar.safeParse({ product_ids: ids, precio: "sugerido" }).success).toBe(true);
    for (const malo of [{ product_ids: [] }, { product_ids: [...ids, 99] }, { product_ids: [1.5] }, { product_ids: [1], precio: "otro" }, {}]) expect(reglas.esquemaDeCotizar.safeParse(malo).success).toBe(false);
  });

  it("calcular pide un precio, y la opción de cuotas va con su tipo", () => {
    expect(reglas.esquemaDeCalcular.safeParse({ product_id: 7, precio_ars: 100.5 }).success).toBe(true);
    expect(reglas.esquemaDeCalcular.safeParse({ product_id: 7, precio_ars: 1, tipo_de_publicacion: "premium", opcion_de_cuotas: "cuotas_9" }).success).toBe(true);
    expect(reglas.esquemaDeCalcular.safeParse({ product_id: 7, precio_ars: 1, opcion_de_cuotas: "cuotas_9" }).success).toBe(false);
    expect(reglas.esquemaDeCalcular.safeParse({ product_id: 7 }).success).toBe(false);
  });

  it("categoria lee el producto de la consulta, que llega como texto", () => {
    expect(reglas.esquemaDeCategoria.parse({ modulo: "mercadolibre", recurso: "categoria", product_id: "7" })).toEqual({ product_id: 7 });
    for (const product_id of ["", "x", "-1", undefined]) expect(reglas.esquemaDeCategoria.safeParse({ product_id }).success).toBe(false);
  });

  it("ningún mensaje de validación muestra el nombre de una columna", () => {
    const campos = [...Object.keys(reglas.esquemaDeProducto.innerType().shape), ...Object.keys(reglas.esquemaDeAjustes.innerType().shape), ...Object.keys(reglas.esquemaDeCotizar.shape)];
    expect(campos).toContain("publicidad_pct");
    for (const campo of campos) {
      const mensaje = reglas.mensajeDeValidacion(new z.ZodError([{ code: "custom", path: [campo], message: "va distinto" }]));
      expect(mensaje).toMatch(/^Revisá .+: va distinto$/);
      expect(mensaje).not.toMatch(/_|los datos/);
    }
  });

  it("los errores salen con su estado, su código y el dominio puesto", () => {
    expect(reglas.errorDelModulo("otro_dominio", { dominio: "teqo.com.ar" })).toEqual({ estado: 409, error: "Abrí el panel en teqo.com.ar para vincular.", details: { dominio: "teqo.com.ar", codigo: "otro_dominio" } });
    expect(reglas.errorDelModulo("datos_invalidos", { mensaje: "Revisá el precio" })).toEqual({ estado: 400, error: "Revisá el precio", details: { codigo: "datos_invalidos" } });
  });

  it("ningún texto lleva signos de exclamación", () => {
    const textos = [reglas.RESULTADOS_DEL_INTENTO, reglas.NOMBRES_DE_ESTADOS, reglas.NOMBRES_DE_MOTIVOS, reglas.NOMBRES_DE_FALTANTES, reglas.NOMBRES_DE_ESTADOS_DE_AIR].flatMap((t) => Object.values(t));
    for (const texto of [...textos, ...Object.values(reglas.ERRORES).map((e) => e.mensaje)]) expect(texto).not.toMatch(/[¡!]/);
  });
});
