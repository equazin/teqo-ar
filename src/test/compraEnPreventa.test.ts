import { beforeEach, describe, expect, it, vi } from "vitest";
import { compraRecibidaHTML, pagoAcreditadoHTML } from "../../api/_shared/plantillas";
import { pedidoDeLaTiendaSchema } from "../../api/_shared/schemas";

// ── Base y correo de mentira: lo justo para crear y editar un pedido con preventa ──
const FECHA = "2027-01-15";
const estado = {
  rpc: [] as Array<{ nombre: string; args: Record<string, unknown> }>,
  mails: [] as string[],
  productos: [] as Array<Record<string, unknown>>,
  /** Lo que devuelve tienda_preventa_de: los productos que hoy se venden en preventa. */
  preventas: [] as Array<{ id: number; disponible: number; fecha: string }>,
  /** Lo que contesta la base al crear: el pedido, o el error que tira. */
  alCrear: { data: null as Record<string, unknown> | null, error: null as { message: string } | null },
  marcada: null as string | null,
  pedidoGuardado: null as Record<string, unknown> | null,
  lineasGuardadas: [] as Array<Record<string, unknown>>,
};

function consulta(tabla: string) {
  const resultado = () => {
    if (tabla === "medios_de_pago") return { data: { activo: true, margen_porcentaje: 0 }, error: null };
    if (tabla === "products") return { data: estado.productos, error: null };
    if (tabla === "tienda_configuracion") return { data: [{ clave: "redondeo_pesos", valor: 10 }], error: null };
    if (tabla === "product_suppliers") return { data: [], error: null };
    if (tabla === "orders") return { data: estado.pedidoGuardado, error: null };
    if (tabla === "order_items") return { data: estado.lineasGuardadas, error: null };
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
      if (nombre === "dolar_vigente") return { data: 1500, error: null };
      estado.rpc.push({ nombre, args });
      if (nombre === "tienda_preventa_de") return { data: estado.preventas, error: null };
      if (nombre === "tienda_marcar_preventa") return { data: estado.marcada, error: null };
      if (nombre === "tienda_editar_pedido") return { data: { id: 7, numero: "ORD-0007", pagos_cancelados: 0 }, error: null };
      return estado.alCrear;
    },
  }),
}));
vi.mock("../../api/_shared/mailer.js", () => ({
  createMailerTransport: () => ({
    sendMail: async (mail: { html: string }) => {
      estado.mails.push(mail.html);
      return {};
    },
  }),
  getDefaultFromEmail: () => "ventas@example.com",
  registroDelEnvio: () => "",
  sanitizeHeaderText: (t: string) => t,
}));
vi.mock("../../api/_shared/cobros.js", () => ({ medioConfigurado: () => true }));
// El envío ya cotizado: a domicilio y sin cargo. No cambia nada de la preventa.
const envioDePrueba = { id: "domicilio", forma: "domicilio", precio: 0, gratis: true, demora_dias_min: 3, demora_dias_max: 5, entrega_estimada: null, transporte: null, zipnova: null, costo: null };
vi.mock("../../api/_tienda/envios.js", async (original) => ({
  ...(await original<typeof import("../../api/_tienda/envios")>()),
  destinosSinCobertura: async () => [],
  cotizacionReciente: async () => [envioDePrueba],
  opcionesDeEnvio: async () => [envioDePrueba],
}));

const { crearPedido, editarPedido, PreventaSinAceptar } = await import("../../api/_tienda/checkout");

const producto = (id: number, stock: number, reservado = 0) => ({
  id,
  name: `Producto ${id}`,
  name_custom: null,
  name_original: null,
  sku: null,
  active: true,
  publicado: true,
  stock,
  stock_reserved: reservado,
  precio_final_ars: 100000,
  iva_rate: 21,
  weight_kg: 0,
  cost_price: 50,
  supplier_multiplier: 1,
  category_id: null,
});

const pedido = (items: Array<[number, number]>, aceptada?: string) => ({
  items: items.map(([product_id, quantity]) => ({ product_id, quantity })),
  comprador: { nombre: "Comprador de prueba", email: "comprador@example.com", telefono: "3415550000", documento: "30111222" },
  envio: { calle: "Calle", numero: "123", codigo_postal: "2000", localidad: "Rosario", provincia: "Santa Fe", opcion: "domicilio" },
  medio_pago: "transferencia" as const,
  ...(aceptada ? { preventa_aceptada: aceptada } : {}),
});
const delPanel = { envioAMano: 0, descuento: 0, avisarAlComprador: false };
const creada = (preventa: string | null) => ({ data: { id: 99, numero: "ORD-0099", token: "t".repeat(48), preventa_fecha: preventa }, error: null });
const nombres = () => estado.rpc.map((c) => c.nombre);
/** La compra de la tienda pública, sin sesión. */
const comprar = (p: ReturnType<typeof pedido>) => crearPedido(p, null);

beforeEach(() => {
  estado.rpc = [];
  estado.mails = [];
  estado.productos = [producto(1, 0), producto(2, 5)];
  estado.preventas = [{ id: 1, disponible: 5, fecha: FECHA }];
  estado.alCrear = creada(FECHA);
  estado.marcada = null;
  estado.pedidoGuardado = null;
  estado.lineasGuardadas = [];
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Compra en preventa desde el panel (sin cotizar envío)", () => {
  it("la carga con su función, marca la preventa y devuelve la fecha", async () => {
    estado.marcada = FECHA;
    const { resultado, faltantes } = await crearPedido(pedido([[1, 2]]), null, delPanel);
    expect(resultado).toEqual({ id: 99, numero: "ORD-0099", token: "t".repeat(48), preventa_fecha: FECHA });
    // En preventa no es un faltante: hay unidades en camino para cubrirlo.
    expect(faltantes).toEqual([]);
    expect(nombres()).toEqual(["tienda_preventa_de", "tienda_crear_pedido_panel", "tienda_marcar_preventa"]);
    const alCrear = estado.rpc.find((c) => c.nombre === "tienda_crear_pedido_panel")?.args ?? {};
    expect("p_preventa_aceptada" in alCrear).toBe(false);
    expect(estado.rpc.find((c) => c.nombre === "tienda_marcar_preventa")?.args).toEqual({ p_order_id: 99 });
  });

  it("sin preventa, lo que no tiene stock sigue siendo un faltante y el pedido queda sin fecha", async () => {
    estado.preventas = [];
    const { resultado, faltantes } = await crearPedido(pedido([[1, 2]]), null, delPanel);
    expect(resultado.preventa_fecha).toBeNull();
    expect(faltantes).toEqual([{ nombre: "Producto 1", cantidad: 2, disponible: 0 }]);
  });

  it("avisa cuando se piden más unidades que las que quedan en preventa", async () => {
    const { faltantes } = await crearPedido(pedido([[1, 6]]), null, delPanel);
    expect(faltantes).toEqual([{ nombre: "Producto 1", cantidad: 6, disponible: 5 }]);
  });
});

describe("Compra en preventa en la tienda", () => {
  it("con la fecha aceptada crea el pedido, lo devuelve con su fecha y lo dice en el mail", async () => {
    const { resultado, aviso } = await comprar(pedido([[1, 2], [2, 1]], FECHA));
    await aviso;
    expect(resultado).toEqual({ id: 99, numero: "ORD-0099", token: "t".repeat(48), preventa_fecha: FECHA });
    expect(nombres()).toEqual(["tienda_preventa_de", "tienda_crear_pedido_aceptando"]);
    expect(estado.rpc[1].args.p_preventa_aceptada).toBe(FECHA);
    expect(estado.mails).toHaveLength(1);
    expect(estado.mails[0]).toContain("Se despacha completa desde el 15 de enero de 2027");
  });

  it("haber aceptado una fecha más lejana también vale", async () => {
    const { resultado } = await comprar(pedido([[1, 1]], "2027-02-01"));
    expect(resultado.preventa_fecha).toBe(FECHA);
    expect(estado.rpc[1].args.p_preventa_aceptada).toBe("2027-02-01");
  });

  it("una compra con stock no pide nada y no menciona la preventa", async () => {
    estado.alCrear = creada(null);
    const { resultado, aviso } = await comprar(pedido([[2, 3]]));
    await aviso;
    expect(resultado.preventa_fecha).toBeNull();
    expect(estado.rpc[1]).toMatchObject({ nombre: "tienda_crear_pedido_aceptando", args: { p_preventa_aceptada: null } });
    expect(estado.mails[0]).not.toContain("preventa");
  });

  it("si la última unidad se vendió en el medio, la base frena y el comprador recibe la fecha", async () => {
    // El servidor leyó stock, pero al reservar el pedido quedó en preventa: la base no crea nada.
    estado.productos = [producto(1, 1)];
    estado.preventas = [];
    estado.alCrear = { data: null, error: { message: `PREVENTA_SIN_ACEPTAR:${FECHA}` } };
    const intento = comprar(pedido([[1, 1]]));
    await expect(intento).rejects.toBeInstanceOf(PreventaSinAceptar);
    await expect(intento).rejects.toMatchObject({ fecha: FECHA });
    expect(estado.mails).toEqual([]);
  });

  it("los demás errores de la base siguen saliendo como estaban", async () => {
    estado.alCrear = { data: null, error: { message: 'No queda stock suficiente de "Producto 1": quedan 0 unidades.' } };
    await expect(comprar(pedido([[1, 1]], FECHA))).rejects.toThrow("No queda stock suficiente");
  });
});

describe("Compra en preventa: lo que decide el servidor antes de crear", () => {
  it("sin la fecha aceptada no crea nada y devuelve la fecha real", async () => {
    const intento = comprar(pedido([[1, 1]]));
    await expect(intento).rejects.toBeInstanceOf(PreventaSinAceptar);
    await expect(intento).rejects.toMatchObject({ fecha: FECHA, message: expect.stringContaining("15 de enero de 2027") });
    expect(nombres()).not.toContain("tienda_crear_pedido_aceptando");
    expect(estado.mails).toEqual([]);
  });

  it("tampoco con una fecha anterior a la real", async () => {
    await expect(comprar(pedido([[1, 1]], "2027-01-10"))).rejects.toBeInstanceOf(PreventaSinAceptar);
    expect(nombres()).not.toContain("tienda_crear_pedido_aceptando");
  });

  it("no vende más unidades que las que quedan en preventa", async () => {
    await expect(comprar(pedido([[1, 6]], FECHA))).rejects.toThrow('No quedan tantas unidades en preventa de "Producto 1": quedan 5.');
  });

  it("mientras queda stock, no completa el pedido con la preventa", async () => {
    estado.productos = [producto(1, 2)];
    await expect(comprar(pedido([[1, 3]], FECHA))).rejects.toThrow('No queda stock suficiente de "Producto 1": quedan 2 unidades.');
  });

  it("sin stock ni preventa, no se vende", async () => {
    estado.preventas = [];
    await expect(comprar(pedido([[1, 1]], FECHA))).rejects.toThrow('No queda stock suficiente de "Producto 1": quedan 0 unidades.');
  });

  it("no toma como preventa una respuesta de la base que no lo es", async () => {
    estado.preventas = [{ id: 1, disponible: 5, fecha: "pronto" }, { id: 1, disponible: 0, fecha: FECHA }];
    await expect(comprar(pedido([[1, 1]], FECHA))).rejects.toThrow("No queda stock suficiente");
  });
});

describe("Compra en preventa: validación y correos", () => {
  it("el pedido acepta la fecha solo si es una fecha", () => {
    expect(pedidoDeLaTiendaSchema.safeParse(pedido([[1, 1]], FECHA)).success).toBe(true);
    expect(pedidoDeLaTiendaSchema.safeParse(pedido([[1, 1]])).success).toBe(true);
    expect(pedidoDeLaTiendaSchema.safeParse({ ...pedido([[1, 1]]), preventa_aceptada: "2027-02-30" }).success).toBe(false);
    expect(pedidoDeLaTiendaSchema.safeParse({ ...pedido([[1, 1]]), preventa_aceptada: true }).success).toBe(false);
  });

  const compra = { numero: "ORD-0099", nombre: "Ana", lineas: [{ nombre: "Monitor", cantidad: 1, precioFinal: 100000 }], subtotal: 100000, envio: 0, descuento: 0, total: 100000, medioPago: "transferencia", enlace: "https://teqo.com.ar/compra/99?t=x" };

  it("la compra recibida dice desde cuándo se despacha la preventa", () => {
    const conPreventa = compraRecibidaHTML({ ...compra, preventaFecha: FECHA });
    expect(conPreventa).toContain("Compra en preventa.");
    expect(conPreventa).toContain("Se despacha completa desde el 15 de enero de 2027");
    expect(compraRecibidaHTML(compra)).not.toContain("preventa");
    expect(compraRecibidaHTML({ ...compra, preventaFecha: null })).not.toContain("preventa");
  });

  it("el pago acreditado de una preventa no dice que ya se está preparando", () => {
    const pago = { numero: "ORD-0099", nombre: "Ana", total: 100000, demora: "Llega en 3 días hábiles desde el despacho.", enlace: "https://teqo.com.ar/compra/99?t=x" };
    const conPreventa = pagoAcreditadoHTML({ ...pago, preventaFecha: FECHA });
    expect(conPreventa).toContain("Se despacha completa desde el 15 de enero de 2027");
    expect(conPreventa).not.toContain("Ya empezamos a prepararla");
    expect(conPreventa).toContain("desde el despacho");
    const normal = pagoAcreditadoHTML(pago);
    expect(normal).toContain("Ya empezamos a prepararla.");
    expect(normal).not.toContain("preventa");
  });
});

describe("Editar desde el panel un pedido con preventa", () => {
  const opciones = { envioAMano: 0, descuento: 0, avisarAlComprador: false };
  beforeEach(() => {
    // El pedido tenía 2 del producto 1 en preventa y 1 del producto 2, de stock.
    estado.productos = [producto(1, 0, 2), producto(2, 5, 1), producto(3, 0)];
    estado.preventas = [{ id: 1, disponible: 3, fecha: "2027-02-20" }, { id: 3, disponible: 4, fecha: "2027-03-01" }];
    estado.lineasGuardadas = [{ product_id: 1, quantity: 2, preventa_fecha: FECHA }, { product_id: 2, quantity: 1, preventa_fecha: null }, { product_id: null, quantity: 1, preventa_fecha: null }];
    estado.pedidoGuardado = { id: 7, status: "pendiente_pago", origen: "tienda", shipping_cost: 0, envio_demora_dias_min: 3, envio_demora_dias_max: 5, envio_detalle: {} };
    estado.marcada = "2027-03-01";
  });
  const conservado = () => estado.rpc.find((c) => c.nombre === "tienda_marcar_preventa")?.args;

  it("conserva la fecha prometida y deja normal lo que era normal", async () => {
    const r = await editarPedido(7, pedido([[1, 2], [2, 1], [3, 1]]), opciones);
    // El producto 3 es nuevo en el pedido: no va en la lista y lo evalúa la base.
    expect(conservado()).toEqual({ p_order_id: 7, p_conservar: { "1": FECHA, "2": null } });
    expect(r.preventa_fecha).toBe("2027-03-01");
    expect(r.faltantes).toEqual([]);
    expect(nombres().indexOf("tienda_marcar_preventa")).toBeGreaterThan(nombres().indexOf("tienda_editar_pedido"));
  });

  it("lo que ya estaba en preventa conserva su fecha aunque sume unidades", async () => {
    await editarPedido(7, pedido([[1, 4], [2, 1]]), opciones);
    expect(conservado()).toEqual({ p_order_id: 7, p_conservar: { "1": FECHA, "2": null } });
  });

  it("una línea normal que suma unidades se evalúa de nuevo", async () => {
    await editarPedido(7, pedido([[1, 2], [2, 3]]), opciones);
    expect(conservado()).toEqual({ p_order_id: 7, p_conservar: { "1": FECHA } });
  });

  it("al editar, lo que el pedido ya tenía en preventa vuelve a contar como disponible", async () => {
    // Quedan 3 en preventa más las 2 que ya tenía este pedido: 5 se pueden, 6 no.
    expect((await editarPedido(7, pedido([[1, 5]]), opciones)).faltantes).toEqual([]);
    expect((await editarPedido(7, pedido([[1, 6]]), opciones)).faltantes).toEqual([{ nombre: "Producto 1", cantidad: 6, disponible: 5 }]);
  });
});
