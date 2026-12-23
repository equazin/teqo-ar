import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoDeLaTiendaSchema, pedidoDelPanelSchema } from "../../api/_shared/schemas";
import { codigoDeCreadorRecordado, limpiarCodigo, olvidarCodigoDeCreador, recordarCodigoDeCreador } from "@/lib/tienda/creadores";

// ── Base falsa: lo justo para crearPedido con un código de creador ─────────
const registro: { rpc: string[]; updates: Array<Record<string, unknown>> } = { rpc: [], updates: [] };
let creadores: Array<Record<string, unknown>> = [];
let programaActivo = true;

function consulta(tabla: string) {
  const filtros: Record<string, unknown> = {};
  const resultado = () => {
    if (tabla === "medios_de_pago") return { data: { activo: true, margen_porcentaje: 12 }, error: null };
    if (tabla === "products")
      return {
        data: [
          { id: 3016, name: "CPU", name_custom: "Procesador", name_original: null, sku: null, active: true, publicado: true, stock: 96, stock_reserved: 0, precio_final_ars: 344710, iva_rate: 10.5, weight_kg: 0, cost_price: 188.49, supplier_multiplier: 1, category_id: 45 },
        ],
        error: null,
      };
    if (tabla === "tienda_configuracion") {
      if (filtros.clave === "programa_de_creadores") return { data: { valor: { activo: programaActivo } }, error: null };
      return { data: [{ clave: "redondeo_pesos", valor: 10 }], error: null };
    }
    if (tabla === "creadores") {
      const fila = creadores.find((c) => c.codigo === filtros.codigo && (filtros.activo === undefined || c.activo === filtros.activo));
      return { data: fila ?? null, error: null };
    }
    if (tabla === "coupons") return { data: null, error: null };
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
    return cadena;
  };
  cadena.maybeSingle = async () => resultado();
  cadena.then = (ok: (v: unknown) => unknown) => Promise.resolve(resultado()).then(ok);
  return cadena;
}

vi.mock("../../api/_shared/supabaseServer.js", () => ({
  getSupabaseAdmin: () => ({
    from: consulta,
    rpc: async (nombre: string) => {
      if (nombre === "dolar_vigente") return { data: 1655, error: null };
      registro.rpc.push(nombre);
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

const { crearPedido } = await import("../../api/_tienda/checkout");

const base = {
  items: [{ product_id: 3016, quantity: 1 }],
  comprador: { nombre: "Comprador de prueba", email: "comprador@example.com", telefono: "3415550000", documento: "30111222" },
  envio: { calle: "Calle", numero: "123", codigo_postal: "2000", localidad: "Rosario", provincia: "Santa Fe", opcion: "domicilio" },
  medio_pago: "transferencia" as const,
};
const panel = { envioAMano: 0, descuento: 0, avisarAlComprador: false };
const salvador = { id: "c0ffee00-0000-4000-8000-000000000001", email: "salva@example.com", codigo: "SALVA", modalidad: "credito", porcentaje_credito: 3, porcentaje_comision: 2, activo: true };

describe("código de creador en la compra", () => {
  beforeEach(() => {
    registro.rpc = [];
    registro.updates = [];
    creadores = [salvador];
    programaActivo = true;
  });

  it("el checkout acepta el código y el panel no lo pide", () => {
    expect(pedidoDeLaTiendaSchema.parse({ ...base, codigo_creador: " salva " }).codigo_creador).toBe("salva");
    expect("codigo_creador" in pedidoDelPanelSchema.shape).toBe(false);
  });

  it("guarda el creador con la modalidad y el porcentaje del momento", async () => {
    await crearPedido({ ...base, codigo_creador: "salva" }, null, panel);
    expect(registro.rpc).toContain("tienda_crear_pedido_panel");
    expect(registro.updates).toContainEqual({ creador_id: salvador.id, creador_modalidad: "credito", creador_porcentaje: 3 });
  });

  it("con comisión guarda el porcentaje de la comisión", async () => {
    creadores = [{ ...salvador, modalidad: "comision" }];
    await crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel);
    expect(registro.updates).toContainEqual({ creador_id: salvador.id, creador_modalidad: "comision", creador_porcentaje: 2 });
  });

  it("sin código no guarda ningún creador", async () => {
    await crearPedido(base, null, panel);
    expect(registro.updates.some((u) => "creador_id" in u)).toBe(false);
  });

  it("un código que no existe frena la compra antes de crearla", async () => {
    await expect(crearPedido({ ...base, codigo_creador: "NOEXISTE" }, null, panel)).rejects.toThrow("código de creador no existe");
    expect(registro.rpc).not.toContain("tienda_crear_pedido_panel");
  });

  it("un creador en pausa o el programa apagado no suman", async () => {
    creadores = [{ ...salvador, activo: false }];
    await expect(crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel)).rejects.toThrow("no está activo");
    creadores = [salvador];
    programaActivo = false;
    await expect(crearPedido({ ...base, codigo_creador: "SALVA" }, null, panel)).rejects.toThrow("no está activo");
  });

  it("el creador no suma por sus propias compras, ni con otro email en la compra si entra con su cuenta", async () => {
    await expect(crearPedido({ ...base, comprador: { ...base.comprador, email: "Salva@Example.com" }, codigo_creador: "SALVA" }, null, panel)).rejects.toThrow("tus propias compras");
    await expect(crearPedido({ ...base, codigo_creador: "SALVA" }, { id: "u1", email: "salva@example.com" }, panel)).rejects.toThrow("tus propias compras");
    expect(registro.rpc).not.toContain("tienda_crear_pedido_panel");
  });

  it("si cargan el código del creador como cupón, le dice dónde va", async () => {
    await expect(crearPedido({ ...base, cupon: "salva" }, null, panel)).rejects.toThrow("cargalo en Código de creador");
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
