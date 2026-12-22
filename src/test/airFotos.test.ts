import { describe, expect, it } from "vitest";
import {
  completarFotosDeAir,
  DIAS_SIN_FOTOS,
  fotosDeAirEnPausa,
  HORAS_DESPUES_DE_UN_FALLO,
  MARCA_DE_FALLO,
  MARCA_SIN_FOTOS,
  PRODUCTOS_CON_FOTOS_POR_CORRIDA,
  specsConMarca,
  tieneMarcaDeFotos,
  type FotoLista,
  type MarcaDeFotos,
  type ProductoSinFoto,
  type TareasDeFotos,
} from "../../api/_shared/airFotos";
import { ErrorDeAir } from "../../api/_shared/airServidor";
import { ErrorDeDescarga, type FotoDescargada } from "../../api/_shared/descargaDeFotos";

/** Un PNG al que solo le importa el encabezado; `sello` cambia el contenido para que no sean iguales entre sí. */
function png(ancho: number, alto: number, sello = 0): FotoDescargada {
  const bytes = Buffer.alloc(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  bytes.writeUInt32BE(ancho, 16);
  bytes.writeUInt32BE(alto, 20);
  bytes.writeUInt32BE(sello, 40);
  return { bytes, tipo: "image/png", extension: "png" };
}

const ficha = (...archivos: string[]) => ({ title: "Producto", pictures: archivos.map((archivo) => ({ source: `https://www.air-intra.com/fotos/${archivo}` })) });

interface Escenario {
  fichas: Record<string, unknown | Error>;
  /** Qué devuelve cada dirección; lo que no está es una foto buena de 1000 × 1000. */
  fotos?: Record<string, FotoDescargada | Error>;
  guardar?: (producto: ProductoSinFoto, fotos: FotoLista[]) => boolean | Error;
  /** Cuánto avanza el reloj con cada ficha y cada foto pedida. */
  tardaMs?: number;
}

function armar(escenario: Escenario) {
  let reloj = 1_000_000;
  let sello = 0;
  const pedidas: string[] = [];
  const bajadas: string[] = [];
  const guardadas: Array<{ id: number; fotos: FotoLista[] }> = [];
  const marcas: Array<{ id: number; marca: MarcaDeFotos }> = [];
  const tareas: TareasDeFotos = {
    ahora: () => reloj,
    async ficha(codigo) {
      pedidas.push(codigo);
      reloj += escenario.tardaMs ?? 0;
      const respuesta = escenario.fichas[codigo];
      if (respuesta instanceof Error) throw respuesta;
      return respuesta;
    },
    async bajar(direccion) {
      bajadas.push(direccion);
      reloj += escenario.tardaMs ?? 0;
      const respuesta = escenario.fotos?.[direccion.split("/").pop()!];
      if (respuesta instanceof Error) throw respuesta;
      sello += 1;
      return respuesta ?? png(1000, 1000, sello);
    },
    async guardar(producto, fotos) {
      const respuesta = escenario.guardar ? escenario.guardar(producto, fotos) : true;
      if (respuesta instanceof Error) throw respuesta;
      if (respuesta) guardadas.push({ id: producto.id, fotos });
      return respuesta;
    },
    async anotar(producto, marca) {
      marcas.push({ id: producto.id, marca });
    },
  };
  return { tareas, pedidas, bajadas, guardadas, marcas, inicio: reloj };
}

const productos = (...ids: number[]): ProductoSinFoto[] => ids.map((id) => ({ id, codigo: String(id + 30_000) }));
const HASTA = 1_000_000 + 40_000;

describe("AIR: completar las fotos de los productos", () => {
  it("guarda las fotos de la ficha, en el orden de AIR, y deja una muestra de lo que entró", async () => {
    const e = armar({ fichas: { "33018": ficha("a.jpg", "b.jpg"), "33019": ficha("c.jpg") } });
    const r = await completarFotosDeAir(productos(3018, 3019), HASTA, e.tareas);

    expect(r).toMatchObject({ estado: "ok", pendientes: 2, completados: 2, fotos: 3, sin_fotos_en_air: 0, fallidos: 0, restantes: 0, servidores: ["www.air-intra.com"] });
    expect(r.problema).toBeUndefined();
    expect(r.error).toBeUndefined();
    const del3018 = e.guardadas.find((g) => g.id === 3018)!;
    expect(del3018.fotos).toHaveLength(2);
    expect(del3018.fotos[0]).toMatchObject({ tipo: "image/png", extension: "png", ancho: 1000, alto: 1000 });
    expect(del3018.fotos[0].huella).toMatch(/^[0-9a-f]{16}$/);
    expect(del3018.fotos[0].huella).not.toBe(del3018.fotos[1].huella);
    expect(r.muestra).toEqual(expect.arrayContaining([{ id: 3018, fotos: 2, ancho: 1000, alto: 1000, kb: 0 }]));
    expect(e.marcas).toEqual([]);
    expect(e.bajadas.slice().sort()).toEqual(["https://www.air-intra.com/fotos/a.jpg", "https://www.air-intra.com/fotos/b.jpg", "https://www.air-intra.com/fotos/c.jpg"]);
  });

  it("si AIR no tiene fotos de un producto lo anota, para no preguntar en cada corrida", async () => {
    const e = armar({
      fichas: {
        "33018": { title: "Sin fotos", pictures: [] },
        "33019": new ErrorDeAir("respuesta", 'AIR respondió "Artículo inexistente".'),
        "33020": { pictures: [{ source: "fotos/relativa.jpg" }] },
      },
    });
    const r = await completarFotosDeAir(productos(3018, 3019, 3020), HASTA, e.tareas);

    expect(r).toMatchObject({ estado: "ok", completados: 0, sin_fotos_en_air: 3, fallidos: 0, restantes: 0 });
    expect(e.marcas.sort((a, b) => a.id - b.id)).toEqual([
      { id: 3018, marca: "sin_fotos" },
      { id: 3019, marca: "sin_fotos" },
      { id: 3020, marca: "sin_fotos" },
    ]);
    expect(r.problema).toBe("La ficha de AIR del artículo 33020 trae fotos con una dirección que no se puede usar.");
    expect(e.bajadas).toEqual([]);
    expect(e.guardadas).toEqual([]);
  });

  it("descarta las imágenes chicas y las repetidas, y se queda con las que sirven", async () => {
    const repetida = png(1200, 900, 77);
    const e = armar({
      fichas: { "33018": ficha("icono.png", "buena.png", "igual.png", "igual-otra-vez.png") },
      fotos: { "icono.png": png(120, 90), "buena.png": png(800, 800, 5), "igual.png": repetida, "igual-otra-vez.png": repetida },
    });
    const r = await completarFotosDeAir(productos(3018), HASTA, e.tareas);

    expect(r).toMatchObject({ estado: "ok", completados: 1, fotos: 2, sin_fotos_en_air: 0 });
    expect(e.guardadas[0].fotos.map((f) => [f.ancho, f.alto])).toEqual([
      [800, 800],
      [1200, 900],
    ]);
    expect(r.problema).toBe("La imagen mide 120 × 90: es muy chica para ser la foto de un producto.");
  });

  it("si ninguna imagen sirve, el producto queda como sin fotos en AIR", async () => {
    const e = armar({ fichas: { "33018": ficha("icono.png") }, fotos: { "icono.png": png(64, 64) } });
    const r = await completarFotosDeAir(productos(3018), HASTA, e.tareas);
    expect(r).toMatchObject({ estado: "ok", completados: 0, sin_fotos_en_air: 1, fallidos: 0 });
    expect(e.marcas).toEqual([{ id: 3018, marca: "sin_fotos" }]);
    expect(e.guardadas).toEqual([]);
  });

  it("si no se pudo bajar ninguna, lo anota como fallo para reintentar más tarde; con una que baje alcanza", async () => {
    const rechazo = new ErrorDeDescarga("El sitio respondió 403 al pedir la foto.");
    const e = armar({
      fichas: { "33018": ficha("x.jpg", "y.jpg"), "33019": ficha("x.jpg", "buena.jpg") },
      fotos: { "x.jpg": rechazo, "y.jpg": rechazo },
    });
    const r = await completarFotosDeAir(productos(3018, 3019), HASTA, e.tareas);

    expect(r).toMatchObject({ estado: "parcial", completados: 1, fotos: 1, fallidos: 1, sin_fotos_en_air: 0, restantes: 0 });
    expect(r.problema).toBe("El sitio respondió 403 al pedir la foto.");
    expect(e.marcas).toEqual([{ id: 3018, marca: "fallo" }]);
    expect(e.guardadas.map((g) => g.id)).toEqual([3019]);
  });

  it("después de tres productos seguidos sin poder bajar nada, corta y deja el resto para la próxima corrida", async () => {
    const rechazo = new ErrorDeDescarga("El sitio respondió 403 al pedir la foto.");
    const ids = [3001, 3002, 3003, 3004, 3005, 3006, 3007, 3008];
    const e = armar({ fichas: Object.fromEntries(ids.map((id) => [String(id + 30_000), ficha("x.jpg")])), fotos: { "x.jpg": rechazo } });
    const r = await completarFotosDeAir(productos(...ids), HASTA, e.tareas);

    expect(r.estado).toBe("parcial");
    expect(r.completados).toBe(0);
    expect(r.fallidos).toBeGreaterThanOrEqual(3);
    // Como mucho, los tres que ya estaban en marcha cuando se cortó terminan su vuelta.
    expect(r.fallidos).toBeLessThanOrEqual(5);
    expect(r.fallidos + r.restantes).toBe(8);
    expect(e.marcas.every((m) => m.marca === "fallo")).toBe(true);
    expect(e.marcas).toHaveLength(r.fallidos);
    expect(r.error).toBeUndefined();
  });

  it("si AIR rechaza las credenciales, corta todo y lo informa como error sin anotar nada en los productos", async () => {
    const rechazo = new ErrorDeAir("credenciales", "AIR no aceptó el usuario y la contraseña. Revisá AIR_API_USER y AIR_API_PASS en Vercel.");
    const ids = [3001, 3002, 3003, 3004, 3005];
    const e = armar({ fichas: Object.fromEntries(ids.map((id) => [String(id + 30_000), rechazo])) });
    const r = await completarFotosDeAir(productos(...ids), HASTA, e.tareas);

    expect(r).toMatchObject({ estado: "error", completados: 0, fallidos: 0, sin_fotos_en_air: 0, restantes: 5 });
    expect(r.error).toBe("AIR no aceptó el usuario y la contraseña. Revisá AIR_API_USER y AIR_API_PASS en Vercel.");
    expect(e.marcas).toEqual([]);
    // No sigue preguntando por los demás.
    expect(e.pedidas).toEqual(["33001"]);
  });

  it("si AIR pide esperar entre consultas, no insiste: lo que falta sigue en la próxima corrida y no es un error", async () => {
    const e = armar({
      fichas: {
        "33018": ficha("a.jpg"),
        "33019": new ErrorDeAir("espera", "AIR no acepta la misma consulta dos veces en 5 minutos."),
        "33020": ficha("b.jpg"),
        "33021": ficha("c.jpg"),
      },
    });
    const r = await completarFotosDeAir(productos(3018, 3019, 3020, 3021), HASTA, e.tareas);
    expect(r).toMatchObject({ estado: "parcial", completados: 1, restantes: 3, fallidos: 0, sin_fotos_en_air: 0 });
    expect(r.error).toBeUndefined();
    expect(r.problema).toBe("AIR pidió esperar entre consultas: las fotos siguen en la próxima corrida.");
    expect(e.marcas).toEqual([]);
    expect(e.pedidas).toEqual(["33018", "33019"]);
  });

  it("le pide las fichas a AIR de a una, aunque baje las fotos de varios productos a la vez", async () => {
    let enCurso = 0;
    let maximoALaVez = 0;
    const ids = [3001, 3002, 3003, 3004, 3005, 3006];
    const e = armar({ fichas: Object.fromEntries(ids.map((id) => [String(id + 30_000), ficha(`${id}.jpg`)])) });
    const fichaOriginal = e.tareas.ficha;
    e.tareas.ficha = async (codigo, esperaMs) => {
      enCurso += 1;
      maximoALaVez = Math.max(maximoALaVez, enCurso);
      await new Promise((listo) => setTimeout(listo, 5));
      try {
        return await fichaOriginal(codigo, esperaMs);
      } finally {
        enCurso -= 1;
      }
    };
    const r = await completarFotosDeAir(productos(...ids), HASTA, e.tareas);
    expect(r).toMatchObject({ estado: "ok", completados: 6 });
    expect(maximoALaVez).toBe(1);
    expect(e.pedidas).toEqual(ids.map((id) => String(id + 30_000)));
  });

  it("no toca el producto al que mientras tanto le cargaron una foto a mano", async () => {
    const e = armar({ fichas: { "33018": ficha("a.jpg"), "33019": ficha("b.jpg") }, guardar: (producto) => producto.id !== 3018 });
    const r = await completarFotosDeAir(productos(3018, 3019), HASTA, e.tareas);
    expect(r).toMatchObject({ estado: "ok", completados: 1, fotos: 1, fallidos: 0, restantes: 0 });
    expect(e.guardadas.map((g) => g.id)).toEqual([3019]);
    expect(e.marcas).toEqual([]);
  });

  it("si la tienda no puede guardar las fotos, lo cuenta como fallo y dice por qué", async () => {
    const e = armar({ fichas: { "33018": ficha("a.jpg") }, guardar: () => new Error("No se pudo guardar la foto en la tienda: Bucket not found") });
    const r = await completarFotosDeAir(productos(3018), HASTA, e.tareas);
    expect(r).toMatchObject({ estado: "parcial", completados: 0, fallidos: 1 });
    expect(r.problema).toBe("No se pudo guardar la foto en la tienda: Bucket not found");
    expect(e.marcas).toEqual([{ id: 3018, marca: "fallo" }]);
  });

  it("revisa hasta el tope por corrida y cuenta el resto como pendiente", async () => {
    const ids = Array.from({ length: PRODUCTOS_CON_FOTOS_POR_CORRIDA + 5 }, (_, i) => 4000 + i);
    const e = armar({ fichas: Object.fromEntries(ids.map((id) => [String(id + 30_000), ficha(`${id}.jpg`)])) });
    const r = await completarFotosDeAir(productos(...ids), HASTA, e.tareas);
    expect(r).toMatchObject({ estado: "parcial", pendientes: PRODUCTOS_CON_FOTOS_POR_CORRIDA + 5, completados: PRODUCTOS_CON_FOTOS_POR_CORRIDA, restantes: 5 });
    expect(e.pedidas).toHaveLength(PRODUCTOS_CON_FOTOS_POR_CORRIDA);
    expect(r.muestra).toHaveLength(10);
  });

  it("cuando se acaba el tiempo deja de empezar productos nuevos y no anota nada en los que no llegó a ver", async () => {
    const ids = [3001, 3002, 3003, 3004, 3005, 3006, 3007, 3008, 3009];
    // Cada ficha y cada foto tardan 7 segundos: en 40 segundos entran solo los primeros.
    const e = armar({ fichas: Object.fromEntries(ids.map((id) => [String(id + 30_000), ficha(`${id}.jpg`)])), tardaMs: 7_000 });
    const r = await completarFotosDeAir(productos(...ids), HASTA, e.tareas);

    expect(r.estado).toBe("parcial");
    expect(r.completados).toBeGreaterThan(0);
    expect(r.completados).toBeLessThan(9);
    expect(r.completados + r.restantes).toBe(9);
    expect(r.fallidos).toBe(0);
    expect(e.marcas).toEqual([]);
  });

  it("sin productos pendientes no consulta nada", async () => {
    const e = armar({ fichas: {} });
    const r = await completarFotosDeAir([], HASTA, e.tareas);
    expect(r).toMatchObject({ estado: "ok", pendientes: 0, completados: 0, restantes: 0, muestra: [], servidores: [] });
    expect(e.pedidas).toEqual([]);
  });
});

describe("AIR: cuándo volver a pedir las fotos de un producto", () => {
  const ahora = Date.parse("2026-12-22T17:00:00Z");
  const hace = (horas: number) => new Date(ahora - horas * 60 * 60_000).toISOString();

  it("espera unos días si AIR no tenía fotos y unas horas si no se pudieron bajar", () => {
    expect(fotosDeAirEnPausa(null, ahora)).toBe(false);
    expect(fotosDeAirEnPausa({}, ahora)).toBe(false);
    expect(fotosDeAirEnPausa({ [MARCA_SIN_FOTOS]: hace(1) }, ahora)).toBe(true);
    expect(fotosDeAirEnPausa({ [MARCA_SIN_FOTOS]: hace(DIAS_SIN_FOTOS * 24 - 1) }, ahora)).toBe(true);
    expect(fotosDeAirEnPausa({ [MARCA_SIN_FOTOS]: hace(DIAS_SIN_FOTOS * 24 + 1) }, ahora)).toBe(false);
    expect(fotosDeAirEnPausa({ [MARCA_DE_FALLO]: hace(1) }, ahora)).toBe(true);
    expect(fotosDeAirEnPausa({ [MARCA_DE_FALLO]: hace(HORAS_DESPUES_DE_UN_FALLO + 1) }, ahora)).toBe(false);
  });

  it("una fecha rota o del futuro no frena nada", () => {
    expect(fotosDeAirEnPausa({ [MARCA_SIN_FOTOS]: "ayer" }, ahora)).toBe(false);
    expect(fotosDeAirEnPausa({ [MARCA_SIN_FOTOS]: true }, ahora)).toBe(false);
    expect(fotosDeAirEnPausa({ [MARCA_DE_FALLO]: new Date(ahora + 60_000).toISOString() }, ahora)).toBe(false);
  });

  it("anota una sola marca por vez y conserva el resto de las specs", () => {
    const specs = { Marca: "Gamemax", [MARCA_DE_FALLO]: hace(30) };
    const sinFotos = specsConMarca(specs, "sin_fotos", ahora);
    expect(sinFotos).toEqual({ Marca: "Gamemax", [MARCA_SIN_FOTOS]: "2026-12-22T17:00:00.000Z" });
    expect(specsConMarca(sinFotos, "fallo", ahora)).toEqual({ Marca: "Gamemax", [MARCA_DE_FALLO]: "2026-12-22T17:00:00.000Z" });
    expect(specsConMarca(sinFotos, null, ahora)).toEqual({ Marca: "Gamemax" });
    expect(specsConMarca(null, "fallo", ahora)).toEqual({ [MARCA_DE_FALLO]: "2026-12-22T17:00:00.000Z" });
    // No cambia el objeto que recibe.
    expect(specs).toEqual({ Marca: "Gamemax", [MARCA_DE_FALLO]: hace(30) });
    expect(tieneMarcaDeFotos(specs)).toBe(true);
    expect(tieneMarcaDeFotos({ Marca: "Gamemax" })).toBe(false);
    expect(tieneMarcaDeFotos(null)).toBe(false);
  });

  it("las marcas empiezan con air_, que es lo que la tienda no muestra en la ficha", () => {
    expect(MARCA_SIN_FOTOS.startsWith("air_")).toBe(true);
    expect(MARCA_DE_FALLO.startsWith("air_")).toBe(true);
  });
});
