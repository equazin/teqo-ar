import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { medidasParaLaTienda } from "@/lib/api/fotosDelPanel";

describe("medidas de una foto para la tienda", () => {
  it("achica al lado máximo sin deformar", () => {
    expect(medidasParaLaTienda(2400, 2400)).toEqual({ ancho: 1200, alto: 1200 });
    expect(medidasParaLaTienda(3000, 1500)).toEqual({ ancho: 1200, alto: 600 });
    expect(medidasParaLaTienda(1000, 4000)).toEqual({ ancho: 300, alto: 1200 });
  });

  it("nunca agranda una foto chica", () => {
    expect(medidasParaLaTienda(800, 800)).toEqual({ ancho: 800, alto: 800 });
    expect(medidasParaLaTienda(1200, 900)).toEqual({ ancho: 1200, alto: 900 });
  });

  it("no deja un lado en cero ni acepta medidas rotas", () => {
    expect(medidasParaLaTienda(5000, 2)).toEqual({ ancho: 1200, alto: 1 });
    expect(medidasParaLaTienda(0, 100)).toEqual({ ancho: 0, alto: 0 });
    expect(medidasParaLaTienda(Number.NaN, 100)).toEqual({ ancho: 0, alto: 0 });
  });
});
