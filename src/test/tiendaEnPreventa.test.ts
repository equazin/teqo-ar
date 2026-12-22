import { describe, expect, it } from "vitest";
import { disponibilidadDe } from "../../api/_tienda/feed";
import { parteDeLaHuella } from "../../api/_shared/despliegue";
import { preventaDe, seVende, type ProductoPublico } from "@/lib/tienda/catalogo";
import { resumenDelEnvio, type CotizacionDeEnvio } from "@/lib/tienda/envios";
import { tokenDeBaja } from "@/lib/tienda/llegadas";
import type { PedidoPublico } from "@/lib/tienda/pedidos";
import { armarSeguimiento } from "@/lib/tienda/seguimiento";
import { datosDelProducto } from "@/lib/tienda/seo";

const FECHA = "2027-01-15";

function producto(cambios: Partial<ProductoPublico> = {}): ProductoPublico {
  return {
    id: 7,
    slug: "monitor-27-7",
    nombre: "Monitor 27",
    descripcion_corta: null,
    descripcion: null,
    imagenes: [],
    imagen: null,
    categoria_nombre: "Monitores",
    categoria_id: 3,
    categoria_slug: "monitores",
    marca_id: null,
    marca: "Marca",
    hay_stock: false,
    pocas_unidades: false,
    sku: "M27",
    iva_rate: 21,
    precio_final_ars: 350000,
    precio_lista_ars: null,
    oferta: false,
    tags: null,
    peso_kg: 4,
    destacado: false,
    specs: null,
    ficha: null,
    precios_por_medio: null,
    ...cambios,
  };
}

describe("La preventa en el catálogo de la tienda", () => {
  it("un producto sin stock y con preventa se puede comprar, con su fecha", () => {
    const p = producto({ preventa: true, preventa_fecha: FECHA });
    expect(preventaDe(p)).toBe(FECHA);
    expect(seVende(p)).toBe(true);
  });

  it("con stock no es una preventa aunque la tenga cargada", () => {
    const p = producto({ hay_stock: true, preventa: true, preventa_fecha: FECHA });
    expect(preventaDe(p)).toBeNull();
    expect(seVende(p)).toBe(true);
  });

  it("sin stock ni preventa no se vende, tenga o no un ingreso en camino", () => {
    expect(seVende(producto())).toBe(false);
    expect(seVende(producto({ en_camino: true }))).toBe(false);
    // Lo que se guardó en el navegador antes de que existiera la preventa no trae esos datos.
    expect(preventaDe(producto({ preventa: undefined, preventa_fecha: undefined }))).toBeNull();
  });

  it("una preventa sin una fecha bien formada no se toma", () => {
    expect(seVende(producto({ preventa: true, preventa_fecha: null }))).toBe(false);
    expect(seVende(producto({ preventa: true, preventa_fecha: "pronto" }))).toBe(false);
  });
});

describe("Lo que se le dice a Google de una preventa", () => {
  it("los datos de la ficha la declaran como preventa, con el día desde el que se entrega", () => {
    const oferta = datosDelProducto(producto({ preventa: true, preventa_fecha: FECHA })).offers as Record<string, unknown>;
    expect(oferta.availability).toBe("https://schema.org/PreOrder");
    expect(oferta.availabilityStarts).toBe(FECHA);
  });

  it("con stock o sin él, los datos siguen como estaban", () => {
    const conStock = datosDelProducto(producto({ hay_stock: true })).offers as Record<string, unknown>;
    expect(conStock.availability).toBe("https://schema.org/InStock");
    expect("availabilityStarts" in conStock).toBe(false);
    expect((datosDelProducto(producto({ en_camino: true })).offers as Record<string, unknown>).availability).toBe("https://schema.org/OutOfStock");
  });

  it("el feed manda preorder con la fecha, y lo demás igual que antes", () => {
    expect(disponibilidadDe({ hay_stock: false, preventa: true, preventa_fecha: FECHA }).map((l) => l.trim())).toEqual([
      "<g:availability>preorder</g:availability>",
      "<g:availability_date>2027-01-15T00:00-0300</g:availability_date>",
    ]);
    expect(disponibilidadDe({ hay_stock: true, preventa: true, preventa_fecha: FECHA }).map((l) => l.trim())).toEqual(["<g:availability>in_stock</g:availability>"]);
    expect(disponibilidadDe({ hay_stock: false }).map((l) => l.trim())).toEqual(["<g:availability>out_of_stock</g:availability>"]);
    expect(disponibilidadDe({ hay_stock: false, preventa: true, preventa_fecha: null }).map((l) => l.trim())).toEqual(["<g:availability>out_of_stock</g:availability>"]);
  });
});

describe("La huella del catálogo", () => {
  it("no cambia para los productos sin preventa ni ingreso próximo", () => {
    expect(parteDeLaHuella({ id: 7, precio_final_ars: 350000, hay_stock: true })).toBe("7:350000:1");
    expect(parteDeLaHuella({ id: 7, precio_final_ars: null, hay_stock: false, preventa: false, preventa_fecha: null, en_camino: false })).toBe("7::0");
  });

  it("cambia cuando abre o cierra la preventa, cambia su fecha o aparece un ingreso", () => {
    const base = { id: 7, precio_final_ars: 350000, hay_stock: false };
    const huellas = [
      parteDeLaHuella(base),
      parteDeLaHuella({ ...base, en_camino: true }),
      parteDeLaHuella({ ...base, preventa: true, preventa_fecha: FECHA }),
      parteDeLaHuella({ ...base, preventa: true, preventa_fecha: "2027-02-01" }),
    ];
    expect(new Set(huellas).size).toBe(4);
  });
});

describe("El plazo del envío en una preventa", () => {
  const cotizacion = { disponible: true, gratis: false, precio: 9000, demora_dias_min: 3, demora_dias_max: 5 } as CotizacionDeEnvio;

  it("cuenta desde el despacho, no desde el pago", () => {
    expect(resumenDelEnvio(cotizacion, true).plazo).toBe("Llega en 3 a 5 días hábiles desde el despacho");
    expect(resumenDelEnvio(cotizacion).plazo).toBe("Llega en 3 a 5 días hábiles desde que se acredita el pago");
  });
});

describe("La compra en preventa en su página", () => {
  const AHORA = new Date("2026-12-22T13:00:00Z");
  const pedido = (cambios: Partial<PedidoPublico> = {}): PedidoPublico => ({
    id: 42,
    numero: "ORD-0042",
    estado: "pagado",
    creado_en: "2026-12-20T17:20:00Z",
    pagado_en: "2026-12-20T17:32:00Z",
    preparando_en: null,
    enviado_en: null,
    entregado_en: null,
    total: 100,
    subtotal: 100,
    envio_costo: 0,
    envio_demora_dias_min: 3,
    envio_demora_dias_max: 6,
    descuento: 0,
    medio_pago: "transferencia",
    seguimiento: null,
    seguimiento_url: null,
    transporte: "Andreani",
    envio_opcion: "domicilio",
    sucursal: null,
    envio: null,
    comprador: { nombre: "Prueba", email: "prueba@ejemplo.com" },
    direccion: null,
    items: [],
    ...cambios,
  });

  it("pagada, dice desde cuándo se despacha y no que ya se está preparando", () => {
    const s = armarSeguimiento(pedido({ preventa_fecha: FECHA }), AHORA);
    expect(s?.titulo).toBe("Recibimos tu pago");
    expect(s?.detalle).toContain("Tu compra es una preventa: se despacha desde el 15 de enero de 2027.");
    expect(s?.detalle).toContain("Llega en 3 a 6 días hábiles desde el despacho.");
    expect(s?.detalle).not.toContain("Ahora preparamos");
    expect(s?.detalle).not.toContain("acreditó");
  });

  it("una compra común sigue diciendo lo de siempre", () => {
    const s = armarSeguimiento(pedido(), AHORA);
    expect(s?.detalle).toContain("Ahora preparamos tu compra.");
    expect(s?.detalle).toContain("desde que se acreditó el pago.");
    expect(armarSeguimiento(pedido({ preventa_fecha: null }), AHORA)?.detalle).toBe(s?.detalle);
  });
});

describe("El enlace para cancelar un aviso de llegada", () => {
  const token = "a1".repeat(32);

  it("toma el token solo si está bien formado", () => {
    expect(tokenDeBaja(`?cancelar-aviso=${token}`)).toBe(token);
    expect(tokenDeBaja(`?utm_source=mail&cancelar-aviso=${token}`)).toBe(token);
    expect(tokenDeBaja("?cancelar-aviso=abc")).toBeNull();
    expect(tokenDeBaja(`?cancelar-aviso=${token.toUpperCase()}`)).toBeNull();
    expect(tokenDeBaja("")).toBeNull();
  });
});
