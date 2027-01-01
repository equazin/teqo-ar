import { describe, expect, it } from "vitest";
import { destinoDeLaCompra, entregaSinCargar, faltantesDeLaEntrega, leerEntregaEnLocal } from "../../api/_shared/entregaEnLocal";
import { direccionParaNewBytes } from "../../api/_shared/newBytesCompras";

// Datos inventados: no son del local ni de ningún comprador.
const ENTREGA = leerEntregaEnLocal({
  recibe: "  Depósito   de prueba ",
  email: "deposito@example.com",
  telefono: "011 5555-0000",
  calle: "Calle Falsa",
  numero: "123",
  piso: "Local 2",
  codigo_postal: "1000",
  localidad: "Ciudad de prueba",
  provincia: "Buenos Aires",
});
const pedido = (opcion: string, detalle: { opcion?: unknown } | null = null) => ({
  comprador_nombre: " Comprador de prueba ",
  comprador_email: "comprador@example.com",
  comprador_telefono: "3415550000",
  direccion_envio: opcion === "local" ? { opcion } : { opcion, calle: "Otra Calle", numero: "45", codigo_postal: "5000", localidad: "Otra ciudad", provincia: "Córdoba" },
  envio_detalle: detalle,
});

describe("datos para recibir en el local", () => {
  it("se leen limpios y, si no hay nada cargado, quedan vacíos", () => {
    expect(ENTREGA.recibe).toBe("Depósito de prueba");
    expect(faltantesDeLaEntrega(ENTREGA)).toEqual([]);
    expect(entregaSinCargar(leerEntregaEnLocal(null))).toBe(true);
    expect(entregaSinCargar(ENTREGA)).toBe(false);
  });

  it("dice qué falta o está mal", () => {
    expect(faltantesDeLaEntrega({ ...ENTREGA, email: "sin arroba", telefono: "123", codigo_postal: "10" })).toEqual(["el email", "el teléfono", "el código postal de 4 números"]);
    expect(faltantesDeLaEntrega(leerEntregaEnLocal({}))).toHaveLength(8);
  });
});

describe("a dónde manda New Bytes el pedido", () => {
  it("con envío, al domicilio y a nombre de quien compra, aunque el local esté cargado", () => {
    const destino = destinoDeLaCompra(pedido("domicilio"), ENTREGA);
    expect(destino).toMatchObject({ enElLocal: false, nombre: "Comprador de prueba", email: "comprador@example.com", faltaCargar: [] });
    expect(direccionParaNewBytes(destino.direccion, destino.telefono)).toMatchObject({ direccion: { direccion: "Otra Calle 45", codigoPostal: "5000", telefono: "3415550000" } });
  });

  it("con retiro, al local y con los datos del panel", () => {
    for (const compra of [pedido("local"), pedido("domicilio", { opcion: "local" })]) {
      const destino = destinoDeLaCompra(compra, ENTREGA);
      expect(destino).toMatchObject({ enElLocal: true, nombre: "Depósito de prueba", email: "deposito@example.com", faltaCargar: [] });
      expect(direccionParaNewBytes(destino.direccion, destino.telefono)).toEqual({
        direccion: { direccion: "Calle Falsa 123, Local 2", telefono: "01155550000", codigoPostal: "1000", localidad: "Ciudad de prueba", provincia: "Buenos Aires" },
      });
    }
  });

  it("con retiro y sin los datos del local, avisa qué falta y nunca usa los de quien compra", () => {
    const destino = destinoDeLaCompra(pedido("local"), leerEntregaEnLocal(null));
    expect(destino.faltaCargar).toHaveLength(8);
    expect(destino.nombre).toBe("");
    expect(destino.telefono).toBe("");
  });
});
