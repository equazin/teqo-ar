import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));

import { ProgramaDeCreadores } from "@/components/admin/ProgramaDeCreadores";
import { MiSeccionDeCreador } from "@/components/tienda/cuenta/MiSeccionDeCreador";
import type { CompraConCodigo, MesDeComision, MiProgramaDeCreador, ResumenDeCreador } from "@/lib/tienda/creadores";

const compra = (cambios: Partial<CompraConCodigo> = {}): CompraConCodigo => ({
  numero: "ORD-0031",
  fecha: "2026-12-10T15:00:00Z",
  estado: "disponible",
  modalidad: "credito",
  porcentaje: 3,
  base: 100000,
  monto: 3000,
  disponible_desde: "2026-12-22T15:00:00Z",
  sin_comision: 0,
  reintegro_parcial: false,
  ...cambios,
});

const resumen = (cambios: Partial<ResumenDeCreador> = {}): ResumenDeCreador => ({
  compras: 1,
  vendido: 100000,
  credito_disponible: 3000,
  credito_a_descontar: 0,
  credito_pendiente: 0,
  credito_usado: 0,
  comision_pendiente: 0,
  comision_ganada: 0,
  comision_pagada: 0,
  comision_a_pagar: 0,
  proxima_liberacion: null,
  meses: [],
  ...cambios,
});

const mes = (cambios: Partial<MesDeComision> = {}): MesDeComision => ({ mes: "2026-11-01", generado: 5000, pagado: null, pagado_en: null, nota: null, cerrado: true, a_pagar: 5000, ...cambios });

const datos = (compras: CompraConCodigo[], ofertaMaxima: number | undefined = 5, meses: MesDeComision[] = []): MiProgramaDeCreador => ({
  creador: { nombre: "Salvador", codigo: "SALVA", modalidad: "credito", activo: true, porcentaje_credito: 3, porcentaje_comision: 2 },
  programa: { dias_de_espera: 10, dias_del_cupon: 90, oferta_maxima: ofertaMaxima as number },
  resumen: resumen({ compras: compras.length, meses }),
  compras,
  canjes: [],
});

const dibujar = (programa: MiProgramaDeCreador) => render(<MiSeccionDeCreador datos={programa} alVerCupones={() => undefined} />);

describe("Mi cuenta › Creadores", () => {
  it("explica sobre qué se cuenta con la oferta máxima de las reglas", () => {
    dibujar(datos([compra()], 7.5));
    expect(screen.getByText(/Cuenta el precio de contado de los productos, pague como pague el comprador/)).toBeInTheDocument();
    expect(screen.getByText("Los productos con más de 7,5 % de oferta o en liquidación no suman.")).toBeInTheDocument();
    expect(screen.getByText(/Si se devuelve una parte, baja en esa proporción/)).toBeInTheDocument();
  });

  it("si las reglas no traen la oferta máxima, muestra 5 %", () => {
    dibujar(datos([compra()], undefined));
    expect(screen.getByText("Los productos con más de 5 % de oferta o en liquidación no suman.")).toBeInTheDocument();
  });

  it("una compra común muestra el monto a precio de contado y nada más", () => {
    dibujar(datos([compra()]));
    expect(screen.getByText(/a precio de contado/)).toBeInTheDocument();
    expect(screen.queryByText(/no suma/, { selector: "p" })).not.toBeInTheDocument();
    expect(screen.queryByText(/se devolvió una parte/)).not.toBeInTheDocument();
  });

  it("avisa cuando un producto no sumó y cuando se devolvió una parte", () => {
    dibujar(datos([compra({ sin_comision: 1 }), compra({ numero: "ORD-0032", sin_comision: 3, reintegro_parcial: true })]));
    expect(screen.getByText(/· 1 producto no suma/)).toBeInTheDocument();
    expect(screen.getByText(/· 3 productos no suman · se devolvió una parte/)).toBeInTheDocument();
  });

  it("un mes por pagar muestra lo que se va a transferir, con el ajuste de meses anteriores", () => {
    dibujar(datos([compra()], 5, [mes({ mes: "2026-11-01", generado: 5000, a_pagar: 2000 }), mes({ mes: "2026-10-01", generado: 10000, pagado: 10000, pagado_en: "2026-11-03T12:00:00Z", a_pagar: null })]));
    expect(screen.getByText("Por pagar, con el ajuste de meses anteriores")).toBeInTheDocument();
    expect(screen.getByText(/^\$\s2\.000$/)).toBeInTheDocument();
    expect(screen.queryByText(/^\$\s5\.000$/)).not.toBeInTheDocument();
  });

  it("un mes por pagar sin ajuste muestra lo generado", () => {
    dibujar(datos([compra()], 5, [mes()]));
    expect(screen.getByText("Por pagar")).toBeInTheDocument();
    expect(screen.getByText(/^\$\s5\.000$/)).toBeInTheDocument();
  });
});

describe("Panel › Marketing › Creadores", () => {
  const creador = {
    id: "11111111-1111-4111-8111-111111111111",
    nombre: "Lola",
    email: "lola@example.com",
    codigo: "LOLA",
    modalidad: "comision",
    porcentaje_credito: 3,
    porcentaje_comision: 2,
    activo: true,
    notas: null,
    creado_en: "2026-10-01T12:00:00Z",
    tiene_cuenta: true,
  };
  const panel = (meses: MesDeComision[]) => ({
    configuracion: { activo: true, porcentaje_credito: 3, porcentaje_comision: 2, dias_de_espera: 10, dias_del_cupon: 90, oferta_maxima: 5, tope_sobre_ganancia: 60 },
    creadores: [{ ...creador, resumen: resumen({ comision_ganada: 12000, comision_pagada: 10000, comision_a_pagar: 2000, meses }) }],
  });

  beforeEach(() => {
    rpc.mockReset();
    vi.restoreAllMocks();
  });

  it("al marcar pagado un mes, pide confirmar lo que hay que transferir y no lo generado", async () => {
    const meses = [mes({ mes: "2026-11-01", generado: 5000, a_pagar: 2000 }), mes({ mes: "2026-10-01", generado: 7000, pagado: 10000, pagado_en: "2026-11-03T12:00:00Z", a_pagar: null })];
    rpc.mockResolvedValue({ data: panel(meses), error: null });
    const pregunta = vi.spyOn(window, "prompt").mockReturnValue("transferencia");
    render(<ProgramaDeCreadores />);

    expect(await screen.findByText(/a pagar \$\s2\.000: se descuenta lo que ya cobró de más/)).toBeInTheDocument();
    expect(screen.getByText(/no coincide con lo generado: la diferencia se ajusta en los otros pagos/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Marcar pagado" }));

    expect(pregunta.mock.calls[0][0]).toMatch(/Marcar pagados \$\s2\.000 a Lola por noviembre de 2026/);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("tienda_marcar_pago_de_creador", { p_creador: creador.id, p_mes: "2026-11-01", p_nota: "transferencia" }));
  });

  it("si lo que ya cobró de más cubre el mes, avisa que no hay que transferir nada", async () => {
    rpc.mockResolvedValue({ data: panel([mes({ mes: "2026-11-01", generado: 5000, a_pagar: 0 })]), error: null });
    const pregunta = vi.spyOn(window, "prompt").mockReturnValue(null);
    render(<ProgramaDeCreadores />);

    expect(await screen.findByText(/a pagar \$\s0: se descuenta lo que ya cobró de más/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Marcar pagado" }));

    expect(pregunta.mock.calls[0][0]).toMatch(/Marcar noviembre de 2026 como pagado sin transferir nada/);
    expect(rpc).not.toHaveBeenCalledWith("tienda_marcar_pago_de_creador", expect.anything());
  });

  it("un mes sin ajuste se paga por lo que generó", async () => {
    rpc.mockResolvedValue({ data: panel([mes()]), error: null });
    const pregunta = vi.spyOn(window, "prompt").mockReturnValue(null);
    render(<ProgramaDeCreadores />);

    await screen.findByRole("button", { name: "Marcar pagado" });
    expect(screen.queryByText(/a pagar \$/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Marcar pagado" }));
    expect(pregunta.mock.calls[0][0]).toMatch(/Marcar pagados \$\s5\.000 a Lola/);
  });
});
