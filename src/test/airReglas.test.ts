import { describe, expect, it } from "vitest";
import {
  cambiosDeAir,
  camposDeAir,
  claveDeCodigo,
  depositosValidos,
  entranteDeAir,
  entranteDeAirEn,
  formaDeMetadatos,
  fotosDeLaFichaDeAir,
  imagenesDeMetadatos,
  monedaDeAir,
  numeroDeAir,
  DEPOSITOS_DE_AIR,
  stockDeAir,
  stockPorDepositoDeAir,
  type ArticuloDeAir,
  type FilaDeAir,
} from "../../api/_shared/airReglas";
import { SUCURSALES_DE_AIR } from "../../api/_shared/mercadolibreReglas";

// El artículo de ejemplo de la documentación de AIR (api.air-intra.com/docs).
const estabilizador: ArticuloDeAir = {
  codigo: "37312",
  descrip: "ESTABILIZADOR TRV MICROVOLT L 1200",
  part_number: "7798026131718",
  precio: 21.53,
  moneda: "DOL",
  impuesto_iva: { alicuota: 10.5, base_imponible: 21.53, impuesto_determinado: 2.26 },
  impuesto_interno: { alicuota: 0, base_imponible: 21.53, impuesto_determinado: 0 },
  ros: { name: "Rosario", fisico: 76, disponible: 63, entrante: 0 },
  mza: { name: "Mendoza", fisico: 8, disponible: 8, entrante: 0 },
  cba: { name: "Cordoba", fisico: 76, disponible: 76, entrante: 0 },
  lug: { name: "Lugano", fisico: 39, disponible: 39, entrante: 4 },
  air: { name: "General", fisico: 100, disponible: 100, entrante: 0 },
  rubro: "001-0160",
  grupo: "23",
};

describe("AIR: números y códigos", () => {
  it("lee números con punto, con coma y con separador de miles", () => {
    expect(numeroDeAir("1480.00")).toBe(1480);
    expect(numeroDeAir("1.480,50")).toBe(1480.5);
    expect(numeroDeAir("1,480.50")).toBe(1480.5);
    expect(numeroDeAir("1480,5")).toBe(1480.5);
    expect(numeroDeAir(21.53)).toBe(21.53);
    expect(numeroDeAir("")).toBe(0);
    expect(numeroDeAir(null)).toBe(0);
    expect(numeroDeAir("sin dato")).toBe(0);
  });

  it("compara códigos sin espacios, sin ceros a la izquierda y sin importar mayúsculas", () => {
    expect(claveDeCodigo(" 001120 ")).toBe("1120");
    expect(claveDeCodigo("cx5600")).toBe("CX5600");
    expect(claveDeCodigo("0")).toBe("0");
    expect(claveDeCodigo(null)).toBe("");
  });

  it("reconoce la moneda y no adivina la que no conoce", () => {
    expect(monedaDeAir("DOL")).toBe("USD");
    expect(monedaDeAir("usd")).toBe("USD");
    expect(monedaDeAir("PES")).toBe("ARS");
    expect(monedaDeAir(undefined)).toBe("USD");
    expect(monedaDeAir("EUR")).toBeNull();
  });
});

describe("AIR: depósitos", () => {
  it("se queda con los depósitos conocidos y, si no hay ninguno, con Rosario", () => {
    expect(depositosValidos(["lug", "ros", "lug", "air", 7])).toEqual(["ros", "lug"]);
    expect(depositosValidos([])).toEqual(["ros"]);
    expect(depositosValidos("ros")).toEqual(["ros"]);
    expect(depositosValidos(undefined)).toEqual(["ros"]);
  });

  it("suma lo disponible solo de los depósitos elegidos", () => {
    expect(stockDeAir(estabilizador, ["ros"])).toEqual({ disponible: 63, demora: 0 });
    expect(stockDeAir(estabilizador, ["ros", "lug"])).toEqual({ disponible: 102, demora: 0 });
    expect(stockDeAir(estabilizador, ["ros", "lug", "cba", "mza"]).disponible).toBe(186);
  });

  it("avisa demora cuando hay stock pero no en Rosario", () => {
    const sinRosario = { ...estabilizador, ros: { disponible: 0 } };
    expect(stockDeAir(sinRosario, ["ros", "lug"])).toEqual({ disponible: 39, demora: 3 });
    expect(stockDeAir(sinRosario, ["ros"])).toEqual({ disponible: 0, demora: 0 });
    expect(stockDeAir(estabilizador, ["lug"])).toEqual({ disponible: 39, demora: 3 });
  });

  it("no cuenta stock negativo ni fracciones", () => {
    const raro = { ...estabilizador, ros: { disponible: -4 }, lug: { disponible: "2.9" } };
    expect(stockDeAir(raro, ["ros", "lug"]).disponible).toBe(2);
  });

  it("guarda aparte lo disponible en cada depósito, cuente o no para la tienda", () => {
    expect(stockPorDepositoDeAir(estabilizador)).toEqual({ ros: 63, lug: 39, cba: 76, mza: 8 });
    // Siempre las cuatro claves, con enteros desde cero: "General" (air) no es un depósito.
    expect(stockPorDepositoDeAir({ ros: { disponible: "2.9" }, lug: { disponible: -4 }, cba: null, air: { disponible: 100 } })).toEqual({ ros: 2, lug: 0, cba: 0, mza: 0 });
    expect(stockPorDepositoDeAir({})).toEqual({ ros: 0, lug: 0, cba: 0, mza: 0 });
  });

  it("usa las mismas claves de depósito que Mercado Libre", () => {
    expect(DEPOSITOS_DE_AIR.map((d) => d.clave)).toEqual([...SUCURSALES_DE_AIR]);
    expect(Object.keys(stockPorDepositoDeAir(estabilizador)).sort()).toEqual([...SUCURSALES_DE_AIR].sort());
  });

  it("suma lo que está por entrar a cualquier depósito", () => {
    expect(entranteDeAir(estabilizador)).toBe(4);
  });

  it("para la preventa cuenta solo lo que entra a los depósitos elegidos", () => {
    // Las 4 unidades entran a Lugano: con Rosario solo, no hay nada para ofrecer.
    expect(entranteDeAirEn(estabilizador, ["ros"])).toBe(0);
    expect(entranteDeAirEn(estabilizador, ["ros", "lug"])).toBe(4);
    expect(entranteDeAirEn(estabilizador, [])).toBe(0);
    const aRosario = { ...estabilizador, ros: { disponible: 0, entrante: "6.0000" }, air: { disponible: 0, entrante: 10 } };
    // El total general repite lo de los depósitos: no se suma encima.
    expect(entranteDeAirEn(aRosario, ["ros"])).toBe(6);
    expect(entranteDeAirEn(aRosario, ["ros", "lug"])).toBe(10);
  });

  it("si AIR informa los entrantes solo en el total general, vale ese total", () => {
    const sinRepartir: ArticuloDeAir = { codigo: "9", precio: 10, ros: { disponible: 0, entrante: 0 }, lug: { disponible: 0 }, air: { disponible: 0, entrante: 12 } };
    expect(entranteDeAirEn(sinRepartir, ["ros"])).toBe(12);
    expect(entranteDeAirEn({ codigo: "9", precio: 10, air: { entrante: -3 } }, ["ros"])).toBe(0);
    expect(entranteDeAirEn({ codigo: "9", precio: 10 }, ["ros"])).toBe(0);
  });
});

describe("AIR: costo de un artículo", () => {
  it("en dólares, el costo es el precio sin IVA", () => {
    const leido = camposDeAir(estabilizador, { cotizacion: 1480, depositos: ["ros"] });
    expect(leido).toEqual({
      ok: true,
      campos: {
        cost_price: 21.53,
        source_cost_price: 21.53,
        source_currency: "USD",
        source_exchange_rate: 1480,
        stock_available: 63,
        stock_entrante: 0,
        stock_por_deposito: { ros: 63, lug: 39, cba: 76, mza: 8 },
        impuesto_interno: 0,
        impuesto_interno_alicuota: 0,
        active: true,
        lead_time_days: 0,
      },
    });
  });

  it("lee las unidades en camino a los depósitos elegidos", () => {
    const leido = camposDeAir({ ...estabilizador, ros: { disponible: 0, entrante: 15 } }, { cotizacion: 1480, depositos: ["ros"] });
    expect(leido).toMatchObject({ ok: true, campos: { stock_available: 0, stock_entrante: 15 } });
  });

  it("suma el impuesto interno, que no es crédito fiscal", () => {
    const conInterno = { ...estabilizador, precio: 100, impuesto_interno: { alicuota: 10.5, base_imponible: 100, impuesto_determinado: 10.5 } };
    const leido = camposDeAir(conInterno, { cotizacion: null, depositos: ["ros"] });
    expect(leido.ok && leido.campos.cost_price).toBe(110.5);
    expect(leido.ok && leido.campos.source_exchange_rate).toBeNull();
  });

  it("calcula el impuesto interno con la alícuota si AIR no manda el importe", () => {
    const conAlicuota = { ...estabilizador, precio: 200, impuesto_interno: { alicuota: 19 } };
    const leido = camposDeAir(conAlicuota, { cotizacion: null, depositos: ["ros"] });
    expect(leido.ok && leido.campos.cost_price).toBe(238);
  });

  it("deja aparte el impuesto interno que sumó al costo, en la moneda del precio", () => {
    const opciones = { cotizacion: 1480, depositos: ["ros"] as const };
    const de = (cambios: Partial<ArticuloDeAir>) => {
      const leido = camposDeAir({ ...estabilizador, ...cambios }, opciones);
      if (!leido.ok) throw new Error("no se pudo leer");
      return leido.campos;
    };
    // El importe que informa AIR manda sobre la alícuota.
    expect(de({ precio: 100, impuesto_interno: { alicuota: "10.5000", base_imponible: 100, impuesto_determinado: "10,51" } })).toMatchObject({ source_cost_price: 110.51, impuesto_interno: 10.51, impuesto_interno_alicuota: 10.5 });
    // Sin importe, el que sale de la alícuota.
    expect(de({ precio: 200, impuesto_interno: { alicuota: 19 } })).toMatchObject({ source_cost_price: 238, impuesto_interno: 38, impuesto_interno_alicuota: 19 });
    // En pesos queda en pesos: no se pasa por la cotización, que solo toca cost_price.
    expect(de({ precio: 148000, moneda: "PES", impuesto_interno: { alicuota: 10, impuesto_determinado: 14800 } })).toMatchObject({ cost_price: 110, source_cost_price: 162800, source_currency: "ARS", impuesto_interno: 14800, impuesto_interno_alicuota: 10 });
    // Sin impuesto interno va cero y no nulo: nulo quiere decir que falta leer.
    expect(de({ impuesto_interno: null })).toMatchObject({ source_cost_price: 21.53, impuesto_interno: 0, impuesto_interno_alicuota: 0 });
  });

  it("un impuesto interno que la base rechazaría no frena la tanda ni cambia el costo", () => {
    const de = (impuesto_interno: ArticuloDeAir["impuesto_interno"]) => camposDeAir({ ...estabilizador, precio: 100, impuesto_interno }, { cotizacion: null, depositos: ["ros"] });
    expect(de({ alicuota: -5, impuesto_determinado: -5 })).toMatchObject({ campos: { cost_price: 100, impuesto_interno: 0, impuesto_interno_alicuota: 0 } });
    expect(de({ alicuota: 10, base_imponible: -50 })).toMatchObject({ campos: { cost_price: 95, impuesto_interno: 0, impuesto_interno_alicuota: 10 } });
    expect(de({ alicuota: 105000, impuesto_determinado: 10.5 })).toMatchObject({ campos: { cost_price: 110.5, impuesto_interno: 10.5, impuesto_interno_alicuota: 9999.99 } });
  });

  it("los depósitos elegidos cambian el stock de la tienda, no el de cada depósito", () => {
    const con = (depositos: Array<"ros" | "lug" | "cba" | "mza">) => camposDeAir(estabilizador, { cotizacion: null, depositos });
    const cadaUno = { ros: 63, lug: 39, cba: 76, mza: 8 };
    expect(con(["ros"])).toMatchObject({ campos: { stock_available: 63, stock_por_deposito: cadaUno } });
    expect(con(["lug", "mza"])).toMatchObject({ campos: { stock_available: 47, stock_por_deposito: cadaUno } });
  });

  it("pasa a dólares un precio en pesos con la cotización de AIR", () => {
    const enPesos = { ...estabilizador, precio: 148000, moneda: "PES" };
    const leido = camposDeAir(enPesos, { cotizacion: 1480, depositos: ["ros"] });
    expect(leido).toMatchObject({
      ok: true,
      campos: { cost_price: 100, source_cost_price: 148000, source_currency: "ARS", source_exchange_rate: 1480 },
    });
  });

  it("no inventa un costo: en pesos sin cotización, en otra moneda o sin precio, no se lee", () => {
    const enPesos = { ...estabilizador, precio: 148000, moneda: "PES" };
    expect(camposDeAir(enPesos, { cotizacion: null, depositos: ["ros"] })).toEqual({ ok: false, motivo: "moneda" });
    expect(camposDeAir(enPesos, { cotizacion: 0, depositos: ["ros"] })).toEqual({ ok: false, motivo: "moneda" });
    expect(camposDeAir({ ...estabilizador, moneda: "EUR" }, { cotizacion: 1480, depositos: ["ros"] })).toEqual({ ok: false, motivo: "moneda" });
    expect(camposDeAir({ ...estabilizador, precio: 0 }, { cotizacion: 1480, depositos: ["ros"] })).toEqual({ ok: false, motivo: "sin_precio" });
    expect(camposDeAir({ codigo: "1" }, { cotizacion: 1480, depositos: ["ros"] })).toEqual({ ok: false, motivo: "sin_precio" });
  });

  it("lee una fila de stock y precio, que no trae moneda", () => {
    const fila = { codigo: "20133", precio: 19.14, ros: { disponible: 5 }, lug: { disponible: 1 } };
    const leido = camposDeAir(fila, { cotizacion: null, depositos: ["ros", "lug"] });
    expect(leido).toMatchObject({ ok: true, campos: { cost_price: 19.14, source_currency: "USD", stock_available: 6 } });
  });
});

describe("AIR: qué se escribe después de una lectura", () => {
  const ahora = new Date("2026-12-22T15:00:00.000Z");
  const hace = (horas: number) => new Date(ahora.getTime() - horas * 60 * 60_000).toISOString();
  const fila = (cambios: Partial<FilaDeAir>): FilaDeAir => ({
    id: `fila-${cambios.external_id}`,
    product_id: Number(cambios.external_id),
    supplier_id: "air",
    external_id: null,
    cost_price: 10,
    stock_available: 5,
    active: true,
    last_synced_at: hace(1),
    ...cambios,
  });
  const lectura = (articulos: ArticuloDeAir[], consultados: string[], preguntados: string[] = consultados) => ({
    articulos: new Map(articulos.map((a) => [claveDeCodigo(a.codigo), a])),
    consultados: new Set(consultados),
    preguntados: new Set(preguntados),
  });
  const opciones = { cotizacion: 1480, depositos: ["ros"] as const, ahora };
  const dolares = (codigo: string, precio: number, disponible: number): ArticuloDeAir => ({ codigo, precio, moneda: "DOL", ros: { disponible } });

  it("actualiza el costo y el stock de lo que AIR devolvió", () => {
    const cambios = cambiosDeAir([fila({ external_id: "101" }), fila({ external_id: "0102" })], lectura([dolares("101", 12.5, 9), dolares("102", 10, 5)], ["101", "102"]), opciones);

    expect(cambios.encontradas).toEqual([
      expect.objectContaining({ id: "fila-101", product_id: 101, supplier_id: "air", cost_price: 12.5, stock_available: 9, source_currency: "USD", active: true, last_synced_at: ahora.toISOString() }),
      expect.objectContaining({ id: "fila-0102", cost_price: 10, stock_available: 5 }),
    ]);
    // Solo el 101 cambió: el 102 quedó igual y no hace falta tocar su producto.
    expect(cambios.cambiados).toEqual([101]);
    expect(cambios).toMatchObject({ sinStock: [], noEncontrados: 0, omitidos: 0, sinNoticias: 0, vencidos: 0 });
  });

  it("no toma como cambio una diferencia de costo de redondeo", () => {
    const cambios = cambiosDeAir([fila({ external_id: "101", cost_price: 21.53 })], lectura([dolares("101", 21.5312, 5)], ["101"]), opciones);
    expect(cambios.cambiados).toEqual([]);
    expect(cambios.encontradas).toHaveLength(1);
  });

  it("deja sin stock, con su costo, lo que AIR ya no devuelve o devuelve sin precio", () => {
    const cambios = cambiosDeAir(
      [fila({ external_id: "201" }), fila({ external_id: "202" }), fila({ external_id: "203", stock_available: 0 })],
      lectura([dolares("202", 0, 7)], ["201", "202", "203"]),
      opciones,
    );
    expect(cambios.noEncontrados).toBe(3);
    expect(cambios.sinStock).toEqual([
      { id: "fila-201", product_id: 201, supplier_id: "air", last_synced_at: ahora.toISOString(), updated_at: ahora.toISOString(), stock_available: 0, stock_entrante: 0, stock_por_deposito: { ros: 0, lug: 0, cba: 0, mza: 0 } },
      expect.objectContaining({ id: "fila-202", stock_available: 0 }),
      expect.objectContaining({ id: "fila-203", stock_available: 0 }),
    ]);
    // Ninguna fila de sinStock lleva costo ni impuesto interno: el upsert los pisaría.
    expect(cambios.sinStock.every((f) => !("cost_price" in f) && !("impuesto_interno" in f) && !("impuesto_interno_alicuota" in f))).toBe(true);
    // El 203 ya estaba sin stock: su producto no cambia.
    expect(cambios.cambiados.sort()).toEqual([201, 202]);
  });

  it("no toca lo que viene en pesos sin cotización", () => {
    const enPesos: ArticuloDeAir = { codigo: "301", precio: 148000, moneda: "PES", ros: { disponible: 3 } };
    const sin = cambiosDeAir([fila({ external_id: "301" })], lectura([enPesos], ["301"]), { ...opciones, cotizacion: null });
    expect(sin).toMatchObject({ encontradas: [], sinStock: [], cambiados: [], omitidos: 1, noEncontrados: 0 });

    const con = cambiosDeAir([fila({ external_id: "301" })], lectura([enPesos], ["301"]), opciones);
    expect(con.encontradas[0]).toMatchObject({ cost_price: 100, source_cost_price: 148000, source_currency: "ARS", source_exchange_rate: 1480 });
  });

  it("no toca aquello por lo que no se llegó a preguntar", () => {
    const cambios = cambiosDeAir([fila({ external_id: "401", last_synced_at: hace(500) })], lectura([], [], []), opciones);
    expect(cambios).toMatchObject({ encontradas: [], sinStock: [], cambiados: [], sinNoticias: 0, vencidos: 0 });
  });

  it("si AIR no contesta nada confiable, espera 48 horas antes de dejar un producto sin stock", () => {
    const filas = [
      fila({ external_id: "501", last_synced_at: hace(3) }),
      fila({ external_id: "502", last_synced_at: hace(49) }),
      fila({ external_id: "503", last_synced_at: hace(49), stock_available: 0 }),
      fila({ external_id: "504", last_synced_at: null }),
    ];
    const cambios = cambiosDeAir(filas, lectura([], [], ["501", "502", "503", "504"]), opciones);

    // 501 y 504 siguen como estaban; 502 venció; 503 no tenía stock que cuidar.
    expect(cambios.sinNoticias).toBe(3);
    expect(cambios.vencidos).toBe(1);
    expect(cambios.sinStock).toEqual([expect.objectContaining({ id: "fila-502", stock_available: 0, stock_por_deposito: { ros: 0, lug: 0, cba: 0, mza: 0 } })]);
    expect(cambios.cambiados).toEqual([502]);
    expect(cambios.noEncontrados).toBe(0);
  });

  it("guarda las unidades en camino aunque no cambien el costo ni el stock", () => {
    const enCamino: ArticuloDeAir = { codigo: "601", precio: 10, moneda: "DOL", ros: { disponible: 5, entrante: 8 } };
    const cambios = cambiosDeAir([fila({ external_id: "601", stock_entrante: 0 })], lectura([enCamino], ["601"]), opciones);
    expect(cambios.encontradas).toEqual([expect.objectContaining({ id: "fila-601", stock_available: 5, stock_entrante: 8 })]);
    // El costo y el stock son los mismos: los entrantes se pasan al producto aparte, para todos.
    expect(cambios.cambiados).toEqual([]);
  });

  it("guarda el stock por depósito y el impuesto interno, sin tomarlos como un cambio del producto", () => {
    const articulo: ArticuloDeAir = {
      codigo: "651",
      precio: 9,
      moneda: "DOL",
      impuesto_interno: { alicuota: 11.11, impuesto_determinado: 1 },
      ros: { disponible: 5 },
      lug: { disponible: 40 },
    };
    const sinInterno = dolares("652", 10, 5);
    const cambios = cambiosDeAir([fila({ external_id: "651" }), fila({ external_id: "652" })], lectura([articulo, sinInterno], ["651", "652"]), opciones);
    expect(cambios.encontradas).toEqual([
      expect.objectContaining({ cost_price: 10, stock_available: 5, stock_por_deposito: { ros: 5, lug: 40, cba: 0, mza: 0 }, impuesto_interno: 1, impuesto_interno_alicuota: 11.11 }),
      expect.objectContaining({ cost_price: 10, stock_available: 5, stock_por_deposito: { ros: 5, lug: 0, cba: 0, mza: 0 }, impuesto_interno: 0, impuesto_interno_alicuota: 0 }),
    ]);
    // Todas las filas de la tanda llevan las mismas columnas: la que faltara en una quedaría en nulo.
    expect(Object.keys(cambios.encontradas[0])).toEqual(Object.keys(cambios.encontradas[1]));
    // El costo y el stock son los de antes: no hay nada que pasarle a la tienda.
    expect(cambios.cambiados).toEqual([]);
  });

  it("cuida también las unidades en camino cuando AIR no contesta", () => {
    const filas = [
      fila({ external_id: "701", last_synced_at: hace(3), stock_available: 0, stock_entrante: 6 }),
      fila({ external_id: "702", last_synced_at: hace(49), stock_available: 0, stock_entrante: 6 }),
      fila({ external_id: "703", last_synced_at: hace(49), stock_available: 0, stock_entrante: 0 }),
    ];
    const cambios = cambiosDeAir(filas, lectura([], [], ["701", "702", "703"]), opciones);
    // 701 espera; 702 venció y pierde los entrantes; 703 no tenía nada que cuidar.
    expect(cambios.sinNoticias).toBe(2);
    expect(cambios.vencidos).toBe(1);
    expect(cambios.sinStock).toEqual([expect.objectContaining({ id: "fila-702", stock_available: 0, stock_entrante: 0 })]);
    // Su stock ya era 0: no hay costo ni stock que pasarle al producto.
    expect(cambios.cambiados).toEqual([]);
  });

  it("saltea las filas sin código", () => {
    const cambios = cambiosDeAir([fila({ external_id: "  " }), fila({ external_id: null })], lectura([], [""], [""]), opciones);
    expect(cambios).toMatchObject({ encontradas: [], sinStock: [], noEncontrados: 0, sinNoticias: 0 });
  });
});

describe("AIR: forma de los metadatos", () => {
  it("encuentra las fotos donde estén y guarda solo de qué servidor son", () => {
    const crudo = {
      codigo: "214402",
      descripcion: "x".repeat(200),
      imagenes: ["https://img.ejemplo.com.ar/p/214402_1.jpg", "https://img.ejemplo.com.ar/p/214402_2.JPG?v=3"],
      ficha: { html: '<p>Notebook</p><img src="https://cdn.otro.com/a/b.webp">', peso: 1.4 },
      galeria: [{ foto: "https://img.ejemplo.com.ar/ver?id=9" }],
    };
    expect(imagenesDeMetadatos(crudo).sort()).toEqual(
      [
        "https://cdn.otro.com/a/b.webp",
        "https://img.ejemplo.com.ar/p/214402_1.jpg",
        "https://img.ejemplo.com.ar/p/214402_2.JPG?v=3",
        "https://img.ejemplo.com.ar/ver?id=9",
      ].sort(),
    );
    const forma = formaDeMetadatos(crudo);
    expect(forma.tipo).toBe("objeto");
    expect(forma.imagenes).toBe(4);
    expect(forma.servidores.sort()).toEqual(["cdn.otro.com", "img.ejemplo.com.ar"]);
    expect(forma.campos).toEqual(expect.arrayContaining(["codigo", "descripcion", "imagenes", "ficha", "ficha.html", "galeria", "galeria[].foto"]));
    expect(forma.textos).toEqual(["descripcion"]);
    // Nunca se copian valores: ni el texto ni las direcciones completas.
    expect(JSON.stringify(forma)).not.toContain("214402_1");
    expect(JSON.stringify(forma)).not.toContain("xxxx");
  });

  it("distingue una respuesta vacía, una lista y un texto", () => {
    expect(formaDeMetadatos(null)).toMatchObject({ tipo: "vacio", campos: [], imagenes: 0 });
    expect(formaDeMetadatos({})).toMatchObject({ tipo: "vacio", campos: [] });
    expect(formaDeMetadatos([])).toMatchObject({ tipo: "vacio" });
    expect(formaDeMetadatos([{ clave: "Peso", valor: "1 kg" }])).toMatchObject({ tipo: "lista", campos: ["[].clave", "[].valor"], imagenes: 0 });
    expect(formaDeMetadatos("https://img.ejemplo.com.ar/a.png")).toMatchObject({ tipo: "texto", imagenes: 1, servidores: ["img.ejemplo.com.ar"] });
    expect(formaDeMetadatos(["https://img.ejemplo.com.ar/a.png", "https://img.ejemplo.com.ar/b.png"])).toMatchObject({ tipo: "lista", imagenes: 2 });
  });
});

describe("AIR: las fotos de la ficha", () => {
  // La forma que devuelve q=get_meta: la de una publicación de Mercado Libre.
  const ficha = {
    codiart: "38283",
    title: "Gabinete",
    texto: 'Ver <img src="https://otro.sitio.com/banner.jpg">',
    attributes: [{ id: "BRAND", name: "Marca", value: "Gamemax" }],
    pictures: [{ source: "https://www.air-intra.com/fotos/38283_1.jpg" }, { source: "https://www.air-intra.com/fotos/38283_2.jpg" }],
  };

  it("toma las direcciones de pictures, en orden, y nada de lo que aparece en los textos", () => {
    expect(fotosDeLaFichaDeAir(ficha)).toEqual({
      direcciones: ["https://www.air-intra.com/fotos/38283_1.jpg", "https://www.air-intra.com/fotos/38283_2.jpg"],
      descartadas: 0,
    });
    // La respuesta también puede venir como una lista con la ficha adentro.
    expect(fotosDeLaFichaDeAir([ficha]).direcciones).toHaveLength(2);
  });

  it("pasa todo a https, completa las que vienen sin protocolo y no repite", () => {
    const { direcciones, descartadas } = fotosDeLaFichaDeAir({
      pictures: [
        { source: "http://www.air-intra.com/fotos/a.jpg" },
        { source: "//www.air-intra.com/fotos/b.png" },
        { source: " https://www.air-intra.com/fotos/a.jpg " },
        "https://www.air-intra.com/fotos/con espacio.jpg",
      ],
    });
    expect(direcciones).toEqual(["https://www.air-intra.com/fotos/a.jpg", "https://www.air-intra.com/fotos/b.png", "https://www.air-intra.com/fotos/con%20espacio.jpg"]);
    expect(descartadas).toBe(0);
  });

  it("descarta lo que no es una dirección completa, lo que lleva usuario y las imágenes de relleno", () => {
    const { direcciones, descartadas } = fotosDeLaFichaDeAir({
      pictures: [
        { source: "fotos/relativa.jpg" },
        { source: "/fotos/sin-servidor.jpg" },
        { source: "" },
        { source: null },
        { otra: "https://www.air-intra.com/fotos/x.jpg" },
        { source: "ftp://www.air-intra.com/fotos/x.jpg" },
        { source: "https://usuario:clave@www.air-intra.com/fotos/x.jpg" },
        { source: "https://www.air-intra.com/fotos/sin_imagen.png" },
        { source: "https://www.air-intra.com/fotos/no-disponible.jpg" },
        { source: "https://www.air-intra.com/img/NoImage.jpg" },
        { source: "https://www.air-intra.com/fotos/buena.jpg" },
        42,
      ],
    });
    expect(direcciones).toEqual(["https://www.air-intra.com/fotos/buena.jpg"]);
    expect(descartadas).toBe(11);
  });

  it("no confunde un nombre de producto con una imagen de relleno", () => {
    const fotos = ["https://www.air-intra.com/fotos/nomade-x1.jpg", "https://www.air-intra.com/fotos/casino-rgb.jpg", "https://www.air-intra.com/sin_imagen/38283.jpg"];
    expect(fotosDeLaFichaDeAir({ pictures: fotos }).direcciones).toEqual(fotos);
  });

  it("guarda hasta el máximo y devuelve vacío cuando la ficha no trae fotos", () => {
    const muchas = Array.from({ length: 9 }, (_, i) => ({ source: `https://www.air-intra.com/fotos/${i}.jpg` }));
    expect(fotosDeLaFichaDeAir({ pictures: muchas }).direcciones).toHaveLength(5);
    expect(fotosDeLaFichaDeAir({ pictures: muchas }, 2).direcciones).toEqual(["https://www.air-intra.com/fotos/0.jpg", "https://www.air-intra.com/fotos/1.jpg"]);
    for (const vacia of [null, undefined, "", {}, [], { pictures: [] }, { pictures: null }, { pictures: "https://www.air-intra.com/a.jpg" }, "https://www.air-intra.com/a.jpg"]) {
      expect(fotosDeLaFichaDeAir(vacia), JSON.stringify(vacia)).toEqual({ direcciones: [], descartadas: 0 });
    }
  });
});
