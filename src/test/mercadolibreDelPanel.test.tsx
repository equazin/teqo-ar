import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Panel › Mercado Libre. Productos, precios, costos y cargos inventados: ninguno es de Mercado Libre ni de AIR. La
// tienda se simula en fetch y arma los productos con las reglas del servidor, así las dos partes hablan lo mismo.
const simulado = vi.hoisted(() => ({ avisos: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "sesion-de-prueba" } } }) } },
}));
vi.mock("sonner", () => ({ toast: simulado.avisos }));

import { AdminSidebar } from "@/components/admin/layout/AdminSidebar";
import { AdminCommercialTabs } from "@/components/admin/layout/AdminCommercialTabs";
import { NAV_MODULES, TAB_TO_MODULE } from "@/components/admin/layout/adminNavConfig";
import { MercadoLibreAjustes } from "@/components/admin/MercadoLibreAjustes";
import { MercadoLibrePublicaciones } from "@/components/admin/MercadoLibrePublicaciones";
import { ErrorDeMercadoLibre, leerCargos, leerNumeroEscrito, leerProductos, pedirVinculacion } from "@/lib/api/mercadolibre";
import {
  AJUSTES_POR_DEFECTO,
  armarProducto,
  errorDelModulo,
  type AjustesDeMercadoLibre,
  type CodigoDeError,
  type CuentaDelPanel,
  type FilaDeProducto,
  type PedidoGuardado,
  type ProductoDeMercadoLibre,
  type RespuestaDeCotizar,
  type RespuestaDeCuenta,
  type RespuestaDeProductos,
} from "../../api/_shared/mercadolibreReglas";

const AHORA = new Date();
const AJUSTES: AjustesDeMercadoLibre = { ...AJUSTES_POR_DEFECTO, actualizado_en: AHORA.toISOString() };
const DOLAR = 1000;

interface Armado {
  id: number;
  nombre: string;
  ajustes?: AjustesDeMercadoLibre;
  /** Nulo: AIR todavía no se leyó con las columnas nuevas. */
  rosario?: number | null;
  pesoKg?: number | null;
  /** Precio guardado; `leido` es el precio de la lectura, si hubo. */
  precio?: number | null;
  leido?: number | null;
  origen?: "precio_guardado" | "precio_sugerido";
  converge?: boolean | null;
  /** El precio sugerido que se buscó con otro precio ya guardado. */
  sugerido?: { precio: number; converge?: boolean };
  dolar?: number;
  categoria?: string | null;
  modalidad?: string | null;
  guardado?: Partial<FilaDeProducto>;
}

/** Costo de 100 dólares a 1.000 y 21 % de IVA: 121.000 pesos. Cargo de 10 % y envío de 5.000. */
function producto(p: Armado): ProductoDeMercadoLibre {
  const ajustes = p.ajustes ?? AJUSTES;
  const categoria = p.categoria === undefined ? "MLA1" : p.categoria;
  const modalidad = p.modalidad === undefined ? "drop_off" : p.modalidad;
  const leido = p.leido ?? null;
  const rosario = p.rosario === undefined ? 5 : p.rosario;
  const lecturaA = (precio: number, origen: PedidoGuardado["origen"], converge: boolean | null) => ({
    lectura_en: AHORA.toISOString(),
    lectura_precio_ars: precio,
    cargo_ars: precio * 0.1,
    cargo_detalle: { cargo_pct: 10, costo_fijo_ars: 0, respuesta: null },
    envio_ars: 5000,
    peso_facturable_g: 1500,
    lectura_pedido: {
      vendedor_id: "123456",
      precio_ars: precio,
      categoria_id: "MLA1",
      tipo_de_publicacion: "clasica" as const,
      opcion_de_cuotas: "sin_cuotas" as const,
      listing_type_id: "gold_special",
      tag: null,
      modalidad: "drop_off",
      modo: "me2",
      dimensiones: "10x20x30,1000",
      medidas_de: "categoria" as const,
      envio_gratis: true,
      dolar: DOLAR,
      origen,
      converge,
      envio_detalle: null,
    },
  });
  const sinLectura = { lectura_en: null, lectura_precio_ars: null, cargo_ars: null, cargo_detalle: null, envio_ars: null, peso_facturable_g: null, lectura_pedido: null };
  return armarProducto(
    {
      producto: { id: p.id, nombre: p.nombre, sku: `SKU-${p.id}`, marca: "Marca", imagen: null, fotos: 1, codigoDeBarras: "4006381333931", pesoKg: p.pesoKg === undefined ? 1 : p.pesoKg, ivaPct: 21, stockReservado: 1, multiplicador: 1 },
      fila: {
        external_id: `AIR-${p.id}`,
        source_cost_price: 100,
        source_currency: "USD",
        impuesto_interno: rosario === null ? null : 0,
        impuesto_interno_alicuota: 0,
        stock_por_deposito: rosario === null ? null : { ros: rosario, lug: 9, cba: 0, mza: 0 },
        stock_reserved: 0,
        price_multiplier: 1,
        active: true,
        last_synced_at: AHORA.toISOString(),
      },
      medidas: { altoCm: 10, anchoCm: 20, largoCm: 30, origen: "categoria" },
      guardado: {
        product_id: p.id,
        categoria_id: categoria,
        categoria_nombre: categoria ? "Categoría de prueba" : null,
        modelo: "Modelo",
        tipo_de_publicacion: null,
        opcion_de_cuotas: null,
        precio_ars: p.precio ?? null,
        ...(leido === null ? sinLectura : lecturaA(leido, p.origen ?? "precio_guardado", p.converge ?? null)),
        sugerencia: p.sugerido ? lecturaA(p.sugerido.precio, "precio_sugerido", p.sugerido.converge ?? true) : null,
        lectura_error: null,
        lectura_error_en: null,
        actualizado_en: AHORA.toISOString(),
        actualizado_por: null,
        ...p.guardado,
      },
    },
    { ajustes, dolar: p.dolar ?? DOLAR, vendedorId: "123456", modalidad, ahora: AHORA },
  );
}

const respuestaDeProductos = (productos: ProductoDeMercadoLibre[], cambios: Partial<RespuestaDeProductos> = {}): RespuestaDeProductos => ({
  productos,
  ajustes: AJUSTES,
  dolar: DOLAR,
  conexion: "vinculada",
  modalidad_de_envio: "drop_off",
  ...cambios,
});

const CUENTA: CuentaDelPanel = {
  estado: "vinculada",
  estado_motivo: null,
  estado_en: AHORA.toISOString(),
  vendedor_id: "123456",
  apodo: "CUENTA_DE_PRUEBA",
  sitio: "MLA",
  vinculada_en: AHORA.toISOString(),
  renovada_en: null,
  permisos: ["offline_access", "read"],
  reputacion: null,
  reputacion_leida_en: null,
  modalidad_de_envio: "drop_off",
  modalidad_leida_en: AHORA.toISOString(),
};
const respuestaDeCuenta = (cambios: Partial<RespuestaDeCuenta> = {}): RespuestaDeCuenta => ({
  configurado: true,
  faltan: [],
  direccion_de_retorno: "https://tienda.example/api/mercadolibre/retorno",
  dominio_para_vincular: window.location.host,
  cuenta: CUENTA,
  ultimo_intento: null,
  ultima_corrida: null,
  ...cambios,
});

class Falla {
  constructor(
    readonly codigo: CodigoDeError,
    readonly extra: Record<string, unknown> = {},
  ) {}
}

interface Pedido {
  recurso: string;
  metodo: string;
  cuerpo: Record<string, unknown> | null;
  consulta: URLSearchParams;
  autorizacion: string | null;
}
let pedidos: Pedido[] = [];
let recursos: Record<string, (pedido: Pedido) => unknown> = {};
const pedidosDe = (recurso: string) => pedidos.filter((p) => p.recurso === recurso);

beforeEach(() => {
  pedidos = [];
  recursos = { ajustes: () => ({ ajustes: AJUSTES }), cuenta: () => respuestaDeCuenta() };
  simulado.avisos.success.mockReset();
  simulado.avisos.error.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (direccion: string, init: RequestInit = {}) => {
      const consulta = new URL(direccion, "https://tienda.example").searchParams;
      const recurso = consulta.get("recurso") ?? "";
      const pedido: Pedido = {
        recurso,
        metodo: init.method ?? "GET",
        cuerpo: typeof init.body === "string" ? JSON.parse(init.body) : null,
        consulta,
        autorizacion: new Headers(init.headers).get("authorization"),
      };
      pedidos.push(pedido);
      expect(consulta.get("modulo")).toBe("mercadolibre");
      if (!recursos[recurso]) throw new Error(`La prueba no esperaba el recurso ${recurso}`);
      const data = await recursos[recurso](pedido);
      if (data instanceof Response) return data;
      if (data instanceof Falla) {
        const e = errorDelModulo(data.codigo, data.extra);
        return new Response(JSON.stringify({ ok: false, error: e.error, details: e.details }), { status: e.estado });
      }
      // Todo lo que trae una cuenta dice con qué dólar se hizo: si la prueba no lo cambia, es el de la lista.
      const conDolar = ["cotizar", "producto", "calcular"].includes(recurso) ? { dolar: DOLAR, ...(data as object) } : data;
      return new Response(JSON.stringify({ ok: true, data: conDolar }), { status: 200 });
    }),
  );
});

const mostrarPublicaciones = async (datos: RespuestaDeProductos) => {
  recursos.productos = () => datos;
  const onNavigateTab = vi.fn();
  render(<MercadoLibrePublicaciones onNavigateTab={onNavigateTab} />);
  await screen.findByRole("heading", { name: "Publicaciones y ganancia" });
  return { onNavigateTab };
};
const fila = (nombre: string) => screen.getByRole("rowheader", { name: new RegExp(nombre) }).closest("tr") as HTMLTableRowElement;
/** La celda de una columna, por su título. */
const celda = (nombre: string, columna: string) => {
  const titulos = screen.getAllByRole("columnheader").map((t) => t.textContent);
  return within(fila(nombre).children[titulos.indexOf(columna)] as HTMLElement);
};
const abrir = (nombre: string) => fireEvent.click(screen.getByRole("button", { name: `Ver cuenta de ${nombre}` }));

describe("Los impuestos sin cargar", () => {
  const AVISO = "La ganancia todavía no descuenta impuestos.";
  const uno = (ajustes: AjustesDeMercadoLibre) => respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000, ajustes })], { ajustes });

  it("en 0 avisa que la ganancia no los descuenta", async () => {
    await mostrarPublicaciones(uno(AJUSTES));
    expect(screen.getByText(AVISO)).toBeInTheDocument();
  });

  it("con uno cargado no avisa", async () => {
    await mostrarPublicaciones(uno({ ...AJUSTES, iibb_pct: 3 }));
    expect(screen.queryByText(AVISO)).toBeNull();
  });
});

describe("Mercado Libre en el menú del panel", () => {
  it("tiene su módulo con dos pestañas, las dos solo para administradores", () => {
    const modulo = NAV_MODULES.find((m) => m.id === "mercadolibre");
    expect(modulo?.items.map((i) => [i.id, i.adminOnly])).toEqual([
      ["ml_publicaciones", true],
      ["ml_ajustes", true],
    ]);
    expect(TAB_TO_MODULE.ml_ajustes).toBe("mercadolibre");
  });

  it("aparece en la barra lateral para un administrador y no para otro rol", () => {
    const onNavigateTab = vi.fn();
    const barra = (esAdmin: boolean) => (
      <AdminSidebar activeTab="dashboard" activeModule="top" badges={{}} isDark={false} collapsed={false} onNavigateTab={onNavigateTab} onNavigateModule={() => {}} onToggleCollapse={() => {}} canSeeItem={(item) => esAdmin || !item.adminOnly} />
    );
    const { rerender } = render(barra(true));
    fireEvent.click(screen.getByRole("button", { name: "Mercado Libre" }));
    expect(onNavigateTab).toHaveBeenCalledWith("ml_publicaciones");
    rerender(barra(false));
    expect(screen.queryByRole("button", { name: "Mercado Libre" })).toBeNull();
  });
});

describe("Las pestañas del panel", () => {
  const pestanas = (esAdmin: boolean, activeTab: "ml_publicaciones" | "ml_ajustes") => (
    <AdminCommercialTabs
      activeTab={activeTab}
      isDark={false}
      userId="persona-de-prueba"
      products={[]}
      orders={[]}
      clients={[]}
      categoryNames={[]}
      invoiceSearchItems={[]}
      formatPrice={String}
      onNavigateTab={() => {}}
      onProductsRefresh={() => {}}
      isAdmin={esAdmin}
      onVerCompra={() => {}}
    />
  );

  it("sin rol de administrador no monta las pantallas ni pide nada, aunque la pestaña quede activa", async () => {
    recursos.productos = () => respuestaDeProductos([]);
    const { rerender } = render(pestanas(false, "ml_publicaciones"));
    rerender(pestanas(false, "ml_ajustes"));
    await new Promise((listo) => setTimeout(listo, 50));
    expect(pedidos).toHaveLength(0);
    rerender(pestanas(true, "ml_publicaciones"));
    expect(await screen.findByRole("heading", { name: "Publicaciones y ganancia" }, { timeout: 5000 })).toBeInTheDocument();
    rerender(pestanas(true, "ml_ajustes"));
    expect(await screen.findByRole("heading", { name: "Ajustes de Mercado Libre" }, { timeout: 5000 })).toBeInTheDocument();
  });
});

describe("El cliente del panel", () => {
  it("manda la sesión en la cabecera y nunca en la dirección", async () => {
    recursos.productos = () => respuestaDeProductos([]);
    await leerProductos();
    expect(pedidos[0].autorizacion).toBe("Bearer sesion-de-prueba");
    expect([...pedidos[0].consulta.keys()]).toEqual(["modulo", "recurso"]);
  });

  it("un error trae el mensaje del servidor y su código; una respuesta que no es JSON también es un error", async () => {
    recursos.vincular = () => new Falla("otro_dominio", { dominio: "tienda.example" });
    const e = await pedirVinculacion().catch((error: unknown) => error);
    expect(e).toBeInstanceOf(ErrorDeMercadoLibre);
    expect(e).toMatchObject({ codigo: "otro_dominio", message: "Abrí el panel en tienda.example para vincular." });
    recursos.productos = () => new Response("<html>An error occurred</html>", { status: 504 });
    await expect(leerProductos()).rejects.toThrow("No se pudo completar el pedido (error 504).");
    recursos.productos = () => new Response("<html></html>", { status: 200 });
    await expect(leerProductos()).rejects.toThrow("No se pudo completar el pedido (error 200).");
  });

  it("sin red dice algo que se entiende", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(leerProductos()).rejects.toThrow("No se pudo hablar con la tienda. Revisá la conexión y probá de nuevo.");
  });

  it("lee los cargos de a 20 y vuelve a pedir lo que el servidor no alcanzó por tiempo", async () => {
    const ids = Array.from({ length: 25 }, (_, i) => i + 1);
    let vuelta = 0;
    recursos.cotizar = (p): RespuestaDeCotizar => {
      const suyos = (p.cuerpo as { product_ids: number[] }).product_ids;
      vuelta += 1;
      return vuelta === 1 ? { productos: [], pendientes: suyos.slice(18), cortada: "tiempo", dolar: DOLAR } : { productos: [], pendientes: [], cortada: null, dolar: DOLAR };
    };
    const avances: number[] = [];
    await expect(leerCargos(ids, { alAvanzar: (_, hechos) => avances.push(hechos) })).resolves.toEqual({ cortada: null, faltan: 0 });
    expect(pedidos.map((p) => (p.cuerpo as { product_ids: number[] }).product_ids)).toEqual([ids.slice(0, 20), ids.slice(18)]);
    expect(avances).toEqual([18, 25]);
  });

  it("no insiste si Mercado Libre limita los pedidos, si una tanda no avanza o si la persona frena", async () => {
    recursos.cotizar = () => ({ productos: [], pendientes: [2, 3], cortada: "limite" });
    await expect(leerCargos([1, 2, 3], { alAvanzar: () => {} })).resolves.toEqual({ cortada: "limite", faltan: 2 });
    recursos.cotizar = () => ({ productos: [], pendientes: [1, 2, 3], cortada: "tiempo" });
    await expect(leerCargos([1, 2, 3], { alAvanzar: () => {} })).resolves.toEqual({ cortada: "tiempo", faltan: 3 });
    expect(pedidosDe("cotizar")).toHaveLength(2);
    await expect(leerCargos([1, 2, 3], { alAvanzar: () => {}, hayQueFrenar: () => true })).resolves.toEqual({ cortada: "frenada", faltan: 3 });
    expect(pedidosDe("cotizar")).toHaveLength(2);
  });

  it("entiende los números como se escriben acá y no inventa los que no", () => {
    expect(["12.500,50", "12500.50", "$ 12.500", "7,5 %", "0"].map(leerNumeroEscrito)).toEqual([12500.5, 12500.5, 12500, 7.5, 0]);
    expect(leerNumeroEscrito("  ")).toBeNull();
    for (const mal of ["doce", "-5", "1,234", "1,2,3"]) expect(leerNumeroEscrito(mal)).toBeNaN();
    expect(["0.5", "0,5", "0.05", "1.250.000", "999.999,99", "0,05"].map(leerNumeroEscrito)).toEqual([0.5, 0.5, 0.05, 1_250_000, 999_999.99, 0.05]);
    // Un cero adelante no es un separador de miles: 0.050 no son 50.
    for (const mal of ["0.005", "0.050", "0.500", "00.500", "0.500,5", "1.2,5", "12.34.567", "1.2345"]) expect([mal, leerNumeroEscrito(mal)]).toEqual([mal, Number.NaN]);
  });
});

describe("Publicaciones y ganancia", () => {
  it("muestra el stock de Rosario que se puede publicar, el costo, los cargos y lo que queda en pesos y en porcentaje", async () => {
    // 200.000 − 20.000 − 5.000 − 121.000 = 54.000: 27 %.
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor de prueba", precio: 200000, leido: 200000 })]));
    // 5 en Rosario, menos 1 vendida en la tienda, menos 1 de seguridad. Lo de Lugano no cuenta.
    expect(celda("Monitor", "Para publicar").getByText("3")).toBeInTheDocument();
    expect(celda("Monitor", "Para publicar").getByText("Rosario: 5")).toBeInTheDocument();
    expect(celda("Monitor", "Costo de AIR").getByText(/\$\s?121\.000/)).toBeInTheDocument();
    expect(celda("Monitor", "Precio en Mercado Libre").getByText(/\$\s?200\.000/)).toBeInTheDocument();
    expect(celda("Monitor", "Cargo y envío").getByText(/-\$\s?25\.000/)).toBeInTheDocument();
    expect(celda("Monitor", "Te queda").getByText(/^\$\s?54\.000$/)).toBeInTheDocument();
    expect(celda("Monitor", "Te queda").getByText("27,00 %")).toBeInTheDocument();
    expect(celda("Monitor", "Te queda").getByText("Cumple el objetivo")).toBeInTheDocument();
  });

  it("dice «Pierde» con texto, y un 19,96 % no se muestra como 20", async () => {
    await mostrarPublicaciones(
      respuestaDeProductos([
        producto({ id: 1, nombre: "El que pierde", precio: 130000, leido: 130000 }),
        // 180.000 − 18.000 − 5.000 − 121.000 = 36.000 son el 20 %; con 100 pesos menos no llega.
        producto({ id: 2, nombre: "El casi", precio: 179900, leido: 179900 }),
      ]),
    );
    expect(celda("El que pierde", "Te queda").getByText("Pierde")).toBeInTheDocument();
    expect(celda("El que pierde", "Te queda").getByText(/-\$\s?9\.000/)).toBeInTheDocument();
    expect(celda("El casi", "Te queda").getByText("19,96 %")).toBeInTheDocument();
    expect(celda("El casi", "Te queda").getByText("Bajo el objetivo")).toBeInTheDocument();
  });

  it("nombra lo que le falta a cada producto y no ofrece leer los cargos del que no se puede", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Sin peso", pesoKg: null, categoria: null })]));
    expect(celda("Sin peso", "Detalle").getByText("Le falta el peso · Le falta la categoría de Mercado Libre")).toBeInTheDocument();
    expect(celda("Sin peso", "Te queda").getByText("Faltan leer los cargos")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Leer cargos" })).toBeDisabled();
    abrir("Sin peso");
    expect(screen.getByText("No se pueden leer los cargos. Le falta el peso. Le falta la categoría de Mercado Libre.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buscar el precio sugerido" })).toBeDisabled();
  });

  it("dice «Falta leer AIR» si la fila todavía no tiene el stock por depósito: cero para publicar y sin ganancia", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Sin releer", rosario: null, precio: 200000, leido: 200000 })]));
    expect(celda("Sin releer", "Para publicar").getByText("0")).toBeInTheDocument();
    expect(celda("Sin releer", "Para publicar").getByText("Falta leer AIR")).toBeInTheDocument();
    expect(celda("Sin releer", "Te queda").getByText("Falta leer AIR")).toBeInTheDocument();
    expect(celda("Sin releer", "Costo de AIR").getByText("Sin dato")).toBeInTheDocument();
  });

  it.each([
    ["sin_vincular", /Todavía no hay una cuenta de Mercado Libre vinculada/],
    ["falta_configurar", /Falta configurar Mercado Libre: cargá MERCADOLIBRE_APP_ID/],
    ["caida", /La conexión con Mercado Libre se cayó/],
    ["aplicacion_bloqueada", /Vincular de nuevo no lo arregla/],
  ] as const)("con la conexión %s muestra los productos igual, explica por qué no lee cargos y lleva a Ajustes", async (conexion, texto) => {
    const { onNavigateTab } = await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", modalidad: null })], { conexion, modalidad_de_envio: null }));
    expect(screen.getByRole("alert")).toHaveTextContent("Sin conexión con Mercado Libre.");
    expect(screen.getByRole("alert")).toHaveTextContent(texto);
    expect(celda("Monitor", "Para publicar").getByText("3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Leer cargos" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Ir a Ajustes" }));
    expect(onNavigateTab).toHaveBeenCalledWith("ml_ajustes");
  });

  it("filtra por estado y busca por código", async () => {
    await mostrarPublicaciones(
      respuestaDeProductos([producto({ id: 1, nombre: "El que pierde", precio: 130000, leido: 130000 }), producto({ id: 2, nombre: "El que cumple", precio: 200000, leido: 200000 })]),
    );
    const chip = screen.getByRole("button", { name: "Pierde (1)" });
    fireEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("rowheader")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Todos (2)" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "sku-2" } });
    expect(screen.getAllByRole("rowheader")).toHaveLength(1);
    expect(fila("El que cumple")).toBeInTheDocument();
  });

  it("«Leer cargos» pide solo los que se pueden leer y muestra lo que volvió", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000 }), producto({ id: 2, nombre: "Sin peso", pesoKg: null })]));
    recursos.cotizar = () => ({ productos: [producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000 })], pendientes: [], cortada: null });
    fireEvent.click(screen.getByRole("button", { name: "Leer cargos de 1 producto" }));
    await waitFor(() => expect(celda("Monitor", "Te queda").getByText("27,00 %")).toBeInTheDocument());
    expect(pedidosDe("cotizar").map((p) => p.cuerpo)).toEqual([{ product_ids: [1] }]);
    await waitFor(() => expect(simulado.avisos.success).toHaveBeenCalledWith("Cargos leídos", { description: "1 producto" }));
  });

  it("si todavía no se leyó la modalidad de envío igual deja pedir los cargos, y después relee la lista", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000, modalidad: null })], { modalidad_de_envio: null }));
    recursos.cotizar = () => ({ productos: [producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000 })], pendientes: [], cortada: null });
    fireEvent.click(screen.getByRole("button", { name: "Leer cargos de 1 producto" }));
    await waitFor(() => expect(pedidosDe("productos")).toHaveLength(2));
  });

  it("si la lectura se corta, dice por qué y cuántos quedaron; si la conexión se cae, relee la lista", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Uno", precio: 200000 }), producto({ id: 2, nombre: "Dos", precio: 200000 })]));
    recursos.cotizar = () => ({ productos: [], pendientes: [2], cortada: "limite" });
    fireEvent.click(screen.getByRole("button", { name: "Leer cargos de 2 productos" }));
    expect(await screen.findByText(/Mercado Libre limitó los pedidos.*1 producto quedó sin leer/)).toBeInTheDocument();
    expect(pedidosDe("cotizar")).toHaveLength(1);

    recursos.cotizar = () => new Falla("cuenta_caida");
    recursos.productos = () => respuestaDeProductos([producto({ id: 1, nombre: "Uno" })], { conexion: "caida" });
    fireEvent.click(screen.getByRole("button", { name: "Leer cargos de 2 productos" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Sin conexión con Mercado Libre."));
  });

  it("si Mercado Libre rechaza por permisos no sigue con las demás tandas y dice qué revisar", async () => {
    await mostrarPublicaciones(respuestaDeProductos(Array.from({ length: 45 }, (_, i) => producto({ id: i + 1, nombre: `Producto ${i + 1}`, precio: 200000 }))));
    recursos.cotizar = () => new Falla("mercadolibre_rechazo", { mensaje: "Revisá los permisos de la aplicación." });
    fireEvent.click(screen.getByRole("button", { name: "Leer cargos de 45 productos" }));
    expect(await screen.findByText("Revisá los permisos de la aplicación.")).toBeInTheDocument();
    expect(pedidosDe("cotizar")).toHaveLength(1);
  });

  it("si el dólar cambió desde que se abrió la lista, la relee: una fila sola no puede quedar con otro", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Uno", precio: 200000 }), producto({ id: 2, nombre: "Dos", precio: 200000, leido: 200000 })]));
    const leido = (id: number, nombre: string) => producto({ id, nombre, precio: 200000, leido: 200000, dolar: 1200 });
    recursos.cotizar = () => ({ productos: [leido(1, "Uno")], pendientes: [], cortada: null, dolar: 1200 });
    recursos.productos = () => respuestaDeProductos([leido(1, "Uno"), leido(2, "Dos")], { dolar: 1200 });
    fireEvent.click(screen.getByRole("button", { name: "Leer cargos de 2 productos" }));
    // 200.000 − 20.000 − 5.000 − 145.200 = 29.800.
    await waitFor(() => expect(celda("Dos", "Te queda").getByText(/^\$\s?29\.800$/)).toBeInTheDocument());
    expect(screen.getByText(/dólar de la tienda a \$\s?1\.200,00/)).toBeInTheDocument();
    expect(pedidosDe("productos")).toHaveLength(2);
  });

  it("con el precio borrado no muestra la ganancia de ese precio", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: null, leido: 200000 })]));
    expect(celda("Monitor", "Precio en Mercado Libre").getByText("Sin precio")).toBeInTheDocument();
    expect(celda("Monitor", "Te queda").getByText("Los cargos se leyeron a otro precio: leelos de nuevo")).toBeInTheDocument();
  });

  it("si no se pueden cargar los productos muestra el error y deja probar de nuevo", async () => {
    recursos.productos = () => new Falla("solo_administradores");
    render(<MercadoLibrePublicaciones onNavigateTab={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Solo para administradores");
    recursos.productos = () => respuestaDeProductos([]);
    fireEvent.click(screen.getByRole("button", { name: "Probar de nuevo" }));
    expect(await screen.findByText(/No hay productos de AIR publicados en la tienda/)).toBeInTheDocument();
  });
});

describe("Ver cuenta", () => {
  const renglon = (nombre: string) => screen.getByText(nombre, { selector: "dt" }).closest("div") as HTMLElement;

  it("tiene un renglón por término, con centavos, y la publicidad en el suyo aunque sea 0", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000 })]));
    const boton = screen.getByRole("button", { name: "Ver cuenta de Monitor" });
    expect(boton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(boton);
    expect(screen.getByRole("button", { name: "Cerrar cuenta de Monitor" })).toHaveAttribute("aria-expanded", "true");
    expect(renglon("Precio de venta")).toHaveTextContent(/\$\s?200\.000,00/);
    expect(renglon("Cargo por venta")).toHaveTextContent(/10 %.*-\$\s?20\.000,00/);
    expect(renglon("Envío a tu cargo")).toHaveTextContent(/-\$\s?5\.000,00/);
    expect(renglon("Impuestos estimados")).toHaveTextContent(/\$\s?0,00/);
    expect(renglon("Publicidad estimada")).toHaveTextContent(/0 % del precio.*\$\s?0,00/);
    expect(renglon("Costo de AIR")).toHaveTextContent(/-\$\s?121\.000,00/);
    expect(renglon("Te queda")).toHaveTextContent(/27,00 % del precio · Cumple el objetivo.*\$\s?54\.000,00/);
    expect(screen.getByText(/Paquete estimado: 1\.000 g y 10 × 20 × 30 cm, con las medidas de su categoría/)).toBeInTheDocument();
  });

  it("con publicidad cargada la resta en su renglón", async () => {
    const ajustes = { ...AJUSTES, publicidad_pct: 5 };
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000, ajustes })], { ajustes }));
    abrir("Monitor");
    expect(renglon("Publicidad estimada")).toHaveTextContent(/5 % del precio, cargado en Ajustes.*-\$\s?10\.000,00/);
    expect(renglon("Te queda")).toHaveTextContent(/\$\s?44\.000,00/);
  });

  it("sin IVA dice en cada renglón a qué se le resta, también a la publicidad", async () => {
    const ajustes = { ...AJUSTES, publicidad_pct: 5, criterio_fiscal: "sin_iva" as const };
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000, ajustes })], { ajustes }));
    abrir("Monitor");
    // El 5 % de 200.000 son 10.000 con IVA: 8.264,46 sin el 21 %.
    expect(renglon("Publicidad estimada")).toHaveTextContent(/5 % del precio, cargado en Ajustes · se le resta el IVA.*-\$\s?8\.264,46/);
  });

  describe("una prueba hecha", () => {
    const probada = async (dolar = DOLAR) => {
      await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000 })]));
      const base = producto({ id: 1, nombre: "Monitor", precio: 130000, leido: 130000, dolar });
      recursos.calcular = () => ({ ganancia: base.ganancia, lectura: { ...base.lectura, origen: "prueba" }, dolar });
      abrir("Monitor");
      fireEvent.change(screen.getByLabelText("Precio final"), { target: { value: "130.000" } });
      fireEvent.click(screen.getByRole("button", { name: "Probar sin guardar" }));
      await screen.findByText(/La cuenta a \$\s?130\.000, de prueba/);
    };
    const sigue = () => screen.queryByText(/de prueba$/) !== null;

    it("dice con qué publicación y cuotas se hizo", async () => {
      await probada();
      expect(screen.getByText("Leída recién en Mercado Libre con publicación Clásica, sin cuotas. No se guardó nada.")).toBeInTheDocument();
    });

    it.each([
      ["el precio", "Precio final", "140.000"],
      ["la publicación", "Publicación", "premium"],
      ["las cuotas", "Cuotas", "interes_bajo"],
    ])("se va al cambiar %s: ya no es de lo que dice el formulario", async (_que, campo, valor) => {
      await probada();
      fireEvent.change(screen.getByLabelText(campo), { target: { value: valor } });
      expect(sigue()).toBe(false);
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });

    it("se va al guardar otra categoría", async () => {
      await probada();
      recursos.producto = () => ({ producto: producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000, categoria: "MLA2" }) });
      fireEvent.change(screen.getByLabelText("Código de categoría"), { target: { value: "MLA2" } });
      expect(sigue()).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Guardar datos" }));
      await waitFor(() => expect(sigue()).toBe(false));
    });

    it("con otro dólar muestra el que se usó, relee la lista y no se pierde", async () => {
      recursos.productos = () => respuestaDeProductos([]);
      await probada(1200);
      expect(renglon("Costo de AIR")).toHaveTextContent(/dólar a \$\s?1\.200,00.*-\$\s?145\.200,00/);
      recursos.productos = () => respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000, dolar: 1200 })], { dolar: 1200 });
      fireEvent.click(screen.getByRole("button", { name: "Probar sin guardar" }));
      await screen.findByText(/dólar de la tienda a \$\s?1\.200,00/);
      expect(sigue()).toBe(true);
    });
  });

  it("prueba un precio sin guardar nada y lo dice", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000 })]));
    const base = producto({ id: 1, nombre: "Monitor", precio: 130000, leido: 130000 });
    recursos.calcular = () => ({ ganancia: base.ganancia, lectura: { ...base.lectura, origen: "prueba" } });
    abrir("Monitor");
    fireEvent.change(screen.getByLabelText("Precio final"), { target: { value: "130.000" } });
    fireEvent.click(screen.getByRole("button", { name: "Probar sin guardar" }));
    expect(await screen.findByText(/La cuenta a \$\s?130\.000, de prueba/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/A \$\s?130\.000 se pierde \$\s?9\.000 \(-6,93 %\)\. Pierde\./);
    expect(pedidosDe("calcular")[0].cuerpo).toEqual({ product_id: 1, precio_ars: 130000, tipo_de_publicacion: "clasica", opcion_de_cuotas: "sin_cuotas" });
    expect(pedidosDe("producto")).toHaveLength(0);
    expect(celda("Monitor", "Te queda").getByText("27,00 %")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Volver a la cuenta guardada" }));
    expect(renglon("Te queda")).toHaveTextContent(/54\.000,00/);
  });

  it("no deja probar ni guardar un precio que no se entiende", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000 })]));
    abrir("Monitor");
    for (const mal of ["mucho", "0"]) {
      fireEvent.change(screen.getByLabelText("Precio final"), { target: { value: mal } });
      expect(screen.getByLabelText("Precio final")).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByRole("button", { name: "Probar sin guardar" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Guardar precio" })).toBeDisabled();
    }
  });

  it("al guardar otro precio y otra publicación manda solo lo que cambió y lee los cargos en el mismo paso", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000 })]));
    recursos.producto = () => ({ producto: producto({ id: 1, nombre: "Monitor", precio: 250000, leido: 200000 }) });
    recursos.cotizar = () => ({ productos: [producto({ id: 1, nombre: "Monitor", precio: 250000, leido: 250000 })], pendientes: [], cortada: null });
    abrir("Monitor");
    fireEvent.change(screen.getByLabelText("Precio final"), { target: { value: "250000" } });
    fireEvent.change(screen.getByLabelText("Publicación"), { target: { value: "premium" } });
    // Premium arranca en 6 cuotas y no ofrece las opciones de la Clásica.
    expect(screen.getByLabelText("Cuotas")).toHaveValue("cuotas_6");
    expect(screen.queryByRole("option", { name: "Sin cuotas" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Guardar precio" }));
    // 250.000 − 25.000 − 5.000 − 121.000 = 99.000.
    await waitFor(() => expect(celda("Monitor", "Te queda").getByText(/^\$\s?99\.000$/)).toBeInTheDocument());
    expect(pedidosDe("producto").map((p) => [p.metodo, p.cuerpo])).toEqual([["PATCH", { product_id: 1, precio_ars: 250000, tipo_de_publicacion: "premium", opcion_de_cuotas: "cuotas_6" }]]);
    expect(pedidosDe("cotizar").map((p) => p.cuerpo)).toEqual([{ product_ids: [1] }]);
  });

  it("busca el precio sugerido y ofrece usarlo: queda guardado sin leer los cargos otra vez", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000 })]));
    recursos.cotizar = () => ({ productos: [producto({ id: 1, nombre: "Monitor", precio: 200000, leido: 200000, sugerido: { precio: 180000 } })], pendientes: [], cortada: null });
    recursos.producto = () => ({ producto: producto({ id: 1, nombre: "Monitor", precio: 180000, leido: 180000, origen: "precio_sugerido", converge: true }) });
    abrir("Monitor");
    fireEvent.click(screen.getByRole("button", { name: "Buscar el precio sugerido" }));
    const usar = await screen.findByRole("button", { name: /^Usar \$\s?180\.000$/ });
    // La ganancia del precio que ya eligió sigue a la vista mientras decide.
    expect(celda("Monitor", "Te queda").getByText("27,00 %")).toBeInTheDocument();
    expect(renglon("Te queda")).toHaveTextContent(/54\.000,00/);
    fireEvent.click(usar);
    await waitFor(() => expect(celda("Monitor", "Te queda").getByText("20,00 %")).toBeInTheDocument());
    expect(pedidosDe("cotizar").map((p) => p.cuerpo)).toEqual([{ product_ids: [1], precio: "sugerido" }]);
    expect(pedidosDe("producto")[0].cuerpo).toEqual({ product_id: 1, precio_ars: 180000 });
    expect(screen.queryByRole("button", { name: /^Usar/ })).toBeNull();
  });

  it("si ningún precio llega al objetivo, lo dice", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", leido: 170000, origen: "precio_sugerido", converge: false })]));
    expect(celda("Monitor", "Precio en Mercado Libre").getByText("sugerido, no llega al objetivo")).toBeInTheDocument();
    abrir("Monitor");
    expect(screen.getByText(/Ningún precio probado llega al 20 % de ganancia/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Usar \$/ })).toBeNull();
  });

  it.each([
    ["subió el dólar", { dolar: 1200 }, {}],
    ["subió el objetivo", {}, { ganancia_objetivo_pct: 30 }],
  ])("si después de buscarlo %s y ya no llega, lo dice y no lo ofrece", async (_que, contexto, cambios) => {
    const ajustes = { ...AJUSTES, ...cambios };
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", leido: 180000, origen: "precio_sugerido", converge: true, ajustes, ...contexto })], { ajustes, ...contexto }));
    expect(celda("Monitor", "Precio en Mercado Libre").getByText("sugerido, no llega al objetivo")).toBeInTheDocument();
    abrir("Monitor");
    expect(screen.getByText(/se buscó con otro dólar o con otros ajustes/)).toBeInTheDocument();
    expect(screen.queryByText(/^Precio sugerido para que te quede/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Usar \$/ })).toBeNull();
  });

  it("si no llegaba y con el objetivo de hoy sí llega, lo ofrece", async () => {
    // 176.000 − 17.600 − 5.000 − 121.000 = 32.400: 18,40 %.
    const ajustes = { ...AJUSTES, ganancia_objetivo_pct: 15 };
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 1, nombre: "Monitor", leido: 176000, origen: "precio_sugerido", converge: false, ajustes })], { ajustes }));
    expect(celda("Monitor", "Precio en Mercado Libre").getByText("sugerido")).toBeInTheDocument();
    abrir("Monitor");
    expect(screen.queryByText(/Ningún precio probado llega/)).toBeNull();
    expect(screen.getByText(/te deja el 18,40 %/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Usar \$\s?176\.000$/ })).toBeEnabled();
  });

  it("sugiere categorías, guarda la elegida y muestra el error del servidor junto al formulario", async () => {
    await mostrarPublicaciones(respuestaDeProductos([producto({ id: 7, nombre: "Monitor", categoria: null })]));
    recursos.categoria = () => ({ sugerencias: [{ categoria_id: "MLA1", categoria_nombre: "Monitores de prueba", dominio_id: null, dominio_nombre: null }] });
    recursos.producto = () => new Falla("datos_invalidos", { mensaje: "Esa categoría no es final: elegí una más específica." });
    abrir("Monitor");
    fireEvent.click(screen.getByRole("button", { name: "Sugerir categoría" }));
    const usar = await screen.findByRole("button", { name: "Usar la categoría Monitores de prueba" });
    expect(pedidosDe("categoria")[0].consulta.get("product_id")).toBe("7");
    fireEvent.click(usar);
    expect(await screen.findByRole("alert")).toHaveTextContent("Esa categoría no es final: elegí una más específica.");
    recursos.producto = () => ({ producto: producto({ id: 7, nombre: "Monitor" }) });
    fireEvent.click(screen.getByRole("button", { name: "Usar la categoría Monitores de prueba" }));
    expect(await screen.findByText("Categoría de Mercado Libre: Categoría de prueba.")).toBeInTheDocument();
    expect(pedidosDe("producto")[1].cuerpo).toEqual({ product_id: 7, categoria_id: "MLA1", categoria_nombre: "Monitores de prueba" });
  });
});

describe("Ajustes", () => {
  it("la ayuda del criterio sin IVA nombra también la publicidad", async () => {
    render(<MercadoLibreAjustes />);
    expect(await screen.findByText(/Sin IVA se lo quita al precio, al cargo, al envío, a la publicidad, al costo y al embalaje/)).toBeInTheDocument();
  });

  it("distingue una cuenta sin modalidad de una que todavía no se leyó", async () => {
    const modalidad = async () => (await screen.findByText("Modalidad de envío, como la informa Mercado Libre")).closest("div");
    recursos.cuenta = () => respuestaDeCuenta({ cuenta: { ...CUENTA, modalidad_de_envio: null } });
    const { unmount } = render(<MercadoLibreAjustes />);
    expect(await modalidad()).toHaveTextContent("Mercado Libre no informa ninguna activa");
    unmount();
    recursos.cuenta = () => respuestaDeCuenta({ cuenta: { ...CUENTA, modalidad_de_envio: null, modalidad_leida_en: null } });
    render(<MercadoLibreAjustes />);
    expect(await modalidad()).toHaveTextContent("Todavía no se leyó");
  });

  const mostrarAjustes = async (cuenta: Partial<RespuestaDeCuenta> = {}) => {
    recursos.cuenta = () => respuestaDeCuenta(cuenta);
    render(<MercadoLibreAjustes />);
    await screen.findByRole("heading", { name: "Ajustes de Mercado Libre" });
  };
  const tarjeta = (nombre: string) => within(screen.getByRole("form", { name: nombre }));

  it("muestra la cuenta vinculada y la dirección de retorno que devuelve el servidor", async () => {
    await mostrarAjustes();
    expect(screen.getByText("Vinculada", { selector: "div" })).toBeInTheDocument();
    expect(screen.getByText("CUENTA_DE_PRUEBA")).toBeInTheDocument();
    expect(screen.getByText("drop_off")).toBeInTheDocument();
    expect(screen.getByLabelText("Dirección de retorno")).toHaveValue("https://tienda.example/api/mercadolibre/retorno");
  });

  it("sin configurar nombra las variables que faltan y no deja vincular", async () => {
    await mostrarAjustes({ configurado: false, faltan: ["MERCADOLIBRE_APP_ID", "MERCADOLIBRE_CLAVE_DE_CIFRADO"], cuenta: null });
    expect(screen.getByRole("alert")).toHaveTextContent("faltan las variables MERCADOLIBRE_APP_ID, MERCADOLIBRE_CLAVE_DE_CIFRADO");
    expect(screen.getByText("Sin vincular")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Vincular cuenta" })).toBeDisabled();
  });

  it("desde otro dominio avisa dónde abrir el panel, y muestra el rechazo del servidor", async () => {
    await mostrarAjustes({ cuenta: null, dominio_para_vincular: "tienda.example" });
    expect(screen.getByRole("link", { name: "tienda.example" })).toHaveAttribute("href", "https://tienda.example/admin");
    recursos.vincular = () => new Falla("otro_dominio", { dominio: "tienda.example" });
    fireEvent.click(screen.getByRole("button", { name: "Vincular cuenta" }));
    await waitFor(() => expect(simulado.avisos.error).toHaveBeenCalledWith("Abrí el panel en tienda.example para vincular."));
  });

  it("dice cómo terminó el último intento y qué hacer con la conexión caída", async () => {
    await mostrarAjustes({
      cuenta: { ...CUENTA, estado: "caida", estado_motivo: "invalid_grant" },
      ultimo_intento: { creado_en: AHORA.toISOString(), usado_en: AHORA.toISOString(), resultado: "canje_rechazado", mensaje: "Mercado Libre rechazó el canje del permiso. Probá vincular de nuevo." },
    });
    expect(screen.getByText("Conexión caída")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Tocá «Vincular de nuevo»");
    expect(screen.getByRole("status")).toHaveTextContent("Mercado Libre rechazó el canje del permiso.");
  });

  it("desvincula solo si se confirma, y avisa si Mercado Libre no confirmó la baja", async () => {
    await mostrarAjustes();
    recursos.desvincular = () => ({ desvinculada: true, revocada_en_mercadolibre: false });
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Desvincular" }));
    expect(pedidosDe("desvincular")).toHaveLength(0);
    confirmar.mockReturnValue(true);
    recursos.cuenta = () => respuestaDeCuenta({ cuenta: null });
    fireEvent.click(screen.getByRole("button", { name: "Desvincular" }));
    expect(await screen.findByText("Sin vincular")).toBeInTheDocument();
    expect(simulado.avisos.success).toHaveBeenCalledWith("Cuenta desvinculada", { description: expect.stringContaining("no confirmó la baja") });
    confirmar.mockRestore();
  });

  it("guarda solo lo que cambió en la tarjeta y no pierde lo escrito en otra", async () => {
    await mostrarAjustes();
    recursos.ajustes = (p) => ({ ajustes: { ...AJUSTES, ...p.cuerpo } });
    fireEvent.change(tarjeta("Stock de AIR").getByLabelText(/Unidades de seguridad/), { target: { value: "3" } });
    const costos = tarjeta("Impuestos y otros costos");
    expect(costos.getByRole("button", { name: "Guardar" })).toBeDisabled();
    fireEvent.change(costos.getByLabelText(/Publicidad/), { target: { value: "2,5" } });
    fireEvent.change(costos.getByLabelText(/Embalaje por venta/), { target: { value: "1.500" } });
    fireEvent.click(costos.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(simulado.avisos.success).toHaveBeenCalledWith("Ajustes guardados"));
    expect(pedidosDe("ajustes").filter((p) => p.metodo === "PATCH").map((p) => p.cuerpo)).toEqual([{ publicidad_pct: 2.5, embalaje_ars: 1500 }]);
    expect(costos.getByLabelText(/Embalaje por venta/)).toHaveValue("1.500");
    expect(costos.getByRole("button", { name: "Guardar" })).toBeDisabled();
    expect(tarjeta("Stock de AIR").getByLabelText(/Unidades de seguridad/)).toHaveValue("3");
  });

  it("no guarda una mínima mayor que el objetivo, un decimal donde va un entero ni un texto", async () => {
    await mostrarAjustes();
    const ganancia = tarjeta("Ganancia y publicación");
    fireEvent.change(ganancia.getByLabelText(/Ganancia mínima/), { target: { value: "25" } });
    expect(ganancia.getByRole("alert")).toHaveTextContent("No puede ser mayor que la ganancia objetivo.");
    expect(ganancia.getByRole("button", { name: "Guardar" })).toBeDisabled();
    fireEvent.change(ganancia.getByLabelText(/Ganancia objetivo/), { target: { value: "30" } });
    expect(ganancia.queryByRole("alert")).toBeNull();
    const stock = tarjeta("Stock de AIR");
    fireEvent.change(stock.getByLabelText(/Unidades de seguridad/), { target: { value: "1,5" } });
    expect(stock.getByRole("alert")).toHaveTextContent("Va sin decimales.");
    fireEvent.change(stock.getByLabelText(/Unidades de seguridad/), { target: { value: "una" } });
    expect(stock.getByLabelText(/Unidades de seguridad/)).toHaveAttribute("aria-invalid", "true");
  });

  it("avisa que con menos de 16 horas de antigüedad el stock queda en cero de noche", async () => {
    recursos.ajustes = () => ({ ajustes: { ...AJUSTES, antiguedad_maxima_horas: 12 } });
    await mostrarAjustes();
    expect(screen.getByText(/Con 12 horas de antigüedad máxima, de noche todo queda sin stock/)).toBeInTheDocument();
  });
});
