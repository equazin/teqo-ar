import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

/** Una base de mentira: guarda lo que se le pide y contesta lo que cada prueba prepara. */
const base = vi.hoisted(() => ({
  productos: [] as Array<Record<string, unknown>>,
  marcas: [] as Array<{ id: string; name: string }>,
  sugerencias: [] as Array<Record<string, unknown>>,
  altas: [] as Array<Record<string, unknown>>,
  registros: [] as Array<Record<string, unknown>>,
  subidas: [] as Array<{ ruta: string; bytes: number; opciones: Record<string, unknown> }>,
  rol: "admin" as string,
  clave: "clave-de-prueba" as string,
  consultas: [] as string[],
  resultados: new Map<string, Array<Record<string, unknown>>>(),
  descargas: [] as Array<{ url: string; sitio: unknown }>,
  descarga: null as null | Error,
}));

vi.mock("../../api/_shared/roles.js", () => ({ getRoleFromRequest: async () => base.rol }));

vi.mock("../../api/_shared/supabaseServer.js", () => {
  const tabla = (nombre: string) => {
    const filtros: Array<[string, unknown]> = [];
    const consulta = {
      select: () => consulta,
      eq: (campo: string, valor: unknown) => (filtros.push([campo, valor]), consulta),
      in: (campo: string, valores: unknown[]) => (filtros.push([campo, valores]), consulta),
      limit: () => consulta,
      maybeSingle: async () => ({ data: filas()[0] ?? null, error: null }),
      insert: async (nuevas: Record<string, unknown> | Array<Record<string, unknown>>) => {
        const lista = Array.isArray(nuevas) ? nuevas : [nuevas];
        if (nombre === "image_suggestions") {
          base.altas.push(...lista);
          base.sugerencias.push(...lista.map((fila, i) => ({ id: `nueva-${base.sugerencias.length + i}`, ...fila })));
        } else base.registros.push(...lista);
        return { error: null };
      },
      then: (resolver: (valor: { data: unknown; error: null }) => unknown) => resolver({ data: filas(), error: null }),
    };
    const filas = () => {
      const origen = nombre === "products" ? base.productos : nombre === "brands" ? base.marcas : nombre === "image_suggestions" ? base.sugerencias : [];
      return (origen as Array<Record<string, unknown>>).filter((fila) =>
        filtros.every(([campo, valor]) => campo === "active" || (Array.isArray(valor) ? valor.includes(fila[campo]) : fila[campo] === valor)),
      );
    };
    return consulta;
  };
  const cliente = {
    from: tabla,
    storage: {
      from: () => ({
        upload: async (ruta: string, bytes: Uint8Array, opciones: Record<string, unknown>) => (base.subidas.push({ ruta, bytes: bytes.length, opciones }), { error: null }),
        getPublicUrl: (ruta: string) => ({ data: { publicUrl: `https://tienda.supabase.co/storage/v1/object/public/products/${ruta}` } }),
      }),
    },
  };
  return { getSupabaseAdmin: () => cliente, getSupabaseClient: () => cliente };
});

vi.mock("../../api/_shared/fotosServidor.js", () => {
  class ErrorDelBuscador extends Error {
    constructor(
      readonly motivo: string,
      mensaje: string,
    ) {
      super(mensaje);
    }
  }
  return {
    ErrorDelBuscador,
    FALTA_LA_CLAVE: "Falta cargar SERPER_API_KEY en Vercel: sin esa clave el buscador de fotos no puede buscar.",
    claveDelBuscador: () => base.clave,
    buscarImagenes: async (consulta: string) => {
      base.consultas.push(consulta);
      if (consulta.includes("SIN CUPO")) throw new ErrorDelBuscador("cupo", "El servicio de búsqueda no acepta más búsquedas por ahora.");
      return base.resultados.get(consulta) ?? [];
    },
  };
});

vi.mock("../../api/_shared/descargaDeFotos.js", () => {
  class ErrorDeDescarga extends Error {}
  return {
    ErrorDeDescarga,
    descargarFoto: async (url: string, sitio: unknown) => {
      base.descargas.push({ url, sitio });
      if (base.descarga) throw new ErrorDeDescarga(base.descarga.message);
      return { bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]), tipo: "image/jpeg", extension: "jpg" };
    },
  };
});

import handler from "../../api/image-finder";

interface Respuesta {
  estado: number;
  cuerpo: { ok: boolean; data?: Record<string, unknown>; error?: string };
}

async function pedir(metodo: string, body?: unknown): Promise<Respuesta> {
  const respuesta: Respuesta = { estado: 0, cuerpo: { ok: false } };
  const res = {
    status(codigo: number) {
      respuesta.estado = codigo;
      return res;
    },
    json(cuerpo: Respuesta["cuerpo"]) {
      respuesta.cuerpo = cuerpo;
      return res;
    },
  };
  await handler({ method: metodo, headers: { authorization: "Bearer x" }, query: {}, body } as unknown as VercelRequest, res as unknown as VercelResponse);
  return respuesta;
}

const PLACA = { id: 113, name: "MOTHER ASUS PRIME B760M-A AX6 II", name_custom: "Motherboard ASUS Prime B760M-A AX6 II", name_original: null, brand_name: "ASUS", brand_id: null, sku: "PRIME B760M-A AX6 II", specs: {} };
const OFICIAL_1 = { url: "https://dlcdnwebimgs.asus.com/gain/uno/w800", pagina: "https://www.asus.com/ar/prime-b760m-a-ax6-ii/", titulo: "PRIME B760M-A AX6 II", ancho: 1000, alto: 1000 };
const OFICIAL_2 = { url: "https://dlcdnwebimgs.asus.com/gain/dos/w800", pagina: "https://www.asus.com/ar/prime-b760m-a-ax6-ii/", titulo: "PRIME B760M-A AX6 II", ancho: 1000, alto: 1000 };
const DE_TIENDA = { url: "https://http2.mlstatic.com/prime.jpg", pagina: "https://articulo.mercadolibre.com.ar/MLA-1", titulo: "ASUS PRIME B760M-A AX6 II", ancho: 1200, alto: 1200 };
const UUID = "0b0e4c1e-6c1f-4e0b-9a51-0d6f0d5a1c11";

beforeEach(() => {
  base.productos = [PLACA];
  base.marcas = [{ id: "m-asus", name: "ASUS" }, { id: "m-lg", name: "LG" }];
  base.sugerencias = [];
  base.altas = [];
  base.registros = [];
  base.subidas = [];
  base.rol = "admin";
  base.clave = "clave-de-prueba";
  base.consultas = [];
  base.resultados = new Map([["ASUS PRIME B760M-A AX6 II", [DE_TIENDA, OFICIAL_1, OFICIAL_2]]]);
  base.descargas = [];
  base.descarga = null;
});

describe("buscador de fotos: quién puede usarlo", () => {
  it("sin sesión no responde nada", async () => {
    base.rol = "anonymous";
    for (const [metodo, body] of [["GET", undefined], ["POST", { accion: "buscar", productos: [113] }], ["POST", { accion: "traer", sugerencia: UUID }]] as const) {
      const r = await pedir(metodo, body);
      expect(r.estado).toBe(401);
      expect(r.cuerpo.ok).toBe(false);
    }
    expect(base.consultas).toHaveLength(0);
    expect(base.descargas).toHaveLength(0);
  });

  it("un cliente de la tienda tampoco", async () => {
    for (const rol of ["cliente", "client", "sales"]) {
      base.rol = rol;
      expect((await pedir("POST", { accion: "buscar", productos: [113] })).estado).toBe(403);
    }
    expect(base.consultas).toHaveLength(0);
  });

  it("administradores y vendedores sí", async () => {
    for (const rol of ["admin", "vendedor"]) {
      base.rol = rol;
      expect((await pedir("GET")).cuerpo).toEqual({ ok: true, data: { configurado: true } });
    }
  });

  it("solo acepta GET y POST", async () => {
    expect((await pedir("DELETE")).estado).toBe(405);
  });
});

describe("buscador de fotos: la clave del servicio", () => {
  it("dice si falta, sin mostrarla nunca", async () => {
    base.clave = "";
    expect((await pedir("GET")).cuerpo).toEqual({ ok: true, data: { configurado: false } });
    const r = await pedir("POST", { accion: "buscar", productos: [113] });
    expect(r.estado).toBe(503);
    expect(r.cuerpo.error).toContain("SERPER_API_KEY");
    expect(base.consultas).toHaveLength(0);
    base.clave = "clave-de-prueba";
    expect(JSON.stringify((await pedir("GET")).cuerpo)).not.toContain("clave-de-prueba");
  });
});

describe("buscador de fotos: buscar", () => {
  it("propone solo fotos del sitio del fabricante y las deja pendientes, sin asignar nada", async () => {
    const r = await pedir("POST", { accion: "buscar", productos: [113] });
    expect(r.estado).toBe(200);
    expect(r.cuerpo.data).toEqual({
      resultados: [{ productoId: 113, estado: "sugeridas", nuevas: 2, deOtrosSitios: 1, marca: "ASUS", codigo: "PRIME B760M-A AX6 II", marcaDelNombre: false }],
    });
    expect(base.consultas).toEqual(["ASUS PRIME B760M-A AX6 II"]);
    expect(base.altas.map((a) => [a.product_id, a.image_url, a.source, a.status])).toEqual([
      [113, OFICIAL_1.url, "asus.com", "pending"],
      [113, OFICIAL_2.url, "asus.com", "pending"],
    ]);
    expect(base.registros).toHaveLength(1);
    expect(base.registros[0]).toMatchObject({ product_id: 113, action: "suggested", source: "asus.com" });
  });

  it("no vuelve a proponer una foto que ya se vio, aunque se haya descartado", async () => {
    base.sugerencias = [{ id: "vieja", product_id: 113, image_url: OFICIAL_1.url, status: "rejected" }];
    const r = await pedir("POST", { accion: "buscar", productos: [113] });
    expect((r.cuerpo.data as { resultados: Array<{ estado: string; nuevas: number }> }).resultados[0]).toMatchObject({ estado: "sugeridas", nuevas: 1 });
    expect(base.altas.map((a) => a.image_url)).toEqual([OFICIAL_2.url]);

    base.altas = [];
    const otra = await pedir("POST", { accion: "buscar", productos: [113] });
    expect((otra.cuerpo.data as { resultados: Array<{ estado: string; nuevas: number }> }).resultados[0]).toMatchObject({ estado: "sin_novedades", nuevas: 0 });
    expect(base.altas).toHaveLength(0);
  });

  it("si por número de parte no alcanza, busca también por nombre", async () => {
    base.resultados = new Map([
      ["ASUS PRIME B760M-A AX6 II", [DE_TIENDA]],
      ["ASUS motherboard prime b760m-a ax6 ii", [OFICIAL_1]],
    ]);
    const r = await pedir("POST", { accion: "buscar", productos: [113] });
    expect(base.consultas).toEqual(["ASUS PRIME B760M-A AX6 II", "ASUS motherboard prime b760m-a ax6 ii"]);
    expect((r.cuerpo.data as { resultados: Array<Record<string, unknown>> }).resultados[0]).toMatchObject({ estado: "sugeridas", nuevas: 1, deOtrosSitios: 1 });
  });

  it("sin fotos oficiales no propone nada y lo deja anotado", async () => {
    base.resultados = new Map([["ASUS PRIME B760M-A AX6 II", [DE_TIENDA]]]);
    const r = await pedir("POST", { accion: "buscar", productos: [113] });
    expect((r.cuerpo.data as { resultados: Array<Record<string, unknown>> }).resultados[0]).toMatchObject({ estado: "sin_resultados", nuevas: 0 });
    expect(base.altas).toHaveLength(0);
    expect(base.registros[0]).toMatchObject({ action: "discarded", source: "ninguno" });
  });

  it("usa la marca de la ficha de marca, la del mayorista o, si no hay, la del nombre", async () => {
    base.resultados = new Map();
    base.productos = [
      { ...PLACA, id: 1, brand_name: null, brand_id: "m-lg", sku: "24MR400-B", name_custom: null, name: "Monitor 24 pulgadas" },
      { ...PLACA, id: 2, brand_name: " ", brand_id: null, sku: "910-005790", name_custom: null, name: "Mouse G203", specs: { supplier_brand: "Logitech", manufacturer_part_number: "910-005790" } },
      { ...PLACA, id: 3, brand_name: null, brand_id: null, sku: "214402", name_custom: null, name: "MONITOR LG 24MR400 IPS", specs: {} },
    ];
    const r = await pedir("POST", { accion: "buscar", productos: [1, 2, 3] });
    const resultados = (r.cuerpo.data as { resultados: Array<Record<string, unknown>> }).resultados;
    expect(resultados.map((x) => [x.productoId, x.marca, x.codigo, x.marcaDelNombre])).toEqual([
      [1, "LG", "24MR400-B", false],
      [2, "Logitech", "910-005790", false],
      [3, "LG", null, true],
    ]);
    expect(base.consultas).toContain("LG 24MR400-B");
    expect(base.consultas).toContain("Logitech 910-005790");
    expect(base.consultas).toContain("LG monitor 24mr400 ips");
  });

  it("sin marca no busca", async () => {
    base.productos = [{ ...PLACA, brand_name: null, name_custom: null, name: "Teclado genérico USB", sku: "TEC-001" }];
    const r = await pedir("POST", { accion: "buscar", productos: [113] });
    expect((r.cuerpo.data as { resultados: Array<Record<string, unknown>> }).resultados[0]).toMatchObject({ estado: "sin_marca", marca: null });
    expect(base.consultas).toHaveLength(0);
  });

  it("valida el pedido", async () => {
    expect((await pedir("POST", { accion: "buscar", productos: [] })).estado).toBe(400);
    expect((await pedir("POST", { accion: "buscar", productos: "113" })).estado).toBe(400);
    expect((await pedir("POST", { accion: "buscar", productos: [1, 2, 3, 4] })).estado).toBe(400);
    expect((await pedir("POST", { accion: "buscar", productos: [-1, 0, 1.5, "x"] })).estado).toBe(400);
    expect((await pedir("POST", { accion: "otra" })).estado).toBe(400);
    expect((await pedir("POST")).estado).toBe(400);
    expect(base.consultas).toHaveLength(0);
  });

  it("si el servicio se queda sin cupo, lo dice con claridad", async () => {
    base.productos = [{ ...PLACA, sku: "SIN CUPO 123A" }];
    const r = await pedir("POST", { accion: "buscar", productos: [113] });
    expect(r.estado).toBe(429);
    expect(r.cuerpo.error).toContain("no acepta más búsquedas");
  });
});

describe("buscador de fotos: traer la foto aprobada", () => {
  it("baja la foto de una sugerencia pendiente y la guarda en la tienda", async () => {
    base.sugerencias = [{ id: UUID, product_id: 113, image_url: OFICIAL_1.url, source: "asus.com", status: "pending" }];
    const r = await pedir("POST", { accion: "traer", sugerencia: UUID });
    expect(r.estado).toBe(200);
    expect(base.descargas).toEqual([{ url: OFICIAL_1.url, sitio: "asus.com" }]);
    expect(base.subidas).toHaveLength(1);
    expect(base.subidas[0].ruta).toMatch(/^originales\/113-\d+\.jpg$/);
    expect(base.subidas[0].opciones).toMatchObject({ contentType: "image/jpeg", upsert: false });
    expect(r.cuerpo.data).toMatchObject({ ruta: base.subidas[0].ruta, tipo: "image/jpeg", bytes: 6 });
    expect(String(r.cuerpo.data?.url)).toContain(`/storage/v1/object/public/products/${base.subidas[0].ruta}`);
  });

  it("solo baja direcciones que salen de una sugerencia pendiente", async () => {
    expect((await pedir("POST", { accion: "traer", sugerencia: "https://169.254.169.254/" })).estado).toBe(400);
    expect((await pedir("POST", { accion: "traer", sugerencia: UUID })).estado).toBe(422);
    base.sugerencias = [{ id: UUID, product_id: 113, image_url: OFICIAL_1.url, source: "asus.com", status: "rejected" }];
    const resuelta = await pedir("POST", { accion: "traer", sugerencia: UUID });
    expect(resuelta.estado).toBe(422);
    expect(resuelta.cuerpo.error).toBe("Esa sugerencia ya se resolvió.");
    expect(base.descargas).toHaveLength(0);
    expect(base.subidas).toHaveLength(0);
  });

  it("si el sitio no entrega la foto, lo explica y no guarda nada", async () => {
    base.sugerencias = [{ id: UUID, product_id: 113, image_url: OFICIAL_1.url, source: "asus.com", status: "pending" }];
    base.descarga = new Error("El sitio respondió 403 al pedir la foto.");
    const r = await pedir("POST", { accion: "traer", sugerencia: UUID });
    expect(r.estado).toBe(422);
    expect(r.cuerpo.error).toBe("El sitio respondió 403 al pedir la foto.");
    expect(base.subidas).toHaveLength(0);
  });
});
