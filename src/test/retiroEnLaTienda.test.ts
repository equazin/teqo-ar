import { afterEach, describe, expect, it, vi } from "vitest";
import { textoDelEnvio } from "@/lib/api/compradores";
import { costoDelEnvio } from "@/lib/panel/cuentasDelPedido";
import { armarPdfDelPedido, type DatosDelComprobante } from "@/lib/panel/pdfDelPedido";
import { ACLARACION_DEL_RETIRO, consultarRetiro, retiroDeLaCompra } from "@/lib/tienda/envios";
import { etiquetaDeEstado, type PedidoPublico } from "@/lib/tienda/pedidos";
import { armarSeguimiento } from "@/lib/tienda/seguimiento";

// Datos inventados: ni la dirección ni el horario son los de ningún local.
const RETIRO = { direccion: "Calle de Prueba 123, Ciudad Ejemplo", horario: "Lunes a viernes de 10 a 17 h", indicaciones: "Traé el DNI de quien compró" };
const GUARDADO = `${RETIRO.direccion}\n${RETIRO.horario}\n${RETIRO.indicaciones}`;
const ITEMS = [{ product_id: 1, cantidad: 1 }];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("La compra pregunta si se puede retirar en el local", () => {
  const contesta = (cuerpo: unknown, ok = true) => {
    const pedido = vi.fn(async () => ({ ok, json: async () => cuerpo }));
    vi.stubGlobal("fetch", pedido);
    return pedido;
  };

  it("pregunta por el carrito y devuelve dónde y cuándo se retira", async () => {
    const pedido = contesta({ ok: true, data: { retiro: { ...RETIRO, direccion: `  ${RETIRO.direccion} ` } } });
    expect(await consultarRetiro(ITEMS)).toEqual(RETIRO);
    expect(pedido).toHaveBeenCalledTimes(1);
    const [direccion, opciones] = pedido.mock.calls[0] as unknown as [string, { method: string; body: string }];
    expect(direccion).toBe("/api/envios?recurso=retiro");
    expect(opciones.method).toBe("POST");
    expect(JSON.parse(opciones.body)).toEqual({ items: ITEMS });
  });

  it("sin indicaciones también se ofrece", async () => {
    contesta({ ok: true, data: { retiro: { direccion: RETIRO.direccion, horario: RETIRO.horario } } });
    expect(await consultarRetiro(ITEMS)).toEqual({ ...RETIRO, indicaciones: "" });
  });

  it("no se ofrece si el servidor dice que no, contesta a medias o falla", async () => {
    contesta({ ok: true, data: { retiro: null } });
    expect(await consultarRetiro(ITEMS)).toBeNull();
    contesta({ ok: true, data: { retiro: { direccion: RETIRO.direccion, horario: "  " } } });
    expect(await consultarRetiro(ITEMS)).toBeNull();
    contesta({ ok: true, data: { retiro: { direccion: 7, horario: RETIRO.horario } } });
    expect(await consultarRetiro(ITEMS)).toBeNull();
    contesta({ ok: false, error: "Demasiadas consultas seguidas." }, false);
    expect(await consultarRetiro(ITEMS)).toBeNull();
    contesta({ ok: true, data: { retiro: RETIRO } }, false);
    expect(await consultarRetiro(ITEMS)).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("sin conexión"))));
    expect(await consultarRetiro(ITEMS)).toBeNull();
  });

  it("con el carrito vacío ni pregunta", async () => {
    const pedido = contesta({ ok: true, data: { retiro: RETIRO } });
    expect(await consultarRetiro([])).toBeNull();
    expect(pedido).not.toHaveBeenCalled();
  });
});

describe("La página de la compra con retiro en el local", () => {
  // 29/12/2026 a las 10:00 en Argentina.
  const AHORA = new Date("2026-12-29T13:00:00Z");

  function pedido(cambios: Partial<PedidoPublico> = {}): PedidoPublico {
    return {
      id: 50,
      numero: "ORD-0050",
      estado: "pagado",
      creado_en: "2026-12-26T17:20:00Z",
      pagado_en: "2026-12-26T17:32:00Z",
      preparando_en: null,
      enviado_en: null,
      entregado_en: null,
      total: 100,
      subtotal: 100,
      envio_costo: 0,
      envio_demora_dias_min: null,
      envio_demora_dias_max: null,
      descuento: 0,
      medio_pago: "transferencia",
      seguimiento: null,
      seguimiento_url: null,
      transporte: null,
      envio_opcion: "local",
      sucursal: GUARDADO,
      envio: null,
      comprador: { nombre: "Prueba", email: "prueba@example.com" },
      direccion: null,
      items: [],
      ...cambios,
    };
  }

  it("lee dónde y cuándo se retira de lo que guardó la compra", () => {
    expect(retiroDeLaCompra(GUARDADO)).toEqual(RETIRO);
    expect(retiroDeLaCompra(`${RETIRO.direccion}\n${RETIRO.horario}`)).toEqual({ ...RETIRO, indicaciones: "" });
    expect(retiroDeLaCompra(null)).toBeNull();
    expect(retiroDeLaCompra("")).toBeNull();
  });

  it("llama a los estados por lo que son para quien retira", () => {
    expect(etiquetaDeEstado("enviado", "local")).toBe("Listo para retirar");
    expect(etiquetaDeEstado("entregado", "local")).toBe("Retirado");
    expect(etiquetaDeEstado("pagado", "local")).toBe(etiquetaDeEstado("pagado"));
    expect(etiquetaDeEstado("enviado", "domicilio")).toBe(etiquetaDeEstado("enviado"));
    expect(etiquetaDeEstado("enviado")).not.toBe("Listo para retirar");
    expect(etiquetaDeEstado("entregado", "sucursal")).not.toBe("Retirado");
  });

  it("con el pago acreditado pide esperar el aviso de pedido listo", () => {
    const s = armarSeguimiento(pedido(), AHORA);
    expect(s?.titulo).toBe("Recibimos tu pago");
    expect(s?.detalle).toContain(ACLARACION_DEL_RETIRO);
    expect(s?.pasos.map((p) => p.nombre)).toEqual(["Pago acreditado", "En preparación", "Listo para retirar", "Retirado"]);
    expect(s?.pasos.map((p) => p.estado)).toEqual(["actual", "pendiente", "pendiente", "pendiente"]);
    // Sin transporte, sin número y sin enlace de seguimiento.
    expect(s).toMatchObject({ transporte: null, numero: null, enlace: null, movimientos: [] });
  });

  it("en preparación sigue pidiendo esperar el aviso, sin mostrar todavía dónde retirar como si estuviera lista", () => {
    const s = armarSeguimiento(pedido({ estado: "preparando", preparando_en: "2026-12-27T14:00:00Z" }), AHORA);
    expect(s?.titulo).toBe("Estamos preparando tu compra");
    expect(s?.detalle).toBe(ACLARACION_DEL_RETIRO);
    expect(s?.pasos.map((p) => p.estado)).toEqual(["hecho", "actual", "pendiente", "pendiente"]);
    expect(s?.detalle).not.toContain("ya podés pasar");
  });

  it("lista para retirar dice que ya se puede pasar, dónde y cuándo", () => {
    const s = armarSeguimiento(pedido({ estado: "enviado", preparando_en: "2026-12-27T14:00:00Z", enviado_en: "2026-12-28T15:00:00Z" }), AHORA);
    expect(s?.titulo).toBe("Listo para retirar");
    expect(s?.detalle).toContain("ya podés pasar a retirarla");
    expect(s?.detalle).toContain("Dónde: Calle de Prueba 123, Ciudad Ejemplo.");
    expect(s?.detalle).toContain("Cuándo: Lunes a viernes de 10 a 17 h.");
    expect(s?.detalle).toContain("Traé el DNI de quien compró.");
    expect(s?.detalle).not.toContain(ACLARACION_DEL_RETIRO);
    expect(s?.pasos.map((p) => p.estado)).toEqual(["hecho", "hecho", "actual", "pendiente"]);
    expect(s?.pasos[2]).toMatchObject({ nombre: "Listo para retirar", icono: "sucursal", detalle: RETIRO.direccion });
  });

  it("retirada cierra el recorrido", () => {
    const s = armarSeguimiento(
      pedido({ estado: "entregado", preparando_en: "2026-12-27T14:00:00Z", enviado_en: "2026-12-28T15:00:00Z", entregado_en: "2026-12-28T19:00:00Z" }),
      AHORA,
    );
    expect(s?.titulo).toBe("Retirado");
    expect(s?.detalle).toContain("Gracias por comprar en Teqo.");
    expect(s?.pasos.map((p) => p.estado)).toEqual(["hecho", "hecho", "hecho", "final"]);
  });

  it("una preventa con retiro dice desde cuándo se prepara", () => {
    const s = armarSeguimiento(pedido({ preventa_fecha: "2027-01-15" }), AHORA);
    expect(s?.detalle).toContain("se prepara desde el 15 de enero de 2027");
    expect(s?.detalle).toContain(ACLARACION_DEL_RETIRO);
  });

  it("una compra con envío no cambia", () => {
    const s = armarSeguimiento(pedido({ envio_opcion: "domicilio", sucursal: null, transporte: "Andreani", envio_demora_dias_min: 3, envio_demora_dias_max: 6 }), AHORA);
    expect(s?.pasos.map((p) => p.nombre)).not.toContain("Listo para retirar");
    expect(s?.detalle).not.toContain(ACLARACION_DEL_RETIRO);
  });
});

describe("El panel con una compra con retiro en el local", () => {
  it("las cuentas del pedido no le ponen costo de envío", () => {
    expect(costoDelEnvio({ shipping_cost: 0, envio_detalle: { opcion: "local", costo: 0 } })).toEqual({ monto: 0, origen: "retiro en el local" });
    // Sin retiro, un envío sin cargo y sin dato sigue como estaba.
    expect(costoDelEnvio({ shipping_cost: 0, envio_detalle: null })).toEqual({ monto: null, origen: "sin dato" });
  });

  it("el último envío del comprador dice que retiró en el local", () => {
    const sinDireccion = { calle: null, numero: null, piso: null, localidad: null, provincia: null, codigo_postal: null };
    expect(textoDelEnvio({ ...sinDireccion, opcion: "local", sucursal: GUARDADO })).toBe("Retiro en el local: Calle de Prueba 123, Ciudad Ejemplo");
    expect(textoDelEnvio({ ...sinDireccion, opcion: "local", sucursal: null })).toBe("Retiro en el local");
    expect(textoDelEnvio({ ...sinDireccion, opcion: "sucursal", sucursal: "Sucursal de prueba", localidad: "Salta", provincia: "Salta" })).toBe(
      "Retiro en sucursal: Sucursal de prueba, Salta, Salta",
    );
  });

  const comprobante: DatosDelComprobante = {
    numero: "ORD-0050",
    fecha: "2026-12-26T14:00:00Z",
    estado: "enviado",
    medio_pago: "transferencia",
    comprador: { nombre: "Comprador de prueba", email: "comprador@example.com", telefono: "3410000000", documento: "30111222" },
    direccion: { opcion: "local" },
    envio: { costo: 0, transporte: null, sucursal: GUARDADO, opcion: "local" },
    lineas: [{ nombre: "Teclado de prueba", cantidad: 1, precio: 50_000 }],
    subtotal: 50_000,
    descuento: 0,
    total: 50_000,
    cuenta: null,
    vence_en: null,
    enlace: "https://tienda.example.com/compra/50?t=abc",
  };

  it("el comprobante dice dónde se retira y que está listo para retirar", () => {
    const texto = armarPdfDelPedido(comprobante, null).output();
    expect(texto).toContain("RETIRA EN EL LOCAL");
    // La dirección no entra en un renglón de la tarjeta: sigue en el de abajo, no se corta.
    expect(texto).toContain("Calle de Prueba 123,");
    expect(texto).toContain("Ejemplo");
    expect(texto).toContain("Lunes a viernes de 10 a 17 h");
    expect(texto).toContain("Retiro en el local");
    expect(texto).toContain("Sin cargo");
    expect(texto).toContain("Listo para retirar");
    expect(texto).not.toContain("Enviado");
    expect(armarPdfDelPedido({ ...comprobante, estado: "entregado" }, null).output()).toContain("Retirado");
  });

  it("el comprobante de un envío sigue igual", () => {
    const conEnvio: DatosDelComprobante = {
      ...comprobante,
      direccion: { calle: "Calle de prueba", numero: "123", piso: "", codigo_postal: "2000", localidad: "Rosario", provincia: "Santa Fe" },
      envio: { costo: 9_000, transporte: "Transporte de prueba", sucursal: null },
    };
    const texto = armarPdfDelPedido(conEnvio, null).output();
    expect(texto).not.toContain("RETIRA EN EL LOCAL");
    expect(texto).not.toContain("Listo para retirar");
    expect(texto).toContain("Calle de prueba 123");
    expect(texto).toContain("Transporte de prueba");
  });
});
