import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { FilaDeMayorista } from "../../api/_tienda/envios";

// ── Base, New Bytes y Zipnova de mentira: lo justo para cotizar el envío de un carrito. Todos los datos son inventados. ──
const NB = "prov-nb";
const OTRO = "prov-otro";
const DEPOSITO = "prov-deposito";

interface Parte {
  product_id: number;
  nombre: string;
  cantidad: number;
  directo: boolean;
  tarifa: number | null;
  demora_dias_min: number | null;
  demora_dias_max: number | null;
  peso_kg: number;
  alto_cm: number;
  ancho_cm: number;
  largo_cm: number;
}

const estado = {
  partes: [] as Parte[],
  configuracion: [] as Array<{ clave: string; valor: unknown }>,
  proveedores: [] as Array<{ id: string; name: string; despacho_directo: boolean }>,
  filas: [] as FilaDeMayorista[],
  etiquetas: [] as Array<{ id: number; tags: string[] }>,
  porPeso: null as Record<string, unknown> | null,
  /** Lo que contesta la tabla por peso del carrito entero (tienda_cotizar_envio_carrito), sin Zipnova. */
  carrito: null as Record<string, unknown> | null,
  rpc: [] as string[],
  guardadas: [] as Array<Record<string, unknown>>,
};

function consulta(tabla: string) {
  const filtros: Record<string, unknown> = {};
  const filas = (): unknown[] => {
    if (tabla === "tienda_configuracion") {
      const claves = (filtros.clave as string[] | string | undefined) ?? [];
      return estado.configuracion.filter((f) => (Array.isArray(claves) ? claves.includes(f.clave) : f.clave === claves));
    }
    if (tabla === "suppliers") return estado.proveedores;
    if (tabla === "product_suppliers") return estado.filas.filter((f) => ((filtros.product_id as number[] | undefined) ?? []).includes(f.product_id));
    if (tabla === "products") return estado.etiquetas.filter((f) => ((filtros.id as number[] | undefined) ?? []).includes(f.id));
    return [];
  };
  const cadena: Record<string, unknown> = {};
  for (const metodo of ["select", "gte", "lt", "delete"]) cadena[metodo] = () => cadena;
  cadena.eq = (columna: string, valor: unknown) => {
    filtros[columna] = valor;
    return cadena;
  };
  cadena.in = cadena.eq;
  cadena.upsert = (fila: Record<string, unknown>) => {
    if (tabla === "envio_cotizaciones") estado.guardadas.push(fila);
    return cadena;
  };
  cadena.maybeSingle = async () => ({ data: filas()[0] ?? null, error: null });
  cadena.then = (alResolver: (v: unknown) => unknown) => Promise.resolve({ data: filas(), error: null }).then(alResolver);
  return cadena;
}

const base = {
  from: consulta,
  rpc: async (nombre: string) => {
    estado.rpc.push(nombre);
    if (nombre === "tienda_envio_partes") return { data: estado.partes, error: null };
    if (nombre === "tienda_cotizar_envio") return { data: estado.porPeso ? [estado.porPeso] : [], error: null };
    if (nombre === "tienda_cotizar_envio_carrito") return { data: estado.carrito ? [estado.carrito] : [], error: null };
    return { data: [], error: null };
  },
};

const simulado = vi.hoisted(() => ({ newBytes: vi.fn(), zipnova: vi.fn(), credencialesDeZipnova: true }));

vi.mock("../../api/_shared/newBytesCompras.js", async (original) => ({
  ...(await original<typeof import("../../api/_shared/newBytesCompras")>()),
  cotizarDropshipping: simulado.newBytes,
}));
vi.mock("../../api/_shared/zipnova.js", async (original) => ({
  ...(await original<typeof import("../../api/_shared/zipnova")>()),
  hayCredencialesDeZipnova: () => simulado.credencialesDeZipnova,
  cotizarConZipnova: simulado.zipnova,
}));
vi.mock("../../api/_shared/supabaseServer.js", () => ({ getSupabaseAdmin: () => base, getSupabaseClient: () => base }));
vi.mock("@vercel/functions", () => ({ waitUntil: (tarea: Promise<unknown>) => void tarea.catch(() => {}) }));

const envios = await import("../../api/_tienda/envios");
const { NB_API_PRODUCCION } = await import("../../api/_shared/newBytesServidor");
const { opcionesDeEnvio, filaQueDespacha, paraElPublico } = envios;
const atender = envios.default;

type Base = Parameters<typeof opcionesDeEnvio>[0];
const SALTA = { codigo_postal: "4400", localidad: "Salta", provincia: "Salta" };
const cotizar = (items: Array<[number, number]>, subtotal = 100_000) =>
  opcionesDeEnvio(base as unknown as Base, items.map(([product_id, cantidad]) => ({ product_id, cantidad })), subtotal, SALTA);

const parte = (product_id: number, directo: boolean, extra: Partial<Parte> = {}): Parte => ({
  product_id,
  nombre: `Producto ${product_id}`,
  cantidad: 1,
  directo,
  tarifa: directo ? 9_000 : null,
  demora_dias_min: directo ? 3 : null,
  demora_dias_max: directo ? 6 : null,
  peso_kg: 2,
  alto_cm: 20,
  ancho_cm: 30,
  largo_cm: 40,
  ...extra,
});

const fila = (product_id: number, supplier_id: string, extra: Partial<FilaDeMayorista> = {}): FilaDeMayorista => ({
  id: `fila-${product_id}-${supplier_id}`,
  product_id,
  supplier_id,
  external_id: `${7000 + product_id}`,
  active: true,
  stock_available: 5,
  stock_reserved: 0,
  cost_price: 100,
  ...extra,
});

const envioNb = (id: number, nombre: string, costo: number | null, extra: Record<string, unknown> = {}) => ({ id, nombre, costo, dias: 4, estimado: null, dropshipping: true, ...extra });
const respuestaDeNb = (opciones: unknown[], estimada = false) => ({ opciones, paquete: null, estimada });

const deZipnova = (id: number, nombre: string, precio: number, codigo = "standard_delivery") => ({
  selectable: true,
  logistic_type: "crossdock",
  carrier: { id, name: nombre, logo: null },
  service_type: { id: 1, code: codigo, name: "Entrega", is_urgent: false },
  delivery_time: { min: 2, max: 5 },
  amounts: { price: precio / 1.21, price_incl_tax: precio },
  pickup_points: codigo.includes("pickup") ? [{ point_id: 1, description: "Sucursal", location: { street: "Calle", street_number: "1", city: "Salta" }, open_hours: null }] : null,
});

const zipnovaActivo = { clave: "zipnova", valor: { activo: true, account_id: 1, origen_id: 2, margen_porcentaje: 10, margen_fijo: 0, sucursal: true } };

beforeEach(() => {
  estado.partes = [parte(1, true)];
  estado.configuracion = [{ clave: "redondeo_pesos", valor: 10 }];
  // Dos mayoristas que despachan directo y uno que no (lo suyo lo despacha Teqo).
  estado.proveedores = [
    { id: NB, name: "New Bytes", despacho_directo: true },
    { id: OTRO, name: "Otro Mayorista", despacho_directo: true },
    { id: DEPOSITO, name: "Mayorista con depósito", despacho_directo: false },
  ];
  estado.filas = [fila(1, NB)];
  estado.etiquetas = [];
  estado.porPeso = null;
  estado.carrito = null;
  estado.rpc = [];
  estado.guardadas = [];
  simulado.credencialesDeZipnova = true;
  simulado.newBytes.mockReset();
  simulado.zipnova.mockReset();
  simulado.newBytes.mockResolvedValue(respuestaDeNb([envioNb(4065, "Andreani", 31_234.5), envioNb(4069, "A domicilio por Entregar", 27_101)]));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Envío de lo que despacha New Bytes: se cobra lo que cotiza New Bytes para el destino", () => {
  it("cobra el envío más barato entre Entregar y Andreani, redondeado para arriba, y guarda lo cotizado como costo", async () => {
    const opciones = await cotizar([[1, 1]]);
    expect(opciones).toEqual([
      {
        id: "domicilio",
        forma: "domicilio",
        precio: 27_110,
        gratis: false,
        demora_dias_min: 4,
        demora_dias_max: 6,
        entrega_estimada: null,
        transporte: null,
        zipnova: null,
        costo: 27_101,
        new_bytes: { transporte_id: 4069, transporte: "A domicilio por Entregar", costo: 27_101, estimada: false },
      },
    ]);
    // Una sola consulta, a la API real de New Bytes, con el código del producto en New Bytes y el código postal.
    expect(simulado.newBytes).toHaveBeenCalledTimes(1);
    expect(simulado.newBytes).toHaveBeenCalledWith(NB_API_PRODUCCION, [{ productId: 7001, cantidad: 1 }], "4400", 10_000);
  });

  it("no cobra la tarifa plana aunque esté cargada: es solo el respaldo", async () => {
    estado.partes = [parte(1, true, { tarifa: 9_000 })];
    const [opcion] = await cotizar([[1, 1]]);
    expect(opcion.precio).toBe(27_110);
    expect(opcion.costo).toBe(27_101);
  });

  it("junta en una consulta todos los productos de New Bytes, sumando las cantidades de un mismo código", async () => {
    estado.partes = [parte(1, true, { cantidad: 2 }), parte(2, true), parte(3, true)];
    estado.filas = [fila(1, NB), fila(2, NB), fila(3, NB, { external_id: "7001" })];
    await cotizar([
      [1, 2],
      [2, 1],
      [3, 1],
    ]);
    expect(simulado.newBytes).toHaveBeenCalledTimes(1);
    expect(simulado.newBytes.mock.calls[0][1]).toEqual([
      { productId: 7001, cantidad: 3 },
      { productId: 7002, cantidad: 1 },
    ]);
  });

  it("prefiere Entregar y Andreani aunque otro transporte sea más barato, y deja fuera los que no admiten dropshipping", async () => {
    simulado.newBytes.mockResolvedValue(
      respuestaDeNb([envioNb(4041, "OCA", 5_000), envioNb(4069, "A domicilio por Entregar", 6_000, { dropshipping: false }), envioNb(4065, "Andreani", 18_000)]),
    );
    const [opcion] = await cotizar([[1, 1]]);
    expect(opcion.precio).toBe(18_000);
    expect(opcion.new_bytes?.transporte).toBe("Andreani");
  });

  it("guarda si New Bytes avisó que la cotización es estimada", async () => {
    simulado.newBytes.mockResolvedValue(respuestaDeNb([envioNb(4065, "A domicilio por Andreani", 12_345)], true));
    const [opcion] = await cotizar([[1, 1]]);
    expect(opcion.precio).toBe(12_350);
    expect(opcion.new_bytes).toEqual({ transporte_id: 4065, transporte: "A domicilio por Andreani", costo: 12_345, estimada: true });
  });

  it("le suma al comprador el recargo configurado, sin tocar el costo", async () => {
    estado.configuracion.push({ clave: "envio_new_bytes", valor: { recargo_porcentaje: 21 } });
    const [opcion] = await cotizar([[1, 1]]);
    expect(opcion.precio).toBe(32_800); // 27.101 × 1,21 = 32.792,21 → al múltiplo de 10 de arriba
    expect(opcion.costo).toBe(27_101);
  });

  it("con envío sin cargo no se cobra, y el costo real queda registrado", async () => {
    estado.configuracion.push({ clave: "envio_gratis_desde", valor: 50_000 });
    const [opcion] = await cotizar([[1, 1]], 80_000);
    expect(opcion).toMatchObject({ precio: 0, gratis: true, costo: 27_101 });
  });

  it("el plazo no promete menos de lo que estima New Bytes, y sin plazo cargado no promete ninguno", async () => {
    simulado.newBytes.mockResolvedValue(respuestaDeNb([envioNb(4065, "Andreani", 20_000, { dias: 9 })]));
    expect(await cotizar([[1, 1]])).toMatchObject([{ demora_dias_min: 9, demora_dias_max: 9 }]);
    estado.partes = [parte(1, true, { demora_dias_min: null, demora_dias_max: null })];
    expect(await cotizar([[1, 1]])).toMatchObject([{ demora_dias_min: null, demora_dias_max: null }]);
  });

  it("lo que ve el comprador no trae el costo ni lo que cotizó New Bytes", async () => {
    const [opcion] = await cotizar([[1, 1]]);
    const publico = paraElPublico(opcion);
    expect(publico).not.toHaveProperty("costo");
    expect(publico).not.toHaveProperty("new_bytes");
    expect(publico).not.toHaveProperty("zipnova");
    expect(JSON.stringify(publico)).not.toContain("27101");
    expect(publico.precio).toBe(27_110);
  });
});

describe("Envío de New Bytes: cuando New Bytes no cotiza", () => {
  it("si no responde y hay tarifa de respaldo, cobra la tarifa", async () => {
    simulado.newBytes.mockRejectedValue(new Error("New Bytes respondió 500 al cotizar el envío."));
    const opciones = await cotizar([[1, 1]]);
    expect(opciones).toEqual([
      { id: "domicilio", forma: "domicilio", precio: 9_000, gratis: false, demora_dias_min: 3, demora_dias_max: 6, entrega_estimada: null, transporte: null, zipnova: null, costo: 9_000 },
    ]);
  });

  it("si no responde y no hay tarifa de respaldo, no hay envío: no se vende a ciegas", async () => {
    simulado.newBytes.mockRejectedValue(new Error("sin respuesta"));
    estado.partes = [parte(1, true, { tarifa: null })];
    expect(await cotizar([[1, 1]])).toEqual([]);
  });

  it("si tarda más que el tope, deja de esperar y usa el respaldo", async () => {
    vi.useFakeTimers();
    simulado.newBytes.mockReturnValue(new Promise(() => {}));
    const pendiente = cotizar([[1, 1]]);
    await vi.advanceTimersByTimeAsync(14_000);
    expect(await pendiente).toMatchObject([{ precio: 9_000, costo: 9_000 }]);
  });

  it("si New Bytes responde y no ofrece Entregar ni Andreani con dropshipping a ese código postal, no hay envío aunque haya tarifa", async () => {
    simulado.newBytes.mockResolvedValue(respuestaDeNb([envioNb(4065, "Andreani", 20_000, { dropshipping: false })]));
    expect(await cotizar([[1, 1]])).toEqual([]);
    // Otros medios que cotiza New Bytes (OCA, moto) no se cobran: no son los que usa Teqo.
    simulado.newBytes.mockResolvedValue(respuestaDeNb([envioNb(4041, "A domicilio por OCA", 5_000), envioNb(3030, "Moto (Capital Federal)", 3_500)]));
    expect(await cotizar([[1, 1]])).toEqual([]);
    simulado.newBytes.mockResolvedValue(respuestaDeNb([]));
    expect(await cotizar([[1, 1]])).toEqual([]);
  });

  it("un producto sin su código de New Bytes no se consulta: respaldo, o nada si no hay", async () => {
    estado.filas = [fila(1, NB, { external_id: null })];
    expect(await cotizar([[1, 1]])).toMatchObject([{ precio: 9_000 }]);
    expect(simulado.newBytes).not.toHaveBeenCalled();
    estado.partes = [parte(1, true, { tarifa: null })];
    expect(await cotizar([[1, 1]])).toEqual([]);
  });
});

describe("Envío de otros mayoristas directos y carritos mezclados", () => {
  it("otro mayorista directo sigue pagando su tarifa plana, sin consultar a New Bytes", async () => {
    estado.filas = [fila(1, OTRO)];
    const opciones = await cotizar([[1, 1]]);
    expect(opciones).toMatchObject([{ precio: 9_000, costo: 9_000 }]);
    expect(opciones[0]).not.toHaveProperty("new_bytes");
    expect(simulado.newBytes).not.toHaveBeenCalled();
  });

  it("otro mayorista directo sin tarifa cargada no se puede enviar", async () => {
    estado.filas = [fila(1, OTRO)];
    estado.partes = [parte(1, true, { tarifa: null })];
    expect(await cotizar([[1, 1]])).toEqual([]);
  });

  it("New Bytes y otro mayorista en el mismo carrito: se cobra el envío más alto y se suman los dos costos", async () => {
    estado.partes = [parte(1, true), parte(2, true, { tarifa: 40_000 })];
    estado.filas = [fila(1, NB), fila(2, OTRO)];
    const [opcion] = await cotizar([
      [1, 1],
      [2, 1],
    ]);
    expect(opcion).toMatchObject({ precio: 40_000, costo: 67_101 });
  });

  it("con productos que despacha Teqo, cada transporte cobra el más alto entre su precio y el de New Bytes, y solo a domicilio", async () => {
    estado.configuracion.push(zipnovaActivo);
    estado.partes = [parte(1, true), parte(2, false)];
    estado.filas = [fila(1, NB)];
    simulado.zipnova.mockResolvedValue([deZipnova(10, "Correo Uno", 10_000), deZipnova(11, "Correo Dos", 30_000), deZipnova(10, "Correo Uno", 8_000, "pickup_point")]);
    const opciones = await cotizar([
      [1, 1],
      [2, 1],
    ]);
    expect(opciones.map((o) => [o.id, o.precio, o.costo])).toEqual([
      ["domicilio-10", 27_110, 37_101], // Zipnova con margen (11.000) queda debajo de New Bytes: se cobra New Bytes
      ["domicilio-11", 33_000, 57_101], // Zipnova con margen supera a New Bytes: se cobra Zipnova
    ]);
    expect(opciones.every((o) => o.new_bytes?.transporte_id === 4069)).toBe(true);
    // Las dos consultas salen a la vez: ninguna espera a la otra.
    expect(simulado.zipnova).toHaveBeenCalledTimes(1);
    expect(simulado.newBytes).toHaveBeenCalledTimes(1);
  });

  it("sin Zipnova, lo de Teqo sale de la tabla por peso y se cobra el más alto de los dos", async () => {
    estado.partes = [parte(1, true), parte(2, false, { peso_kg: 3 })];
    estado.filas = [fila(1, NB)];
    estado.porPeso = { precio: 12_000, demora_dias_min: 2, demora_dias_max: 8, gratis: false, disponible: true };
    const opciones = await cotizar([
      [1, 1],
      [2, 1],
    ]);
    expect(opciones).toMatchObject([{ id: "domicilio", precio: 27_110, costo: 39_101, demora_dias_min: 4, demora_dias_max: 8 }]);
    expect(estado.rpc).toContain("tienda_cotizar_envio");
    expect(estado.rpc).not.toContain("tienda_cotizar_envio_carrito");
  });

  it("si New Bytes es el único mayorista directo, todo lo que la base marca como directo es suyo", async () => {
    estado.proveedores = [
      { id: NB, name: "New Bytes", despacho_directo: true },
      { id: DEPOSITO, name: "Mayorista con depósito", despacho_directo: false },
    ];
    // Por costo ganaría la fila del otro mayorista, pero la base ya dijo que el producto sale directo: es de New Bytes.
    estado.filas = [fila(1, DEPOSITO, { cost_price: 1 }), fila(1, NB, { cost_price: 100 })];
    const [opcion] = await cotizar([[1, 1]]);
    expect(opcion.precio).toBe(27_110);
    expect(simulado.newBytes.mock.calls[0][1]).toEqual([{ productId: 7001, cantidad: 1 }]);
  });

  it("con más de un mayorista directo decide la regla de la base: acá lo despacha el otro y paga su tarifa", async () => {
    estado.filas = [fila(1, OTRO, { cost_price: 1 }), fila(1, NB, { cost_price: 100 })];
    const [opcion] = await cotizar([[1, 1]]);
    expect(opcion).toMatchObject({ precio: 9_000, costo: 9_000 });
    expect(simulado.newBytes).not.toHaveBeenCalled();
  });

  it("sin New Bytes entre los mayoristas directos no se consulta nada", async () => {
    estado.proveedores = [{ id: OTRO, name: "Otro Mayorista", despacho_directo: true }];
    estado.filas = [fila(1, OTRO)];
    expect(await cotizar([[1, 1]])).toMatchObject([{ precio: 9_000 }]);
    expect(simulado.newBytes).not.toHaveBeenCalled();
  });

  it("un carrito sin nada de New Bytes no lo consulta y cotiza con Zipnova como siempre, a domicilio y a sucursal", async () => {
    estado.configuracion.push(zipnovaActivo);
    estado.partes = [parte(2, false)];
    estado.filas = [];
    simulado.zipnova.mockResolvedValue([deZipnova(10, "Correo Uno", 10_000), deZipnova(10, "Correo Uno", 8_000, "pickup_point")]);
    const opciones = await cotizar([[2, 1]]);
    expect(opciones.map((o) => [o.id, o.precio, o.costo])).toEqual([
      ["domicilio-10", 11_000, 10_000],
      ["sucursal-10", 8_800, 8_000],
    ]);
    expect(opciones.every((o) => !("new_bytes" in o))).toBe(true);
    expect(simulado.newBytes).not.toHaveBeenCalled();
    // Sin productos de mayoristas directos ni siquiera se leen los mayoristas.
    expect(estado.rpc).toEqual(["tienda_envio_partes"]);
  });

  it("sin Zipnova, un carrito sin nada de New Bytes sigue saliendo de la tabla por peso del carrito", async () => {
    estado.partes = [parte(2, false)];
    estado.filas = [];
    estado.carrito = { precio: 7_500, demora_dias_min: 2, demora_dias_max: 6, gratis: false, disponible: true };
    expect(await cotizar([[2, 1]])).toEqual([
      { id: "domicilio", forma: "domicilio", precio: 7_500, gratis: false, demora_dias_min: 2, demora_dias_max: 6, entrega_estimada: null, transporte: null, zipnova: null, costo: 7_500 },
    ]);
    expect(estado.rpc).toEqual(["tienda_envio_partes", "tienda_cotizar_envio_carrito"]);
    expect(simulado.newBytes).not.toHaveBeenCalled();
  });

  it("sin Zipnova, la tarifa de respaldo de New Bytes se resuelve en la base como antes", async () => {
    simulado.newBytes.mockRejectedValue(new Error("sin respuesta"));
    estado.partes = [parte(1, true), parte(2, false)];
    estado.filas = [fila(1, NB)];
    estado.carrito = { precio: 9_000, demora_dias_min: 3, demora_dias_max: 6, gratis: false, disponible: true };
    expect(await cotizar([[1, 1], [2, 1]])).toMatchObject([{ id: "domicilio", precio: 9_000, costo: 9_000 }]);
    expect(estado.rpc).toContain("tienda_cotizar_envio_carrito");
  });
});

describe("Quién despacha un producto (la misma regla que tienda_proveedor_de)", () => {
  it("la fila activa con stock más barata", () => {
    const elegida = filaQueDespacha([fila(1, OTRO, { cost_price: 90 }), fila(1, NB, { cost_price: 80 }), fila(1, "prov-3", { cost_price: 70, stock_available: 0 })]);
    expect(elegida?.supplier_id).toBe(NB);
  });

  it("si ninguna tiene stock, la activa más barata; una inactiva queda última", () => {
    const elegida = filaQueDespacha([
      fila(1, OTRO, { cost_price: 90, stock_available: 2, stock_reserved: 2 }),
      fila(1, NB, { cost_price: 95, stock_available: 0 }),
      fila(1, "prov-3", { cost_price: 10, active: false }),
    ]);
    expect(elegida?.supplier_id).toBe(OTRO);
  });

  it("ante un empate decide el identificador de la fila, y sin filas no hay proveedor", () => {
    expect(filaQueDespacha([fila(1, OTRO, { id: "b" }), fila(1, NB, { id: "a" })])?.supplier_id).toBe(NB);
    expect(filaQueDespacha([])).toBeNull();
  });
});

describe("POST /api/envios?recurso=cotizar: lo que recibe el comprador", () => {
  function pedir(cuerpo: Record<string, unknown>, ip: string) {
    const respuesta = { codigo: 0, json: null as { ok: boolean; data?: { opciones: Array<Record<string, unknown>>; error?: string }; error?: string } | null };
    const res = {
      status(codigo: number) {
        respuesta.codigo = codigo;
        return res;
      },
      json(valor: typeof respuesta.json) {
        respuesta.json = valor;
        return res;
      },
      setHeader() {
        return res;
      },
    };
    const req = { method: "POST", query: { recurso: "cotizar" }, headers: { "x-forwarded-for": ip }, body: cuerpo };
    return atender(req as unknown as VercelRequest, res as unknown as VercelResponse).then(() => respuesta);
  }
  const cuerpo = { items: [{ product_id: 1, cantidad: 1 }], subtotal: 100_000, destino: SALTA, version: 2 };

  it("devuelve el envío cotizado por New Bytes sin el costo ni el transporte de New Bytes, y guarda la cotización completa", async () => {
    const r = await pedir(cuerpo, "10.0.0.1");
    expect(r.codigo).toBe(200);
    expect(r.json?.data?.opciones).toEqual([
      { id: "domicilio", forma: "domicilio", precio: 27_110, gratis: false, demora_dias_min: 4, demora_dias_max: 6, entrega_estimada: null, transporte: null },
    ]);
    expect(JSON.stringify(r.json)).not.toContain("27101");
    expect(JSON.stringify(r.json)).not.toContain("Entregar");
    await vi.waitFor(() => expect(estado.guardadas).toHaveLength(1));
    // Lo guardado es lo que después usa la compra: ahí sí va el costo y lo que cotizó New Bytes.
    expect(estado.guardadas[0].opciones).toMatchObject([{ costo: 27_101, new_bytes: { transporte_id: 4069 } }]);
  });

  it("si New Bytes no llega a ese código postal, lo dice", async () => {
    simulado.newBytes.mockResolvedValue(respuestaDeNb([]));
    const r = await pedir(cuerpo, "10.0.0.2");
    expect(r.json?.data).toEqual({ opciones: [], error: "Por ahora no tenemos envío a ese código postal para los productos de tu carrito. Escribinos y lo vemos." });
    expect(estado.guardadas).toEqual([]);
  });

  it("si New Bytes no responde y no hay respaldo, pide probar de nuevo en unos minutos", async () => {
    simulado.newBytes.mockRejectedValue(new Error("sin respuesta"));
    estado.partes = [parte(1, true, { tarifa: null })];
    const r = await pedir(cuerpo, "10.0.0.3");
    expect(r.json?.data).toEqual({ opciones: [], error: "No pudimos cotizar el envío en este momento. Probá de nuevo en unos minutos." });
  });

  it("lo cotizado con la tarifa de respaldo no se guarda: la consulta siguiente vuelve a preguntarle a New Bytes", async () => {
    simulado.newBytes.mockRejectedValueOnce(new Error("sin respuesta"));
    const conRespaldo = await pedir(cuerpo, "10.0.0.4");
    expect(conRespaldo.json?.data?.opciones).toMatchObject([{ id: "domicilio", precio: 9_000 }]);
    // Se le da tiempo a lo que corre después de responder: no tiene que haber guardado nada.
    await new Promise((listo) => setTimeout(listo, 20));
    expect(estado.guardadas).toEqual([]);
    const despues = await pedir(cuerpo, "10.0.0.4");
    expect(despues.json?.data?.opciones).toMatchObject([{ id: "domicilio", precio: 27_110 }]);
    expect(simulado.newBytes).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(estado.guardadas).toHaveLength(1));
  });
});
