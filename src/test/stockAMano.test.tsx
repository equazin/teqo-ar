import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Panel › Stock, la edición a mano de una fila de proveedor. Datos inventados; la base se simula.
type Fila = Record<string, unknown>;
const simulado = vi.hoisted(() => ({ cambios: [] as Array<Record<string, unknown>>, error: null as { message: string } | null, avisos: { success: vi.fn(), error: vi.fn() } }));
const FILA: Fila = {
  id: "ps-1", product_id: 1, supplier_id: "air", cost_price: 100, stock_available: 5, stock_reserved: 0, price_multiplier: 1, lead_time_days: 2,
  is_preferred: true, active: true, external_id: "A1", suppliers: { name: "AIR" },
};
const tablas: Record<string, Fila[]> = {
  products: [{ id: 1, name: "Monitor de prueba", sku: "SKU-1" }],
  product_stock_summary: [],
  product_suppliers: [FILA],
  product_stocks: [],
  suppliers: [{ id: "air", name: "AIR" }],
  warehouses: [],
};
vi.mock("sonner", () => ({ toast: simulado.avisos }));
vi.mock("@/lib/api/backend", () => ({ backend: {}, hasBackendUrl: false }));
vi.mock("@/lib/supabase", () => {
  const consulta = (tabla: string) => {
    let escribe = false;
    const q: Record<string, unknown> = {
      update: (valores: Fila) => {
        escribe = true;
        simulado.cambios.push(valores);
        return q;
      },
      then: (seguir: (r: unknown) => unknown) => Promise.resolve(escribe ? { data: null, error: simulado.error } : { data: tablas[tabla] ?? [], error: null }).then(seguir),
    };
    for (const paso of ["select", "eq", "in", "order", "limit"]) q[paso] = () => q;
    return q;
  };
  return { supabase: { from: consulta } };
});

import { StockTab } from "@/components/admin/StockTab";

/** Abre el producto y toca el lápiz de su única fila. Los campos no tienen su etiqueta asociada: se buscan por lo que muestran. */
const editar = async () => {
  const { container } = render(<StockTab />);
  fireEvent.click(await screen.findByText("Monitor de prueba"));
  await waitFor(() => expect(container.querySelector(".lucide-pencil")).not.toBeNull());
  fireEvent.click(container.querySelector(".lucide-pencil")!.closest("button")!);
};
const guardar = () => fireEvent.click(screen.getByRole("button", { name: "Guardar" }));

describe("Editar a mano una fila de proveedor", () => {
  beforeEach(() => {
    simulado.cambios.length = 0;
    simulado.error = null;
    simulado.avisos.error.mockReset();
  });

  it("con otro código borra lo que se leyó del artículo anterior: hasta la próxima lectura falta leer AIR", async () => {
    await editar();
    fireEvent.change(screen.getByDisplayValue("A1"), { target: { value: "A2" } });
    guardar();
    await waitFor(() => expect(simulado.cambios).toHaveLength(1));
    expect(simulado.cambios[0]).toMatchObject({ external_id: "A2", stock_por_deposito: null, impuesto_interno: null, impuesto_interno_alicuota: null });
    // La tienda sigue contando las 48 horas de espera desde la última lectura.
    expect(simulado.cambios[0]).not.toHaveProperty("last_synced_at");
  });

  it("con el mismo código no toca lo leído ni su fecha", async () => {
    await editar();
    fireEvent.change(screen.getByDisplayValue("5"), { target: { value: "9" } });
    guardar();
    await waitFor(() => expect(simulado.cambios).toHaveLength(1));
    expect(simulado.cambios[0]).toEqual({ cost_price: 100, stock_available: 9, price_multiplier: 1, lead_time_days: 2, external_id: "A1" });
  });

  it("si la base no lo guarda, lo dice y deja lo escrito", async () => {
    simulado.error = { message: "detalle interno" };
    await editar();
    fireEvent.change(screen.getByDisplayValue("A1"), { target: { value: "A2" } });
    guardar();
    await waitFor(() => expect(simulado.avisos.error).toHaveBeenCalledWith("No se pudieron guardar los cambios del proveedor."));
    expect(screen.getByDisplayValue("A2")).toBeInTheDocument();
  });
});
