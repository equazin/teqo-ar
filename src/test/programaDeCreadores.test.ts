import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoDeLaTiendaSchema, pedidoDelPanelSchema } from "../../api/_shared/schemas";
import { codigoDeCreadorRecordado, limpiarCodigo, olvidarCodigoDeCreador, recordarCodigoDeCreador } from "@/lib/tienda/creadores";

// ── Base falsa: lo justo para crearPedido y editarPedido con un código de creador ──
// Los números son inventados para que las cuentas se sigan de memoria: un producto que cuesta 100.000 sin IVA (121.000
// con IVA), 20 % de margen con transferencia y 50 % en cuotas. Contado: 145.200. En cuotas: 181.500.
const registro: { rpc: string[]; updates: Array<Record<string, unknown>>; pasos: string[] } = { rpc: [], updates: [], pasos: [] };
const producto = (cambios: Record<string, unknown> = {}) => ({
  id: 9001,
  name: "Producto",
  name_custom: "Producto de prueba",
  name_original: null,
  sku: null,
  active: true,
  publicado: true,
  stock: 50,
  stock_reserved: 0,
  precio_final_ars: 121000,
  precio_lista_ars: null,
  iva_rate: 21,
  weight_kg: 0,
  cost_price: 100,
  supplier_multiplier: 1,
  category_id: 45,
  ...cambios,
});
const MEDIOS = [
  { id: "transferencia", activo: true, margen_porcentaje: 20 },
  { id: "mercadopago_cuotas", activo: true, margen_porcentaje: 50 },
  // Apagado y más barato: no cuenta para el precio de contado.
  { id: "mobbex", activo: false, margen_porcentaje: 5 },
];
const salvador = { id: "c0ffee00-0000-4000-8000-000000000001", email: "salva@example.com", codigo: "SALVA", modalidad: "credito", porcentaje_credito: 3, porcentaje_comision: 2, activo: true };

let creadores: Array<Record<string, unknown>> = [];
let productos: Array<Record<string, unknown>> = [];
let reglas: Record<string, unknown> = {};
let programaActivo = true;
let fallaLaLecturaDelCreador = false;
let fallanLosMedios = false;
/** Cuántas veces seguidas falla la lectura de los medios activos antes de andar. */
let fallosDeLosMedios = 0;
/** El pedido no acepta que le guarden un monto (como si faltara la columna); sin monto, sí. */
let fallaElGuardadoDelMonto = false;
let pedidoGuardado: Record<string, unknown> | null = null;

function consulta(tabla: string) {
  const filtros: Record<string, unknown> = {};
  let cambiosDelUpdate: Record<string, unknown> | null = null;
  const resultado = (uno: boolean) => {
    if (tabla === "orders" && cambiosDelUpdate) {
      return fallaElGuardadoDelMonto && typeof cambiosDelUpdate.creador_base === "number" ? { data: null, error: { message: "no se pudo guardar el monto" } } : { data: [], error: null };
    }
    if (tabla === "medios_de_pago") {
      if (uno) return { data: MEDIOS.find((m) => m.id === filtros.id) ?? null, error: null };
      registro.pasos.push("medios activos");
      if (fallanLosMedios) return { data: null, error: { message: "sin conexión" } };
      if (fallosDeLosMedios > 0) {
        fallosDeLosMedios -= 1;
        return { data: null, error: { message: "sin conexión" } };
      }
      return { data: MEDIOS.filter((m) => filtros.activo === undefined || m.activo === filtros.activo), error: null };
    }
    if (tabla === "products") return { data: productos, error: null };
    if (tabla === "tienda_configuracion") {
      if (filtros.clave === "programa_de_creadores") return { data: { valor: { activo: programaActivo, ...reglas } }, error: null };
      return { data: [{ clave: "redondeo_pesos", valor: 10 }], error: null };
    }
    if (tabla === "creadores") {
      if (fallaLaLecturaDelCreador) return { data: null, error: { message: "sin conexión" } };
      const fila = creadores.find((c) => c.codigo === filtros.codigo && (filtros.activo === undefined || c.activo === filtros.activo));
      return { data: fila ?? null, error: null };
    }
    if (tabla === "coupons") return { data: null, error: null };
    if (tabla === "orders" && uno) return { data: pedidoGuardado, error: null };
    return { data: [], error: null };
  };
  const cadena: Record<string, unknown> = {};
  for (const metodo of ["select", "in", "delete"]) cadena[metodo] = () => cadena;
  cadena.eq = (columna: string, valor: unknown) => {
    filtros[columna] = valor;
    return cadena;
  };
  cadena.update = (cambios: Record<string, unknown>) => {
    if (tabla === "orders") registro.updates.push(cambios);
    cambiosDelUpdate = cambios;
    return cadena;
  };
  cadena.maybeSingle = async () => resultado(true);
  cadena.then = (ok: (v: unknown) => unknown) => Promise.resolve(resultado(false)).then(ok);
  return cadena;
}

vi.mock("../../api/_shared/supabaseServer.js", () => ({
  getSupabaseAdmin: () => ({
    from: consulta,
    rpc: async (nombre: string) => {
      if (nombre === "dolar_vigente") return { data: 1000, error: null };
      registro.rpc.push(nombre);
      registro.pasos.push(nombre);
      return { data: { id: 99, numero: "ORD-0099", token: "t".repeat(48) }, error: null };
    },
  }),
}));
vi.mock("../../api/_shared/mailer.js", () => ({
  createMailerTransport: () => ({ sendMail: async () => ({}) }),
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

const { baseDelCreador, crearPedido, editarPedido, esUnErrorDelComprador, reglasDeCreadores } = await import("../../api/_tienda/checkout");

const base = {
  items: [{ product_id: 9001, quantity: 1 }],
  comprador: { nombre: "Comprador de prueba", email: "comprador@example.com", telefono: "3415550000", documento: "30111222" },
  envio: { calle: "Calle", numero: "123", codigo_postal: "2000", localidad: "Rosario", provincia: "Santa Fe", opcion: "domicilio" },
  medio_pago: "transferencia" as const,
};
const panel = { envioAMano: 0, descuento: 0, avisarAlComprador: false };
const delCreador = (cambios: Record<string, unknown> = {}) => ({ creador_id: salvador.id, creador_modalidad: "credito", creador_porcentaje: 3, creador_base: 145200, creador_sin_comision: 0, ...cambios });
const guardadoDelCreador = () => registro.updates.find((u) => "creador_id" in u || "creador_base" in u);

beforeEach(() => {
  registro.rpc = [];
  registro.updates = [];
  registro.pasos = [];
  creadores = [salvador];
  productos = [producto()];
  reglas = {};
  programaActivo = true;
  fallaLaLecturaDelCreador = false;
  fallanLosMedios = false;
  fallosDeLosMedios = 0;
  fallaElGuardadoDelMonto = false;
  pedidoGuardado = null;
  vi.restoreAllMocks();
});

describe("código de creador en la compra", () => {
  it("el checkout acepta el código y el panel no lo pide", () => {
    expect(pedidoDeLaTiendaSchema.parse({ ...base, codigo_creador: " salva " }).codigo_creador).toBe("salva");
    expect("codigo_creador" in pedidoDelPanelSchema.shape).toBe(false);
  });

  it("guarda el creador con la modalidad y el porcentaje del momento, y sobre cuánto suma", async () => {
    await crearPedido({ ...base, codigo_creador: "salva" }, null, panel);
    expect(registro.rpc).toContain("tienda_crear_pedido_panel");
    expect(registro.updates).toContainEqual(delCreador());
  });

  it("con comisión guarda el porcentaje de la comisión", async () => {
    creadores = [{ ...salvador, modalidad: "comision" }];
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.updates).toContainEqual(delCreador({ creador_modalidad: "comision", creador_porcentaje: 2 }));
  });

  it("sin código no guarda ningún creador", async () => {
    await crearPedido(base, null, panel);
    expect(guardadoDelCreador()).toBeUndefined();
  });

  it("el creador no suma por sus propias compras, ni con otro email en la compra si entra con su cuenta", async () => {
    await expect(crearPedido({ ...base, comprador: { ...base.comprador, email: "Salva@Example.com" }, codigo_creador: "SALVA" }, null, panel)).rejects.toThrow("tus propias compras");
    await expect(crearPedido({ ...base, codigo_creador: "SALVA" }, { id: "u1", email: "salva@example.com" }, panel)).rejects.toThrow("tus propias compras");
    expect(registro.rpc).not.toContain("tienda_crear_pedido_panel");
  });

  it("el aviso del código propio le llega a quien compra, y un error interno no", () => {
    expect(esUnErrorDelComprador("Ese es tu código de creador: tus propias compras no suman. Dejalo vacío para seguir.")).toBe(true);
    expect(esUnErrorDelComprador("Ese es un código de creador, no un cupón: cargalo en Código de creador.")).toBe(true);
    expect(esUnErrorDelComprador("connection terminated unexpectedly")).toBe(false);
  });

  it("si cargan el código del creador como cupón, le dice dónde va", async () => {
    await expect(crearPedido({ ...base, cupon: "salva" }, null, panel)).rejects.toThrow("cargalo en Código de creador");
  });
});

describe("un código que ya no vale no frena la compra", () => {
  it("un código que no existe: la compra se crea sin creador", async () => {
    await crearPedido({ ...base, codigo_creador: "NOEXISTE" }, null, panel);
    expect(registro.rpc).toContain("tienda_crear_pedido_panel");
    expect(guardadoDelCreador()).toBeUndefined();
  });

  it("un código mal escrito: la compra se crea sin creador", async () => {
    await crearPedido({ ...base, codigo_creador: "sal va!" }, null, panel);
    expect(registro.rpc).toContain("tienda_crear_pedido_panel");
    expect(guardadoDelCreador()).toBeUndefined();
  });

  it("un código más largo que cualquier código real tampoco la frena", async () => {
    const pedido = pedidoDeLaTiendaSchema.parse({ ...base, codigo_creador: "A".repeat(40) });
    await crearPedido({ ...base, codigo_creador: pedido.codigo_creador }, null, panel);
    expect(registro.rpc).toContain("tienda_crear_pedido_panel");
    expect(guardadoDelCreador()).toBeUndefined();
  });

  it("un creador en pausa o el programa apagado no suman, y la compra sigue", async () => {
    creadores = [{ ...salvador, activo: false }];
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    creadores = [salvador];
    programaActivo = false;
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.rpc.filter((r) => r === "tienda_crear_pedido_panel")).toHaveLength(2);
    expect(guardadoDelCreador()).toBeUndefined();
  });

  it("si no se puede leer el creador, la compra sigue sin creador", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fallaLaLecturaDelCreador = true;
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.rpc).toContain("tienda_crear_pedido_panel");
    expect(guardadoDelCreador()).toBeUndefined();
    expect(error).toHaveBeenCalled();
  });

  it("si no se puede calcular el monto, guarda el creador igual y la base usa lo pagado en productos", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fallanLosMedios = true;
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.updates).toContainEqual(delCreador({ creador_base: null, creador_sin_comision: null }));
    expect(error).toHaveBeenCalled();
  });

  it("si la lectura de los medios falla una vez, la intenta de nuevo y guarda el monto", async () => {
    fallosDeLosMedios = 1;
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.updates).toContainEqual(delCreador());
  });

  it("el monto se calcula antes de crear el pedido: después solo se guarda", async () => {
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.pasos.indexOf("medios activos")).toBeGreaterThanOrEqual(0);
    expect(registro.pasos.indexOf("medios activos")).toBeLessThan(registro.pasos.indexOf("tienda_crear_pedido_panel"));
    expect(registro.pasos.lastIndexOf("medios activos")).toBeLessThan(registro.pasos.indexOf("tienda_crear_pedido_panel"));
  });

  it("si el pedido no acepta el monto, guarda al menos de quién es la venta", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fallaElGuardadoDelMonto = true;
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.rpc).toContain("tienda_crear_pedido_panel");
    expect(registro.updates).toContainEqual({ creador_id: salvador.id, creador_modalidad: "credito", creador_porcentaje: 3 });
    expect(error).toHaveBeenCalled();
  });
});

describe("sobre cuánto suma una compra", () => {
  it("pagar en cuotas no suma más: cuenta el precio de contado", async () => {
    await crearPedido({ ...base, medio_pago: "mercadopago_cuotas" as const, codigo_creador: "SALVA" }, null, panel);
    expect(registro.updates).toContainEqual(delCreador({ creador_base: 145200 }));
  });

  it("un descuento baja lo que suma en la misma proporción", async () => {
    // 14.520 de descuento sobre 145.200: un 10 %.
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, { ...panel, descuento: 14520 });
    expect(registro.updates).toContainEqual(delCreador({ creador_base: 130680 }));
  });

  it("un producto con hasta 5 % de oferta suma, a su precio de contado con la oferta", async () => {
    productos = [producto({ precio_lista_ars: 121000, precio_final_ars: 114950 })];
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.updates).toContainEqual(delCreador({ creador_base: 137940 }));
  });

  it("un producto con más oferta que la permitida no suma, y el resto del pedido sí", async () => {
    productos = [producto(), producto({ id: 9002, precio_lista_ars: 121000, precio_final_ars: 111320 })];
    const items = [
      { product_id: 9001, quantity: 2 },
      { product_id: 9002, quantity: 1 },
    ];
    await crearPedido({ ...base, items, codigo_creador: "SALVA" }, null, panel);
    expect(registro.updates).toContainEqual(delCreador({ creador_base: 290400, creador_sin_comision: 1 }));
  });

  it("la oferta máxima sale de las reglas del programa", async () => {
    reglas = { oferta_maxima: 10 };
    productos = [producto({ precio_lista_ars: 121000, precio_final_ars: 111320 })];
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.updates).toContainEqual(delCreador({ creador_base: 133580 }));
  });

  it("la red de seguridad: si el producto casi no deja ganancia, no suma", async () => {
    // Cuesta 143.990 con IVA y a contado sale 145.200: la comisión se llevaría más de lo que deja.
    productos = [producto({ cost_price: 119 })];
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.updates).toContainEqual(delCreador({ creador_base: 0, creador_sin_comision: 1 }));
  });

  it("sin costo cargado la red de seguridad no se aplica", async () => {
    productos = [producto({ cost_price: null })];
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.updates).toContainEqual(delCreador());
  });

  it("al editar un pedido con creador se vuelve a calcular, con el porcentaje que guardó el pedido", async () => {
    pedidoGuardado = { id: 99, status: "pendiente_pago", origen: "tienda", shipping_cost: 0, envio_demora_dias_min: null, envio_demora_dias_max: null, envio_detalle: null, creador_id: salvador.id, creador_porcentaje: 3 };
    await editarPedido(99, { ...base, items: [{ product_id: 9001, quantity: 3 }] }, panel);
    expect(registro.rpc).toContain("tienda_editar_pedido");
    expect(registro.updates).toContainEqual({ creador_base: 435600, creador_sin_comision: 0 });
  });

  it("si al editar no se puede guardar el monto nuevo, no queda el de antes", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    pedidoGuardado = { id: 99, status: "pendiente_pago", origen: "tienda", shipping_cost: 0, envio_demora_dias_min: null, envio_demora_dias_max: null, envio_detalle: null, creador_id: salvador.id, creador_porcentaje: 3 };
    fallaElGuardadoDelMonto = true;
    await editarPedido(99, { ...base, items: [{ product_id: 9001, quantity: 3 }] }, panel);
    expect(registro.updates).toContainEqual({ creador_base: null, creador_sin_comision: null });
    expect(error).toHaveBeenCalled();
  });

  it("al editar un pedido sin creador no guarda nada del programa", async () => {
    pedidoGuardado = { id: 99, status: "pendiente_pago", origen: "tienda", shipping_cost: 0, envio_demora_dias_min: null, envio_demora_dias_max: null, envio_detalle: null, creador_id: null, creador_porcentaje: null };
    await editarPedido(99, base, panel);
    expect(guardadoDelCreador()).toBeUndefined();
  });
});

describe("la cuenta del monto, producto por producto", () => {
  const datos = { porcentaje: 3, margenDeContado: 20, redondeo: 10, subtotal: 0, descuento: 0, ofertaMaxima: 5, topeSobreGanancia: 60 };
  const linea = (cambios: Record<string, unknown> = {}) => ({ precioBase: 121000, precioDeLista: null, cantidad: 1, cobrado: 181500, costoConIva: 121000, ...cambios });

  it("redondea el precio de contado como la tienda y nunca cuenta más que lo cobrado", () => {
    // 8.333 con 20 % da 9.999,6: la tienda lo muestra en 10.000.
    expect(baseDelCreador([linea({ precioBase: 8333, cobrado: 12500, costoConIva: null })], { ...datos, subtotal: 12500 })).toEqual({ base: 10000, sinComision: 0 });
    expect(baseDelCreador([linea({ cobrado: 140000 })], { ...datos, subtotal: 140000 })).toEqual({ base: 140000, sinComision: 0 });
  });

  it("los servicios no suman, pero sí reparten el descuento", () => {
    // 145.200 de producto y 54.800 de servicios: 200.000. Un descuento de 20.000 es el 10 % de todo.
    expect(baseDelCreador([linea()], { ...datos, subtotal: 200000, descuento: 20000 })).toEqual({ base: 130680, sinComision: 0 });
  });

  it("un descuento que cubre todo deja el monto en cero", () => {
    expect(baseDelCreador([linea()], { ...datos, subtotal: 145200, descuento: 145200 })).toEqual({ base: 0, sinComision: 0 });
  });

  it("una oferta justo en el límite suma aunque el redondeo la haya bajado unos pesos", () => {
    // 5 % de 9.990 es 9.490,5 y la tienda lo deja en 9.490: sigue siendo una oferta del 5 %.
    const enElLimite = linea({ precioBase: 9490, precioDeLista: 9990, cobrado: 14240, costoConIva: null });
    expect(baseDelCreador([enElLimite], { ...datos, subtotal: 14240 })).toEqual({ base: 11390, sinComision: 0 });
    expect(baseDelCreador([{ ...enElLimite, precioBase: 9480 }], { ...datos, subtotal: 14240 })).toEqual({ base: 0, sinComision: 1 });
  });

  it("el tope sobre la ganancia sale de las reglas", () => {
    // A contado sale 145.200. Si cuesta 139.000 deja 6.200 y la comisión es 4.356: el 70 % de lo que deja.
    const ajustado = linea({ costoConIva: 139000 });
    expect(baseDelCreador([ajustado], { ...datos, subtotal: 181500 })).toEqual({ base: 0, sinComision: 1 });
    expect(baseDelCreador([ajustado], { ...datos, subtotal: 181500, topeSobreGanancia: 80 })).toEqual({ base: 145200, sinComision: 0 });
  });

  it("vendido por debajo del costo no suma", () => {
    expect(baseDelCreador([linea({ costoConIva: 150000 })], { ...datos, subtotal: 181500 })).toEqual({ base: 0, sinComision: 1 });
  });

  it("las reglas tienen valores por defecto y límites, como en la base", () => {
    expect(reglasDeCreadores(null)).toEqual({ ofertaMaxima: 5, topeSobreGanancia: 60 });
    expect(reglasDeCreadores({ oferta_maxima: "7.5", tope_sobre_ganancia: 40 })).toEqual({ ofertaMaxima: 7.5, topeSobreGanancia: 40 });
    expect(reglasDeCreadores({ oferta_maxima: 0, tope_sobre_ganancia: 0 })).toEqual({ ofertaMaxima: 0, topeSobreGanancia: 1 });
    expect(reglasDeCreadores({ oferta_maxima: 500, tope_sobre_ganancia: "mucho" })).toEqual({ ofertaMaxima: 100, topeSobreGanancia: 60 });
  });
});

describe("el código que llega en el enlace del creador", () => {
  beforeEach(() => olvidarCodigoDeCreador());

  it("limpia lo que se escribe", () => {
    expect(limpiarCodigo(" salva-2026 ")).toBe("SALVA2026");
  });

  it("queda recordado 30 días y después se olvida", () => {
    const ahora = Date.UTC(2026, 11, 23);
    recordarCodigoDeCreador("salva", ahora);
    expect(codigoDeCreadorRecordado(ahora + 29 * 86_400_000)).toBe("SALVA");
    expect(codigoDeCreadorRecordado(ahora + 31 * 86_400_000)).toBe("");
    expect(codigoDeCreadorRecordado(ahora)).toBe("");
  });

  it("ignora un código demasiado corto", () => {
    recordarCodigoDeCreador("ab");
    expect(codigoDeCreadorRecordado()).toBe("");
  });
});
