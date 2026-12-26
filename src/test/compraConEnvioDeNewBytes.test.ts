import { beforeEach, describe, expect, it, vi } from "vitest";

// ── Base y correo de mentira: lo justo para crear un pedido con el envío que cotizó New Bytes. Datos inventados. ──
const estado = {
  rpc: [] as Array<{ nombre: string; args: Record<string, unknown> }>,
  cambios: [] as Array<{ tabla: string; cambio: Record<string, unknown> }>,
  productos: [] as Array<Record<string, unknown>>,
  envio: null as Record<string, unknown> | null,
};

function consulta(tabla: string) {
  const resultado = () => {
    if (tabla === "medios_de_pago") return { data: { activo: true, margen_porcentaje: 0 }, error: null };
    if (tabla === "products") return { data: estado.productos, error: null };
    if (tabla === "tienda_configuracion") return { data: [{ clave: "redondeo_pesos", valor: 10 }], error: null };
    if (tabla === "product_suppliers") return { data: [], error: null };
    return { data: null, error: null };
  };
  const cadena: Record<string, unknown> = {};
  for (const metodo of ["select", "eq", "in", "delete"]) cadena[metodo] = () => cadena;
  cadena.update = (cambio: Record<string, unknown>) => {
    estado.cambios.push({ tabla, cambio });
    return cadena;
  };
  cadena.maybeSingle = async () => resultado();
  cadena.then = (alResolver: (v: unknown) => unknown) => Promise.resolve(resultado()).then(alResolver);
  return cadena;
}

vi.mock("../../api/_shared/supabaseServer.js", () => ({
  getSupabaseAdmin: () => ({
    from: consulta,
    rpc: async (nombre: string, args: Record<string, unknown>) => {
      if (nombre === "dolar_vigente") return { data: 1500, error: null };
      estado.rpc.push({ nombre, args });
      if (nombre === "tienda_preventa_de") return { data: [], error: null };
      return { data: { id: 41, numero: "ORD-0041", token: "t".repeat(48), preventa_fecha: null }, error: null };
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
// El envío ya cotizado: lo que la cotización dejó guardada un momento antes, con su costo y lo que cotizó New Bytes.
vi.mock("../../api/_tienda/envios.js", async (original) => ({
  ...(await original<typeof import("../../api/_tienda/envios")>()),
  destinosSinCobertura: async () => [],
  cotizacionReciente: async () => (estado.envio ? [estado.envio] : null),
  opcionesDeEnvio: async () => (estado.envio ? [estado.envio] : []),
}));

const { crearPedido } = await import("../../api/_tienda/checkout");
const { MENSAJE_ENVIO_CAMBIO } = await import("../../api/_tienda/envios");

const deNewBytes = { transporte_id: 4069, transporte: "A domicilio por Entregar", costo: 27_101, estimada: false };
const envioCotizado = (extra: Record<string, unknown> = {}) => ({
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
  new_bytes: deNewBytes,
  ...extra,
});

const pedido = (precioVisto?: number) => ({
  items: [{ product_id: 1, quantity: 1 }],
  comprador: { nombre: "Comprador de prueba", email: "comprador@example.com", telefono: "3415550000", documento: "30111222" },
  envio: { calle: "Calle", numero: "123", codigo_postal: "4400", localidad: "Salta", provincia: "Salta", opcion: "domicilio", ...(precioVisto === undefined ? {} : { precio_visto: precioVisto }) },
  medio_pago: "transferencia" as const,
});

const alCrear = () => estado.rpc.find((c) => c.nombre === "tienda_crear_pedido_aceptando")?.args ?? null;
const detalleGuardado = () => estado.cambios.find((c) => c.tabla === "orders" && "envio_detalle" in c.cambio)?.cambio.envio_detalle as Record<string, unknown> | undefined;

beforeEach(() => {
  estado.rpc = [];
  estado.cambios = [];
  estado.envio = envioCotizado();
  estado.productos = [
    {
      id: 1,
      name: "Gabinete de prueba",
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

describe("Compra con el envío cotizado por New Bytes", () => {
  it("cobra el envío cotizado y deja en el pedido el costo y el transporte que cotizó New Bytes", async () => {
    const { resultado, aviso } = await crearPedido(pedido(27_110), null);
    await aviso;
    expect(resultado.numero).toBe("ORD-0041");
    const args = alCrear();
    expect(args?.p_envio_costo).toBe(27_110);
    expect(Number(args?.p_total) - Number(args?.p_subtotal)).toBe(27_110);
    expect(args).toMatchObject({ p_envio_demora_min: 4, p_envio_demora_max: 6 });
    expect(detalleGuardado()).toMatchObject({ opcion: "domicilio", transporte: null, zipnova: null, costo: 27_101, new_bytes: deNewBytes });
  });

  it("si el comprador vio otro precio de envío (la tarifa plana de antes), no se crea nada y vuelve a elegir", async () => {
    await expect(crearPedido(pedido(9_000), null)).rejects.toThrow(MENSAJE_ENVIO_CAMBIO);
    expect(alCrear()).toBeNull();
    expect(estado.cambios).toEqual([]);
  });

  it("si no hay envío a ese destino, no se crea el pedido", async () => {
    estado.envio = null;
    await expect(crearPedido(pedido(), null)).rejects.toThrow(/No pudimos cotizar el envío/);
    expect(alCrear()).toBeNull();
  });

  it("un envío sin cotización de New Bytes no guarda nada de New Bytes", async () => {
    estado.envio = envioCotizado({ precio: 9_000, costo: 9_000, new_bytes: undefined });
    const { aviso } = await crearPedido(pedido(9_000), null);
    await aviso;
    expect(alCrear()?.p_envio_costo).toBe(9_000);
    expect(detalleGuardado()).toMatchObject({ costo: 9_000 });
    expect(detalleGuardado()).not.toHaveProperty("new_bytes");
  });
});
