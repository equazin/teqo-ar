import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoDelPanelSchema } from "../../api/_shared/schemas";

// ── Base falsa: lo justo para crearPedido ──────────────────────────────────
const llamadas: { rpc: Array<{ nombre: string; args: Record<string, unknown> }>; mails: number } = { rpc: [], mails: 0 };
let productos: Array<Record<string, unknown>> = [];
let pedidoGuardado: Record<string, unknown> | null = null;
let lineasGuardadas: Array<Record<string, unknown>> = [];
const armado = { id: "11111111-1111-4111-8111-111111111111", nombre: "Armado y prueba", precios: { transferencia: 24990 }, solo_con_pc: true, activo: true, iva_rate: 21 };

function consulta(tabla: string) {
  const resultado = () => {
    if (tabla === "medios_de_pago") return { data: { activo: true, margen_porcentaje: 12 }, error: null };
    if (tabla === "products") return { data: productos, error: null };
    if (tabla === "tienda_configuracion") return { data: [{ clave: "redondeo_pesos", valor: 10 }], error: null };
    if (tabla === "product_suppliers") return { data: [], error: null };
    if (tabla === "orders") return { data: pedidoGuardado, error: null };
    if (tabla === "order_items") return { data: lineasGuardadas, error: null };
    if (tabla === "servicios_tienda") return { data: [armado], error: null };
    if (tabla === "tienda_productos") return { data: [{ id: 3016, categoria_slug: "procesadores" }], error: null };
    return { data: null, error: null };
  };
  const cadena: Record<string, unknown> = {};
  for (const metodo of ["select", "eq", "in", "update", "delete"]) cadena[metodo] = () => cadena;
  cadena.maybeSingle = async () => resultado();
  cadena.then = (ok: (v: unknown) => unknown) => Promise.resolve(resultado()).then(ok);
  return cadena;
}

vi.mock("../../api/_shared/supabaseServer.js", () => ({
  getSupabaseAdmin: () => ({
    from: consulta,
    rpc: async (nombre: string, args: Record<string, unknown>) => {
      if (nombre === "dolar_vigente") return { data: 1655, error: null };
      llamadas.rpc.push({ nombre, args });
      return { data: { id: 99, numero: "ORD-0099", token: "t".repeat(48) }, error: null };
    },
  }),
}));
vi.mock("../../api/_shared/mailer.js", () => ({
  createMailerTransport: () => ({ sendMail: async () => { llamadas.mails += 1; return {}; } }),
  getDefaultFromEmail: () => "ventas@example.com",
  registroDelEnvio: () => "",
  sanitizeHeaderText: (t: string) => t,
}));
vi.mock("../../api/_shared/cobros.js", () => ({ medioConfigurado: () => true }));
vi.mock("../../api/_tienda/envios.js", async (original) => ({
  ...(await original<typeof import("../../api/_tienda/envios")>()),
  destinosSinCobertura: async () => [],
  cotizacionReciente: async () => null,
  opcionesDeEnvio: async () => [],
}));

const { crearPedido, editarPedido } = await import("../../api/_tienda/checkout");

const base = {
  items: [{ product_id: 3016, quantity: 1 }],
  comprador: { nombre: "Comprador de prueba", email: "comprador@example.com", telefono: "", documento: "" },
  envio: { calle: "Calle", numero: "123", codigo_postal: "2000", localidad: "Rosario", provincia: "Santa Fe", opcion: "domicilio" },
  medio_pago: "transferencia" as const,
};

describe("pedido cargado desde el panel", () => {
  beforeEach(() => {
    llamadas.rpc = [];
    llamadas.mails = 0;
    productos = [
      { id: 3016, name: "CPU", name_custom: "Procesador", name_original: null, sku: null, active: true, publicado: false, stock: 96, stock_reserved: 0, precio_final_ars: 344710, iva_rate: 10.5, weight_kg: 0, cost_price: 188.49, supplier_multiplier: 1, category_id: 45 },
    ];
  });

  it("el schema acepta un comprador con solo nombre y email", () => {
    const r = pedidoDelPanelSchema.safeParse({ ...base, comprador: { nombre: "Ana López", email: "ana@example.com" }, envio_a_mano: 0 });
    expect(r.success).toBe(true);
  });

  it("el schema rechaza un email mal escrito y un envío negativo", () => {
    expect(pedidoDelPanelSchema.safeParse({ ...base, comprador: { nombre: "Ana López", email: "ana" } }).success).toBe(false);
    expect(pedidoDelPanelSchema.safeParse({ ...base, envio_a_mano: -1 }).success).toBe(false);
  });

  it("el checkout público no vende un producto sin publicar", async () => {
    await expect(crearPedido(base, null)).rejects.toThrow("ya no está en la tienda");
  });

  it("el panel lo vende, con el envío a mano, el descuento y sin mail", async () => {
    const { resultado, aviso } = await crearPedido(base, null, { envioAMano: 5000, descuento: 1080, avisarAlComprador: false });
    await aviso;
    expect(resultado.numero).toBe("ORD-0099");
    const args = llamadas.rpc.find((c) => c.nombre === "tienda_crear_pedido_panel")?.args ?? {};
    // 344.710 con el 12 % de transferencia, redondeado a 10: 386.080.
    expect(args.p_subtotal).toBe(386080);
    expect(args.p_envio_costo).toBe(5000);
    expect(args.p_descuento).toBe(1080);
    expect(args.p_total).toBe(386080 + 5000 - 1080);
    expect(llamadas.mails).toBe(0);
  });

  it("el descuento nunca pasa del subtotal", async () => {
    await crearPedido(base, null, { envioAMano: 0, descuento: 10_000_000, avisarAlComprador: false });
    const args = llamadas.rpc.find((c) => c.nombre === "tienda_crear_pedido_panel")?.args ?? {};
    expect(args.p_total).toBe(0);
  });

  it("el panel carga un producto sin stock, con su propia función, y avisa qué falta", async () => {
    productos = [{ ...productos[0], stock: 0 }];
    const { resultado, faltantes } = await crearPedido({ ...base, items: [{ product_id: 3016, quantity: 2 }] }, null, { envioAMano: 0, descuento: 0, avisarAlComprador: false });
    expect(resultado.numero).toBe("ORD-0099");
    expect(llamadas.rpc.map((c) => c.nombre)).toContain("tienda_crear_pedido_panel");
    expect(llamadas.rpc.map((c) => c.nombre)).not.toContain("tienda_crear_pedido");
    expect(faltantes).toEqual([{ nombre: "Procesador", cantidad: 2, disponible: 0 }]);
  });

  it("la tienda pública sigue sin vender lo que no tiene stock", async () => {
    productos = [{ ...productos[0], stock: 0, publicado: true }];
    await expect(crearPedido(base, null)).rejects.toThrow("stock suficiente");
    expect(llamadas.rpc.map((c) => c.nombre)).not.toContain("tienda_crear_pedido_panel");
  });

  it("el panel suma el armado aunque el pedido no tenga una PC completa", async () => {
    await crearPedido({ ...base, servicios: [armado.id] }, null, { envioAMano: 0, descuento: 0, avisarAlComprador: false });
    const args = llamadas.rpc.find((c) => c.nombre === "tienda_crear_pedido_panel")?.args ?? {};
    expect(args.p_subtotal).toBe(386080 + 24990);
  });

  it("la tienda pública sigue pidiendo la PC completa para el armado", async () => {
    productos = [{ ...productos[0], publicado: true }];
    await expect(crearPedido({ ...base, servicios: [armado.id] }, null)).rejects.toThrow("solo con una PC completa");
  });

  it("si se pide, sale el mail de compra recibida", async () => {
    const { aviso } = await crearPedido(base, null, { envioAMano: 0, descuento: 0, avisarAlComprador: true });
    await aviso;
    expect(llamadas.mails).toBe(1);
  });
});

describe("editar un pedido pendiente desde el panel", () => {
  const opciones = { envioAMano: null, descuento: 0, avisarAlComprador: false };

  beforeEach(() => {
    llamadas.rpc = [];
    llamadas.mails = 0;
    // 2 de stock y 2 reservadas, las dos por este mismo pedido.
    productos = [
      { id: 3017, name: "RAM", name_custom: "Memoria", name_original: null, sku: null, active: true, publicado: false, stock: 2, stock_reserved: 2, precio_final_ars: 187850, iva_rate: 10.5, weight_kg: 0, cost_price: 102.72, supplier_multiplier: 1, category_id: 48 },
    ];
    lineasGuardadas = [{ product_id: 3017, quantity: 2 }];
    pedidoGuardado = {
      id: 7,
      status: "pendiente_pago",
      origen: "tienda",
      shipping_cost: 9000,
      envio_demora_dias_min: 3,
      envio_demora_dias_max: 5,
      envio_detalle: { opcion: "domicilio", transporte: "Andreani", zipnova: { id: 1 }, costo: 8000 },
    };
  });

  const editado = { ...base, items: [{ product_id: 3017, quantity: 2 }] };

  it("cuenta como disponible lo que ya reserva el mismo pedido y mantiene el envío", async () => {
    const r = await editarPedido(7, editado, opciones, true);
    const args = llamadas.rpc.find((c) => c.nombre === "tienda_editar_pedido")?.args ?? {};
    expect(args.p_order_id).toBe(7);
    // 187.850 con el 12 %: 210.390 cada una.
    expect(args.p_subtotal).toBe(420780);
    expect(args.p_envio_costo).toBe(9000);
    expect(args.p_envio_demora_min).toBe(3);
    expect(r.total).toBe(420780 + 9000);
    expect(llamadas.mails).toBe(0);
  });

  it("deja pedir más de lo que hay y avisa qué falta", async () => {
    const r = await editarPedido(7, { ...base, items: [{ product_id: 3017, quantity: 3 }] }, opciones, true);
    expect(r.faltantes).toEqual([{ nombre: "Memoria", cantidad: 3, disponible: 2 }]);
    const args = llamadas.rpc.find((c) => c.nombre === "tienda_editar_pedido")?.args ?? {};
    expect(args.p_subtotal).toBe(210390 * 3);
  });

  it("no edita un pedido que ya no está pendiente de pago", async () => {
    pedidoGuardado = { ...pedidoGuardado, status: "pagado" };
    await expect(editarPedido(7, editado, opciones, true)).rejects.toThrow("pendiente de pago");
  });

  it("con el envío a mano usa ese precio", async () => {
    await editarPedido(7, editado, { ...opciones, envioAMano: 0 }, false);
    const args = llamadas.rpc.find((c) => c.nombre === "tienda_editar_pedido")?.args ?? {};
    expect(args.p_envio_costo).toBe(0);
  });
});
