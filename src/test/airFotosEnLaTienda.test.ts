import { describe, expect, it } from "vitest";
import { MARCA_DE_FALLO, MARCA_SIN_FOTOS, type FotoLista } from "../../api/_shared/airFotos";
import { anotarFotosDeAir, guardarFotosDeAir, productosDeAirSinFoto, rutaDeFotoDeAir, type Tienda } from "../../api/_shared/airFotosEnLaTienda";

interface Producto {
  id: number;
  image: string | null;
  images: unknown;
  specs: Record<string, unknown> | null;
  active: boolean | null;
}

/** Una tienda de mentira con lo justo: la tabla products y el depósito de fotos. Anota todo lo que se le pide. */
function tiendaDePrueba(productos: Producto[], fallas: { leer?: string; subir?: string; guardar?: string } = {}) {
  const tabla = new Map(productos.map((p) => [p.id, { ...p }]));
  const subidas: Array<{ deposito: string; ruta: string; tipo: string; bytes: number; reemplaza: boolean; cache: string }> = [];
  const cambios: Array<{ id: number; cambios: Record<string, unknown> }> = [];
  const lecturas: number[][] = [];
  const cliente = {
    from(nombre: string) {
      expect(nombre).toBe("products");
      return {
        select() {
          return {
            in: async (_columna: string, ids: number[]) => {
              lecturas.push(ids);
              if (fallas.leer) return { data: null, error: { message: fallas.leer } };
              return { data: ids.filter((id) => tabla.has(id)).map((id) => ({ ...tabla.get(id)! })), error: null };
            },
            eq: (_columna: string, id: number) => ({
              maybeSingle: async () => (fallas.leer ? { data: null, error: { message: fallas.leer } } : { data: tabla.has(id) ? { ...tabla.get(id)! } : null, error: null }),
            }),
          };
        },
        update(nuevos: Record<string, unknown>) {
          return {
            eq: async (_columna: string, id: number) => {
              if (fallas.guardar) return { error: { message: fallas.guardar } };
              cambios.push({ id, cambios: nuevos });
              Object.assign(tabla.get(id)!, nuevos);
              return { error: null };
            },
          };
        },
      };
    },
    storage: {
      from(deposito: string) {
        return {
          upload: async (ruta: string, bytes: Buffer, opciones: { contentType: string; upsert: boolean; cacheControl: string }) => {
            if (fallas.subir) return { error: { message: fallas.subir } };
            subidas.push({ deposito, ruta, tipo: opciones.contentType, bytes: bytes.length, reemplaza: opciones.upsert, cache: opciones.cacheControl });
            return { error: null };
          },
          getPublicUrl: (ruta: string) => ({ data: { publicUrl: `https://tienda.supabase.co/storage/v1/object/public/${deposito}/${ruta}` } }),
        };
      },
    },
  };
  return { tienda: cliente as unknown as Tienda, tabla, subidas, cambios, lecturas };
}

const foto = (huella: string, extension = "jpg"): FotoLista => ({
  bytes: Buffer.alloc(2048, 7),
  tipo: extension === "png" ? "image/png" : "image/jpeg",
  extension,
  huella,
  ancho: 1000,
  alto: 1000,
});
const sinFoto = (id: number, extra: Partial<Producto> = {}): Producto => ({ id, image: "", images: [], specs: null, active: true, ...extra });
const AHORA = Date.parse("2026-12-22T17:00:00Z");
const hace = (horas: number) => new Date(AHORA - horas * 60 * 60_000).toISOString();

describe("AIR: qué productos están sin foto", () => {
  it("toma los activos sin foto, los más nuevos primero, con su código de AIR", async () => {
    const { tienda } = tiendaDePrueba([
      sinFoto(3018),
      sinFoto(3020, { image: null, images: null }),
      sinFoto(3019, { image: "/placeholder.png", images: ["/placeholder.png"] }),
      sinFoto(113, { image: "https://teqo.com.ar/fotos/asus/1.jpg" }),
      sinFoto(114, { images: ["https://teqo.com.ar/fotos/otra/1.jpg"] }),
      sinFoto(3021, { active: false }),
    ]);
    const vinculados = [3018, 3020, 3019, 113, 114, 3021, 9999].map((id) => ({ productoId: id, codigo: `A${id}` }));
    await expect(productosDeAirSinFoto(tienda, vinculados, AHORA)).resolves.toEqual([
      { id: 3020, codigo: "A3020" },
      { id: 3019, codigo: "A3019" },
      { id: 3018, codigo: "A3018" },
    ]);
  });

  it("deja afuera los que AIR ya dijo que no tiene, hasta que toque volver a preguntar", async () => {
    const { tienda } = tiendaDePrueba([
      sinFoto(1, { specs: { [MARCA_SIN_FOTOS]: hace(24) } }),
      sinFoto(2, { specs: { [MARCA_SIN_FOTOS]: hace(24 * 8) } }),
      sinFoto(3, { specs: { [MARCA_DE_FALLO]: hace(2) } }),
      sinFoto(4, { specs: { [MARCA_DE_FALLO]: hace(7) } }),
      sinFoto(5, { specs: { Marca: "Gamemax" } }),
    ]);
    const pendientes = await productosDeAirSinFoto(tienda, [1, 2, 3, 4, 5].map((id) => ({ productoId: id, codigo: String(id) })), AHORA);
    expect(pendientes.map((p) => p.id)).toEqual([5, 4, 2]);
  });

  it("lee de a 300 productos, saltea los vínculos sin código y avisa si la base falla", async () => {
    const muchos = Array.from({ length: 650 }, (_, i) => sinFoto(i + 1));
    const { tienda, lecturas } = tiendaDePrueba(muchos);
    const vinculados = [...muchos.map((p) => ({ productoId: p.id, codigo: `A${p.id}` })), { productoId: 700, codigo: "" }];
    const pendientes = await productosDeAirSinFoto(tienda, vinculados, AHORA);
    expect(pendientes).toHaveLength(650);
    expect(lecturas.map((ids) => ids.length)).toEqual([300, 300, 50]);

    const rota = tiendaDePrueba([sinFoto(1)], { leer: "connection refused" });
    await expect(productosDeAirSinFoto(rota.tienda, [{ productoId: 1, codigo: "1" }], AHORA)).rejects.toThrow("No se pudieron leer los productos de AIR: connection refused");
    await expect(productosDeAirSinFoto(tiendaDePrueba([]).tienda, [], AHORA)).resolves.toEqual([]);
  });
});

describe("AIR: guardar las fotos en la tienda", () => {
  it("sube cada foto a la carpeta del producto y deja la primera como principal", async () => {
    const { tienda, tabla, subidas, cambios } = tiendaDePrueba([sinFoto(3018, { specs: { Marca: "Gamemax" } })]);
    const guardado = await guardarFotosDeAir(tienda, { id: 3018, codigo: "38283" }, [foto("aaaa1111bbbb2222"), foto("cccc3333dddd4444", "png")], AHORA);

    expect(guardado).toBe(true);
    expect(subidas).toEqual([
      { deposito: "products", ruta: "air/3018/1-aaaa1111bbbb2222.jpg", tipo: "image/jpeg", bytes: 2048, reemplaza: true, cache: "31536000" },
      { deposito: "products", ruta: "air/3018/2-cccc3333dddd4444.png", tipo: "image/png", bytes: 2048, reemplaza: true, cache: "31536000" },
    ]);
    const primera = "https://tienda.supabase.co/storage/v1/object/public/products/air/3018/1-aaaa1111bbbb2222.jpg";
    const segunda = "https://tienda.supabase.co/storage/v1/object/public/products/air/3018/2-cccc3333dddd4444.png";
    expect(tabla.get(3018)).toMatchObject({ image: primera, images: [primera, segunda], specs: { Marca: "Gamemax" } });
    // Sin anotaciones previas no toca las specs.
    expect(cambios).toEqual([{ id: 3018, cambios: { image: primera, images: [primera, segunda] } }]);
  });

  it("al quedar con foto, saca la anotación de que AIR no tenía fotos y conserva el resto de las specs", async () => {
    const { tienda, tabla } = tiendaDePrueba([sinFoto(3018, { specs: { Marca: "Gamemax", [MARCA_SIN_FOTOS]: hace(24 * 9), [MARCA_DE_FALLO]: hace(30) } })]);
    await expect(guardarFotosDeAir(tienda, { id: 3018, codigo: "38283" }, [foto("aaaa1111bbbb2222")], AHORA)).resolves.toBe(true);
    expect(tabla.get(3018)!.specs).toEqual({ Marca: "Gamemax" });
  });

  it("no pisa una foto cargada a mano ni sube nada si el producto ya tiene foto o ya no existe", async () => {
    const { tienda, tabla, subidas, cambios } = tiendaDePrueba([sinFoto(113, { image: "https://teqo.com.ar/fotos/asus/1.jpg", images: ["https://teqo.com.ar/fotos/asus/1.jpg"] })]);
    await expect(guardarFotosDeAir(tienda, { id: 113, codigo: "1" }, [foto("aaaa1111bbbb2222")], AHORA)).resolves.toBe(false);
    await expect(guardarFotosDeAir(tienda, { id: 555, codigo: "2" }, [foto("aaaa1111bbbb2222")], AHORA)).resolves.toBe(false);
    await expect(guardarFotosDeAir(tienda, { id: 113, codigo: "1" }, [], AHORA)).resolves.toBe(false);
    expect(subidas).toEqual([]);
    expect(cambios).toEqual([]);
    expect(tabla.get(113)!.image).toBe("https://teqo.com.ar/fotos/asus/1.jpg");
  });

  it("si el depósito o la base fallan, lo dice y no deja el producto a medias", async () => {
    const sinDeposito = tiendaDePrueba([sinFoto(3018)], { subir: "Bucket not found" });
    await expect(guardarFotosDeAir(sinDeposito.tienda, { id: 3018, codigo: "38283" }, [foto("aaaa1111bbbb2222")], AHORA)).rejects.toThrow("No se pudo guardar la foto en la tienda: Bucket not found");
    expect(sinDeposito.cambios).toEqual([]);
    expect(sinDeposito.tabla.get(3018)!.image).toBe("");

    const sinBase = tiendaDePrueba([sinFoto(3018)], { guardar: "permission denied" });
    await expect(guardarFotosDeAir(sinBase.tienda, { id: 3018, codigo: "38283" }, [foto("aaaa1111bbbb2222")], AHORA)).rejects.toThrow("No se pudieron poner las fotos en el producto 3018: permission denied");
  });

  it("el lugar de cada foto depende del producto, del orden y del contenido", () => {
    expect(rutaDeFotoDeAir(3018, 1, { huella: "aaaa1111bbbb2222", extension: "webp" })).toBe("air/3018/1-aaaa1111bbbb2222.webp");
  });
});

describe("AIR: anotar lo que no se pudo completar", () => {
  it("anota la fecha en las specs sin perder lo que había, y reemplaza la anotación anterior", async () => {
    const { tienda, tabla } = tiendaDePrueba([sinFoto(3018, { specs: { Marca: "Gamemax", [MARCA_DE_FALLO]: hace(30) } }), sinFoto(3019)]);
    await anotarFotosDeAir(tienda, { id: 3018, codigo: "38283" }, "sin_fotos", AHORA);
    await anotarFotosDeAir(tienda, { id: 3019, codigo: "35865" }, "fallo", AHORA);
    expect(tabla.get(3018)!.specs).toEqual({ Marca: "Gamemax", [MARCA_SIN_FOTOS]: "2026-12-22T17:00:00.000Z" });
    expect(tabla.get(3019)!.specs).toEqual({ [MARCA_DE_FALLO]: "2026-12-22T17:00:00.000Z" });
    // Con la anotación recién hecha, el producto ya no vuelve a salir como pendiente.
    await expect(productosDeAirSinFoto(tienda, [{ productoId: 3018, codigo: "38283" }, { productoId: 3019, codigo: "35865" }], AHORA + 60_000)).resolves.toEqual([]);
  });

  it("no hace nada si el producto ya no existe", async () => {
    const { tienda, cambios } = tiendaDePrueba([]);
    await expect(anotarFotosDeAir(tienda, { id: 1, codigo: "1" }, "fallo", AHORA)).resolves.toBeUndefined();
    expect(cambios).toEqual([]);
  });
});
