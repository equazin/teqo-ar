import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Configuración › Envíos › Mayoristas que despachan directo. Datos inventados.
const simulado = vi.hoisted(() => ({
  mayoristas: [] as Array<Record<string, unknown>>,
  cambios: [] as Array<Record<string, unknown>>,
  obtenerEnvios: vi.fn(),
  guardarEnvios: vi.fn(),
  avisos: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      const cadena: Record<string, unknown> = {};
      cadena.select = () => cadena;
      cadena.order = () => cadena;
      cadena.eq = () => cadena;
      cadena.update = (cambio: Record<string, unknown>) => {
        simulado.cambios.push(cambio);
        return cadena;
      };
      cadena.then = (alResolver: (v: unknown) => unknown) => Promise.resolve({ data: simulado.mayoristas, error: null }).then(alResolver);
      return cadena;
    },
  },
}));
vi.mock("@/lib/api/envios", () => ({ obtenerEnvios: simulado.obtenerEnvios, guardarEnvios: simulado.guardarEnvios }));
vi.mock("sonner", () => ({ toast: simulado.avisos }));

import { EnvioDeMayoristas } from "@/components/admin/EnvioDeMayoristas";

const mayorista = (id: string, name: string, tarifa: number | null) => ({ id, name, envio_tarifa_plana: tarifa, envio_demora_dias_min: 3, envio_demora_dias_max: 6 });

beforeEach(() => {
  simulado.mayoristas = [mayorista("nb", "New Bytes", 9000), mayorista("otro", "Otro Mayorista", 5000)];
  simulado.cambios = [];
  simulado.obtenerEnvios.mockReset().mockResolvedValue({ new_bytes: { recargo_porcentaje: 0 } });
  simulado.guardarEnvios.mockReset().mockImplementation(async (cambios: { new_bytes: { recargo_porcentaje: number } }) => ({ new_bytes: cambios.new_bytes }));
  simulado.avisos.success.mockReset();
  simulado.avisos.error.mockReset();
});

describe("Configuración › Envíos: mayoristas que despachan directo", () => {
  it("explica que New Bytes se cobra por cotización y que su tarifa es de respaldo; el otro sigue con tarifa plana", async () => {
    render(<EnvioDeMayoristas />);
    await waitFor(() => expect(screen.getByText(/El envío de New Bytes se cobra por cotización/)).toBeTruthy());
    expect(screen.getByText("Tarifa plana de respaldo (precio final)")).toBeTruthy();
    expect(screen.getByText(/Todavía hay una tarifa plana cargada\. La ficha y el carrito la anuncian como el envío a todo el país/)).toBeTruthy();
    expect(screen.getByText("Tarifa plana (precio final)")).toBeTruthy();
    expect(screen.getByText("Paga esta tarifa plana por pedido. Sin tarifa cargada, sus productos no se pueden comprar.")).toBeTruthy();
    expect(screen.queryByText(/El envío de Otro Mayorista se cobra por cotización/)).toBeNull();
  });

  it("guarda el recargo sobre lo que cotiza New Bytes", async () => {
    render(<EnvioDeMayoristas />);
    const campo = (await screen.findByLabelText(/Recargo sobre lo que cotiza New Bytes/)) as HTMLInputElement;
    expect(campo.value).toBe("0");
    fireEvent.change(campo, { target: { value: "21" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar recargo" }));
    await waitFor(() => expect(simulado.guardarEnvios).toHaveBeenCalledWith({ new_bytes: { recargo_porcentaje: 21 } }));
    await waitFor(() => expect(simulado.avisos.success).toHaveBeenCalledWith("Recargo de New Bytes guardado"));
  });

  it("no guarda un recargo fuera de rango", async () => {
    render(<EnvioDeMayoristas />);
    const campo = await screen.findByLabelText(/Recargo sobre lo que cotiza New Bytes/);
    fireEvent.change(campo, { target: { value: "-5" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar recargo" }));
    await waitFor(() => expect(simulado.avisos.error).toHaveBeenCalledWith("El recargo es un porcentaje entre 0 y 300."));
    expect(simulado.guardarEnvios).not.toHaveBeenCalled();
  });

  it("el botón vacía la tarifa de New Bytes sin tocar los plazos, y el aviso pasa a decir que la ficha dice «A calcular»", async () => {
    render(<EnvioDeMayoristas />);
    const campo = (await screen.findByPlaceholderText("Vacía: sin respaldo")) as HTMLInputElement;
    expect(campo.value).toBe("9000");
    fireEvent.click(screen.getByRole("button", { name: "Vaciar la tarifa" }));
    await waitFor(() => expect(simulado.cambios).toHaveLength(1));
    expect(simulado.cambios[0]).toMatchObject({ envio_tarifa_plana: null, envio_demora_dias_min: 3, envio_demora_dias_max: 6 });
    await waitFor(() => expect(screen.getByText(/Sin tarifa plana cargada, la ficha y el carrito dicen «A calcular»/)).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Vaciar la tarifa" })).toBeNull();
    expect(campo.value).toBe("");
  });

  it("la tarifa de respaldo de New Bytes también se puede vaciar a mano desde el campo", async () => {
    render(<EnvioDeMayoristas />);
    const campo = await screen.findByPlaceholderText("Vacía: sin respaldo");
    fireEvent.change(campo, { target: { value: "" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Guardar" })[0]);
    await waitFor(() => expect(simulado.cambios).toHaveLength(1));
    expect(simulado.cambios[0]).toMatchObject({ envio_tarifa_plana: null, envio_demora_dias_min: 3, envio_demora_dias_max: 6 });
  });

  it("New Bytes sin tarifa cargada no muestra el aviso ni el botón", async () => {
    simulado.mayoristas = [mayorista("nb", "New Bytes", null)];
    render(<EnvioDeMayoristas />);
    await waitFor(() => expect(screen.getByText(/Sin tarifa plana cargada, la ficha y el carrito dicen «A calcular»/)).toBeTruthy());
    expect(screen.queryByText(/Todavía hay una tarifa plana cargada/)).toBeNull();
  });

  it("si no se puede leer el recargo, el resto de la pantalla sigue sirviendo", async () => {
    simulado.obtenerEnvios.mockRejectedValue(new Error("sin sesión"));
    render(<EnvioDeMayoristas />);
    await waitFor(() => expect(screen.getByText("Tarifa plana de respaldo (precio final)")).toBeTruthy());
    expect(screen.queryByLabelText(/Recargo sobre lo que cotiza New Bytes/)).toBeNull();
  });
});
