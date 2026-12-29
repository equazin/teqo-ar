import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { privacidadAlDia } from "@/lib/tienda/legal";
import cambios from "@/lib/tienda/privacidad-actualizada.json";

describe("privacidadAlDia", () => {
  const viejo = [cambios.fecha.antes, ...cambios.parrafos.map((p) => p.antes), "8. Seguridad"].join("\n\n");

  it("cambia los párrafos de cookies y la fecha, y deja el resto", () => {
    expect(privacidadAlDia(viejo)).toBe([cambios.fecha.despues, ...cambios.parrafos.map((p) => p.despues), "8. Seguridad"].join("\n\n"));
  });

  it("no toca un texto que ya no tiene los párrafos anteriores", () => {
    const otro = `${cambios.fecha.antes}\n\nTexto nuevo del panel.`;
    expect(privacidadAlDia(otro)).toBe(otro);
    expect(privacidadAlDia(null)).toBeNull();
  });
});
