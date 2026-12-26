import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

// ── Una base de mentira con lo justo para armar el feed de productos. Todos los datos son inventados. ──
const NB = "prov-nb";
const OTRO = "prov-otro";

interface Producto {
  id: number;
  slug: string;
  nombre: string;
  descripcion: string;
  descripcion_corta: null;
  imagenes: string[];
  imagen: null;
  categoria_id: null;
  categoria_slug: string;
  marca: string;
  hay_stock: boolean;
  precio_final_ars: number;
  precio_lista_ars: number;
  oferta: boolean;
  sku: string;
  tags: string[];
  peso_kg: number | null;
  ficha: null;
}

interface Envio {
  product_id: number;
  directo: boolean;
  tarifa: number | null;
  demora_dias_min: number | null;
  demora_dias_max: number | null;
  peso_kg: number | null;
  alto_cm: number | null;
  ancho_cm: number | null;
  largo_cm: number | null;
}

const estado = {
  productos: [] as Producto[],
  envios: [] as Envio[],
  proveedores: [] as Array<{ id: string; name: string; despacho_directo: boolean }>,
  filas: [] as Array<{ id: string; product_id: number; supplier_id: string; external_id: string; active: boolean; stock_available: number; stock_reserved: number; cost_price: number }>,
  gratisDesde: null as number | null,
  tablas: [] as string[],
  falla: null as string | null,
};

function consulta(tabla: string) {
  estado.tablas.push(tabla);
  const filtros: Record<string, unknown> = {};
  const filas = (): unknown[] => {
    if (tabla === "tienda_productos") return estado.productos;
    if (tabla === "suppliers") return estado.proveedores;
    if (tabla === "product_suppliers") return estado.filas.filter((f) => ((filtros.product_id as number[] | undefined) ?? []).includes(f.product_id));
    return [];
  };
  const respuesta = () => (estado.falla === tabla ? { data: null, error: { message: "sin conexión" } } : { data: filas(), error: null });
  const cadena: Record<string, unknown> = {};
  for (const metodo of ["select", "order"]) cadena[metodo] = () => cadena;
  cadena.eq = (columna: string, valor: unknown) => {
    filtros[columna] = valor;
    return cadena;
  };
  cadena.in = cadena.eq;
  cadena.range = async () => respuesta();
  cadena.maybeSingle = async () => ({ data: tabla === "tienda_configuracion" && estado.gratisDesde !== null ? { valor: estado.gratisDesde } : null, error: null });
  cadena.then = (alResolver: (v: unknown) => unknown) => Promise.resolve(respuesta()).then(alResolver);
  return cadena;
}

const base = {
  from: consulta,
  rpc: (nombre: string) => {
    const respuesta = { data: nombre === "tienda_envio_de_productos" ? estado.envios : [], error: null };
    return { range: async () => respuesta, then: (alResolver: (v: unknown) => unknown) => Promise.resolve(respuesta).then(alResolver) };
  },
};

vi.mock("../../api/_shared/supabaseServer.js", () => ({ getSupabaseAdmin: () => base, getSupabaseClient: () => base }));
vi.mock("@vercel/functions", () => ({ waitUntil: () => undefined }));

const atender = (await import("../../api/_tienda/feed")).default;

const producto = (id: number, extra: Partial<Producto> = {}): Producto => ({
  id,
  slug: `producto-${id}`,
  nombre: `Producto ${id}`,
  descripcion: `Descripción del producto ${id}.`,
  descripcion_corta: null,
  imagenes: [`https://fotos.test/${id}.jpg`],
  imagen: null,
  categoria_id: null,
  categoria_slug: "perifericos",
  marca: "Marca",
  hay_stock: true,
  precio_final_ars: 50_000,
  precio_lista_ars: 50_000,
  oferta: false,
  sku: `SKU-${id}`,
  tags: [],
  peso_kg: 2,
  ficha: null,
  ...extra,
});

/** Una caja de 40 × 30 × 50 cm pesa 15 kg por volumen (cada 4000 cm³, un kilo): más que sus 2 kg reales. */
const envio = (product_id: number, directo: boolean, extra: Partial<Envio> = {}): Envio => ({
  product_id,
  directo,
  tarifa: directo ? 9_000 : null,
  demora_dias_min: directo ? 3 : null,
  demora_dias_max: directo ? 6 : null,
  peso_kg: 2,
  alto_cm: 40,
  ancho_cm: 30,
  largo_cm: 50,
  ...extra,
});

const fila = (product_id: number, supplier_id: string, cost_price = 100) => ({
  id: `${supplier_id}-${product_id}`,
  product_id,
  supplier_id,
  external_id: String(7000 + product_id),
  active: true,
  stock_available: 5,
  stock_reserved: 0,
  cost_price,
});

async function feed(): Promise<{ codigo: number; items: Map<string, string> }> {
  const salida = { codigo: 0, cuerpo: "" };
  const res = {
    status(codigo: number) {
      salida.codigo = codigo;
      return res;
    },
    send(cuerpo: string) {
      salida.cuerpo = cuerpo;
      return res;
    },
    json(valor: unknown) {
      salida.cuerpo = JSON.stringify(valor);
      return res;
    },
    setHeader() {
      return res;
    },
  };
  await atender({ method: "GET", query: {}, headers: { host: "tienda.test" } } as unknown as VercelRequest, res as unknown as VercelResponse);
  const items = new Map<string, string>();
  for (const [, item] of salida.cuerpo.matchAll(/<item>([\s\S]*?)<\/item>/g)) items.set(/<g:id>(.*?)<\/g:id>/.exec(item)?.[1] ?? "", item);
  return { codigo: salida.codigo, items };
}

const etiquetaDe = (item: string | undefined) => /<g:shipping_label>(.*?)<\/g:shipping_label>/.exec(item ?? "")?.[1];
const pesoDe = (item: string | undefined) => /<g:shipping_weight>(.*?)<\/g:shipping_weight>/.exec(item ?? "")?.[1];
const costoDe = (item: string | undefined) => /<g:shipping>[\s\S]*?<g:price>(.*?)<\/g:price>[\s\S]*?<\/g:shipping>/.exec(item ?? "")?.[1] ?? null;

beforeEach(() => {
  estado.productos = [producto(1), producto(2)];
  estado.envios = [envio(1, true), envio(2, false)];
  estado.proveedores = [{ id: NB, name: "New Bytes", despacho_directo: true }];
  estado.filas = [fila(1, NB)];
  estado.gratisDesde = null;
  estado.tablas = [];
  estado.falla = null;
});

describe("Feed de productos: el envío de lo que despacha New Bytes", () => {
  it("no anuncia la tarifa plana de New Bytes: va como lo que se cotiza por destino, con el peso que cobra el correo", async () => {
    const { codigo, items } = await feed();
    expect(codigo).toBe(200);
    const deNewBytes = items.get("SKU-1");
    expect(etiquetaDe(deNewBytes)).toBe("se-cotiza");
    expect(costoDe(deNewBytes)).toBeNull();
    expect(deNewBytes).not.toContain("9000");
    expect(pesoDe(deNewBytes)).toBe("15 kg");
    // Lo que despacha Teqo sale igual que antes.
    const deTeqo = items.get("SKU-2");
    expect(etiquetaDe(deTeqo)).toBe("se-cotiza");
    expect(costoDe(deTeqo)).toBeNull();
    expect(pesoDe(deTeqo)).toBe("15 kg");
  });

  it("si New Bytes es el único mayorista directo, no hace falta leer los mayoristas de cada producto", async () => {
    await feed();
    expect(estado.tablas).toContain("suppliers");
    expect(estado.tablas).not.toContain("product_suppliers");
  });

  it("con el envío sin cargo sigue anunciando costo cero, con el plazo de New Bytes", async () => {
    estado.productos = [producto(1, { tags: ["envio-gratis"] }), producto(2)];
    const { items } = await feed();
    const deNewBytes = items.get("SKU-1");
    expect(costoDe(deNewBytes)).toBe("0.00 ARS");
    expect(deNewBytes).toContain("<g:min_transit_time>3</g:min_transit_time>");
    expect(deNewBytes).toContain("<g:max_transit_time>6</g:max_transit_time>");
    estado.productos = [producto(1), producto(2)];
    estado.gratisDesde = 40_000;
    expect(costoDe((await feed()).items.get("SKU-1"))).toBe("0.00 ARS");
  });

  it("otro mayorista directo sigue anunciando su tarifa plana y su etiqueta", async () => {
    estado.proveedores = [
      { id: NB, name: "New Bytes", despacho_directo: true },
      { id: OTRO, name: "Otro Mayorista", despacho_directo: true },
    ];
    estado.productos = [producto(1), producto(2), producto(3)];
    estado.envios = [envio(1, true), envio(2, false), envio(3, true, { tarifa: 7_500 })];
    estado.filas = [fila(1, NB), fila(3, OTRO)];
    const { items } = await feed();
    expect(etiquetaDe(items.get("SKU-1"))).toBe("se-cotiza");
    expect(costoDe(items.get("SKU-1"))).toBeNull();
    const deOtro = items.get("SKU-3");
    expect(etiquetaDe(deOtro)).toBe("despacho-directo");
    expect(costoDe(deOtro)).toBe("7500.00 ARS");
    // Lo de tarifa plana informa su peso real, como antes.
    expect(pesoDe(deOtro)).toBe("2 kg");
  });

  it("con más de un mayorista directo, un producto que tienen los dos es de quien lo despacha según la regla de la base", async () => {
    estado.proveedores = [
      { id: NB, name: "New Bytes", despacho_directo: true },
      { id: OTRO, name: "Otro Mayorista", despacho_directo: true },
    ];
    // El otro mayorista lo tiene más barato: lo despacha él, con su tarifa.
    estado.filas = [fila(1, NB, 200), fila(1, OTRO, 100)];
    expect(etiquetaDe((await feed()).items.get("SKU-1"))).toBe("despacho-directo");
    estado.filas = [fila(1, NB, 100), fila(1, OTRO, 200)];
    expect(etiquetaDe((await feed()).items.get("SKU-1"))).toBe("se-cotiza");
  });

  it("sin New Bytes entre los mayoristas directos, nada cambia", async () => {
    estado.proveedores = [{ id: OTRO, name: "Otro Mayorista", despacho_directo: true }];
    const deOtro = (await feed()).items.get("SKU-1");
    expect(etiquetaDe(deOtro)).toBe("despacho-directo");
    expect(costoDe(deOtro)).toBe("9000.00 ARS");
  });

  it("si no se pueden leer los mayoristas, no publica un feed con un envío que puede ser falso", async () => {
    estado.falla = "suppliers";
    const { codigo, items } = await feed();
    expect(codigo).toBe(500);
    expect(items.size).toBe(0);
  });
});
