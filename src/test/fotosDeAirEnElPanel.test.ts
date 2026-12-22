import { describe, expect, it } from "vitest";
import { textoDeFotosDeAir, type ResultadoDeFotosDeAir } from "@/lib/api/precios";

const base: ResultadoDeFotosDeAir = {
  revisado_en: "2026-12-22T17:00:10.000Z",
  estado: "ok",
  pendientes: 0,
  completados: 0,
  fotos: 0,
  sin_fotos_en_air: 0,
  fallidos: 0,
  restantes: 0,
  servidores: [],
  muestra: [],
};
const texto = (cambios: Partial<ResultadoDeFotosDeAir>) => textoDeFotosDeAir({ ...base, ...cambios }, "22/12/26, 14:00");

describe("panel: el renglón de las fotos de AIR", () => {
  it("cuenta lo que quedó con foto, en singular y en plural", () => {
    expect(texto({ pendientes: 4, completados: 4, fotos: 9 })).toBe("Fotos de AIR (revisión del 22/12/26, 14:00): 4 productos quedaron con foto (9 fotos).");
    expect(texto({ pendientes: 1, completados: 1, fotos: 1 })).toBe("Fotos de AIR (revisión del 22/12/26, 14:00): 1 producto quedó con foto (1 foto).");
  });

  it("separa lo que AIR no tiene, lo que no se pudo bajar y lo que quedó para después", () => {
    expect(
      texto({ estado: "parcial", pendientes: 9, completados: 3, fotos: 7, sin_fotos_en_air: 2, fallidos: 1, restantes: 3, problema: "El sitio respondió 403 al pedir la foto." }),
    ).toBe(
      "Fotos de AIR (revisión del 22/12/26, 14:00): 3 productos quedaron con foto (7 fotos); 2 productos no tienen fotos en AIR; " +
        "de 1 producto no se pudieron bajar y se reintenta en unas horas; 3 productos quedan para la próxima corrida. El sitio respondió 403 al pedir la foto.",
    );
    expect(texto({ pendientes: 1, sin_fotos_en_air: 1 })).toBe("Fotos de AIR (revisión del 22/12/26, 14:00): 1 producto no tiene fotos en AIR.");
    expect(texto({ estado: "parcial", pendientes: 1, restantes: 1 })).toBe("Fotos de AIR (revisión del 22/12/26, 14:00): 1 producto queda para la próxima corrida.");
  });

  it("no muestra un inconveniente menor cuando todos quedaron con foto", () => {
    const todoBien = texto({ pendientes: 2, completados: 2, fotos: 3, problema: "La imagen mide 120 × 90: es muy chica para ser la foto de un producto." });
    expect(todoBien).toBe("Fotos de AIR (revisión del 22/12/26, 14:00): 2 productos quedaron con foto (3 fotos).");
  });

  it("dice el motivo cuando AIR no dejó revisar nada", () => {
    expect(texto({ estado: "error", pendientes: 5, restantes: 5, error: "AIR no aceptó el usuario y la contraseña. Revisá AIR_API_USER y AIR_API_PASS en Vercel." })).toBe(
      "Fotos de AIR (revisión del 22/12/26, 14:00): no se pudieron revisar. AIR no aceptó el usuario y la contraseña. Revisá AIR_API_USER y AIR_API_PASS en Vercel.",
    );
    expect(texto({ estado: "error" })).toBe("Fotos de AIR (revisión del 22/12/26, 14:00): no se pudieron revisar.");
  });

  it("si al final no hubo nada que guardar, lo dice sin números en cero", () => {
    expect(texto({ pendientes: 1 })).toBe("Fotos de AIR (revisión del 22/12/26, 14:00): no hubo nada para completar.");
  });
});
