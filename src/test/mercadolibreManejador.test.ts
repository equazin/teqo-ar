import { readdirSync, readFileSync } from "node:fs";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cifrar, claveDeCifrado, descifrar } from "../../api/_shared/cifrado";
import { armarState, AJUSTES_POR_DEFECTO, ERRORES, type FilaDeCuenta, type ProductoDeMercadoLibre } from "../../api/_shared/mercadolibreReglas";

// ── Una base de mentira en memoria, con lo justo de Supabase ─────────────────
type Fila = Record<string, unknown>;
const tablas: Record<string, Fila[]> = {};
const escrituras: Array<{ tabla: string; operacion: string; valores?: Fila }> = [];
const llamadasDeLaBase = new Set<string>();
/** Si está, toda lectura de esa tabla falla con este mensaje. */
let tablaRota: { nombre: string; mensaje: string } | null = null;

class Consulta {
  private filtros: Array<(f: Fila) => boolean> = [];
  private operacion: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private valores: Fila = {};
  private orden: { columna: string; ascendente: boolean } | null = null;
  private tramo: [number, number] = [0, 999];
  private una: "single" | "maybeSingle" | null = null;

  constructor(private readonly nombre: string) {}
  select() {
    return this;
  }
  insert(valores: Fila) {
    return this.escribir("insert", valores);
  }
  update(valores: Fila) {
    return this.escribir("update", valores);
  }
  upsert(valores: Fila, opciones: { onConflict: string }) {
    const clave = opciones.onConflict;
    this.filtros.push((f) => f[clave] === valores[clave]);
    return this.escribir("upsert", valores);
  }
  delete() {
    return this.escribir("delete", {});
  }
  private escribir(operacion: typeof this.operacion, valores: Fila) {
    this.operacion = operacion;
    this.valores = valores;
    return this;
  }
  eq(columna: string, valor: unknown) {
    this.filtros.push((f) => f[columna] === valor);
    return this;
  }
  in(columna: string, valores: unknown[]) {
    this.filtros.push((f) => valores.includes(f[columna]));
    return this;
  }
  order(columna: string, opciones: { ascending: boolean }) {
    this.orden = { columna, ascendente: opciones.ascending };
    return this;
  }
  range(desde: number, hasta: number) {
    this.tramo = [desde, hasta];
    return this;
  }
  limit(cuantas: number) {
    this.tramo = [0, cuantas - 1];
    return this;
  }
  maybeSingle() {
    this.una = "maybeSingle";
    return this;
  }
  single() {
    this.una = "single";
    return this;
  }
  then(seguir: (r: { data: unknown; error: { message: string } | null }) => unknown) {
    return Promise.resolve(this.correr()).then(seguir);
  }
  private correr(): { data: unknown; error: { message: string } | null } {
    if (tablaRota?.nombre === this.nombre) return { data: null, error: { message: tablaRota.mensaje } };
    const filas = (tablas[this.nombre] ??= []);
    if (this.operacion !== "select") escrituras.push({ tabla: this.nombre, operacion: this.operacion, valores: this.valores });
    let tocadas = filas.filter((f) => this.filtros.every((cumple) => cumple(f)));
    if (this.operacion === "insert" || this.operacion === "upsert") {
      // Postgres revisa los controles sobre la fila propuesta antes de mirar si ya existe.
      if (this.nombre === "mercadolibre_productos" && this.valores.opcion_de_cuotas && !this.valores.tipo_de_publicacion) return { data: null, error: { message: "mercadolibre_productos_cuotas_check" } };
      if (this.operacion === "insert" || tocadas.length === 0) {
        const nueva = { id: `fila-${filas.length + 1}`, creado_en: new Date().toISOString(), ...this.valores };
        filas.push(nueva);
        tocadas = [nueva];
      } else Object.assign(tocadas[0], this.valores);
    } else if (this.operacion === "update") tocadas.forEach((f) => Object.assign(f, this.valores));
    else if (this.operacion === "delete") tablas[this.nombre] = filas.filter((f) => !tocadas.includes(f));
    if (this.orden) {
      const { columna, ascendente } = this.orden;
      tocadas.sort((a, b) => (String(a[columna]) < String(b[columna]) ? -1 : 1) * (ascendente ? 1 : -1));
    }
    const copia = tocadas.slice(this.tramo[0], this.tramo[1] + 1).map((f) => ({ ...f }));
    if (!this.una) return { data: copia, error: null };
    if (copia.length === 0 && this.una === "single") return { data: null, error: { message: "sin filas" } };
    return { data: copia[0] ?? null, error: null };
  }
}

const funciones: Record<string, (a: Record<string, string>) => unknown> = {
  dolar_vigente: () => "1500.00",
  tienda_usar_llamada: (a) => a.p_tarea === "mercadolibre" && llamadasDeLaBase.delete(a.p_clave),
  mercadolibre_usar_intento: (a) => {
    const intento = tablas.mercadolibre_intentos.find((i) => i.valor === a.p_valor && i.usuario_id === a.p_usuario && !i.usado_en && new Date(String(i.vence_en)).getTime() > Date.now());
    if (!intento) return null;
    intento.usado_en = new Date().toISOString();
    return intento.id;
  },
  mercadolibre_tomar_turno: () => {
    const [c] = tablas.mercadolibre_cuenta;
    if (!c || c.estado === "caida" || c.turno_de_renovacion) return [];
    c.turno_de_renovacion = "turno";
    return [{ turno: "turno", acceso_cifrado: c.acceso_cifrado, renovacion_cifrada: c.renovacion_cifrada, acceso_vence_en: c.acceso_vence_en, estado: c.estado }];
  },
  mercadolibre_marcar_caida: (a) => {
    Object.assign(tablas.mercadolibre_cuenta[0], { estado: a.p_estado, estado_motivo: a.p_motivo, turno_de_renovacion: null });
    return true;
  },
};

const ADMIN = "11111111-1111-4111-8111-111111111111";
const VENDEDOR = "22222222-2222-4222-8222-222222222222";
const usuarios: Record<string, { id: string; rol: string }> = { "sesion-admin": { id: ADMIN, rol: "admin" }, "sesion-vendedor": { id: VENDEDOR, rol: "vendedor" } };
const sesionDe = (req: VercelRequest) => usuarios[(req.headers.authorization ?? "").replace("Bearer ", "")];

vi.mock("../../api/_shared/supabaseServer.js", () => ({
  getSupabaseAdmin: () => ({ from: (nombre: string) => new Consulta(nombre), rpc: async (nombre: string, args: Record<string, string>) => ({ data: funciones[nombre](args), error: null }) }),
  getSupabaseClient: (req: VercelRequest) => ({ auth: { getUser: async () => ({ data: { user: sesionDe(req) ?? null } }) } }),
}));
vi.mock("../../api/_shared/roles.js", () => ({ getRoleFromRequest: async (req: VercelRequest) => sesionDe(req)?.rol ?? "anonymous" }));

const { default: mercadolibre } = await import("../../api/_tienda/mercadolibre");
const { claveDerivada, firmaCon } = await import("../../api/_shared/cifrado");

// ── Mercado Libre de mentira ──
const SECRETO = "secreto-de-la-aplicacion";
const ACCESO = "APP_USR-1234567890-acceso-guardado";
const RENOVACION = "TG-renovacion-guardada-123";
const ACCESO_NUEVO = "APP_USR-1234567890-acceso-nuevo";
const RENOVACION_NUEVA = "TG-renovacion-nueva-456";
const SECRETOS = [SECRETO, ACCESO, RENOVACION, ACCESO_NUEVO, RENOVACION_NUEVA, "v1:"];

const json = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status });
interface Llamada {
  metodo: string;
  ruta: string;
  consulta: Record<string, string>;
  cuerpo: Record<string, string>;
}
const llamadas: Llamada[] = [];
const YO = { id: 555, nickname: "TEQO.TIENDA", site_id: "MLA", email: "privado@example.com", seller_reputation: { level_id: "5_green", power_seller_status: null, transactions: { completed: 12 }, metrics: {} } };
/** Qué contesta cada dirección. Las pruebas cambian la que les interesa. */
let mundo: Record<string, (l: Llamada) => Response | Promise<Response>>;
const mundoNormal = (): typeof mundo => ({
  "POST /oauth/token": () => json({ access_token: ACCESO_NUEVO, refresh_token: RENOVACION_NUEVA, expires_in: 21_600, user_id: 555, scope: "offline_access read write" }),
  "GET /users/me": () => json(YO),
  "GET /users/555/shipping_preferences": () => json({ logistics: [{ mode: "me2", types: [{ type: "drop_off", default: true, status: "active" }] }] }),
  "GET /users/555/shipping_options/free": () => json({ coverage: { all_country: { list_cost: 10_000, currency_id: "ARS", billable_weight: 2_500 } } }),
  "GET /sites/MLA/listing_prices": (l) =>
    json({ listing_type_id: l.consulta.listing_type_id, sale_fee_amount: Number(l.consulta.price) * 0.14, sale_fee_details: { percentage_fee: 14, fixed_fee: 0 } }),
  "GET /sites/MLA/domain_discovery/search": () => json([{ domain_id: "MLA-NOTEBOOKS", domain_name: "Notebooks", category_id: "MLA1652", category_name: "Notebooks" }]),
  "GET /categories/MLA1652": () => json({ id: "MLA1652", name: "Notebooks", settings: { listing_allowed: true }, children_categories: [] }),
  "DELETE /users/555/applications/1234567890": () => json({ msg: "ok" }),
});
const lecturas = () => llamadas.filter((l) => l.ruta !== "/oauth/token");

// ── Un pedido al manejador ──
interface Respuesta {
  estado: number;
  cuerpo: { ok: boolean; data?: never; error?: string; details?: { codigo: string } & Record<string, unknown> } | null;
  cabeceras: Record<string, string>;
  destino: string | null;
}
interface Pedido {
  metodo?: string;
  sesion?: string | null;
  cuerpo?: unknown;
  consulta?: Record<string, string>;
  cabeceras?: Record<string, string>;
}
/** Todo lo que salió por el módulo en una prueba: al final se revisa que no lleve ningún secreto. */
const salidas: string[] = [];

async function pedir(recurso: string, { metodo = "GET", sesion = "sesion-admin", cuerpo, consulta = {}, cabeceras = {} }: Pedido = {}): Promise<Respuesta> {
  const r: Respuesta = { estado: 0, cuerpo: null, cabeceras: {}, destino: null };
  const res = {
    status: (codigo: number) => ((r.estado = codigo), res),
    json: (c: Respuesta["cuerpo"]) => ((r.cuerpo = c), res),
    setHeader: (nombre: string, valor: string) => ((r.cabeceras[nombre] = valor), res),
    redirect: (codigo: number, destino: string) => ((r.estado = codigo), (r.destino = destino), res),
  };
  const req = { method: metodo, query: { modulo: "mercadolibre", recurso, ...consulta }, body: cuerpo, headers: { host: "tienda.example", ...(sesion ? { authorization: `Bearer ${sesion}` } : {}), ...cabeceras } };
  const pedido = mercadolibre(req as unknown as VercelRequest, res as unknown as VercelResponse);
  await vi.runAllTimersAsync();
  await pedido;
  salidas.push(JSON.stringify(r));
  return r;
}
const datos = <T>(r: Respuesta): T => {
  expect(r).toMatchObject({ estado: 200, cuerpo: { ok: true } });
  return r.cuerpo!.data as T;
};
const rechazo = (r: Respuesta, codigo: keyof typeof ERRORES) => {
  expect(r.cuerpo).toMatchObject({ ok: false, details: { codigo } });
  expect(r.estado).toBe(ERRORES[codigo].estado);
};

const enMinutos = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const guardarCuenta = (cambios: Partial<FilaDeCuenta> = {}) => {
  tablas.mercadolibre_cuenta = [
    {
      id: 1, vendedor_id: "555", apodo: "TEQO", sitio: "MLA",
      acceso_cifrado: cifrar(ACCESO, claveDeCifrado()), renovacion_cifrada: cifrar(RENOVACION, claveDeCifrado()), acceso_vence_en: enMinutos(200),
      renovada_en: null, permisos: "offline_access read", vinculada_por: ADMIN, vinculada_en: enMinutos(-60), estado: "vinculada", estado_motivo: null, estado_en: enMinutos(-60),
      reputacion: null, reputacion_leida_en: null, modalidad_de_envio: "drop_off", modalidad_leida_en: enMinutos(-60), renovando_hasta: null, turno_de_renovacion: null, actualizado_en: enMinutos(-60),
      ...cambios,
    } satisfies FilaDeCuenta,
  ];
};
/** Como la función de la base: guarda el par nuevo y suelta el turno. */
const guardarTokens = (a: Record<string, string>) => (Object.assign(tablas.mercadolibre_cuenta[0], { acceso_cifrado: a.p_acceso_cifrado, renovacion_cifrada: a.p_renovacion_cifrada, acceso_vence_en: a.p_acceso_vence_en, turno_de_renovacion: null }), true);
const cuentaGuardada = () => tablas.mercadolibre_cuenta[0] as unknown as FilaDeCuenta | undefined;
const guardadoDe = (id: number) => tablas.mercadolibre_productos.find((p) => p.product_id === id);

const producto = (id: number, cambios: Fila = {}): Fila => ({
  id, name: `Producto ${id}`, name_custom: null, name_original: null, sku: `SKU-${id}`, brand_id: null, brand_name: "Marca", image: null, images: ["https://fotos.example/a.jpg"],
  weight_kg: 2, iva_rate: 10.5, stock_reserved: 0, supplier_multiplier: 1, category_id: 20, ean: "7791234567898", marca_del_mayorista: null, active: true, publicado: true, ...cambios,
});
const filaDeAir = (id: number, cambios: Fila = {}): Fila => ({
  id: `ps-${id}`, product_id: id, supplier_id: "air", external_id: `A${id}`, source_cost_price: 100, source_currency: "USD", impuesto_interno: 0, impuesto_interno_alicuota: 0,
  stock_por_deposito: { ros: 5, lug: 9, cba: 0, mza: 0 }, stock_reserved: 0, price_multiplier: 1, active: true, last_synced_at: enMinutos(-30), ...cambios,
});
const propio = (id: number, cambios: Fila = {}): Fila => ({ product_id: id, categoria_id: "MLA1652", categoria_nombre: "Notebooks", modelo: "M1", tipo_de_publicacion: null, opcion_de_cuotas: null, precio_ars: 300_000, lectura_en: null, lectura_pedido: null, lectura_error: null, ...cambios });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date("2026-12-30T15:00:00Z") });
  vi.stubEnv("MERCADOLIBRE_APP_ID", "1234567890");
  vi.stubEnv("MERCADOLIBRE_CLIENT_SECRET", SECRETO);
  vi.stubEnv("MERCADOLIBRE_CLAVE_DE_CIFRADO", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("MERCADOLIBRE_API_URL", "");
  vi.stubEnv("MERCADOLIBRE_AUTH_URL", "");
  vi.stubEnv("VITE_SITE_URL", "https://tienda.example/");
  for (const t of Object.keys(tablas)) delete tablas[t];
  Object.assign(tablas, {
    suppliers: [{ id: "elit", name: "ELIT" }, { id: "air", name: " A I R" }],
    products: [producto(1, { name: "Zeta" }), producto(2, { name: "Alfa", category_id: 21 }), producto(3), producto(4)],
    product_suppliers: [filaDeAir(1), filaDeAir(2), { ...filaDeAir(3), supplier_id: "elit" }],
    categories: [{ id: 10, parent_id: null }, { id: 20, parent_id: 10 }, { id: 21, parent_id: 10 }],
    envio_medidas: [{ categoria_id: 20, alto_cm: 10, ancho_cm: 30, largo_cm: 40 }, { categoria_id: 10, alto_cm: 20, ancho_cm: 20, largo_cm: 20 }],
    tienda_configuracion: [{ clave: "redondeo_pesos", valor: 100 }],
    profiles: [{ id: ADMIN, role: "admin" }],
    mercadolibre_ajustes: [{ id: 1, ...AJUSTES_POR_DEFECTO, actualizado_en: enMinutos(-60), actualizado_por: null }],
    mercadolibre_cuenta: [], mercadolibre_intentos: [], mercadolibre_productos: [propio(1), propio(2)], activity_logs: [], tienda_tareas: [],
  });
  guardarCuenta();
  llamadas.length = 0;
  escrituras.length = 0;
  salidas.length = 0;
  llamadasDeLaBase.clear();
  tablaRota = null;
  // Por defecto no se renueva nada: la prueba que lo necesita lo dice.
  delete funciones.mercadolibre_guardar_tokens;
  mundo = mundoNormal();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (direccion: string, o: RequestInit) => {
      const url = new URL(direccion);
      const l: Llamada = { metodo: o.method ?? "GET", ruta: url.pathname, consulta: Object.fromEntries(url.searchParams), cuerpo: Object.fromEntries(new URLSearchParams((o.body as string | undefined) ?? "")) };
      llamadas.push(l);
      const responder = mundo[`${l.metodo} ${l.ruta}`];
      if (!responder) throw new Error(`Nadie esperaba ${l.metodo} ${l.ruta}`);
      return responder(l);
    }),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  // En todas las pruebas: ni las respuestas, ni las cabeceras, ni el registro llevan un token (tampoco cifrado) ni la clave.
  const visible = [...salidas, JSON.stringify(vi.mocked(console.error).mock.calls)].join("\n");
  for (const secreto of SECRETOS) expect(visible).not.toContain(secreto);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const METODOS: Record<string, string[]> = {
  cuenta: ["GET"], vincular: ["POST"], retorno: ["GET"], desvincular: ["POST"], ajustes: ["GET", "PATCH"], productos: ["GET"],
  producto: ["PATCH"], cotizar: ["POST"], calcular: ["POST"], categoria: ["GET"], mantener: ["GET", "POST"],
};

describe("quién puede pedir qué", () => {
  it.each(Object.entries(METODOS).filter(([r]) => r !== "retorno").flatMap(([r, m]) => m.map((metodo) => [r, metodo] as const)))("%s (%s) es solo para administradores", async (recurso, metodo) => {
    for (const sesion of [null, "sesion-vendedor", "inventada"]) rechazo(await pedir(recurso, { metodo, sesion }), "solo_administradores");
    expect(llamadas).toHaveLength(0);
    expect(escrituras).toHaveLength(0);
  });

  it.each(["", "nada", "constructor", "toString"])("el recurso %j no existe", async (recurso) => {
    rechazo(await pedir(recurso, { sesion: null }), "recurso_desconocido");
  });

  it.each(Object.entries(METODOS))("%s rechaza otro método antes de mirar la sesión", async (recurso, metodos) => {
    for (const metodo of ["GET", "POST", "PATCH", "DELETE"].filter((m) => !metodos.includes(m))) expect((await pedir(recurso, { metodo, sesion: null })).estado).toBe(405);
  });

  it("nada queda guardado en una caché, y un error interno no se cuenta", async () => {
    tablaRota = { nombre: "mercadolibre_ajustes", mensaje: "detalle interno de la base" };
    const r = await pedir("ajustes");
    rechazo(r, "error");
    expect(JSON.stringify(r)).not.toContain("detalle interno");
    expect(r.cabeceras["Cache-Control"]).toBe("no-store");
  });

  it("un cuerpo que no es JSON es un pedido inválido", async () => {
    const res = { status: vi.fn(() => res), json: vi.fn(() => res), setHeader: vi.fn() };
    const req = {
      method: "POST",
      query: { recurso: "cotizar" },
      headers: { authorization: "Bearer sesion-admin" },
      get body() {
        throw new Error("Invalid JSON");
      },
    };
    await mercadolibre(req as unknown as VercelRequest, res as unknown as VercelResponse);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe("cuenta", () => {
  it("muestra la cuenta, sin los tokens", async () => {
    tablas.tienda_tareas = [{ clave: "mercadolibre_mantener", valor: { corrio_en: enMinutos(-5), ok: true, error: null, disparada_por: "base" } }];
    const d = datos<Record<string, unknown>>(await pedir("cuenta"));
    expect(d).toMatchObject({
      configurado: true, faltan: [], direccion_de_retorno: "https://tienda.example/api/mercadolibre/retorno", dominio_para_vincular: "tienda.example",
      cuenta: { apodo: "TEQO", vendedor_id: "555", estado: "vinculada", permisos: ["offline_access", "read"] }, ultimo_intento: null, ultima_corrida: { ok: true },
    });
    expect(JSON.stringify(d)).not.toMatch(/cifrad/);
    expect(llamadas).toHaveLength(0);
  });

  it("sin configurar dice qué falta en vez de fallar", async () => {
    tablas.mercadolibre_cuenta = [];
    for (const v of ["MERCADOLIBRE_APP_ID", "MERCADOLIBRE_CLIENT_SECRET", "MERCADOLIBRE_CLAVE_DE_CIFRADO", "VITE_SITE_URL", "API_ALLOWED_ORIGIN"]) vi.stubEnv(v, "");
    expect(datos(await pedir("cuenta"))).toMatchObject({ configurado: false, faltan: ["MERCADOLIBRE_APP_ID", "MERCADOLIBRE_CLIENT_SECRET", "MERCADOLIBRE_CLAVE_DE_CIFRADO"], direccion_de_retorno: null, cuenta: null });
  });
});

// ── Vincular ──
async function empezarAVincular() {
  const r = await pedir("vincular", { metodo: "POST", cuerpo: {} });
  const { direccion } = datos<{ direccion: string }>(r);
  return { direccion: new URL(direccion), state: new URL(direccion).searchParams.get("state")!, cookie: r.cabeceras["Set-Cookie"].split(";")[0], galleta: r.cabeceras["Set-Cookie"] };
}
const volver = (consulta: Record<string, string>, cookie: string | null) => pedir("retorno", { sesion: null, consulta, cabeceras: cookie ? { cookie: `otra=1; ${cookie}` } : {} });
const resultado = () => tablas.mercadolibre_intentos[0]?.resultado;

describe("vincular", () => {
  it("arma la dirección, guarda el intento y deja la cookie en ese navegador", async () => {
    const { direccion, cookie, galleta } = await empezarAVincular();
    expect(direccion.origin + direccion.pathname).toBe("https://auth.mercadolibre.com.ar/authorization");
    expect([...direccion.searchParams.keys()]).toEqual(["response_type", "client_id", "redirect_uri", "state"]);
    expect(direccion.searchParams.get("client_id")).toBe("1234567890");
    expect(direccion.searchParams.get("redirect_uri")).toBe("https://tienda.example/api/mercadolibre/retorno");
    const [intento] = tablas.mercadolibre_intentos;
    expect(intento).toMatchObject({ usuario_id: ADMIN, vence_en: enMinutos(10) });
    expect(cookie).toBe(`__Host-teqo-ml-intento=${intento.valor}`);
    expect(galleta).toBe(`${cookie}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`);
  });

  it("desde otro dominio avisa cuál es y no crea el intento", async () => {
    const r = await pedir("vincular", { metodo: "POST", cuerpo: {}, cabeceras: { "x-forwarded-host": "teqo-git-rama.vercel.app" } });
    rechazo(r, "otro_dominio");
    expect(r.cuerpo).toMatchObject({ error: "Abrí el panel en tienda.example para vincular.", details: { dominio: "tienda.example" } });
    expect(tablas.mercadolibre_intentos).toHaveLength(0);
    expect(r.cabeceras["Set-Cookie"]).toBeUndefined();
  });

  it("sin variables o sin la dirección de la tienda no empieza", async () => {
    vi.stubEnv("VITE_SITE_URL", "");
    vi.stubEnv("API_ALLOWED_ORIGIN", "");
    rechazo(await pedir("vincular", { metodo: "POST", cuerpo: {} }), "falta_la_direccion");
    vi.stubEnv("MERCADOLIBRE_APP_ID", "");
    rechazo(await pedir("vincular", { metodo: "POST", cuerpo: {} }), "falta_configurar");
    expect(tablas.mercadolibre_intentos).toHaveLength(0);
  });
});

describe("retorno", () => {
  beforeEach(() => {
    tablas.mercadolibre_cuenta = [];
  });
  /** Siempre lo mismo: al panel, sin nada en la dirección y con la cookie borrada. */
  const alPanel = (r: Respuesta) => {
    expect(r).toMatchObject({ estado: 302, destino: "/admin", cuerpo: null });
    expect(r.cabeceras["Set-Cookie"]).toBe("__Host-teqo-ml-intento=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
    expect(r.cabeceras["Cache-Control"]).toBe("no-store");
  };

  it("canjea el código y guarda la cuenta con los tokens cifrados", async () => {
    const { state, cookie } = await empezarAVincular();
    alPanel(await volver({ code: "TG-codigo-de-un-uso", state }, cookie));
    expect(resultado()).toBe("vinculada");
    expect(llamadas[0].cuerpo).toMatchObject({ grant_type: "authorization_code", code: "TG-codigo-de-un-uso", redirect_uri: "https://tienda.example/api/mercadolibre/retorno" });
    const c = cuentaGuardada()!;
    expect(c).toMatchObject({ id: 1, vendedor_id: "555", apodo: "TEQO.TIENDA", sitio: "MLA", estado: "vinculada", modalidad_de_envio: "drop_off", acceso_vence_en: enMinutos(360), vinculada_por: ADMIN, turno_de_renovacion: null });
    expect(c.reputacion).toMatchObject({ nivel: "5_green", ventas_completadas: 12 });
    expect(descifrar(c.acceso_cifrado, claveDeCifrado())).toBe(ACCESO_NUEVO);
    expect(descifrar(c.renovacion_cifrada, claveDeCifrado())).toBe(RENOVACION_NUEVA);
    expect(JSON.stringify(tablas)).not.toMatch(/privado@example|APP_USR|TG-/);
    expect(tablas.activity_logs).toEqual([expect.objectContaining({ user_id: ADMIN, action: "vincular_mercadolibre", entity_type: "mercadolibre", entity_id: "555", metadata: {} })]);
  });

  it("no hace nada sin un state válido, y no anota nada en el intento", async () => {
    const { state, cookie } = await empezarAVincular();
    const deOtraClave = armarState(firmaCon(claveDerivada(Buffer.alloc(32, 1), "teqo:mercadolibre:state")), { usuarioId: ADMIN, venceEn: new Date(Date.now() + 60_000), intento: cookie.split("=")[1] });
    for (const malo of ["", "cualquiera", `${state}x`, deOtraClave]) alPanel(await volver({ code: "TG-codigo", state: malo }, cookie));
    vi.setSystemTime(Date.now() + 11 * 60_000);
    alPanel(await volver({ code: "TG-codigo", state }, cookie));
    expect(tablas.mercadolibre_intentos[0]).not.toHaveProperty("resultado");
    expect(tablas.mercadolibre_intentos[0].usado_en).toBeUndefined();
    expect(llamadas).toHaveLength(0);
  });

  it("el mismo state no sirve dos veces", async () => {
    const { state, cookie } = await empezarAVincular();
    await volver({ code: "TG-codigo", state }, cookie);
    const vinculadaEn = cuentaGuardada()!.vinculada_en;
    llamadas.length = 0;
    vi.setSystemTime(Date.now() + 5_000);
    alPanel(await volver({ code: "TG-otro-codigo", state }, cookie));
    expect(llamadas).toHaveLength(0);
    expect(cuentaGuardada()!.vinculada_en).toBe(vinculadaEn);
    expect(resultado()).toBe("vinculada");
  });

  it("sin la clave de cifrado vuelve al panel igual", async () => {
    const { state, cookie } = await empezarAVincular();
    vi.stubEnv("MERCADOLIBRE_CLAVE_DE_CIFRADO", "");
    alPanel(await volver({ code: "TG-codigo", state }, cookie));
    expect(resultado()).toBeUndefined();
  });

  type Caso = [string, string, { cookie?: string | null; code?: string | null; antes?: () => void }];
  const casos: Caso[] = [
    ["la cookie no está", "sin_cookie", { cookie: null }],
    ["la cookie es de otro intento", "sin_cookie", { cookie: `__Host-teqo-ml-intento=${"a".repeat(43)}` }],
    ["quien empezó dejó de ser administrador", "no_es_administrador", { antes: () => (tablas.profiles = [{ id: ADMIN, role: "vendedor" }]) }],
    ["sacaron una variable", "falta_configurar", { antes: () => vi.stubEnv("MERCADOLIBRE_CLIENT_SECRET", "") }],
    ["Mercado Libre no mandó el código", "sin_codigo", { code: null }],
    ["rechaza el canje", "canje_rechazado", { antes: () => (mundo["POST /oauth/token"] = () => json({ error: "invalid_grant" }, 400)) }],
    ["el canje da 500", "mercadolibre_no_responde", { antes: () => (mundo["POST /oauth/token"] = () => json({}, 500)) }],
    ["no viene el token de renovación", "sin_token_de_renovacion", { antes: () => (mundo["POST /oauth/token"] = () => json({ access_token: ACCESO_NUEVO, expires_in: 21_600, user_id: 555 })) }],
    ["la cuenta es de otro usuario", "otro_usuario", { antes: () => (mundo["GET /users/me"] = () => json({ ...YO, id: 777 })) }],
    ["la cuenta es de otro país", "otro_sitio", { antes: () => (mundo["GET /users/me"] = () => json({ ...YO, site_id: "MLB" })) }],
    ["un 206 sin el sitio", "respuesta_inesperada", { antes: () => (mundo["GET /users/me"] = () => json({ id: 555, nickname: "TEQO" }, 206)) }],
    ["la cuenta no contesta", "mercadolibre_no_responde", { antes: () => (mundo["GET /users/me"] = () => json({}, 503)) }],
    ["falla la base al guardar", "error", { antes: () => (tablaRota = { nombre: "mercadolibre_cuenta", mensaje: "caída" }) }],
  ];
  it.each(casos)("si %s, no vincula y anota %s", async (_que, esperado, { cookie, code, antes }) => {
    const empezado = await empezarAVincular();
    antes?.();
    alPanel(await volver({ ...(code === null ? { error: "access_denied" } : { code: "TG-codigo" }), state: empezado.state }, cookie === undefined ? empezado.cookie : cookie));
    expect(resultado()).toBe(esperado);
    expect(tablas.mercadolibre_cuenta).toHaveLength(0);
    expect(tablas.activity_logs).toHaveLength(0);
    // El canje no se repite nunca.
    expect(llamadas.filter((l) => l.ruta === "/oauth/token").length).toBeLessThanOrEqual(1);
  });

  it("con la reputación o la modalidad incompletas vincula igual (206)", async () => {
    mundo["GET /users/me"] = () => json({ id: 555, nickname: "TEQO", site_id: "MLA" }, 206);
    mundo["GET /users/555/shipping_preferences"] = () => json({}, 403);
    const { state, cookie } = await empezarAVincular();
    alPanel(await volver({ code: "TG-codigo", state }, cookie));
    expect(resultado()).toBe("vinculada");
    expect(cuentaGuardada()).toMatchObject({ reputacion: null, reputacion_leida_en: null, modalidad_de_envio: null, modalidad_leida_en: null });
  });
});

describe("desvincular", () => {
  it("da de baja el permiso y borra los tokens; las lecturas quedan", async () => {
    expect(datos(await pedir("desvincular", { metodo: "POST", cuerpo: {} }))).toEqual({ desvinculada: true, revocada_en_mercadolibre: true });
    expect(tablas.mercadolibre_cuenta).toHaveLength(0);
    expect(tablas.mercadolibre_productos).toHaveLength(2);
    expect(tablas.activity_logs[0]).toMatchObject({ action: "desvincular_mercadolibre", entity_id: "555" });
    rechazo(await pedir("desvincular", { metodo: "POST", cuerpo: {} }), "sin_cuenta");
  });

  it.each([
    ["Mercado Libre no contesta", () => (mundo["DELETE /users/555/applications/1234567890"] = () => json({}, 500))],
    ["la cuenta está caída", () => guardarCuenta({ estado: "caida" })],
    ["faltan las variables", () => vi.stubEnv("MERCADOLIBRE_APP_ID", "")],
  ])("si %s, borra los tokens igual y lo dice", async (_que, antes) => {
    antes();
    expect(datos(await pedir("desvincular", { metodo: "POST" }))).toEqual({ desvinculada: true, revocada_en_mercadolibre: false });
    expect(tablas.mercadolibre_cuenta).toHaveLength(0);
  });

  it.each([
    ["otra cuenta", { vendedor_id: "777", apodo: "OTRA" }],
    ["la misma de nuevo", { vinculada_en: "2026-12-30T15:00:02.000Z" }],
  ])("si mientras Mercado Libre contesta vincularon %s, esa vinculación queda", async (_que, nueva) => {
    mundo["DELETE /users/555/applications/1234567890"] = () => {
      guardarCuenta(nueva);
      return json({ msg: "ok" });
    };
    expect(datos(await pedir("desvincular", { metodo: "POST" }))).toMatchObject({ desvinculada: true });
    expect(cuentaGuardada()).toMatchObject(nueva);
    expect(tablas.activity_logs[0]).toMatchObject({ entity_id: "555" });
  });
});

describe("ajustes", () => {
  it("guarda solo lo que cambió y lo anota sin los valores", async () => {
    const { ajustes } = datos<{ ajustes: Fila }>(await pedir("ajustes", { metodo: "PATCH", cuerpo: { ganancia_minima_pct: 12.5, publicidad_pct: 3 } }));
    expect(ajustes).toMatchObject({ ganancia_objetivo_pct: 20, ganancia_minima_pct: 12.5, publicidad_pct: 3 });
    expect(ajustes).not.toHaveProperty("actualizado_por");
    const escrito = escrituras.find((e) => e.tabla === "mercadolibre_ajustes")!;
    expect(Object.keys(escrito.valores!).sort()).toEqual(["actualizado_en", "actualizado_por", "ganancia_minima_pct", "publicidad_pct"]);
    expect(tablas.activity_logs).toEqual([expect.objectContaining({ action: "guardar_ajustes_de_mercadolibre", entity_id: "ajustes", metadata: {} })]);
    expect(datos(await pedir("ajustes"))).toEqual({ ajustes });
  });

  it.each([{ ganancia_minima_pct: 25 }, { sucursal_de_retiro: "cba" }, {}, { iibb_pct: "3" }])("rechaza %j", async (cuerpo) => {
    rechazo(await pedir("ajustes", { metodo: "PATCH", cuerpo }), "datos_invalidos");
    expect(escrituras).toHaveLength(0);
  });
});

describe("productos", () => {
  type Lista = { productos: ProductoDeMercadoLibre[]; conexion: string; dolar: number; modalidad_de_envio: string | null };

  it("lista los de AIR publicados, por nombre, con el costo y las medidas de su categoría o de la de arriba", async () => {
    tablas.products.push(producto(5, { publicado: false }), producto(6, { active: false }), producto(7));
    tablas.product_suppliers.push(filaDeAir(5), filaDeAir(6), filaDeAir(7, { external_id: " " }));
    const d = datos<Lista>(await pedir("productos"));
    expect(d.productos.map((p) => p.nombre)).toEqual(["Alfa", "Zeta"]);
    expect(d).toMatchObject({ conexion: "vinculada", dolar: 1500, modalidad_de_envio: "drop_off" });
    const [alfa, zeta] = d.productos;
    expect(zeta).toMatchObject({ product_id: 1, codigo_de_air: "A1", se_puede_cotizar: true, faltantes: [], stock: { en_la_sucursal: 5, publicable: 4 }, air: { costo: 100, costo_ars: 165_750 }, paquete: { medidas_de: "categoria" } });
    expect(alfa.paquete).toMatchObject({ medidas_de: "categoria_padre", alto_cm: 20 });
    expect(llamadas).toHaveLength(0);
  });

  it("dice qué le falta a cada uno, y no usa la caja por defecto ni una foto de relleno", async () => {
    tablas.products = [producto(1, { images: ["/placeholder.png"], ean: "123", weight_kg: null, brand_name: " ", category_id: 99 })];
    tablas.mercadolibre_productos = [];
    const { productos } = datos<Lista>(await pedir("productos"));
    expect(productos[0].faltantes).toEqual(["sin_codigo_de_barras", "sin_fotos", "sin_peso", "sin_medidas", "sin_marca", "sin_modelo", "sin_categoria"]);
    expect(productos[0].se_puede_cotizar).toBe(false);
  });

  it("la marca sale de donde la saca la tienda", async () => {
    tablas.brands = [{ id: "marca-8", name: "De la tabla" }];
    tablas.products = [producto(1, { name: "a", brand_name: null, brand_id: "marca-8" }), producto(2, { name: "b", brand_name: null, marca_del_mayorista: "Del mayorista" })];
    expect(datos<Lista>(await pedir("productos")).productos.map((p) => p.marca)).toEqual(["De la tabla", "Del mayorista"]);
  });

  it("lee más de mil filas", async () => {
    tablas.products = Array.from({ length: 1_203 }, (_, i) => producto(i + 1));
    tablas.product_suppliers = Array.from({ length: 1_203 }, (_, i) => filaDeAir(i + 1));
    expect(datos<Lista>(await pedir("productos")).productos).toHaveLength(1_203);
  });

  it("anda sin cuenta y sin variables", async () => {
    tablas.mercadolibre_cuenta = [];
    expect(datos(await pedir("productos"))).toMatchObject({ conexion: "sin_vincular", modalidad_de_envio: null });
    guardarCuenta({ estado: "caida" });
    expect(datos(await pedir("productos"))).toMatchObject({ conexion: "caida" });
    vi.stubEnv("MERCADOLIBRE_APP_ID", "");
    expect(datos(await pedir("productos"))).toMatchObject({ conexion: "falta_configurar" });
  });
});

describe("producto", () => {
  const guardar = (cuerpo: unknown) => pedir("producto", { metodo: "PATCH", cuerpo });
  beforeEach(() => {
    tablas.mercadolibre_productos = [propio(1, { categoria_id: null, categoria_nombre: null })];
  });

  it("guarda la categoría con el nombre que da Mercado Libre", async () => {
    const { producto: p } = datos<{ producto: ProductoDeMercadoLibre }>(await guardar({ product_id: 1, categoria_id: "MLA1652", categoria_nombre: "otro nombre", modelo: "X15" }));
    expect(p).toMatchObject({ categoria_id: "MLA1652", categoria_nombre: "Notebooks", modelo: "X15" });
    expect(guardadoDe(1)).toMatchObject({ categoria_nombre: "Notebooks", actualizado_por: ADMIN });
  });

  it("no guarda una categoría que no es final ni una que no existe", async () => {
    mundo["GET /categories/MLA1000"] = () => json({ id: "MLA1000", name: "Computación", settings: { listing_allowed: false }, children_categories: [{ id: "MLA1652" }] });
    mundo["GET /categories/MLA9999"] = () => json({ message: "not found", error: "not_found" }, 404);
    const r = await guardar({ product_id: 1, categoria_id: "MLA1000" });
    rechazo(r, "datos_invalidos");
    expect(r.cuerpo!.error).toBe("Esa categoría no es final: elegí una más específica.");
    rechazo(await guardar({ product_id: 1, categoria_id: "MLA9999" }), "datos_invalidos");
    expect(guardadoDe(1)!.categoria_id).toBeNull();
  });

  it.each([
    ["Mercado Libre no contesta", () => (mundo["GET /categories/MLA1652"] = () => json({}, 503))],
    ["no hay cuenta", () => (tablas.mercadolibre_cuenta = [])],
  ])("si %s guarda la categoría como llegó", async (_que, antes) => {
    antes();
    datos(await guardar({ product_id: 1, categoria_id: "MLA1652", categoria_nombre: "La que eligió" }));
    expect(guardadoDe(1)).toMatchObject({ categoria_id: "MLA1652", categoria_nombre: "La que eligió" });
  });

  it("guarda la opción de cuotas de un producto que ya tenía el tipo", async () => {
    tablas.mercadolibre_productos = [propio(1, { tipo_de_publicacion: "premium" })];
    datos(await guardar({ product_id: 1, opcion_de_cuotas: "cuotas_3" }));
    expect(guardadoDe(1)).toMatchObject({ tipo_de_publicacion: "premium", opcion_de_cuotas: "cuotas_3" });
    expect(llamadas).toHaveLength(0);
  });

  it("crea la fila si el producto todavía no tenía", async () => {
    datos(await guardar({ product_id: 2, precio_ars: 250_000 }));
    expect(guardadoDe(2)).toMatchObject({ product_id: 2, precio_ars: 250_000 });
  });

  it("rechaza lo inválido y lo que no es de AIR", async () => {
    for (const cuerpo of [null, "x", {}, { product_id: 1 }, { product_id: "1", modelo: "a" }, { product_id: 1, precio_ars: 0 }, { product_id: 1, opcion_de_cuotas: "cuotas_3" }, { product_id: 1, lectura_en: "x" }]) {
      rechazo(await guardar(cuerpo), "datos_invalidos");
    }
    for (const id of [3, 4, 999]) rechazo(await guardar({ product_id: id, modelo: "a" }), "producto_desconocido");
    expect(escrituras).toHaveLength(0);
  });

  it("dice con qué dólar se hizo la cuenta", async () => {
    expect(datos(await guardar({ product_id: 1, modelo: "X15" }))).toMatchObject({ dolar: 1500 });
  });
});

describe("cotizar", () => {
  type Leidos = { productos: ProductoDeMercadoLibre[]; pendientes: number[]; cortada: string | null };
  const leer = (cuerpo: unknown) => pedir("cotizar", { metodo: "POST", cuerpo });

  it("lee al precio guardado: primero el envío y después el cargo, y guarda la lectura", async () => {
    const d = datos<Leidos>(await leer({ product_ids: [1] }));
    expect(lecturas().map((l) => l.ruta)).toEqual(["/users/555/shipping_options/free", "/sites/MLA/listing_prices"]);
    expect(lecturas()[0].consulta).toMatchObject({ item_price: "300000", listing_type_id: "gold_special", logistic_type: "drop_off" });
    expect(lecturas()[1].consulta).toMatchObject({ price: "300000", billable_weight: "2500" });
    expect(d).toMatchObject({ pendientes: [], cortada: null });
    expect(d.productos[0]).toMatchObject({ lectura: { precio_ars: 300_000, cargo_ars: 42_000, envio_ars: 10_000, origen: "precio_guardado", estado: "al_dia" }, ganancia: { ganancia_ars: 300_000 - 42_000 - 10_000 - 165_750 } });
    expect(guardadoDe(1)).toMatchObject({ precio_ars: 300_000, lectura_precio_ars: 300_000, actualizado_por: ADMIN });
  });

  it("sin precio guardado busca el sugerido, y no lo escribe como precio", async () => {
    tablas.mercadolibre_productos = [propio(1, { precio_ars: null })];
    const { productos } = datos<Leidos>(await leer({ product_ids: [1] }));
    const lectura = productos[0].lectura!;
    expect(lectura).toMatchObject({ origen: "precio_sugerido", converge: true });
    expect(lectura.precio_ars % 100).toBe(0);
    expect(productos[0].ganancia!.ganancia_pct).toBeGreaterThanOrEqual(20);
    expect(productos[0].ganancia!.ganancia_pct).toBeLessThan(20.1);
    expect(guardadoDe(1)!.precio_ars).toBeNull();
    expect(escrituras.every((e) => !("precio_ars" in (e.valores ?? {})))).toBe(true);
  });

  it("pedir el sugerido con un precio ya elegido no lo cambia ni pisa su lectura: la ganancia sigue a la vista", async () => {
    const antes = datos<Leidos>(await leer({ product_ids: [1] })).productos[0];
    const { productos } = datos<Leidos>(await leer({ product_ids: [1], precio: "sugerido" }));
    expect(productos[0]).toMatchObject({ precio_ars: 300_000, lectura: antes.lectura, ganancia: antes.ganancia, sugerido: { converge: true, ganancia: { estado: "cumple" } } });
    expect(productos[0].sugerido!.precio_ars).not.toBe(300_000);
    expect(guardadoDe(1)).toMatchObject({ lectura_precio_ars: 300_000, sugerencia: { lectura_precio_ars: productos[0].sugerido!.precio_ars } });
  });

  it.each([
    ["usar el precio sugerido", (sugerido: number) => sugerido],
    ["borrar el precio", () => null],
  ])("%s muestra su ganancia sin volver a leer los cargos", async (_que, precio) => {
    datos(await leer({ product_ids: [1] }));
    const sugerido = datos<Leidos>(await leer({ product_ids: [1], precio: "sugerido" })).productos[0].sugerido!;
    llamadas.length = 0;
    const { producto: p } = datos<{ producto: ProductoDeMercadoLibre }>(await pedir("producto", { metodo: "PATCH", cuerpo: { product_id: 1, precio_ars: precio(sugerido.precio_ars) } }));
    expect(p).toMatchObject({ precio_ars: precio(sugerido.precio_ars), lectura: { precio_ars: sugerido.precio_ars, origen: "precio_sugerido", estado: "al_dia" }, ganancia: sugerido.ganancia });
    expect(guardadoDe(1)!.sugerencia).toBeNull();
    expect(llamadas).toHaveLength(0);
  });

  it("otro precio a mano deja el sugerido como estaba", async () => {
    datos(await leer({ product_ids: [1], precio: "sugerido" }));
    const { producto: p } = datos<{ producto: ProductoDeMercadoLibre }>(await pedir("producto", { metodo: "PATCH", cuerpo: { product_id: 1, precio_ars: 350_000 } }));
    expect(p).toMatchObject({ precio_ars: 350_000, ganancia: null, sugerido: { ganancia: { estado: "cumple" } } });
  });

  it("un rechazo por permisos (403) corta en el primero, lo explica y no le escribe un error a ningún producto", async () => {
    const ids = Array.from({ length: 20 }, (_, i) => 101 + i);
    tablas.products = ids.map((id) => producto(id));
    tablas.product_suppliers = ids.map((id) => filaDeAir(id));
    tablas.mercadolibre_productos = ids.map((id) => propio(id));
    mundo["GET /users/555/shipping_options/free"] = () => json({ message: "At least one policy returned UNAUTHORIZED.", status: 403 }, 403);
    const r = await leer({ product_ids: ids });
    rechazo(r, "mercadolibre_rechazo");
    expect(r.cuerpo!.error).toMatch(/permisos de la aplicación/);
    // Van de a dos a la vez: el segundo ya había salido.
    expect(lecturas().length).toBeLessThanOrEqual(2);
    expect(escrituras).toHaveLength(0);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).toContain("403");
  });

  it("un 401 que sigue después de renovar tampoco es de un producto", async () => {
    funciones.mercadolibre_guardar_tokens = guardarTokens;
    mundo["GET /users/555/shipping_options/free"] = () => json({ message: "invalid token" }, 401);
    const r = await leer({ product_ids: [1, 2] });
    rechazo(r, "mercadolibre_rechazo");
    expect(r.cuerpo!.error).toMatch(/permisos de la aplicación/);
    expect(llamadas.filter((l) => l.ruta === "/oauth/token")).toHaveLength(1);
    expect(escrituras.filter((e) => e.tabla === "mercadolibre_productos")).toHaveLength(0);
  });

  it("una lectura hecha con otra cuenta no sirve, aunque la modalidad sea la misma", async () => {
    datos(await leer({ product_ids: [1] }));
    guardarCuenta({ vendedor_id: "777" });
    const deLaLista = datos<{ productos: ProductoDeMercadoLibre[] }>(await pedir("productos")).productos.find((p) => p.product_id === 1)!;
    expect(deLaLista).toMatchObject({ ganancia: null, sin_ganancia: "lectura_de_otros_datos" });
  });

  it("si en el medio vincularon otra cuenta, no usa la modalidad de esa", async () => {
    guardarCuenta({ acceso_vence_en: enMinutos(-1) });
    funciones.mercadolibre_guardar_tokens = (a) => {
      guardarTokens(a);
      return Object.assign(tablas.mercadolibre_cuenta[0], { vendedor_id: "777", modalidad_de_envio: "cross_docking" }) && true;
    };
    datos(await leer({ product_ids: [1] }));
    const envio = lecturas().find((l) => l.ruta.endsWith("/shipping_options/free"))!;
    expect(envio).toMatchObject({ ruta: "/users/555/shipping_options/free", consulta: { logistic_type: "drop_off" } });
    expect(cuentaGuardada()).toMatchObject({ vendedor_id: "777", modalidad_de_envio: "cross_docking" });
  });

  it("dice con qué dólar se hizo la cuenta", async () => {
    expect(datos(await leer({ product_ids: [1] }))).toMatchObject({ dolar: 1500 });
  });

  it("si ningún precio alcanza, lo deja escrito en ese producto", async () => {
    Object.assign(tablas.mercadolibre_ajustes[0], { ganancia_objetivo_pct: 95 });
    const { productos } = datos<Leidos>(await leer({ product_ids: [1], precio: "sugerido" }));
    expect(productos[0].lectura_error!.mensaje).toBe(ERRORES.ningun_precio_alcanza.mensaje);
  });

  it("el error de un producto no frena a los demás, y deja la lectura anterior", async () => {
    datos(await leer({ product_ids: [1] }));
    mundo["GET /users/555/shipping_options/free"] = (l) => (l.consulta.dimensions.endsWith(",2000") && l.consulta.item_price === "300000" ? json({ message: "invalid dimensions" }, 400) : mundoNormal()["GET /users/555/shipping_options/free"](l));
    tablas.mercadolibre_productos[1].precio_ars = 310_000;
    const { productos, pendientes, cortada } = datos<Leidos>(await leer({ product_ids: [1, 2] }));
    expect({ pendientes, cortada }).toEqual({ pendientes: [], cortada: null });
    expect(productos.map((p) => p.product_id)).toEqual([1, 2]);
    expect(productos[0].lectura_error!.mensaje).toMatch(/400.*invalid dimensions/);
    expect(productos[0].lectura).not.toBeNull();
    expect(productos[1]).toMatchObject({ lectura_error: null, lectura: { precio_ars: 310_000 } });
  });

  it("al que le faltan datos lo devuelve como está, sin llamar ni escribir", async () => {
    tablas.mercadolibre_productos = [];
    const { productos } = datos<Leidos>(await leer({ product_ids: [1] }));
    expect(productos[0]).toMatchObject({ se_puede_cotizar: false, faltantes: expect.arrayContaining(["sin_categoria"]) });
    expect(llamadas).toHaveLength(0);
    expect(escrituras).toHaveLength(0);
  });

  it("si uno no es de AIR no lee ninguno", async () => {
    rechazo(await leer({ product_ids: [1, 3] }), "producto_desconocido");
    expect(llamadas).toHaveLength(0);
  });

  it.each([
    ["limite", () => json({}, 429)],
    ["sin_respuesta", () => json({}, 503)],
    ["sin_respuesta", () => Promise.reject(new TypeError("fetch failed"))],
  ])("corta con %s y deja pendientes a los que faltaban, sin escribirles un error", async (cortada, respuesta) => {
    mundo["GET /sites/MLA/listing_prices"] = respuesta;
    const d = datos<Leidos>(await leer({ product_ids: [1, 2] }));
    expect(d).toEqual({ productos: [], pendientes: [1, 2], cortada, dolar: 1500 });
    expect(escrituras).toHaveLength(0);
  });

  it("corta por tiempo sin pasarse del tope de Vercel, y devuelve lo leído", async () => {
    const ids = Array.from({ length: 12 }, (_, i) => 101 + i);
    tablas.products = ids.map((id) => producto(id));
    tablas.product_suppliers = ids.map((id) => filaDeAir(id));
    tablas.mercadolibre_productos = ids.map((id) => propio(id));
    const normal = mundoNormal();
    for (const ruta of ["GET /users/555/shipping_options/free", "GET /sites/MLA/listing_prices"]) {
      mundo[ruta] = async (l) => {
        await new Promise((seguir) => setTimeout(seguir, 6_000));
        return normal[ruta](l);
      };
    }
    const empezo = Date.now();
    const d = datos<Leidos>(await leer({ product_ids: ids }));
    expect(Date.now() - empezo).toBeLessThan(56_000);
    expect(d.cortada).toBe("tiempo");
    expect(d.productos.length).toBeGreaterThan(0);
    expect([...d.productos.map((p) => p.product_id), ...d.pendientes].sort((a, b) => a - b)).toEqual(ids);
  });

  it("si se acabó el tiempo sin leer ninguno no dice tiempo: la pantalla volvería a pedir sin fin", async () => {
    guardarCuenta({ modalidad_de_envio: null });
    const normal = mundo["GET /users/555/shipping_preferences"];
    mundo["GET /users/555/shipping_preferences"] = async (l) => {
      await new Promise((seguir) => setTimeout(seguir, 41_000));
      return normal(l);
    };
    expect(datos(await leer({ product_ids: [1] }))).toEqual({ productos: [], pendientes: [1], cortada: "sin_respuesta", dolar: 1500 });
  });

  it("si la conexión se cae en el medio responde 409 y lo ya guardado queda", async () => {
    tablas.mercadolibre_productos[1].precio_ars = 310_000;
    mundo["POST /oauth/token"] = () => json({ error: "invalid_grant" }, 400);
    mundo["GET /users/555/shipping_options/free"] = async (l) => {
      if (l.consulta.item_price === "300000") return mundoNormal()["GET /users/555/shipping_options/free"](l);
      await new Promise((seguir) => setTimeout(seguir, 500));
      return json({}, 401);
    };
    rechazo(await leer({ product_ids: [1, 2] }), "cuenta_caida");
    expect(guardadoDe(1)!.lectura_precio_ars).toBe(300_000);
    expect(guardadoDe(2)!.lectura_error).toBeNull();
    expect(cuentaGuardada()!.estado).toBe("caida");
  });

  it("si falta la modalidad la lee en el momento y la guarda", async () => {
    guardarCuenta({ modalidad_de_envio: null });
    mundo["GET /users/555/shipping_preferences"] = () => json({}, 403);
    rechazo(await leer({ product_ids: [1] }), "sin_modalidad");
    // Una cuenta sin Mercado Envíos no es lo mismo que una modalidad sin leer, y lo dice.
    mundo["GET /users/555/shipping_preferences"] = () => json({ logistics: [] });
    const sinEnvios = await leer({ product_ids: [1] });
    rechazo(sinEnvios, "sin_modalidad");
    expect(sinEnvios.cuerpo!.error).toMatch(/no informa una modalidad/);
    mundo = mundoNormal();
    datos(await leer({ product_ids: [1] }));
    expect(cuentaGuardada()!.modalidad_de_envio).toBe("drop_off");
  });

  it("rechaza listas inválidas", async () => {
    for (const cuerpo of [{}, { product_ids: [] }, { product_ids: Array.from({ length: 21 }, (_, i) => i + 1) }, { product_ids: [1], precio: "otro" }]) rechazo(await leer(cuerpo), "datos_invalidos");
  });
});

describe.each([
  ["cotizar", { metodo: "POST", cuerpo: { product_ids: [1] } }],
  ["calcular", { metodo: "POST", cuerpo: { product_id: 1, precio_ars: 250_000 } }],
  ["categoria", { consulta: { product_id: "1" } }],
])("%s sin una conexión que sirva", (recurso, pedido) => {
  it("dice cuál es el problema", async () => {
    guardarCuenta({ estado: "caida" });
    rechazo(await pedir(recurso, pedido), "cuenta_caida");
    guardarCuenta({ estado: "aplicacion_bloqueada", acceso_vence_en: enMinutos(-1) });
    mundo["POST /oauth/token"] = () => json({ error: "invalid_client" }, 400);
    rechazo(await pedir(recurso, pedido), "aplicacion_bloqueada");
    tablas.mercadolibre_cuenta = [];
    rechazo(await pedir(recurso, pedido), "sin_cuenta");
    vi.stubEnv("MERCADOLIBRE_APP_ID", "");
    rechazo(await pedir(recurso, pedido), "falta_configurar");
    expect(lecturas()).toHaveLength(0);
  });
});

describe("calcular", () => {
  const probar = (cuerpo: unknown) => pedir("calcular", { metodo: "POST", cuerpo });

  it("hace la cuenta con cargos leídos en el momento y no guarda nada", async () => {
    const d = datos<{ ganancia: Fila; lectura: Fila; dolar: number }>(await probar({ product_id: 1, precio_ars: 250_000, tipo_de_publicacion: "premium" }));
    expect(lecturas().map((l) => l.consulta.listing_type_id)).toEqual(["gold_pro", "gold_pro"]);
    expect(d.ganancia).toMatchObject({ precio_ars: 250_000, cargo_ars: 35_000, envio_ars: 10_000, costo_ars: 165_750, ganancia_ars: 39_250 });
    expect(d.lectura).toMatchObject({ origen: "prueba", estado: "al_dia", converge: null, peso_facturable_g: 2_500 });
    expect(d.dolar).toBe(1500);
    expect(escrituras).toHaveLength(0);
  });

  it("dice qué le falta al producto", async () => {
    tablas.mercadolibre_productos = [];
    tablas.product_suppliers = [filaDeAir(1, { stock_por_deposito: null, impuesto_interno: null })];
    const r = await probar({ product_id: 1, precio_ars: 250_000 });
    rechazo(r, "no_se_puede_cotizar");
    expect(r.cuerpo!.details).toEqual({ codigo: "no_se_puede_cotizar", faltantes: ["sin_categoria"], motivo: "falta_leer_air" });
  });

  it.each([
    ["mercadolibre_rechazo", () => json({ message: "detalle de Mercado Libre" }, 400)],
    ["mercadolibre_no_responde", () => json({}, 500)],
    ["respuesta_inesperada", () => json({ otra: "cosa" })],
  ] as const)("responde %s sin repetir lo que dijo Mercado Libre", async (codigo, respuesta) => {
    mundo["GET /users/555/shipping_options/free"] = respuesta;
    const r = await probar({ product_id: 1, precio_ars: 250_000 });
    rechazo(r, codigo);
    expect(JSON.stringify(r)).not.toContain("detalle de Mercado Libre");
  });
});

describe("categoria", () => {
  it("sugiere con el nombre entero del producto", async () => {
    tablas.products[0].name_custom = "Notebook 15 pulgadas";
    expect(datos(await pedir("categoria", { consulta: { product_id: "1" } }))).toEqual({ sugerencias: [expect.objectContaining({ categoria_id: "MLA1652" })] });
    expect(llamadas[0].consulta).toEqual({ q: "Notebook 15 pulgadas", limit: "3" });
    expect(escrituras).toHaveLength(0);
    rechazo(await pedir("categoria", { consulta: { product_id: "3" } }), "producto_desconocido");
    rechazo(await pedir("categoria", { consulta: { product_id: "x" } }), "datos_invalidos");
  });
});

describe("mantener", () => {
  const CLAVE = "a".repeat(64);
  const desdeLaBase = (clave = CLAVE) => pedir("mantener", { metodo: "POST", sesion: null, cabeceras: { "x-teqo-llamada": clave } });
  const guardada = () => tablas.tienda_tareas[0]?.valor;

  it("con la clave de la base relee la cuenta y anota la corrida", async () => {
    llamadasDeLaBase.add(CLAVE);
    const corrida = datos(await desdeLaBase());
    expect(corrida).toEqual({ corrio_en: new Date().toISOString(), ok: true, error: null, disparada_por: "base" });
    expect(guardada()).toEqual(corrida);
    expect(cuentaGuardada()).toMatchObject({ apodo: "TEQO.TIENDA", modalidad_de_envio: "drop_off", reputacion: { nivel: "5_green" } });
    // La clave sirve una sola vez.
    rechazo(await desdeLaBase(), "llamada_invalida");
  });

  it("una clave mala no pasa, ni con sesión de administrador", async () => {
    for (const clave of ["", "corta", "b".repeat(64)]) rechazo(await pedir("mantener", { cabeceras: { "x-teqo-llamada": clave } }), "llamada_invalida");
    expect(llamadas).toHaveLength(0);
  });

  it("renueva el permiso si hace falta", async () => {
    guardarCuenta({ acceso_vence_en: enMinutos(-300) });
    funciones.mercadolibre_guardar_tokens = guardarTokens;
    expect(datos(await pedir("mantener", { metodo: "POST" }))).toMatchObject({ ok: true, disparada_por: "panel" });
    expect(descifrar(cuentaGuardada()!.renovacion_cifrada, claveDeCifrado())).toBe(RENOVACION_NUEVA);
  });

  it("si en el medio vincularon otra cuenta, no le escribe lo de la anterior", async () => {
    mundo["GET /users/me"] = () => {
      guardarCuenta({ vendedor_id: "777", apodo: "OTRA" });
      return json(YO);
    };
    await pedir("mantener");
    expect(cuentaGuardada()).toMatchObject({ vendedor_id: "777", apodo: "OTRA", reputacion: null });
  });

  it("lo que viene incompleto no pisa lo guardado", async () => {
    const reputacion = { nivel: "4_light_green", estado_de_vendedor: null, ventas_completadas: 3, metricas: [] };
    guardarCuenta({ reputacion });
    mundo["GET /users/me"] = () => json({ id: 555, nickname: "TEQO" }, 206);
    mundo["GET /users/555/shipping_preferences"] = () => json({ site_id: "MLA" }, 206);
    expect(datos(await pedir("mantener"))).toMatchObject({ ok: false, error: "respuesta_inesperada" });
    expect(cuentaGuardada()).toMatchObject({ reputacion, modalidad_de_envio: "drop_off" });
  });

  it("si la cuenta ya no tiene ninguna modalidad activa, borra la que tenía", async () => {
    mundo["GET /users/555/shipping_preferences"] = () => json({ logistics: [{ mode: "me2", types: [{ type: "drop_off", default: true, status: "inactive" }] }] });
    expect(datos(await pedir("mantener"))).toMatchObject({ ok: true });
    expect(cuentaGuardada()).toMatchObject({ modalidad_de_envio: null, modalidad_leida_en: new Date().toISOString() });
  });

  it.each([
    ["mercadolibre_no_responde", () => (mundo["GET /users/me"] = () => json({}, 500))],
    ["mercadolibre_rechazo", () => (mundo["GET /users/me"] = () => json({ message: "detalle de Mercado Libre" }, 403))],
    ["cuenta_caida", () => guardarCuenta({ estado: "caida" })],
    ["sin_cuenta", () => (tablas.mercadolibre_cuenta = [])],
  ])("si falla responde 200 y deja solo el código %s", async (codigo, antes) => {
    antes();
    expect(datos(await pedir("mantener"))).toMatchObject({ ok: false, error: codigo });
    expect(guardada()).toMatchObject({ ok: false, error: codigo });
    expect(JSON.stringify(tablas.tienda_tareas)).not.toMatch(/TEQO|detalle/);
  });
});

describe("cómo se llega al módulo", () => {
  const raiz = process.cwd();
  it("la vuelta de Mercado Libre se reescribe antes del comodín", () => {
    const { rewrites } = JSON.parse(readFileSync(`${raiz}/vercel.json`, "utf8")) as { rewrites: Array<{ source: string; destination: string }> };
    const donde = rewrites.findIndex((r) => r.source === "/api/mercadolibre/retorno");
    expect(rewrites[donde].destination).toBe("/api/tienda?modulo=mercadolibre&recurso=retorno");
    expect(donde).toBeLessThan(rewrites.findIndex((r) => r.source === "/api/(.*)"));
  });

  it("no suma ninguna función de Vercel (el plan admite doce)", () => {
    expect(readdirSync(`${raiz}/api`).filter((a) => a.endsWith(".ts"))).toHaveLength(11);
    expect(readFileSync(`${raiz}/api/tienda.ts`, "utf8")).toMatch(/MODULOS[^;]*\bmercadolibre\b/);
  });
});
