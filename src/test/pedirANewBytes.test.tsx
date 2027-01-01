import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ prepararCompraNewBytes: vi.fn(), comprarANewBytes: vi.fn() }));
vi.mock("@/lib/api/pagos", () => api);

import { PedirANewBytes } from "@/components/admin/PedirANewBytes";
import type { CompraNewBytesPreparada, OpcionDeEnvioNewBytes } from "@/lib/api/pagos";

// El grupo de opciones mide su tamaño con ResizeObserver, que el navegador simulado no trae.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const envio = (id: number, nombre: string, costo: number, dias: number, dropshipping: boolean | null = true): OpcionDeEnvioNewBytes => ({ id, nombre, costo, dias, estimado: null, dropshipping });

// Datos inventados: no son de ningún pedido real.
const preparada = (cambios: Partial<CompraNewBytesPreparada> = {}): CompraNewBytesPreparada => ({
  modo: "produccion",
  puede_comprar: true,
  motivos: [],
  avisos: [],
  hay_que_revisar: false,
  pedido: { id: 7, order_number: "ORD-0007", comprador: "Comprador de prueba", direccion: "Calle Falsa 123, Ciudad, Provincia, CP 1000", envio_cobrado: 10000 },
  lineas: [{ nombre: "Gabinete de prueba", sku: null, cantidad: 1, id_del_mayorista: "100001", cobrado: 90000, costo: 80000 }],
  envios: [envio(4065, "A domicilio por Andreani", 30000, 4)],
  medios: [{ id: 1, nombre: "Depósito en Banco", interes: 0 }],
  ...cambios,
});

const abrir = async (datos: CompraNewBytesPreparada) => {
  api.prepararCompraNewBytes.mockResolvedValue(datos);
  render(<PedirANewBytes orderId={7} abierto alCerrar={() => {}} alPedir={() => {}} />);
  await waitFor(() => expect(screen.getByText("Envío con dropshipping")).toBeTruthy());
};

describe("Pedir a New Bytes: envíos", () => {
  beforeEach(() => {
    api.prepararCompraNewBytes.mockReset();
    api.comprarANewBytes.mockReset();
  });

  it("en una compra con retiro muestra que se entrega en el local y que el flete lo paga Teqo", async () => {
    await abrir(preparada({ pedido: { ...preparada().pedido, en_el_local: true, recibe: "Depósito de prueba", envio_cobrado: 0 } }));
    expect(screen.getByText("Se entrega en tu local")).toBeTruthy();
    expect(screen.getByText("Depósito de prueba")).toBeTruthy();
    expect(screen.getByText(/este flete lo pagás vos/)).toBeTruthy();
    expect(screen.queryByText("Se envía a")).toBeNull();
  });

  it("si New Bytes no cotizó Entregar, lo dice debajo de los envíos", async () => {
    await abrir(preparada({ nota_de_envios: "New Bytes no cotizó Entregar para este código postal y estos productos." }));
    expect(screen.getByLabelText(/A domicilio por Andreani · \$\s?30\.000 · 4 días/)).toBeTruthy();
    expect(screen.getByText("New Bytes no cotizó Entregar para este código postal y estos productos.")).toBeTruthy();
    expect(screen.queryByText(/también cotizó estos envíos/)).toBeNull();
  });

  it("un envío que New Bytes no habilita para dropshipping se ve, pero no se puede elegir", async () => {
    await abrir(
      preparada({
        envios_sin_dropshipping: [envio(4069, "A domicilio por Entregar", 7000, 1, false)],
        nota_de_envios: "New Bytes cotizó Entregar para este envío, pero no lo marca como habilitado para dropshipping.",
      }),
    );
    expect(screen.getByText(/también cotizó estos envíos, pero no los marca como habilitados para dropshipping/)).toBeTruthy();
    expect(screen.getByText(/A domicilio por Entregar · \$\s?7\.000 · 1 día$/)).toBeTruthy();
    // Solo Andreani es una opción para elegir.
    expect(screen.getAllByRole("radio").map((r) => r.getAttribute("id"))).toEqual(["nb-envio-4065", "nb-medio-1"]);
  });

  it("sin envíos para elegir igual muestra los que cotizó New Bytes y no deja comprar", async () => {
    await abrir(
      preparada({
        puede_comprar: false,
        motivos: ["New Bytes no ofrece envío con dropshipping a ese código postal para estos productos."],
        envios: [],
        envios_sin_dropshipping: [envio(4065, "A domicilio por Andreani", 30000, 4, false)],
        nota_de_envios: "New Bytes no cotizó Entregar para este código postal y estos productos.",
      }),
    );
    expect(screen.getByText(/^New Bytes cotizó estos envíos, pero no los marca como habilitados para dropshipping/)).toBeTruthy();
    expect(screen.getByText(/A domicilio por Andreani · \$\s?30\.000 · 4 días/)).toBeTruthy();
    expect(screen.queryAllByRole("radio").map((r) => r.getAttribute("id"))).toEqual(["nb-medio-1"]);
    expect((screen.getByRole("button", { name: "Comprar a New Bytes" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("con varios envíos deja elegido el que se cotizó al vender y dice a cuánto", async () => {
    const datos = preparada({ envios: [envio(4065, "A domicilio por Andreani", 30000, 4), envio(4069, "A domicilio por Entregar", 25000, 5)] });
    datos.pedido.envio_cotizado = { transporte_id: 4069, transporte: "A domicilio por Entregar", costo: 24500 };
    await abrir(datos);
    expect(screen.getByText(/Al vender, New Bytes cotizó A domicilio por Entregar a \$\s?24\.500\./)).toBeTruthy();
    const elegido = (id: string) => document.getElementById(id)?.getAttribute("aria-checked");
    expect(elegido("nb-envio-4069")).toBe("true");
    expect(elegido("nb-envio-4065")).toBe("false");
  });

  it("si el envío cotizado al vender ya no está entre los que ofrece New Bytes, no elige ninguno", async () => {
    const datos = preparada({ envios: [envio(4065, "A domicilio por Andreani", 30000, 4), envio(4041, "A domicilio por OCA", 20000, 6)] });
    datos.pedido.envio_cotizado = { transporte_id: 4069, transporte: "A domicilio por Entregar", costo: 24500 };
    await abrir(datos);
    const elegido = (id: string) => document.getElementById(id)?.getAttribute("aria-checked");
    expect(elegido("nb-envio-4065")).toBe("false");
    expect(elegido("nb-envio-4041")).toBe("false");
  });

  it("un pedido sin envío cotizado por New Bytes no dice nada de la cotización", async () => {
    await abrir(preparada());
    expect(screen.queryByText(/Al vender, New Bytes cotizó/)).toBeNull();
    expect(screen.getByText(/Envío cobrado en el pedido: \$\s?10\.000\. El precio final de New Bytes lo fija su sistema/)).toBeTruthy();
  });

  it("con una respuesta sin los datos nuevos se ve como antes", async () => {
    await abrir(preparada());
    expect(screen.getByLabelText(/A domicilio por Andreani/)).toBeTruthy();
    expect(screen.queryByText(/Entregar/)).toBeNull();
    expect((screen.getByRole("button", { name: "Comprar a New Bytes" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
