import { describe, expect, it } from "vitest";
import {
  ACLARACION_DEL_RETIRO,
  detalleConRetiroAlDia,
  leerConfiguracionDeRetiro,
  retiroDelPedido,
  retiroListo,
  textoDeDondeSeRetira,
  textoDelRetiro,
} from "../../api/_shared/retiro";
import { compraRecibidaHTML, listaParaRetirarHTML, pagoAcreditadoHTML, pedidoEntregadoHTML } from "../../api/_shared/plantillas";
import { pedidoDeLaTiendaSchema, pedidoDelPanelSchema } from "../../api/_shared/schemas";

// Datos inventados: ni la dirección ni el horario son los de ningún local.
const RETIRO = { direccion: "Calle de Prueba 123, Ciudad Ejemplo", horario: "Lunes a viernes de 10 a 17 h", indicaciones: "Traé el DNI de quien compró" };

describe("Retiro en el local: la configuración del panel", () => {
  it("lee lo guardado sin espacios de más ni saltos de renglón", () => {
    expect(
      leerConfiguracionDeRetiro({ activo: true, direccion: "  Calle de Prueba 123,\n Ciudad Ejemplo ", horario: " Lunes a viernes\tde 10 a 17 h ", indicaciones: "" }),
    ).toEqual({ activo: true, direccion: "Calle de Prueba 123, Ciudad Ejemplo", horario: "Lunes a viernes de 10 a 17 h", indicaciones: "" });
  });

  it("sin nada guardado queda apagado y vacío", () => {
    for (const crudo of [null, undefined, "si", 7, []]) {
      expect(leerConfiguracionDeRetiro(crudo)).toEqual({ activo: false, direccion: "", horario: "", indicaciones: "" });
    }
  });

  it("solo se enciende con un verdadero explícito", () => {
    expect(leerConfiguracionDeRetiro({ ...RETIRO, activo: "true" }).activo).toBe(false);
    expect(leerConfiguracionDeRetiro({ ...RETIRO, activo: 1 }).activo).toBe(false);
    expect(leerConfiguracionDeRetiro({ ...RETIRO, activo: true }).activo).toBe(true);
  });

  it("corta los textos largos", () => {
    const largo = leerConfiguracionDeRetiro({ direccion: "a".repeat(500), horario: "b".repeat(500), indicaciones: "c".repeat(500) });
    expect([largo.direccion.length, largo.horario.length, largo.indicaciones.length]).toEqual([160, 160, 300]);
  });

  it("se ofrece solo encendido y con la dirección y el horario cargados", () => {
    expect(retiroListo({ activo: true, ...RETIRO })).toBe(true);
    expect(retiroListo({ activo: true, ...RETIRO, indicaciones: "" })).toBe(true);
    expect(retiroListo({ activo: false, ...RETIRO })).toBe(false);
    expect(retiroListo({ activo: true, ...RETIRO, direccion: "" })).toBe(false);
    expect(retiroListo({ activo: true, ...RETIRO, horario: "" })).toBe(false);
  });
});

describe("Retiro en el local: lo que guarda el pedido", () => {
  it("guarda dónde y cuándo se retira, un dato por renglón", () => {
    expect(textoDelRetiro(RETIRO)).toBe("Calle de Prueba 123, Ciudad Ejemplo\nLunes a viernes de 10 a 17 h\nTraé el DNI de quien compró");
    expect(textoDelRetiro({ ...RETIRO, indicaciones: "" })).toBe("Calle de Prueba 123, Ciudad Ejemplo\nLunes a viernes de 10 a 17 h");
    expect(textoDeDondeSeRetira(RETIRO)).toBe("Retiro en el local: Calle de Prueba 123, Ciudad Ejemplo");
  });

  it("reconoce un pedido con retiro por su detalle", () => {
    expect(retiroDelPedido({ opcion: "local", retiro: RETIRO })).toEqual(RETIRO);
    expect(retiroDelPedido({ opcion: "domicilio", retiro: RETIRO })).toBeNull();
    expect(retiroDelPedido({ opcion: "sucursal", sucursal: "Sucursal de prueba" })).toBeNull();
    expect(retiroDelPedido(null)).toBeNull();
  });

  it("al quedar lista para retirar toma la dirección y el horario que el panel tiene ese día", () => {
    const detalle = { opcion: "local", retiro: RETIRO, sucursal: textoDelRetiro(RETIRO), costo: 0, cotizado_en: "2026-12-28T12:00:00.000Z" };
    // Aunque el retiro esté apagado para compras nuevas: la que ya se hizo con retiro se sigue retirando.
    const hoy = { activo: false, direccion: "Otra Calle 456, Ciudad Ejemplo", horario: "Sábados de 9 a 13 h", indicaciones: "" };
    expect(detalleConRetiroAlDia(detalle, hoy)).toEqual({
      ...detalle,
      retiro: { direccion: "Otra Calle 456, Ciudad Ejemplo", horario: "Sábados de 9 a 13 h", indicaciones: "" },
      sucursal: "Otra Calle 456, Ciudad Ejemplo\nSábados de 9 a 13 h",
    });
  });

  it("si el panel ya no tiene los datos completos, vale lo que quedó guardado en el pedido", () => {
    const detalle = { opcion: "local", retiro: RETIRO };
    expect(detalleConRetiroAlDia(detalle, { direccion: "Otra Calle 456", horario: "" })).toBeNull();
    expect(detalleConRetiroAlDia(detalle, null)).toBeNull();
    expect(detalleConRetiroAlDia({ opcion: "domicilio" }, RETIRO)).toBeNull();
  });
});

describe("Retiro en el local: el pedido que manda la compra", () => {
  const comprador = { nombre: "Comprador de prueba", email: "comprador@example.com", telefono: "3415550000", documento: "30111222" };
  const pedido = (envio: Record<string, unknown>) => ({ items: [{ product_id: 1, quantity: 1 }], comprador, envio, medio_pago: "transferencia" });
  const direccion = { calle: "Calle", numero: "123", codigo_postal: "4400", localidad: "Salta", provincia: "Salta" };
  const queFalta = (envio: Record<string, unknown>) => {
    const r = pedidoDeLaTiendaSchema.safeParse(pedido(envio));
    return r.success ? [] : r.error.issues.map((i) => i.path.join(".")).sort();
  };

  it("con retiro no pide la dirección", () => {
    const r = pedidoDeLaTiendaSchema.safeParse(pedido({ opcion: "local", precio_visto: 0 }));
    expect(r.success).toBe(true);
    expect(r.success && r.data.envio).toEqual({ opcion: "local", precio_visto: 0 });
  });

  it("con envío sigue pidiendo la dirección completa", () => {
    expect(queFalta({ opcion: "domicilio" })).toEqual(["envio.calle", "envio.codigo_postal", "envio.localidad", "envio.numero", "envio.provincia"]);
    expect(queFalta({ ...direccion, calle: undefined, opcion: "domicilio-203" })).toEqual(["envio.calle"]);
    // Sin opción vale "domicilio": también pide la dirección.
    expect(queFalta({})).toHaveLength(5);
  });

  it("retirar en una sucursal del transporte no es retirar en el local: pide la dirección", () => {
    expect(queFalta({ opcion: "sucursal-233", sucursal_id: 9 })).toHaveLength(5);
  });

  it("con envío y dirección completa pasa como siempre", () => {
    expect(pedidoDeLaTiendaSchema.safeParse(pedido({ ...direccion, opcion: "domicilio" })).success).toBe(true);
  });

  it("el pedido que carga el panel sigue las mismas reglas", () => {
    const delPanel = (envio: Record<string, unknown>) => pedidoDelPanelSchema.safeParse({ ...pedido(envio), comprador: { nombre: "Comprador de prueba", email: "comprador@example.com" } });
    expect(delPanel({ opcion: "local", precio_visto: 0 }).success).toBe(true);
    expect(delPanel({ opcion: "domicilio" }).success).toBe(false);
    expect(delPanel({ ...direccion, opcion: "domicilio" }).success).toBe(true);
  });
});

describe("Retiro en el local: los correos", () => {
  const enlace = "https://tienda.example.com/compra/50?t=abc";

  it("la compra recibida dice dónde y cuándo se retira y que hay que esperar el aviso", () => {
    const html = compraRecibidaHTML({
      numero: "ORD-0050",
      nombre: "Comprador de prueba",
      lineas: [{ nombre: "Teclado de prueba", cantidad: 1, precioFinal: 50_000 }],
      subtotal: 50_000,
      envio: 0,
      descuento: 0,
      total: 50_000,
      medioPago: "transferencia",
      enlace,
      retiro: RETIRO,
    });
    expect(html).toContain("Retiro en el local.");
    expect(html).toContain("Calle de Prueba 123, Ciudad Ejemplo · Lunes a viernes de 10 a 17 h.");
    expect(html).toContain(ACLARACION_DEL_RETIRO);
    expect(html).toContain(">Retiro en el local</td>");
    expect(html).toContain("Sin cargo");
    expect(html).not.toContain(">Envío</td>");
  });

  it("sin retiro, la compra recibida queda como estaba", () => {
    const html = compraRecibidaHTML({
      numero: "ORD-0051",
      nombre: "Comprador de prueba",
      lineas: [{ nombre: "Teclado de prueba", cantidad: 1, precioFinal: 50_000 }],
      subtotal: 50_000,
      envio: 9_000,
      descuento: 0,
      total: 59_000,
      medioPago: "transferencia",
      enlace,
    });
    expect(html).toContain(">Envío</td>");
    expect(html).not.toContain("Retiro en el local");
    expect(html).not.toContain(ACLARACION_DEL_RETIRO);
  });

  it("el pago acreditado de un retiro no promete plazo de envío ni número de seguimiento", () => {
    const html = pagoAcreditadoHTML({ numero: "ORD-0050", nombre: "Comprador de prueba", total: 50_000, demora: "Llega en 3 a 6 días hábiles.", enlace, retiro: RETIRO });
    expect(html).toContain("Retiro en el local.");
    expect(html).toContain(ACLARACION_DEL_RETIRO);
    expect(html).not.toContain("Llega en 3 a 6 días hábiles.");
    expect(html).not.toContain("número de seguimiento");
  });

  it("el pago acreditado de un envío sigue con su plazo y el aviso del seguimiento", () => {
    const html = pagoAcreditadoHTML({ numero: "ORD-0051", nombre: "Comprador de prueba", total: 59_000, demora: "Llega en 3 a 6 días hábiles.", enlace });
    expect(html).toContain("Llega en 3 a 6 días hábiles.");
    expect(html).toContain("número de seguimiento");
    expect(html).not.toContain("Retiro en el local");
  });

  it("una preventa con retiro dice desde cuándo se prepara, no desde cuándo se despacha", () => {
    const conRetiro = pagoAcreditadoHTML({ numero: "ORD-0050", nombre: "Comprador de prueba", total: 50_000, demora: null, enlace, preventaFecha: "2027-01-15", retiro: RETIRO });
    const conEnvio = pagoAcreditadoHTML({ numero: "ORD-0051", nombre: "Comprador de prueba", total: 50_000, demora: null, enlace, preventaFecha: "2027-01-15" });
    expect(conRetiro).toContain("Se prepara completa desde el 15 de enero de 2027");
    expect(conRetiro).not.toContain("Se despacha");
    expect(conEnvio).toContain("Se despacha completa desde el 15 de enero de 2027");
  });

  it("el aviso de pedido listo dice que ya se puede pasar a retirar, dónde y cuándo", () => {
    const html = listaParaRetirarHTML({ numero: "ORD-0050", nombre: "Comprador de prueba", retiro: RETIRO, enlace });
    expect(html).toContain("Tu pedido está listo para retirar");
    expect(html).toContain("está preparada y lista para retirar en el local");
    expect(html).toContain("<strong>Dónde:</strong> Calle de Prueba 123, Ciudad Ejemplo");
    expect(html).toContain("<strong>Cuándo:</strong> Lunes a viernes de 10 a 17 h");
    expect(html).toContain("Traé el DNI de quien compró");
    expect(html).toContain(enlace.replace("&", "&amp;"));
    // Ya llegó el aviso: no se le pide que lo espere.
    expect(html).not.toContain(ACLARACION_DEL_RETIRO);
  });

  it("el aviso de pedido listo escapa lo que cargó el panel", () => {
    const html = listaParaRetirarHTML({ numero: "ORD-0050", nombre: "Comprador", retiro: { direccion: "Calle <b>1</b>", horario: "10 a 17 & feriados", indicaciones: "" }, enlace });
    expect(html).toContain("Calle &lt;b&gt;1&lt;/b&gt;");
    expect(html).toContain("10 a 17 &amp; feriados");
    expect(html).not.toContain("<b>1</b>");
  });

  it("una compra retirada figura como retirada, no como entregada", () => {
    const base = { numero: "ORD-0050", nombre: "Comprador de prueba", enlace, enlaceArrepentimiento: "https://tienda.example.com/arrepentimiento" };
    expect(pedidoEntregadoHTML({ ...base, retirada: true })).toContain("figura como retirada");
    expect(pedidoEntregadoHTML({ ...base, retirada: true })).toContain("Retiraste tu pedido");
    expect(pedidoEntregadoHTML(base)).toContain("figura como entregada");
    expect(pedidoEntregadoHTML(base)).not.toContain("Retiraste tu pedido");
  });
});
