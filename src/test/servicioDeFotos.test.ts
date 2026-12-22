import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Lo que el panel le pide a la base, anotado en orden. */
const base = vi.hoisted(() => ({
  imagenesDelProducto: null as unknown,
  operaciones: [] as Array<{ tabla: string; accion: string; valores?: unknown; filtros: Array<[string, string, unknown]> }>,
  borradas: [] as string[][],
  errorAlGuardar: null as null | { message: string },
}));

vi.mock("@/lib/supabase", () => {
  const tabla = (nombre: string) => {
    const operacion = { tabla: nombre, accion: "select", valores: undefined as unknown, filtros: [] as Array<[string, string, unknown]> };
    const consulta = {
      select: () => consulta,
      update: (valores: unknown) => ((operacion.accion = "update"), (operacion.valores = valores), consulta),
      insert: (valores: unknown) => ((operacion.accion = "insert"), (operacion.valores = valores), consulta),
      eq: (campo: string, valor: unknown) => (operacion.filtros.push([campo, "eq", valor]), consulta),
      neq: (campo: string, valor: unknown) => (operacion.filtros.push([campo, "neq", valor]), consulta),
      maybeSingle: async () => ({ data: { images: base.imagenesDelProducto }, error: null }),
      then: (resolver: (valor: { data: null; error: null | { message: string } }) => unknown) => {
        base.operaciones.push(operacion);
        return resolver({ data: null, error: nombre === "products" && operacion.accion === "update" ? base.errorAlGuardar : null });
      },
    };
    return consulta;
  };
  return { supabase: { from: tabla, storage: { from: () => ({ remove: async (rutas: string[]) => (base.borradas.push(rutas), { data: null, error: null }) }) } } };
});

vi.mock("@/lib/api/encabezadosDelPanel", () => ({ encabezadosDelPanel: async () => ({ Authorization: "Bearer sesion" }) }));

const fotos = vi.hoisted(() => ({ prepararFoto: vi.fn(), subirFotoLista: vi.fn(), subirFotoDeProducto: vi.fn() }));
vi.mock("@/lib/api/fotosDelPanel", () => fotos);

import { aprobarSugerencia, asignarFoto, buscarFotos, ErrorAlTraerLaFoto, usarFotoSubida, type ImageSuggestion } from "@/lib/api/imageSearchService";

// El navegador de prueba no sabe leer los bytes de un archivo como los navegadores reales: se lo enseñamos.
if (typeof Blob.prototype.arrayBuffer !== "function") {
  Blob.prototype.arrayBuffer = function (this: Blob) {
    return new Promise<ArrayBuffer>((resolver, rechazar) => {
      const lector = new FileReader();
      lector.onload = () => resolver(lector.result as ArrayBuffer);
      lector.onerror = () => rechazar(lector.error);
      lector.readAsArrayBuffer(this);
    });
  };
}

const ORIGINAL = "https://tienda.supabase.co/storage/v1/object/public/products/originales/113-1.png";
const ACHICADA = "https://tienda.supabase.co/storage/v1/object/public/products/1-abc.jpg";
const sugerencia: ImageSuggestion = { id: "s-1", product_id: 113, image_url: "https://dlcdnwebimgs.asus.com/gain/uno/w800", score: 0.9, source: "asus.com", status: "pending", created_at: "" };

const pedidos: Array<{ url: string; metodo: string; cuerpo: unknown; autorizacion: unknown }> = [];
let alTraer: () => Response;
let alLeerElOriginal: () => Response;

beforeEach(() => {
  base.imagenesDelProducto = [];
  base.operaciones = [];
  base.borradas = [];
  base.errorAlGuardar = null;
  pedidos.length = 0;
  for (const simulacro of Object.values(fotos)) simulacro.mockReset();
  fotos.prepararFoto.mockImplementation(async () => new Blob(["achicada"], { type: "image/jpeg" }));
  fotos.subirFotoLista.mockResolvedValue(ACHICADA);
  fotos.subirFotoDeProducto.mockResolvedValue(ACHICADA);
  alTraer = () => Response.json({ ok: true, data: { url: ORIGINAL, ruta: "originales/113-1.png" } });
  alLeerElOriginal = () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200, headers: { "content-type": "image/png" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, opciones?: RequestInit) => {
      if (String(url).endsWith("/api/image-finder")) {
        pedidos.push({ url: String(url), metodo: opciones?.method ?? "GET", cuerpo: opciones?.body ? JSON.parse(String(opciones.body)) : undefined, autorizacion: (opciones?.headers as Record<string, string>)?.Authorization });
        return alTraer();
      }
      return alLeerElOriginal();
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const delProducto = () => base.operaciones.filter((o) => o.tabla === "products" && o.accion === "update");

describe("fotos del panel: asignar una foto", () => {
  it("sin otras fotos, queda como la foto del producto", async () => {
    expect(await asignarFoto(113, ACHICADA)).toEqual({ image: ACHICADA });
    expect(delProducto()).toEqual([{ tabla: "products", accion: "update", valores: { image: ACHICADA }, filtros: [["id", "eq", 113]] }]);
  });

  it("si ya tenía fotos, pasa a ser la primera y conserva las demás", async () => {
    base.imagenesDelProducto = ["https://static.nb.com.ar/i/1.jpg", "/placeholder.png", ACHICADA, "https://static.nb.com.ar/i/2.jpg"];
    expect(await asignarFoto(113, ACHICADA)).toEqual({ image: ACHICADA, images: [ACHICADA, "https://static.nb.com.ar/i/1.jpg", "https://static.nb.com.ar/i/2.jpg"] });
  });

  it("una lista que solo tenía la imagen de relleno se reemplaza", async () => {
    base.imagenesDelProducto = ["/placeholder.png"];
    expect(await asignarFoto(113, ACHICADA)).toEqual({ image: ACHICADA, images: [ACHICADA] });
    base.imagenesDelProducto = "no es una lista";
    expect(await asignarFoto(113, ACHICADA)).toEqual({ image: ACHICADA });
  });

  it("si la base no deja guardar, lo dice", async () => {
    base.errorAlGuardar = { message: "permiso denegado" };
    await expect(asignarFoto(113, ACHICADA)).rejects.toThrow("No se pudo guardar la foto en el producto: permiso denegado");
  });
});

describe("fotos del panel: aprobar una sugerencia", () => {
  it("guarda la copia achicada, borra el original y deja la sugerencia aprobada", async () => {
    expect(await aprobarSugerencia(sugerencia)).toEqual({ image: ACHICADA });
    expect(pedidos).toEqual([{ url: "/api/image-finder", metodo: "POST", cuerpo: { accion: "traer", sugerencia: "s-1" }, autorizacion: "Bearer sesion" }]);
    expect(fotos.subirFotoLista).toHaveBeenCalledTimes(1);
    expect(base.borradas).toEqual([["originales/113-1.png"]]);
    expect(delProducto()[0].valores).toEqual({ image: ACHICADA });

    const deSugerencias = base.operaciones.filter((o) => o.tabla === "image_suggestions");
    expect(deSugerencias[0]).toMatchObject({ accion: "update", valores: { status: "approved" }, filtros: [["id", "eq", "s-1"]] });
    expect(deSugerencias[1]).toMatchObject({ accion: "update", valores: { status: "rejected" }, filtros: [["product_id", "eq", 113], ["status", "eq", "pending"], ["id", "neq", "s-1"]] });
    expect(base.operaciones.find((o) => o.tabla === "image_processing_log")).toMatchObject({ accion: "insert", valores: { product_id: 113, action: "approved", source: "asus.com" } });
  });

  it("si la foto ya estaba bien como vino, usa el original sin subir otra copia", async () => {
    fotos.prepararFoto.mockImplementation(async (archivo: Blob) => archivo);
    expect(await aprobarSugerencia(sugerencia)).toEqual({ image: ORIGINAL });
    expect(fotos.subirFotoLista).not.toHaveBeenCalled();
    expect(base.borradas).toHaveLength(0);
  });

  it("si no se puede achicar, queda el original que guardó el servidor", async () => {
    alLeerElOriginal = () => new Response("no", { status: 404 });
    expect(await aprobarSugerencia(sugerencia)).toEqual({ image: ORIGINAL });
    expect(fotos.prepararFoto).not.toHaveBeenCalled();

    fotos.subirFotoLista.mockRejectedValue(new Error("sin lugar"));
    alLeerElOriginal = () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200, headers: { "content-type": "image/png" } });
    expect(await aprobarSugerencia(sugerencia)).toEqual({ image: ORIGINAL });
    expect(base.borradas).toHaveLength(0);
  });

  it("si el servidor no puede traer la foto, no toca el producto", async () => {
    alTraer = () => Response.json({ ok: false, error: "El sitio respondió 403 al pedir la foto." }, { status: 422 });
    const intento = aprobarSugerencia(sugerencia);
    await expect(intento).rejects.toBeInstanceOf(ErrorAlTraerLaFoto);
    await expect(intento).rejects.toThrow("El sitio respondió 403 al pedir la foto.");
    expect(base.operaciones).toHaveLength(0);
  });
});

describe("fotos del panel: buscar y subir", () => {
  it("busca de a tres productos por pedido, con la sesión del panel", async () => {
    alTraer = () => Response.json({ ok: true, data: { resultados: [] } });
    const avances: number[] = [];
    await buscarFotos([1, 2, 3, 4, 5, 6, 7], (a) => avances.push(a.hechos));
    expect(pedidos.map((p) => (p.cuerpo as { productos: number[] }).productos)).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect(pedidos.every((p) => p.autorizacion === "Bearer sesion")).toBe(true);
    expect(avances).toEqual([3, 6, 7]);
  });

  it("corta la tanda cuando el servidor falla, con su mensaje", async () => {
    alTraer = () => Response.json({ ok: false, error: "Falta cargar SERPER_API_KEY en Vercel." }, { status: 503 });
    await expect(buscarFotos([1, 2, 3, 4])).rejects.toThrow("Falta cargar SERPER_API_KEY en Vercel.");
    expect(pedidos).toHaveLength(1);
  });

  it("al subir una foto propia revisa que sea una imagen y que no pese demasiado", async () => {
    const jpg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])], "foto.jpg", { type: "image/jpeg" });
    expect(await usarFotoSubida(113, jpg)).toEqual({ image: ACHICADA });
    expect(fotos.subirFotoDeProducto).toHaveBeenCalledWith(jpg);

    const texto = new File(["<html>hola</html>"], "foto.jpg", { type: "image/jpeg" });
    await expect(usarFotoSubida(113, texto)).rejects.toThrow("no es una imagen");
    const enorme = new File([new Uint8Array(15 * 1024 * 1024 + 1)], "enorme.jpg", { type: "image/jpeg" });
    await expect(usarFotoSubida(113, enorme)).rejects.toThrow("15 MB");
    expect(fotos.subirFotoDeProducto).toHaveBeenCalledTimes(1);
  });
});
