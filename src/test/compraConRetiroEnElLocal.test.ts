import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

// ── Base y correo de mentira: lo justo para ofrecer el retiro, comprar con retiro y avisar que el pedido está listo.
// Todos los datos son inventados: ni la dirección ni el horario son los de ningún local. ──
const RETIRO = { direccion: "Calle de Prueba 123, Ciudad Ejemplo", horario: "Lunes a viernes de 10 a 17 h", indicaciones: "Traé el DNI de quien compró" };
const CLAVE = "retiro_en_local";

const estado = {
  rol: "admin",
  configuracion: [] as Array<{ clave: string; valor: unknown }>,
  partes: [] as Array<Record<string, unknown>>,
  errorDePartes: null as string | null,
  productos: [] as Array<Record<string, unknown>>,
  pedido: null as Record<string, unknown> | null,
  lineas: [] as Array<Record<string, unknown>>,
  rpc: [] as Array<{ nombre: string; args: Record<string, unknown> }>,
  cambios: [] as Array<{ tabla: string; cambio: Record<string, unknown> }>,
  mails: [] as Array<{ to: string; subject: string; html: string }>,
};

function consulta(tabla: string) {
  const filtros: Record<string, unknown> = {};
  let cambio: Record<string, unknown> | null = null;
  const filas = (): unknown[] => {
    if (tabla === "tienda_configuracion") {
      const claves = filtros.clave as string[] | string | undefined;
      return estado.configuracion.filter((f) => (claves === undefined ? true : Array.isArray(claves) ? claves.includes(f.clave) : f.clave === claves));
    }
    if (tabla === "medios_de_pago") return [{ id: "transferencia", activo: true, margen_porcentaje: 0 }];
    if (tabla === "products") return estado.productos;
    if (tabla === "orders") return estado.pedido ? [estado.pedido] : [];
    if (tabla === "order_items") return estado.lineas;
    return [];
  };
  /** Anota el cambio pendiente. Como en la base, un cambio de estado entra solo si la compra sigue como se leyó. */
  const aplicar = (): boolean => {
    if (!cambio) return true;
    const aplicado = cambio;
    cambio = null;
    estado.cambios.push({ tabla, cambio: aplicado });
    if (tabla !== "orders" || !estado.pedido) return true;
    if (filtros.status !== undefined && filtros.status !== estado.pedido.status) return false;
    Object.assign(estado.pedido, aplicado);
    return true;
  };
  const cadena: Record<string, unknown> = {};
  for (const metodo of ["select", "gte", "lt", "not", "order", "limit", "delete", "insert"]) cadena[metodo] = () => cadena;
  cadena.eq = (columna: string, valor: unknown) => {
    filtros[columna] = valor;
    return cadena;
  };
  cadena.in = cadena.eq;
  cadena.update = (nuevo: Record<string, unknown>) => {
    cambio = nuevo;
    return cadena;
  };
  cadena.upsert = (fila: { clave: string; valor: unknown }) => {
    if (tabla === "tienda_configuracion") estado.configuracion = [...estado.configuracion.filter((f) => f.clave !== fila.clave), fila];
    return cadena;
  };
  const uno = async () => ({ data: aplicar() ? (filas()[0] ?? null) : null, error: null });
  cadena.maybeSingle = uno;
  cadena.single = uno;
  cadena.then = (alResolver: (v: unknown) => unknown) =>
    Promise.resolve()
      .then(() => ({ data: aplicar() ? filas() : [], error: null }))
      .then(alResolver);
  return cadena;
}

const base = {
  from: consulta,
  auth: { getUser: async () => ({ data: { user: { id: "admin-1" } } }) },
  rpc: async (nombre: string, args: Record<string, unknown> = {}) => {
    estado.rpc.push({ nombre, args });
    if (nombre === "dolar_vigente") return { data: 1500, error: null };
    if (nombre === "tienda_envio_partes") return estado.errorDePartes ? { data: null, error: { message: estado.errorDePartes } } : { data: estado.partes, error: null };
    if (nombre === "tienda_preventa_de") return { data: [], error: null };
    if (nombre.startsWith("tienda_crear_pedido")) return { data: { id: 50, numero: "ORD-0050", token: "t".repeat(48), preventa_fecha: null }, error: null };
    if (nombre === "tienda_editar_pedido") return { data: { id: 7, numero: "ORD-0007", pagos_cancelados: 0 }, error: null };
    return { data: null, error: null };
  },
};

vi.mock("../../api/_shared/supabaseServer.js", () => ({ getSupabaseAdmin: () => base, getSupabaseClient: () => base }));
vi.mock("../../api/_shared/roles.js", async (original) => ({
  ...(await original<typeof import("../../api/_shared/roles")>()),
  getRoleFromRequest: async () => estado.rol,
}));
vi.mock("../../api/_shared/mailer.js", () => ({
  createMailerTransport: () => ({
    sendMail: async (mail: { to: string; subject: string; html: string }) => {
      estado.mails.push(mail);
      return {};
    },
  }),
  getDefaultFromEmail: () => "ventas@example.com",
  registroDelEnvio: () => "",
  sanitizeHeaderText: (t: string) => t,
}));
vi.mock("../../api/_shared/cobros.js", () => ({ medioConfigurado: () => true }));
vi.mock("@vercel/functions", () => ({ waitUntil: (tarea: Promise<unknown>) => void tarea.catch(() => {}) }));
// La cotización de un envío no entra en estas pruebas: con retiro no se cotiza nada.
vi.mock("../../api/_tienda/envios.js", async (original) => ({
  ...(await original<typeof import("../../api/_tienda/envios")>()),
  destinosSinCobertura: async () => [],
  cotizacionReciente: async () => null,
  opcionesDeEnvio: async () => [],
}));

const envios = await import("../../api/_tienda/envios");
const { crearPedido, editarPedido, PreventaSinAceptar } = await import("../../api/_tienda/checkout");
const pedidos = await import("../../api/_tienda/orders");
const { cambiarEstadoDeLaTienda } = pedidos;
const { ACLARACION_DEL_RETIRO, MENSAJE_SIN_RETIRO, MENSAJE_FALTAN_DATOS_DEL_RETIRO, MENSAJE_SE_COMPRO_CON_RETIRO } = await import("../../api/_shared/retiro");
const { retiroEnElLocal, MENSAJE_ENVIO_CAMBIO } = envios;
const atender = envios.default;

type Base = Parameters<typeof retiroEnElLocal>[0];
const ITEMS = [{ product_id: 1, cantidad: 1 }];
const parte = (product_id: number, directo: boolean) => ({
  product_id,
  nombre: `Producto ${product_id}`,
  cantidad: 1,
  directo,
  tarifa: directo ? 9_000 : null,
  demora_dias_min: null,
  demora_dias_max: null,
  peso_kg: 2,
  alto_cm: 20,
  ancho_cm: 30,
  largo_cm: 40,
});
const guardarRetiro = (valor: Record<string, unknown> | null) => {
  estado.configuracion = [{ clave: "redondeo_pesos", valor: 10 }, ...(valor ? [{ clave: CLAVE, valor }] : [])];
};
const seOfrece = () => retiroEnElLocal(base as unknown as Base, ITEMS);
const llamadasA = (nombre: string) => estado.rpc.filter((c) => c.nombre === nombre);

function pedir(metodo: string, recurso: string, cuerpo: unknown, ip: string) {
  const respuesta = { codigo: 0, json: null as { ok: boolean; data?: Record<string, unknown>; error?: string } | null };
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
  const req = { method: metodo, query: { recurso }, headers: { "x-forwarded-for": ip }, body: cuerpo };
  return atender(req as unknown as VercelRequest, res as unknown as VercelResponse).then(() => respuesta);
}

const pedidoConRetiro = (envio: Record<string, unknown> = {}) => ({
  items: [{ product_id: 1, quantity: 1 }],
  comprador: { nombre: "Comprador de prueba", email: "comprador@example.com", telefono: "3415550000", documento: "30111222" },
  envio: { opcion: "local", precio_visto: 0, ...envio },
  medio_pago: "transferencia" as const,
});
const DEL_PANEL = { envioAMano: null, descuento: 0, avisarAlComprador: false };
const detalleGuardado = () => estado.cambios.find((c) => c.tabla === "orders" && "envio_detalle" in c.cambio)?.cambio;

beforeEach(() => {
  estado.rol = "admin";
  estado.partes = [parte(1, false)];
  estado.errorDePartes = null;
  estado.pedido = null;
  estado.lineas = [];
  estado.rpc = [];
  estado.cambios = [];
  estado.mails = [];
  guardarRetiro({ activo: true, ...RETIRO });
  estado.productos = [
    {
      id: 1,
      name: "Teclado de prueba",
      name_custom: null,
      name_original: null,
      sku: null,
      active: true,
      publicado: true,
      stock: 5,
      stock_reserved: 0,
      precio_final_ars: 100_000,
      iva_rate: 21,
      weight_kg: 0,
      cost_price: 50,
      supplier_multiplier: 1,
      category_id: null,
    },
  ];
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Retiro en el local: cuándo se ofrece", () => {
  it("se ofrece sin costo, sin transporte y sin plazo cuando todo el carrito pasa por el local", async () => {
    expect(await seOfrece()).toEqual({
      id: "local",
      forma: "local",
      precio: 0,
      gratis: true,
      demora_dias_min: null,
      demora_dias_max: null,
      entrega_estimada: null,
      transporte: null,
      retiro: RETIRO,
      zipnova: null,
      costo: 0,
    });
  });

  it("no se ofrece si está apagado, y ni siquiera mira el carrito", async () => {
    guardarRetiro({ activo: false, ...RETIRO });
    expect(await seOfrece()).toBeNull();
    guardarRetiro(null);
    expect(await seOfrece()).toBeNull();
    expect(llamadasA("tienda_envio_partes")).toHaveLength(0);
  });

  it("no se ofrece encendido pero sin la dirección o sin el horario", async () => {
    guardarRetiro({ activo: true, ...RETIRO, horario: "" });
    expect(await seOfrece()).toBeNull();
    guardarRetiro({ activo: true, ...RETIRO, direccion: "   " });
    expect(await seOfrece()).toBeNull();
  });

  it("se ofrece también si algún producto lo despacha directo un mayorista, sin cargo", async () => {
    estado.partes = [parte(1, false), parte(2, true)];
    expect(await seOfrece()).toMatchObject({ forma: "local", precio: 0, retiro: RETIRO });
    estado.partes = [parte(2, true)];
    expect(await seOfrece()).toMatchObject({ forma: "local", precio: 0, retiro: RETIRO });
  });

  it("no se ofrece si el carrito no tiene nada que retirar", async () => {
    estado.partes = [];
    expect(await seOfrece()).toBeNull();
  });
});

describe("POST /api/envios?recurso=retiro: lo que pregunta la compra al abrirse", () => {
  it("devuelve solo dónde y cuándo se retira", async () => {
    const r = await pedir("POST", "retiro", { items: ITEMS }, "10.1.0.1");
    expect(r.codigo).toBe(200);
    expect(r.json).toEqual({ ok: true, data: { retiro: RETIRO } });
  });

  it("devuelve nulo cuando no se ofrece", async () => {
    guardarRetiro({ activo: false, ...RETIRO });
    expect((await pedir("POST", "retiro", { items: ITEMS }, "10.1.0.2")).json).toEqual({ ok: true, data: { retiro: null } });
    guardarRetiro({ activo: true, ...RETIRO });
    estado.partes = [];
    expect((await pedir("POST", "retiro", { items: ITEMS }, "10.1.0.2")).json).toEqual({ ok: true, data: { retiro: null } });
  });

  it("ante un error de la base no ofrece el retiro: queda el envío", async () => {
    estado.errorDePartes = "se cayó la base";
    const r = await pedir("POST", "retiro", { items: ITEMS }, "10.1.0.3");
    expect(r.codigo).toBe(200);
    expect(r.json).toEqual({ ok: true, data: { retiro: null } });
  });

  it("rechaza un carrito mal armado y cualquier método que no sea POST", async () => {
    expect((await pedir("POST", "retiro", { items: [] }, "10.1.0.4")).codigo).toBe(400);
    expect((await pedir("POST", "retiro", { items: [{ product_id: 0, cantidad: 1 }] }, "10.1.0.4")).codigo).toBe(400);
    expect((await pedir("GET", "retiro", undefined, "10.1.0.4")).codigo).toBe(405);
  });

  it("frena las consultas seguidas desde una misma dirección", async () => {
    const codigos: number[] = [];
    for (let i = 0; i < 32; i += 1) codigos.push((await pedir("POST", "retiro", { items: ITEMS }, "10.1.0.5")).codigo);
    expect(codigos.slice(0, 30).every((c) => c === 200)).toBe(true);
    expect(codigos[31]).toBe(429);
    // Otra dirección sigue consultando.
    expect((await pedir("POST", "retiro", { items: ITEMS }, "10.1.0.6")).codigo).toBe(200);
  });
});

describe("Configuración › Envíos: guardar el retiro en el local", () => {
  const guardado = () => estado.configuracion.find((f) => f.clave === CLAVE)?.valor;

  it("es solo para administradores", async () => {
    estado.rol = "client";
    guardarRetiro(null);
    const r = await pedir("PUT", "configuracion", { retiro: { activo: true, ...RETIRO } }, "10.2.0.1");
    expect(r.codigo).toBe(403);
    expect(guardado()).toBeUndefined();
  });

  it("no deja activarlo sin la dirección y el horario", async () => {
    guardarRetiro(null);
    for (const retiro of [
      { activo: true, direccion: "", horario: "", indicaciones: "" },
      { activo: true, ...RETIRO, horario: "  " },
      { activo: true, ...RETIRO, direccion: "" },
    ]) {
      const r = await pedir("PUT", "configuracion", { retiro }, "10.2.0.2");
      expect(r.codigo).toBe(400);
      expect(r.json?.error).toBe("Para activar el retiro en el local cargá la dirección y el horario.");
    }
    expect(guardado()).toBeUndefined();
  });

  it("guarda los datos limpios y los devuelve", async () => {
    guardarRetiro(null);
    const r = await pedir("PUT", "configuracion", { retiro: { activo: true, direccion: "  Calle de Prueba 123,  Ciudad Ejemplo ", horario: RETIRO.horario, indicaciones: RETIRO.indicaciones, otro: "x" } }, "10.2.0.3");
    expect(r.codigo).toBe(200);
    expect(guardado()).toEqual({ activo: true, ...RETIRO });
    expect(r.json?.data?.retiro).toEqual({ activo: true, ...RETIRO });
  });

  it("se puede dejar cargado sin activar, y apagarlo sin perder los datos", async () => {
    guardarRetiro(null);
    expect((await pedir("PUT", "configuracion", { retiro: { activo: false, ...RETIRO } }, "10.2.0.4")).codigo).toBe(200);
    expect(guardado()).toEqual({ activo: false, ...RETIRO });
    expect(await seOfrece()).toBeNull();
    // Sin nada cargado también se guarda apagado.
    expect((await pedir("PUT", "configuracion", { retiro: { activo: false } }, "10.2.0.4")).codigo).toBe(200);
    expect(guardado()).toEqual({ activo: false, direccion: "", horario: "", indicaciones: "" });
  });

  it("los datos para recibir en el local se guardan aparte, completos, y la tienda no los muestra", async () => {
    const entrega = { recibe: "Depósito de prueba", email: "deposito@example.com", telefono: "1155550000", calle: "Calle Falsa", numero: "123", piso: "", codigo_postal: "1000", localidad: "Ciudad Ejemplo", provincia: "Buenos Aires" };
    const enBase = () => estado.configuracion.find((f) => f.clave === "entrega_en_local")?.valor;
    const incompleta = await pedir("PUT", "configuracion", { entrega: { ...entrega, calle: "" } }, "10.2.0.6");
    expect(incompleta.codigo).toBe(400);
    expect(incompleta.json?.error).toBe("Para recibir en el local falta cargar: la calle.");
    expect(enBase()).toBeUndefined();
    const r = await pedir("PUT", "configuracion", { entrega: { ...entrega, otro: "x" } }, "10.2.0.6");
    expect(r.codigo).toBe(200);
    expect(enBase()).toEqual(entrega);
    expect(r.json?.data?.entrega).toEqual(entrega);
    expect(guardado()).toEqual({ activo: true, ...RETIRO });
    expect((await pedir("POST", "retiro", { items: ITEMS }, "10.2.0.6")).json).toEqual({ ok: true, data: { retiro: RETIRO } });
  });

  it("guardar otra parte de la configuración no toca el retiro", async () => {
    await pedir("PUT", "configuracion", { new_bytes: { recargo_porcentaje: 5 } }, "10.2.0.5");
    expect(guardado()).toEqual({ activo: true, ...RETIRO });
  });
});

describe("Compra con retiro en el local", () => {
  const alCrear = (nombre = "tienda_crear_pedido_aceptando") => llamadasA(nombre)[0]?.args ?? null;

  it("crea el pedido sin costo de envío, sin dirección y con dónde y cuándo se retira", async () => {
    const { resultado, aviso } = await crearPedido(pedidoConRetiro(), null);
    await aviso;
    expect(resultado.numero).toBe("ORD-0050");
    const args = alCrear();
    expect(args).toMatchObject({ p_envio_costo: 0, p_envio_demora_min: null, p_envio_demora_max: null });
    expect(args?.p_direccion).toEqual({ opcion: "local" });
    expect(Number(args?.p_total)).toBeGreaterThan(0);
    expect(args?.p_total).toBe(args?.p_subtotal);
    const guardado = detalleGuardado();
    expect(guardado?.envio_detalle).toMatchObject({
      opcion: "local",
      sucursal_id: null,
      sucursal: "Calle de Prueba 123, Ciudad Ejemplo\nLunes a viernes de 10 a 17 h\nTraé el DNI de quien compró",
      retiro: RETIRO,
      transporte: null,
      zipnova: null,
      costo: 0,
    });
    expect(guardado?.shipping_address).toBe("Retiro en el local: Calle de Prueba 123, Ciudad Ejemplo");
    // No se cotizó ningún envío.
    expect(llamadasA("tienda_cotizar_envio")).toHaveLength(0);
    expect(llamadasA("tienda_cotizar_envio_carrito")).toHaveLength(0);
  });

  it("le manda a quien compra dónde y cuándo se retira y que espere el aviso de pedido listo", async () => {
    const { aviso } = await crearPedido(pedidoConRetiro(), null);
    await aviso;
    expect(estado.mails).toHaveLength(1);
    const [mail] = estado.mails;
    expect(mail.to).toBe("comprador@example.com");
    expect(mail.html).toContain("Retiro en el local.");
    expect(mail.html).toContain("Calle de Prueba 123, Ciudad Ejemplo · Lunes a viernes de 10 a 17 h.");
    expect(mail.html).toContain(ACLARACION_DEL_RETIRO);
  });

  it("no crea el pedido si el retiro se apagó mientras la persona compraba", async () => {
    guardarRetiro({ activo: false, ...RETIRO });
    await expect(crearPedido(pedidoConRetiro(), null)).rejects.toThrow(MENSAJE_SIN_RETIRO);
    expect(alCrear()).toBeNull();
    expect(estado.mails).toHaveLength(0);
  });

  it("crea el pedido con retiro y sin costo aunque un producto lo despache directo un mayorista", async () => {
    estado.partes = [parte(1, true)];
    const { aviso } = await crearPedido(pedidoConRetiro(), null);
    await aviso;
    expect(alCrear()).toMatchObject({ p_envio_costo: 0, p_direccion: { opcion: "local" } });
  });

  it("el retiro nunca tiene costo: si la compra vio un precio, se le pide que elija de nuevo", async () => {
    await expect(crearPedido(pedidoConRetiro({ precio_visto: 5_000 }), null)).rejects.toThrow(MENSAJE_ENVIO_CAMBIO);
    expect(alCrear()).toBeNull();
  });

  it("aunque el navegador mande una dirección, con retiro no se guarda", async () => {
    const { aviso } = await crearPedido(pedidoConRetiro({ calle: "Calle", numero: "123", codigo_postal: "4400", localidad: "Salta", provincia: "Salta" }), null);
    await aviso;
    expect(alCrear()?.p_direccion).toEqual({ opcion: "local" });
  });

  it("una preventa con retiro avisa desde cuándo se prepara", () => {
    expect(new PreventaSinAceptar("2027-01-15", true).message).toContain("se prepara desde el 15 de enero de 2027");
    expect(new PreventaSinAceptar("2027-01-15").message).toContain("se despacha desde el 15 de enero de 2027");
  });

  it("el panel también puede cargar un pedido con retiro, y con el retiro apagado no", async () => {
    const { aviso } = await crearPedido(pedidoConRetiro(), null, DEL_PANEL);
    await aviso;
    expect(alCrear("tienda_crear_pedido_panel")).toMatchObject({ p_envio_costo: 0, p_direccion: { opcion: "local" } });
    expect(estado.mails).toHaveLength(0);
    guardarRetiro({ activo: false, ...RETIRO });
    await expect(crearPedido(pedidoConRetiro(), null, DEL_PANEL)).rejects.toThrow(MENSAJE_SIN_RETIRO);
  });
});

describe("Editar desde el panel un pedido con retiro en el local", () => {
  const conRetiro = { opcion: "local", retiro: RETIRO, sucursal: `${RETIRO.direccion}\n${RETIRO.horario}\n${RETIRO.indicaciones}`, transporte: null, zipnova: null, costo: 0 };
  const guardarPedido = (envio_detalle: Record<string, unknown>, shipping_cost = 0) => {
    estado.pedido = { id: 7, status: "pendiente_pago", origen: "tienda", shipping_cost, envio_demora_dias_min: null, envio_demora_dias_max: null, envio_detalle };
    estado.lineas = [{ product_id: 1, quantity: 1, preventa_fecha: null }];
  };
  const alEditar = () => llamadasA("tienda_editar_pedido")[0]?.args ?? null;

  it("manteniendo la entrega, sigue con retiro aunque el retiro ya esté apagado", async () => {
    guardarPedido(conRetiro);
    guardarRetiro({ activo: false, direccion: "", horario: "", indicaciones: "" });
    const r = await editarPedido(7, { ...pedidoConRetiro(), items: [{ product_id: 1, quantity: 2 }] }, DEL_PANEL, true);
    expect(r.numero).toBe("ORD-0007");
    expect(alEditar()).toMatchObject({ p_envio_costo: 0, p_direccion: { opcion: "local" } });
    expect(alEditar()?.p_total).toBe(alEditar()?.p_subtotal);
    // El detalle queda como estaba, y el texto de la entrega vuelve a decir dónde se retira.
    expect(detalleGuardado()).toBeUndefined();
    expect(estado.cambios.find((c) => c.tabla === "orders" && "shipping_address" in c.cambio)?.cambio).toEqual({
      shipping_address: "Retiro en el local: Calle de Prueba 123, Ciudad Ejemplo",
    });
  });

  it("un pedido con envío se puede pasar a retiro", async () => {
    guardarPedido({ opcion: "domicilio", transporte: "Transporte de prueba", zipnova: null, costo: 8_000 }, 9_000);
    await editarPedido(7, pedidoConRetiro(), DEL_PANEL, false);
    expect(alEditar()).toMatchObject({ p_envio_costo: 0, p_direccion: { opcion: "local" } });
    expect(detalleGuardado()?.envio_detalle).toMatchObject({ opcion: "local", retiro: RETIRO, costo: 0 });
    expect(detalleGuardado()?.shipping_address).toBe("Retiro en el local: Calle de Prueba 123, Ciudad Ejemplo");
  });

  it("un pedido con envío que mantiene su envío no pasa a retiro por error", async () => {
    guardarPedido({ opcion: "domicilio", transporte: "Transporte de prueba", zipnova: null, costo: 8_000 }, 9_000);
    const conEnvio = { ...pedidoConRetiro(), envio: { calle: "Calle", numero: "123", codigo_postal: "4400", localidad: "Salta", provincia: "Salta", opcion: "domicilio" } };
    await editarPedido(7, conEnvio, DEL_PANEL, true);
    expect(alEditar()).toMatchObject({ p_envio_costo: 9_000, p_direccion: { opcion: "domicilio", calle: "Calle", localidad: "Salta" } });
    expect(estado.cambios.some((c) => c.tabla === "orders" && "shipping_address" in c.cambio)).toBe(false);
  });
});

describe("Pedido preparado y listo: el aviso para pasar a retirar", () => {
  const compra = (status: string, envio_detalle: Record<string, unknown>) => ({
    id: 50,
    order_number: "ORD-0050",
    status,
    origen: "tienda",
    client_id: null,
    total: 100_000,
    comprador_email: "comprador@example.com",
    comprador_nombre: "Comprador de prueba",
    token_acceso: "t".repeat(48),
    tracking_number: null,
    shipping_provider: null,
    shipping_transport: null,
    envio_seguimiento_url: null,
    envio_demora_dias_min: null,
    envio_demora_dias_max: null,
    preventa_fecha: null,
    pagado_en: "2026-12-20T15:00:00.000Z",
    payment_method: "transferencia",
    shipping_address: "Retiro en el local: Calle de Prueba 123, Ciudad Ejemplo",
    created_at: "2026-12-20T14:00:00.000Z",
    products: [],
    envio_detalle,
  });
  const conRetiro = { opcion: "local", retiro: RETIRO, sucursal: `${RETIRO.direccion}\n${RETIRO.horario}\n${RETIRO.indicaciones}`, costo: 0 };
  const actual = () => ({ id: 50, client_id: null, status: String(estado.pedido?.status), origen: "tienda", pagado_en: "2026-12-20T15:00:00.000Z" });

  it("al marcarla lista para retirar descuenta el stock y avisa que ya se puede pasar a buscar", async () => {
    estado.pedido = compra("preparando", conRetiro);
    const r = await cambiarEstadoDeLaTienda(actual(), "enviado", {}, "admin-1");
    expect(r.error).toBeUndefined();
    expect(r.aviso).toEqual({ enviado: true });
    expect(estado.pedido?.status).toBe("enviado");
    expect(llamadasA("tienda_descontar_stock")).toHaveLength(1);
    expect(estado.mails).toHaveLength(1);
    const [mail] = estado.mails;
    expect(mail.to).toBe("comprador@example.com");
    expect(mail.subject).toBe("Tu compra ORD-0050 está lista para retirar");
    expect(mail.html).toContain("Tu pedido está listo para retirar");
    expect(mail.html).toContain("<strong>Dónde:</strong> Calle de Prueba 123, Ciudad Ejemplo");
    expect(mail.html).toContain("<strong>Cuándo:</strong> Lunes a viernes de 10 a 17 h");
    expect(mail.html).not.toContain("seguimiento");
  });

  it("el aviso lleva la dirección y el horario que el panel tiene cargados ese día", async () => {
    estado.pedido = compra("pagado", conRetiro);
    guardarRetiro({ activo: true, direccion: "Otra Calle 456, Ciudad Ejemplo", horario: "Sábados de 9 a 13 h", indicaciones: "" });
    await cambiarEstadoDeLaTienda(actual(), "enviado", {}, "admin-1");
    expect(estado.pedido?.envio_detalle).toMatchObject({
      opcion: "local",
      retiro: { direccion: "Otra Calle 456, Ciudad Ejemplo", horario: "Sábados de 9 a 13 h", indicaciones: "" },
      sucursal: "Otra Calle 456, Ciudad Ejemplo\nSábados de 9 a 13 h",
      costo: 0,
    });
    expect(estado.pedido?.shipping_address).toBe("Retiro en el local: Otra Calle 456, Ciudad Ejemplo");
    expect(estado.mails[0].html).toContain("<strong>Dónde:</strong> Otra Calle 456, Ciudad Ejemplo");
    expect(estado.mails[0].html).toContain("<strong>Cuándo:</strong> Sábados de 9 a 13 h");
    expect(estado.mails[0].html).not.toContain("Calle de Prueba 123");
  });

  it("si el panel ya no tiene los datos, el aviso sale con los que quedaron en el pedido", async () => {
    estado.pedido = compra("preparando", conRetiro);
    guardarRetiro(null);
    await cambiarEstadoDeLaTienda(actual(), "enviado", {}, "admin-1");
    expect(estado.pedido?.envio_detalle).toEqual(conRetiro);
    expect(estado.mails[0].html).toContain("<strong>Dónde:</strong> Calle de Prueba 123, Ciudad Ejemplo");
  });

  it("al marcarla retirada, el aviso dice que la retiró", async () => {
    estado.pedido = compra("enviado", conRetiro);
    const r = await cambiarEstadoDeLaTienda(actual(), "entregado", {}, "admin-1");
    expect(r.error).toBeUndefined();
    expect(estado.pedido?.status).toBe("entregado");
    expect(estado.mails).toHaveLength(1);
    expect(estado.mails[0].subject).toBe("Retiraste tu compra ORD-0050");
    expect(estado.mails[0].html).toContain("figura como retirada");
  });

  it("una compra con envío sigue avisando que fue enviada, sin tocar su detalle", async () => {
    const conEnvio = { opcion: "domicilio", transporte: "Transporte de prueba", zipnova: null, costo: 8_000 };
    estado.pedido = { ...compra("preparando", conEnvio), shipping_address: "Calle 123, Salta, Salta, CP 4400" };
    await cambiarEstadoDeLaTienda(actual(), "enviado", { tracking_number: "TP123", shipping_provider: "otro" }, "admin-1");
    expect(estado.pedido?.envio_detalle).toEqual(conEnvio);
    expect(estado.pedido?.shipping_address).toBe("Calle 123, Salta, Salta, CP 4400");
    expect(estado.mails).toHaveLength(1);
    expect(estado.mails[0].subject).not.toContain("retirar");
    expect(estado.mails[0].html).not.toContain("listo para retirar");
  });
});

describe("Logística y envío › Retiro en el local: avisar por correo que ya se puede retirar", () => {
  const compra = (status: string, envio_detalle: Record<string, unknown>, resto: Record<string, unknown> = {}) => ({
    id: 50,
    order_number: "ORD-0050",
    status,
    origen: "tienda",
    client_id: null,
    total: 109_000,
    comprador_email: "comprador@example.com",
    comprador_nombre: "Comprador de prueba",
    token_acceso: "t".repeat(48),
    tracking_number: null,
    shipping_provider: null,
    shipping_transport: "Transporte de prueba",
    envio_seguimiento_url: null,
    envio_demora_dias_min: 3,
    envio_demora_dias_max: 6,
    preventa_fecha: null,
    pagado_en: "2026-12-20T15:00:00.000Z",
    payment_method: "transferencia",
    shipping_address: "Calle 123, Salta, Salta, CP 4400",
    created_at: "2026-12-20T14:00:00.000Z",
    products: [],
    envio_detalle,
    ...resto,
  });
  const conEnvio = { opcion: "domicilio", sucursal_id: null, sucursal: null, transporte: "Transporte de prueba", zipnova: { carrier_id: 7 }, costo: 8_000 };
  const conRetiro = { opcion: "local", retiro: RETIRO, sucursal: `${RETIRO.direccion}\n${RETIRO.horario}\n${RETIRO.indicaciones}`, costo: 0 };
  const SUCURSAL = `${RETIRO.direccion}\n${RETIRO.horario}\n${RETIRO.indicaciones}`;

  /** Lo que manda el panel al tocar un botón del bloque Logística y envío. */
  function modificar(cuerpo: Record<string, unknown>) {
    const respuesta = { codigo: 0, json: null as { ok: boolean; data?: Record<string, unknown>; error?: string } | null };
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
    const req = { method: "PATCH", query: {}, headers: { authorization: "Bearer de-prueba" }, body: { id: 50, ...cuerpo } };
    return pedidos.default(req as unknown as VercelRequest, res as unknown as VercelResponse).then(() => respuesta);
  }
  /** Los correos que salen después de responder terminan de salir. */
  const correosSalidos = async () => {
    await new Promise((listo) => setTimeout(listo, 20));
    return estado.mails;
  };

  it("una compra con envío ya paga pasa a retirarse en el local, queda lista y sale el correo", async () => {
    estado.pedido = compra("pagado", conEnvio, { shipping_provider: "otro", tracking_number: "TP123", envio_seguimiento_url: "https://transporte.example.com/TP123" });
    const r = await modificar({ retiro_en_local: true });
    expect(r.codigo).toBe(200);
    expect(r.json?.data).toMatchObject({ status: "enviado", mail_saliendo: "enviado" });
    expect(estado.pedido).toMatchObject({
      status: "enviado",
      shipping_address: "Retiro en el local: Calle de Prueba 123, Ciudad Ejemplo",
      shipping_provider: null,
      tracking_number: null,
      shipping_transport: null,
      envio_seguimiento_url: null,
    });
    expect(estado.pedido?.envio_detalle).toEqual({
      ...conEnvio,
      opcion: "local",
      sucursal_id: null,
      transporte: null,
      zipnova: null,
      retiro: RETIRO,
      sucursal: SUCURSAL,
      antes_del_retiro: {
        detalle: conEnvio,
        shipping_address: "Calle 123, Salta, Salta, CP 4400",
        shipping_transport: "Transporte de prueba",
        shipping_provider: "otro",
        tracking_number: "TP123",
      },
    });
    expect(llamadasA("tienda_descontar_stock")).toHaveLength(1);
    const correos = await correosSalidos();
    expect(correos).toHaveLength(1);
    expect(correos[0].to).toBe("comprador@example.com");
    expect(correos[0].subject).toBe("Tu compra ORD-0050 está lista para retirar");
    expect(correos[0].html).toContain("<strong>Dónde:</strong> Calle de Prueba 123, Ciudad Ejemplo");
    expect(correos[0].html).toContain("<strong>Cuándo:</strong> Lunes a viernes de 10 a 17 h");
    expect(correos[0].html).not.toContain("TP123");
    expect(correos[0].html).not.toContain("Salta");
  });

  it("con Notificar al cliente destildado, queda lista sin mandar ningún correo", async () => {
    estado.pedido = compra("preparando", conEnvio);
    const r = await modificar({ retiro_en_local: true, sin_aviso: true });
    expect(r.codigo).toBe(200);
    expect(r.json?.data).not.toHaveProperty("mail_saliendo");
    expect(estado.pedido?.status).toBe("enviado");
    expect((estado.pedido?.envio_detalle as { opcion: string }).opcion).toBe("local");
    expect(await correosSalidos()).toHaveLength(0);
  });

  it("vale aunque el retiro no se ofrezca en la compra, mientras estén la dirección y el horario", async () => {
    guardarRetiro({ activo: false, ...RETIRO });
    estado.pedido = compra("pagado", conEnvio);
    const r = await modificar({ retiro_en_local: true });
    expect(r.codigo).toBe(200);
    expect(estado.pedido?.status).toBe("enviado");
    expect(await correosSalidos()).toHaveLength(1);
  });

  it("una compra que ya era con retiro queda lista con la dirección y el horario de hoy, sin nada a qué volver", async () => {
    estado.pedido = compra("preparando", conRetiro, { shipping_address: "Retiro en el local: Calle de Prueba 123, Ciudad Ejemplo", shipping_transport: null });
    guardarRetiro({ activo: true, direccion: "Otra Calle 456, Ciudad Ejemplo", horario: "Sábados de 9 a 13 h", indicaciones: "" });
    const r = await modificar({ retiro_en_local: true });
    expect(r.codigo).toBe(200);
    expect(estado.pedido?.envio_detalle).toEqual({
      opcion: "local",
      retiro: { direccion: "Otra Calle 456, Ciudad Ejemplo", horario: "Sábados de 9 a 13 h", indicaciones: "" },
      sucursal: "Otra Calle 456, Ciudad Ejemplo\nSábados de 9 a 13 h",
      costo: 0,
    });
    expect(estado.pedido?.shipping_address).toBe("Retiro en el local: Otra Calle 456, Ciudad Ejemplo");
    const correos = await correosSalidos();
    expect(correos[0].html).toContain("<strong>Dónde:</strong> Otra Calle 456, Ciudad Ejemplo");
    expect(correos[0].html).not.toContain("Calle de Prueba 123");
  });

  it("sin la dirección o el horario del local cargados no avisa ni cambia nada", async () => {
    for (const valor of [null, { activo: true, direccion: RETIRO.direccion, horario: "", indicaciones: "" }, { activo: true, direccion: " ", horario: RETIRO.horario }]) {
      guardarRetiro(valor);
      estado.pedido = compra("pagado", conEnvio);
      const r = await modificar({ retiro_en_local: true });
      expect(r.codigo).toBe(409);
      expect(r.json?.error).toBe(MENSAJE_FALTAN_DATOS_DEL_RETIRO);
      expect(estado.pedido).toMatchObject({ status: "pagado", envio_detalle: conEnvio, shipping_address: "Calle 123, Salta, Salta, CP 4400" });
    }
    expect(llamadasA("tienda_descontar_stock")).toHaveLength(0);
    expect(await correosSalidos()).toHaveLength(0);
  });

  it("una compra sin pagar, entregada o cancelada no se puede dejar lista para retirar", async () => {
    for (const [status, parte] of [
      ["pendiente_pago", "todavía no está paga"],
      ["vencido", "venció sin pagarse"],
      ["entregado", "ya figura entregada"],
      ["cancelado", "está cancelada"],
      ["reintegrado", "está reintegrada"],
    ]) {
      estado.pedido = compra(status, conEnvio);
      const r = await modificar({ retiro_en_local: true });
      expect(r.codigo).toBe(409);
      expect(r.json?.error).toContain(parte);
      expect(estado.pedido).toMatchObject({ status, envio_detalle: conEnvio });
    }
    expect(llamadasA("tienda_descontar_stock")).toHaveLength(0);
    expect(await correosSalidos()).toHaveLength(0);
  });

  it("una compra que ya figuraba enviada pasa a retiro y avisa, sin volver a descontar el stock", async () => {
    estado.pedido = compra("enviado", conEnvio, { shipping_provider: "otro", tracking_number: "TP123" });
    const r = await modificar({ retiro_en_local: true });
    expect(r.codigo).toBe(200);
    expect(r.json?.data).toMatchObject({ status: "enviado", aviso: { enviado: true } });
    expect(r.json?.data).not.toHaveProperty("mail_saliendo");
    expect(estado.pedido).toMatchObject({ status: "enviado", tracking_number: null, shipping_provider: null });
    expect((estado.pedido?.envio_detalle as { opcion: string }).opcion).toBe("local");
    expect(llamadasA("tienda_descontar_stock")).toHaveLength(0);
    expect(estado.mails).toHaveLength(1);
    expect(estado.mails[0].subject).toBe("Tu compra ORD-0050 está lista para retirar");
  });

  it("si ya estaba lista para retirar, vuelve a avisar con la dirección y el horario de hoy", async () => {
    estado.pedido = compra("enviado", conRetiro, { shipping_transport: null });
    guardarRetiro({ activo: true, direccion: "Otra Calle 456, Ciudad Ejemplo", horario: "Sábados de 9 a 13 h", indicaciones: "" });
    const r = await modificar({ retiro_en_local: true });
    expect(r.codigo).toBe(200);
    expect(r.json?.data).toMatchObject({ aviso: { enviado: true } });
    expect(estado.mails).toHaveLength(1);
    expect(estado.mails[0].html).toContain("<strong>Dónde:</strong> Otra Calle 456, Ciudad Ejemplo");
    expect(estado.pedido?.envio_detalle).not.toHaveProperty("antes_del_retiro");
    // Con Notificar destildado solo se guardan los datos.
    estado.mails = [];
    const sinCorreo = await modificar({ retiro_en_local: true, sin_aviso: true });
    expect(sinCorreo.codigo).toBe(200);
    expect(sinCorreo.json?.data).not.toHaveProperty("aviso");
    expect(estado.mails).toHaveLength(0);
  });

  it("cargarle un transporte a una compra que el panel pasó a retiro la vuelve a dejar como el envío que era", async () => {
    estado.pedido = compra("pagado", conEnvio);
    await modificar({ retiro_en_local: true, sin_aviso: true });
    expect((estado.pedido?.envio_detalle as { opcion: string }).opcion).toBe("local");
    const r = await modificar({ shipping_provider: "otro", tracking_number: "TP999" });
    expect(r.codigo).toBe(200);
    expect(estado.pedido?.envio_detalle).toEqual(conEnvio);
    expect(estado.pedido).toMatchObject({
      status: "enviado",
      shipping_address: "Calle 123, Salta, Salta, CP 4400",
      shipping_transport: "Transporte de prueba",
      shipping_provider: "otro",
      tracking_number: "TP999",
    });
  });

  it("a una compra que se hizo con retiro en el local no se le carga un transporte", async () => {
    estado.pedido = compra("pagado", conRetiro, { shipping_address: "Retiro en el local: Calle de Prueba 123, Ciudad Ejemplo", shipping_transport: null });
    const r = await modificar({ shipping_provider: "andreani", tracking_number: "360000000000000" });
    expect(r.codigo).toBe(409);
    expect(r.json?.error).toBe(MENSAJE_SE_COMPRO_CON_RETIRO);
    expect(estado.pedido).toMatchObject({ status: "pagado", envio_detalle: conRetiro, shipping_provider: null, tracking_number: null });
  });

  it("guardar el transporte de una compra con envío sigue igual: no toca la forma de entrega", async () => {
    estado.pedido = compra("preparando", conEnvio);
    const r = await modificar({ shipping_provider: "otro", tracking_number: "TP123" });
    expect(r.codigo).toBe(200);
    expect(estado.pedido).toMatchObject({ status: "preparando", envio_detalle: conEnvio, shipping_provider: "otro", tracking_number: "TP123" });
    expect(estado.cambios.some((c) => c.tabla === "orders" && ("envio_detalle" in c.cambio || "shipping_address" in c.cambio))).toBe(false);
  });

  it("solo lo hace el panel: ni un visitante ni un comprador", async () => {
    estado.pedido = compra("pagado", conEnvio);
    estado.rol = "anonymous";
    expect((await modificar({ retiro_en_local: true })).codigo).toBe(401);
    estado.rol = "cliente";
    expect((await modificar({ retiro_en_local: true })).codigo).toBe(403);
    expect(estado.pedido).toMatchObject({ status: "pagado", envio_detalle: conEnvio });
    expect(await correosSalidos()).toHaveLength(0);
  });
});
