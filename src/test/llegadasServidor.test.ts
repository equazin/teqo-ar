import type { VercelRequest, VercelResponse } from "@vercel/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

// ── Base y correo de mentira: lo justo para el módulo de avisos de llegada ──
interface Mail {
  to: string;
  subject: string;
  html: string;
}
const estado = {
  rpc: [] as Array<{ nombre: string; args: Record<string, unknown> }>,
  respuestas: {} as Record<string, unknown>,
  /** Los pedidos de aviso que nadie anotó todavía: la anotación solo sale bien una vez por cada uno. */
  sinAnotar: new Set<string>(),
  anotaciones: [] as Array<{ id: string; cambios: Record<string, unknown>; filtros: string[] }>,
  borrados: [] as string[],
  existentes: new Set<string>(),
  mails: [] as Mail[],
  fallaElMailDe: null as string | null,
};

function tabla(nombre: string) {
  expect(nombre).toBe("tienda_avisos_de_llegada");
  return {
    update(cambios: Record<string, unknown>) {
      const filtros: string[] = [];
      let id = "";
      const cadena = {
        eq(_columna: string, valor: string) {
          id = valor;
          return cadena;
        },
        is(columna: string, valor: null) {
          expect(valor).toBeNull();
          filtros.push(columna);
          return cadena;
        },
        async select() {
          estado.anotaciones.push({ id, cambios, filtros });
          const clave = `${id}|${Object.keys(cambios)[0]}`;
          if (!estado.sinAnotar.has(clave)) return { data: [], error: null };
          estado.sinAnotar.delete(clave);
          return { data: [{ id }], error: null };
        },
      };
      return cadena;
    },
    delete() {
      return {
        eq(_columna: string, token: string) {
          return {
            async select() {
              estado.borrados.push(token);
              return { data: estado.existentes.delete(token) ? [{ id: "x" }] : [], error: null };
            },
          };
        },
      };
    },
  };
}

vi.mock("../../api/_shared/supabaseServer.js", () => ({
  getSupabaseAdmin: () => ({
    from: tabla,
    rpc: async (nombre: string, args: Record<string, unknown>) => {
      estado.rpc.push({ nombre, args });
      return { data: estado.respuestas[nombre] ?? null, error: null };
    },
  }),
}));
vi.mock("../../api/_shared/mailer.js", () => ({
  createMailerTransport: () => ({
    sendMail: async (mail: Mail) => {
      if (estado.fallaElMailDe === mail.to) throw new Error("el servidor de correo no responde");
      estado.mails.push(mail);
      return {};
    },
  }),
  getDefaultFromEmail: () => "ventas@example.com",
  registroDelEnvio: () => "",
  sanitizeHeaderText: (t: string) => t,
}));
vi.mock("../../api/_shared/avisos.js", () => ({ sitioPublico: () => "https://teqo.com.ar" }));

const { default: llegadas } = await import("../../api/_tienda/llegadas");

let ip = 0;
async function llamar(recurso: string, opciones: { method?: string; body?: unknown; headers?: Record<string, string>; ip?: string } = {}) {
  const respuesta = { status: 0, cuerpo: null as { ok: boolean; data?: Record<string, unknown>; error?: string } | null };
  const res = {
    status(codigo: number) {
      respuesta.status = codigo;
      return res;
    },
    json(cuerpo: typeof respuesta.cuerpo) {
      respuesta.cuerpo = cuerpo;
      return res;
    },
    setHeader() {
      return res;
    },
  };
  ip += 1;
  const req = { method: opciones.method ?? "POST", query: { recurso }, body: opciones.body, headers: { "x-forwarded-for": opciones.ip ?? `10.0.${Math.floor(ip / 250)}.${ip % 250}`, ...opciones.headers } };
  await llegadas(req as unknown as VercelRequest, res as unknown as VercelResponse);
  return respuesta;
}

const CLAVE = "c".repeat(64);
const pendiente = (id: string, tipo: "stock" | "preventa", email: string) => ({
  id,
  tipo,
  product_id: 7,
  email,
  token: id.repeat(64).slice(0, 64),
  nombre: "Monitor   27 pulgadas",
  slug: "monitor-27",
  categoria_slug: "monitores",
  imagen: "https://ejemplo.com/foto.jpg",
  preventa_fecha: tipo === "preventa" ? "2027-01-15" : null,
});

beforeEach(() => {
  estado.rpc = [];
  estado.respuestas = {};
  estado.sinAnotar = new Set();
  estado.anotaciones = [];
  estado.borrados = [];
  estado.existentes = new Set();
  estado.mails = [];
  estado.fallaElMailDe = null;
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Avisame cuando llegue: pedir el aviso", () => {
  it("anota con el email normalizado", async () => {
    estado.respuestas.aviso_de_llegada_pedir = "anotado";
    const r = await llamar("pedir", { body: { product_id: 7, email: " Ana@Ejemplo.com " } });
    expect(r).toEqual({ status: 200, cuerpo: { ok: true, data: { anotado: true } } });
    expect(estado.rpc).toEqual([{ nombre: "aviso_de_llegada_pedir", args: { p_product_id: 7, p_email: "ana@ejemplo.com" } }]);
  });

  it("contesta lo mismo si ya estaba anotado", async () => {
    estado.respuestas.aviso_de_llegada_pedir = "ya_estaba";
    const r = await llamar("pedir", { body: { product_id: 7, email: "ana@ejemplo.com" } });
    expect(r).toEqual({ status: 200, cuerpo: { ok: true, data: { anotado: true } } });
  });

  it("no anota a quien completa el campo trampa, y le contesta igual", async () => {
    const r = await llamar("pedir", { body: { product_id: 7, email: "ana@ejemplo.com", sitio: "https://ejemplo.com" } });
    expect(r).toEqual({ status: 200, cuerpo: { ok: true, data: { anotado: true } } });
    expect(estado.rpc).toEqual([]);
  });

  it("rechaza un email mal escrito sin tocar la base", async () => {
    const r = await llamar("pedir", { body: { product_id: 7, email: "ana" } });
    expect(r.status).toBe(400);
    expect(estado.rpc).toEqual([]);
  });

  it("avisa cuando el producto ya se puede comprar, no existe o el email llegó al tope", async () => {
    estado.respuestas.aviso_de_llegada_pedir = "se_puede_comprar";
    expect((await llamar("pedir", { body: { product_id: 7, email: "ana@ejemplo.com" } })).status).toBe(409);
    estado.respuestas.aviso_de_llegada_pedir = "no_existe";
    expect((await llamar("pedir", { body: { product_id: 7, email: "ana@ejemplo.com" } })).status).toBe(404);
    estado.respuestas.aviso_de_llegada_pedir = "tope";
    expect((await llamar("pedir", { body: { product_id: 7, email: "ana@ejemplo.com" } })).status).toBe(429);
  });

  it("frena los pedidos seguidos desde una misma conexión", async () => {
    estado.respuestas.aviso_de_llegada_pedir = "anotado";
    const estados: number[] = [];
    for (let i = 0; i < 12; i += 1) estados.push((await llamar("pedir", { ip: "203.0.113.9", body: { product_id: 7, email: `persona${i}@ejemplo.com` } })).status);
    expect(estados.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(estados.slice(10)).toEqual([429, 429]);
    expect(estado.rpc).toHaveLength(10);
  });

  it("solo acepta POST", async () => {
    expect((await llamar("pedir", { method: "GET" })).status).toBe(405);
    expect((await llamar("otra-cosa")).status).toBe(404);
  });
});

describe("Avisame cuando llegue: la baja", () => {
  it("borra el pedido de aviso del enlace", async () => {
    const token = "a".repeat(64);
    estado.existentes.add(token);
    expect(await llamar("baja", { body: { token } })).toEqual({ status: 200, cuerpo: { ok: true, data: { habia: true } } });
    // El mismo enlace por segunda vez: ya no había nada, y no es un error.
    expect(await llamar("baja", { body: { token } })).toEqual({ status: 200, cuerpo: { ok: true, data: { habia: false } } });
    expect(estado.borrados).toEqual([token, token]);
  });

  it("no consulta la base con un enlace mal formado", async () => {
    expect((await llamar("baja", { body: { token: "a".repeat(63) } })).status).toBe(400);
    expect((await llamar("baja", { body: {} })).status).toBe(400);
    expect(estado.borrados).toEqual([]);
  });
});

describe("Avisame cuando llegue: mandar los avisos", () => {
  it("no corre sin la clave de un solo uso", async () => {
    expect((await llamar("correr")).status).toBe(401);
    expect((await llamar("correr", { headers: { "x-teqo-llamada": "no-es-una-clave" } })).status).toBe(401);
    expect(estado.rpc).toEqual([]);
    estado.respuestas.tienda_usar_llamada = false;
    expect((await llamar("correr", { headers: { "x-teqo-llamada": CLAVE } })).status).toBe(401);
    expect(estado.rpc).toEqual([{ nombre: "tienda_usar_llamada", args: { p_clave: CLAVE, p_tarea: "llegadas" } }]);
    expect(estado.mails).toEqual([]);
  });

  it("manda el aviso de stock y el de preventa, cada uno con lo suyo", async () => {
    estado.respuestas.tienda_usar_llamada = true;
    estado.respuestas.avisos_de_llegada_pendientes = [pendiente("a", "stock", "ana@ejemplo.com"), pendiente("b", "preventa", "beto@ejemplo.com")];
    estado.sinAnotar = new Set(["a|avisado_en", "b|preventa_avisada_en"]);
    const r = await llamar("correr", { headers: { "x-teqo-llamada": CLAVE } });
    expect(r.cuerpo).toEqual({ ok: true, data: { enviados: 2 } });

    const [stock, preventa] = estado.mails;
    expect(stock.to).toBe("ana@ejemplo.com");
    expect(stock.subject).toBe("Ya tiene stock: Monitor 27 pulgadas");
    expect(stock.html).toContain('href="https://teqo.com.ar/monitores/monitor-27"');
    expect(stock.html).not.toContain("cancelar-aviso");

    expect(preventa.to).toBe("beto@ejemplo.com");
    expect(preventa.subject).toBe("Ya se puede comprar en preventa: Monitor 27 pulgadas");
    expect(preventa.html).toContain("Se despacha desde el 15 de enero de 2027.");
    expect(preventa.html).toContain(`https://teqo.com.ar/monitores/monitor-27?cancelar-aviso=${"b".repeat(64)}`);

    // El de stock cierra el pedido; el de preventa lo deja abierto y solo se anota si nadie lo anotó ni lo cerró.
    expect(estado.anotaciones.map((a) => [a.id, Object.keys(a.cambios), a.filtros])).toEqual([
      ["a", ["avisado_en"], ["avisado_en"]],
      ["b", ["preventa_avisada_en"], ["avisado_en", "preventa_avisada_en"]],
    ]);
  });

  it("no manda el que ya anotó otra corrida", async () => {
    estado.respuestas.tienda_usar_llamada = true;
    estado.respuestas.avisos_de_llegada_pendientes = [pendiente("a", "stock", "ana@ejemplo.com"), pendiente("b", "stock", "beto@ejemplo.com")];
    estado.sinAnotar = new Set(["b|avisado_en"]);
    const r = await llamar("correr", { headers: { "x-teqo-llamada": CLAVE } });
    expect(r.cuerpo?.data).toEqual({ enviados: 1 });
    expect(estado.mails.map((m) => m.to)).toEqual(["beto@ejemplo.com"]);
  });

  it("un correo que falla no frena a los demás ni se reintenta", async () => {
    estado.respuestas.tienda_usar_llamada = true;
    estado.respuestas.avisos_de_llegada_pendientes = [pendiente("a", "stock", "ana@ejemplo.com"), pendiente("b", "stock", "beto@ejemplo.com")];
    estado.sinAnotar = new Set(["a|avisado_en", "b|avisado_en"]);
    estado.fallaElMailDe = "ana@ejemplo.com";
    const r = await llamar("correr", { headers: { "x-teqo-llamada": CLAVE } });
    expect(r.cuerpo?.data).toEqual({ enviados: 1 });
    expect(estado.mails.map((m) => m.to)).toEqual(["beto@ejemplo.com"]);
    // Quedó anotado antes de mandar: la corrida siguiente no lo vuelve a intentar.
    expect(estado.sinAnotar.size).toBe(0);
  });

  it("saltea lo que no sabe mandar: un tipo desconocido o un producto sin dirección", async () => {
    estado.respuestas.tienda_usar_llamada = true;
    estado.respuestas.avisos_de_llegada_pendientes = [{ ...pendiente("a", "stock", "ana@ejemplo.com"), tipo: "otro" }, { ...pendiente("b", "stock", "beto@ejemplo.com"), slug: null }];
    estado.sinAnotar = new Set(["a|avisado_en", "b|avisado_en"]);
    const r = await llamar("correr", { headers: { "x-teqo-llamada": CLAVE } });
    expect(r.cuerpo?.data).toEqual({ enviados: 0 });
    expect(estado.anotaciones).toEqual([]);
  });

  it("acorta los asuntos largos", async () => {
    estado.respuestas.tienda_usar_llamada = true;
    estado.respuestas.avisos_de_llegada_pendientes = [{ ...pendiente("a", "preventa", "ana@ejemplo.com"), nombre: "Notebook ".repeat(30) }];
    estado.sinAnotar = new Set(["a|preventa_avisada_en"]);
    await llamar("correr", { headers: { "x-teqo-llamada": CLAVE } });
    expect(estado.mails[0].subject.length).toBeLessThanOrEqual(110);
    expect(estado.mails[0].subject.endsWith("…")).toBe(true);
  });
});
