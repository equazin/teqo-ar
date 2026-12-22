import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: { rpc: vi.fn() } }));

import { supabase } from "@/lib/supabase";
import { contarPreventasAtrasadas, estadoDeLaPreventa, guardarPreventa, leerPreventa, preventaDesde, revisarCambio, topeEscrito } from "@/lib/api/preventa";

const rpc = vi.mocked(supabase.rpc);
const HOY = "2026-12-22";

const producto = (cambios: Record<string, unknown> = {}) => ({
  id: 91,
  nombre: "Monitor de prueba",
  sku: "MON-1",
  imagen: null,
  publicado: true,
  stock: 0,
  reservado: 0,
  disponible: 0,
  entrante: 8,
  preventa_activa: true,
  preventa_fecha: "2027-01-15",
  preventa_cupo: null,
  preventa_motivo: null,
  preventa_cambio_en: "2026-12-20T12:00:00Z",
  se_pueden_vender: 8,
  vendidas: 0,
  atrasadas: 0,
  esperan_aviso: 0,
  ...cambios,
});

describe("en qué está la preventa de un producto", () => {
  const estado = (cambios: Record<string, unknown>) => estadoDeLaPreventa(preventaDesde({ hoy: HOY, productos: [producto(cambios)] }).productos[0], HOY);

  it("vende mientras no hay stock, la fecha no pasó y quedan unidades", () => {
    expect(estado({})).toBe("vendiendo");
    expect(estado({ preventa_fecha: HOY })).toBe("vendiendo");
  });

  it("queda completa cuando las unidades en camino o el tope ya están vendidos", () => {
    expect(estado({ se_pueden_vender: 0, vendidas: 8 })).toBe("completa");
  });

  it("queda en pausa mientras hay stock", () => {
    expect(estado({ stock: 3, disponible: 3, se_pueden_vender: 0 })).toBe("en_pausa");
  });

  it("no vende con la fecha vencida, aunque haya stock", () => {
    expect(estado({ preventa_fecha: "2026-12-21", se_pueden_vender: 0 })).toBe("vencida");
    expect(estado({ preventa_fecha: "2026-12-21", disponible: 2, se_pueden_vender: 0 })).toBe("vencida");
    expect(estado({ preventa_fecha: null, se_pueden_vender: 0 })).toBe("vencida");
  });

  it("distingue la que se apagó sola, la que apagaron y la que nunca se encendió", () => {
    expect(estado({ preventa_activa: false, preventa_motivo: "sin_entrantes", entrante: 0, se_pueden_vender: 0 })).toBe("se_apago");
    expect(estado({ preventa_activa: false, preventa_motivo: "panel", se_pueden_vender: 0 })).toBe("apagada");
    expect(estado({ preventa_activa: false, preventa_fecha: null, se_pueden_vender: 0 })).toBe("nunca");
  });
});

describe("lo que se carga para encender la preventa", () => {
  it("lee el tope: vacío es sin tope, un entero de 1 o más vale y lo demás no", () => {
    expect(topeEscrito("")).toBeNull();
    expect(topeEscrito("   ")).toBeNull();
    expect(topeEscrito(" 5 ")).toBe(5);
    for (const mal of ["0", "-3", "2,5", "2.5", "cinco", "1e3", "12345678"]) expect(topeEscrito(mal)).toBe("mal");
  });

  it("pide la fecha, que sea de hoy en adelante, y un tope que se entienda", () => {
    expect(revisarCambio("", null, HOY)).toBe("Cargá desde qué fecha se despacha la preventa.");
    expect(revisarCambio("15/01/2027", null, HOY)).toBe("Cargá desde qué fecha se despacha la preventa.");
    expect(revisarCambio("2026-12-21", null, HOY)).toBe("La fecha de despacho tiene que ser de hoy en adelante.");
    expect(revisarCambio("2027-01-15", "mal", HOY)).toBe("El tope de unidades tiene que ser 1 o más, o quedar vacío.");
    expect(revisarCambio(HOY, null, HOY)).toBeNull();
    expect(revisarCambio("2027-01-15", 4, HOY)).toBeNull();
  });
});

describe("lo que llega de la base", () => {
  it("pasa los números a números y descarta lo que no sirve", () => {
    const leido = preventaDesde({
      hoy: HOY,
      productos: [producto({ entrante: "12", preventa_cupo: "0", vendidas: "3", esperan_aviso: "2", preventa_fecha: "no es fecha", preventa_motivo: "otro" }), "basura", null],
      pedidos: [
        { id: 31, numero: "ORD-0031", estado: "pagado", creada_en: "2026-12-20T10:00:00Z", preventa_fecha: "2026-12-21", atrasada: true, nombre: "Compradora De Prueba", total: "328280.00", unidades: 1 },
        { id: 32, numero: "ORD-0032", estado: "pagado", creada_en: "2026-12-20T10:00:00Z", preventa_fecha: null, atrasada: false, nombre: null, total: 1, unidades: 1 },
      ],
    });
    expect(leido.productos).toHaveLength(1);
    expect(leido.productos[0]).toMatchObject({ entrante: 12, preventa_cupo: null, vendidas: 3, esperan_aviso: 2, preventa_fecha: null, preventa_motivo: null });
    expect(leido.pedidos).toEqual([expect.objectContaining({ id: 31, total: 328280, atrasada: true, preventa_fecha: "2026-12-21" })]);
  });

  it("no se rompe si la base no devuelve nada", () => {
    expect(preventaDesde(null)).toEqual({ hoy: "", productos: [], pedidos: [] });
    expect(preventaDesde({ productos: "x", pedidos: 3 })).toEqual({ hoy: "", productos: [], pedidos: [] });
  });

  it("no deja pasar ningún correo de quienes esperan el aviso, aunque viniera", () => {
    const leido = preventaDesde({ hoy: HOY, productos: [producto({ esperan_aviso: 2, emails: ["alguien@ejemplo.com"], email: "alguien@ejemplo.com" })], pedidos: [] });
    expect(JSON.stringify(leido)).not.toContain("ejemplo.com");
  });
});

describe("las llamadas a la base", () => {
  it("lee la pantalla con panel_preventa y avisa en palabras si falla", async () => {
    rpc.mockResolvedValueOnce({ data: { hoy: HOY, productos: [producto()], pedidos: [] }, error: null } as never);
    await expect(leerPreventa()).resolves.toMatchObject({ hoy: HOY, productos: [{ id: 91 }] });
    expect(rpc).toHaveBeenLastCalledWith("panel_preventa");
    rpc.mockResolvedValueOnce({ data: null, error: { message: "Solo para el panel" } } as never);
    await expect(leerPreventa()).rejects.toThrow("No se pudo cargar la preventa: Solo para el panel");
  });

  it("enciende con la fecha y el tope, y apaga sin mandar ninguno de los dos", async () => {
    rpc.mockResolvedValue({ data: {}, error: null } as never);
    await guardarPreventa(91, { activa: true, fecha: "2027-01-15", cupo: 4 });
    expect(rpc).toHaveBeenLastCalledWith("panel_preventa_guardar", { p_product_id: 91, p_activa: true, p_fecha: "2027-01-15", p_cupo: 4 });
    await guardarPreventa(91, { activa: true, fecha: "2027-01-15" });
    expect(rpc).toHaveBeenLastCalledWith("panel_preventa_guardar", { p_product_id: 91, p_activa: true, p_fecha: "2027-01-15", p_cupo: null });
    await guardarPreventa(91, { activa: false, fecha: "2027-01-15", cupo: 4 });
    expect(rpc).toHaveBeenLastCalledWith("panel_preventa_guardar", { p_product_id: 91, p_activa: false, p_fecha: null, p_cupo: null });
  });

  it("muestra el motivo que da la base cuando no deja guardar", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "AIR no informa unidades en camino de este producto: no se puede vender en preventa." } } as never);
    await expect(guardarPreventa(91, { activa: true, fecha: "2027-01-15" })).rejects.toThrow("AIR no informa unidades en camino de este producto: no se puede vender en preventa.");
  });

  it("cuenta las compras atrasadas para el tablero y, si no puede leer, cuenta cero", async () => {
    const pedido = (id: number, atrasada: boolean) => ({ id, numero: `ORD-${id}`, estado: "pagado", creada_en: "2026-12-01T10:00:00Z", preventa_fecha: atrasada ? "2026-12-10" : "2027-01-15", atrasada, nombre: null, total: 1, unidades: 1 });
    rpc.mockResolvedValueOnce({ data: { hoy: HOY, productos: [], pedidos: [pedido(1, true), pedido(2, false), pedido(3, true)] }, error: null } as never);
    await expect(contarPreventasAtrasadas()).resolves.toBe(2);
    rpc.mockResolvedValueOnce({ data: null, error: { message: "no existe la función" } } as never);
    await expect(contarPreventasAtrasadas()).resolves.toBe(0);
    rpc.mockRejectedValueOnce(new Error("sin red"));
    await expect(contarPreventasAtrasadas()).resolves.toBe(0);
  });
});
