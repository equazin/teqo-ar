import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cifrar,
  claveDeCifrado,
  claveDerivada,
  claveDesdeBase64,
  descifrar,
  ErrorDeCifrado,
  firmaCon,
  hayClaveDeCifrado,
  igualesEnTiempoConstante,
  valorAlAzar,
  VARIABLE_DE_LA_CLAVE,
  type MotivoDeCifrado,
} from "../../api/_shared/cifrado";

/** El cifrado de los tokens de Mercado Libre (docs/plan-mercadolibre.md, 3.3). */

const CLAVE = Buffer.alloc(32, 7);
const EN_BASE64 = CLAVE.toString("base64");
const TOKEN = "APP_USR-1234567890-token-de-prueba";

/** El error que tira, para mirar su motivo y que el mensaje no filtre nada. */
function errorDe(hacer: () => unknown): ErrorDeCifrado {
  try {
    hacer();
  } catch (error) {
    if (error instanceof ErrorDeCifrado) return error;
    throw error;
  }
  throw new Error("no tiró");
}

afterEach(() => vi.unstubAllEnvs());

describe("cifrar y descifrar", () => {
  it("ida y vuelta, con acentos, texto largo y texto vacío", () => {
    for (const texto of [TOKEN, "áéíóú ñ € 漢字", "x".repeat(5000), ""]) expect(descifrar(cifrar(texto, CLAVE), CLAVE)).toBe(texto);
  });

  it("lleva versión, vector, sello y cifrado, con la forma que exige la tabla, y no deja ver el texto", () => {
    const guardado = cifrar(TOKEN, CLAVE);
    expect(guardado).toMatch(/^v[0-9]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
    expect(guardado.startsWith("v1:")).toBe(true);
    expect(guardado).not.toContain("APP_USR");
  });

  it("el mismo texto nunca da dos veces lo mismo", () => {
    expect(new Set(Array.from({ length: 50 }, () => cifrar(TOKEN, CLAVE))).size).toBe(50);
  });

  it("un valor tocado en el vector, el sello o el cifrado no se descifra", () => {
    const partes = cifrar(TOKEN, CLAVE).split(":");
    for (const i of [1, 2, 3]) {
      const bytes = Buffer.from(partes[i], "base64url");
      bytes[0] ^= 1;
      const tocado = partes.map((parte, j) => (i === j ? bytes.toString("base64url") : parte)).join(":");
      expect(errorDe(() => descifrar(tocado, CLAVE)).motivo).toBe("no_descifra");
    }
  });

  it("con otra clave no se descifra", () => {
    expect(errorDe(() => descifrar(cifrar(TOKEN, CLAVE), Buffer.alloc(32, 8))).motivo).toBe("no_descifra");
  });

  it("lo que no tiene la forma de un valor cifrado se rechaza antes de intentar", () => {
    const [, vector, sello, cifrado] = cifrar(TOKEN, CLAVE).split(":");
    for (const malo of ["", TOKEN, `v2:${vector}:${sello}:${cifrado}`, `v1:${vector}:${sello}`, `v1:${vector}:${sello}:${cifrado}:x`, `v1:AAAA:${sello}:${cifrado}`, `v1:${vector}:AAAA:${cifrado}`, `v1:${vector}:${sello}:con espacio`, null as unknown as string]) {
      expect(errorDe(() => descifrar(malo, CLAVE)).motivo).toBe("formato");
    }
  });

  it("una clave de otro largo se rechaza", () => {
    for (const clave of [Buffer.alloc(16), Buffer.alloc(33), "x".repeat(32) as unknown as Buffer]) {
      expect(errorDe(() => cifrar(TOKEN, clave)).motivo).toBe("clave_invalida");
      expect(errorDe(() => descifrar("v1:a:b:c", clave)).motivo).toBe("clave_invalida");
    }
  });
});

describe("la clave del entorno", () => {
  it("lee 32 bytes en base64, con espacios alrededor o en base64url", () => {
    vi.stubEnv(VARIABLE_DE_LA_CLAVE, ` ${EN_BASE64}\n`);
    expect(claveDeCifrado().equals(CLAVE)).toBe(true);
    expect(hayClaveDeCifrado()).toBe(true);
    const conSignos = Buffer.alloc(32, 0xfb);
    expect(claveDesdeBase64(conSignos.toString("base64")).equals(conSignos)).toBe(true);
    expect(claveDesdeBase64(conSignos.toString("base64url")).equals(conSignos)).toBe(true);
  });

  it("ausente, de otro largo o que no es base64: lo dice con el nombre de la variable y sin el valor", () => {
    const casos: [string, MotivoDeCifrado][] = [
      ["", "sin_clave"],
      ["   ", "sin_clave"],
      [Buffer.alloc(16, 7).toString("base64"), "clave_invalida"],
      [Buffer.alloc(33, 7).toString("base64"), "clave_invalida"],
      [`${EN_BASE64.slice(0, 40)}***`, "clave_invalida"],
      ["una clave escrita a mano que no es base64", "clave_invalida"],
    ];
    for (const [valor, motivo] of casos) {
      vi.stubEnv(VARIABLE_DE_LA_CLAVE, valor);
      const error = errorDe(() => claveDeCifrado());
      expect(error.motivo).toBe(motivo);
      expect(error.message).toContain("MERCADOLIBRE_CLAVE_DE_CIFRADO");
      if (valor.trim()) expect(error.message).not.toContain(valor.trim());
      expect(hayClaveDeCifrado()).toBe(false);
    }
  });

  it("ningún error lleva la clave, el texto ni el valor guardado", () => {
    const guardado = cifrar(TOKEN, CLAVE);
    for (const error of [errorDe(() => descifrar(guardado, Buffer.alloc(32, 8))), errorDe(() => descifrar(TOKEN, CLAVE))]) {
      const todo = `${error.message} ${error.stack} ${JSON.stringify(error)} ${String((error as { cause?: unknown }).cause ?? "")}`;
      for (const secreto of [TOKEN, guardado, EN_BASE64, CLAVE.toString("hex")]) expect(todo).not.toContain(secreto);
    }
  });
});

describe("la clave derivada y la firma", () => {
  it("cada uso tiene su clave, siempre la misma, y no es la que cifra", () => {
    const firma = claveDerivada(CLAVE, "uso-a");
    expect(firma).toHaveLength(32);
    expect(firma.equals(claveDerivada(CLAVE, "uso-a"))).toBe(true);
    expect(firma.equals(claveDerivada(CLAVE, "uso-b"))).toBe(false);
    expect(firma.equals(CLAVE)).toBe(false);
  });

  it("la firma vale solo para el mismo texto y la misma clave", () => {
    const firma = firmaCon(claveDerivada(CLAVE, "uso-a"));
    const sello = firma.firmar("hola");
    expect(firma.valida("hola", sello)).toBe(true);
    expect(firma.valida("chau", sello)).toBe(false);
    expect(firma.valida("hola", `${sello}A`)).toBe(false);
    expect(firma.valida("hola", undefined as unknown as string)).toBe(false);
    expect(firmaCon(CLAVE).valida("hola", sello)).toBe(false);
  });

  it("compara textos de cualquier largo sin tirar", () => {
    expect(igualesEnTiempoConstante("igual", "igual")).toBe(true);
    expect(igualesEnTiempoConstante("igual", "distinto")).toBe(false);
    expect(igualesEnTiempoConstante("", "x")).toBe(false);
  });

  it("los valores al azar tienen la forma que exige la tabla y no se repiten", () => {
    const valores = Array.from({ length: 50 }, valorAlAzar);
    for (const valor of valores) expect(valor).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Set(valores).size).toBe(50);
  });
});
