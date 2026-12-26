import { describe, expect, it } from "vitest";
import { costoDelEnvio } from "@/lib/panel/cuentasDelPedido";

// De dónde sale el costo del envío que muestran las cuentas del pedido. Datos inventados.
describe("Cuentas del pedido: el costo del envío y su origen", () => {
  it("lo que cotizó New Bytes al vender", () => {
    const pedido = { shipping_cost: 27_110, envio_detalle: { opcion: "domicilio", costo: 27_101, new_bytes: { transporte: "A domicilio por Entregar", costo: 27_101 } } };
    expect(costoDelEnvio(pedido)).toEqual({ monto: 27_101, origen: "cotización de New Bytes" });
  });

  it("un carrito mezclado suma la cotización de Zipnova y la de New Bytes", () => {
    const pedido = { shipping_cost: 33_000, envio_detalle: { costo: 57_101, zipnova: { precio_zipnova: 30_000 }, new_bytes: { transporte: "Andreani", costo: 27_101 } } };
    expect(costoDelEnvio(pedido)).toEqual({ monto: 57_101, origen: "cotización de Zipnova y de New Bytes" });
  });

  it("Zipnova solo, la tarifa plana y los pedidos anteriores quedan como estaban", () => {
    expect(costoDelEnvio({ shipping_cost: 11_000, envio_detalle: { costo: 10_000, zipnova: { precio_zipnova: 10_000 } } })).toEqual({ monto: 10_000, origen: "cotización de Zipnova" });
    expect(costoDelEnvio({ shipping_cost: 9_000, envio_detalle: { costo: 9_000 } })).toEqual({ monto: 9_000, origen: "tarifa del envío" });
    expect(costoDelEnvio({ shipping_cost: 9_000, envio_detalle: null })).toEqual({ monto: 9_000, origen: "tarifa cobrada" });
    expect(costoDelEnvio({ shipping_cost: 0, envio_detalle: null })).toEqual({ monto: null, origen: "sin dato" });
  });
});
