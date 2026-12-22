import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { esFotoPropia, fotoLiviana } from "@/lib/tienda/fotos";

const DE_NB = "https://static.nb.com.ar/i/nb_foto.png";
const DE_ELIT = "https://images.elit.com.ar/p/123/foto_l.webp";
const DEL_DEPOSITO = "https://proyecto.supabase.co/storage/v1/object/public/products/1766412000000-ab12cd.jpg";
const DEL_SITIO = "https://teqo.com.ar/fotos/asus-prime-b760m-a-ax6-ii/1.jpg";
const servicio = (url: string, ancho: number) => `/_vercel/image?url=${encodeURIComponent(url)}&w=${ancho}&q=75`;

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://proyecto.supabase.co/");
  vi.stubEnv("VITE_SITE_URL", "https://teqo.com.ar");
});

afterEach(() => vi.unstubAllEnvs());

describe("fotos livianas de la tienda", () => {
  it("reconoce las fotos propias: las del depósito de la tienda y las de /fotos del sitio", () => {
    expect(esFotoPropia(DEL_DEPOSITO)).toBe(true);
    expect(esFotoPropia(DEL_SITIO)).toBe(true);
    expect(esFotoPropia(DE_NB)).toBe(false);
    expect(esFotoPropia("https://otro.supabase.co/storage/v1/object/public/products/a.jpg")).toBe(false);
    expect(esFotoPropia("https://proyecto.supabase.co/storage/v1/object/public/otro-deposito/a.jpg")).toBe(false);
    expect(esFotoPropia("https://teqo.com.ar/portada/portada.jpg")).toBe(false);
    expect(esFotoPropia("https://teqo.com.ar.otro.com/fotos/a.jpg")).toBe(false);
  });

  it("sin las direcciones del sitio y de la base, ninguna foto cuenta como propia", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SITE_URL", "");
    expect(esFotoPropia(DEL_DEPOSITO)).toBe(false);
    expect(esFotoPropia("/fotos/a.jpg")).toBe(false);
    expect(esFotoPropia("/storage/v1/object/public/products/a.jpg")).toBe(false);
  });

  it("en el sitio publicado pasa por el servicio de imágenes las de New Bytes, ELIT y las propias", () => {
    vi.stubEnv("PROD", true);
    expect(fotoLiviana(DE_NB)).toBe(servicio(DE_NB, 384));
    expect(fotoLiviana(DE_NB, "ficha")).toBe(servicio(DE_NB, 828));
    expect(fotoLiviana(DEL_DEPOSITO)).toBe(servicio(DEL_DEPOSITO, 384));
    expect(fotoLiviana(DEL_DEPOSITO, "ficha")).toBe(servicio(DEL_DEPOSITO, 828));
    expect(fotoLiviana(DEL_SITIO)).toBe(servicio(DEL_SITIO, 384));
    expect(fotoLiviana(DE_ELIT, "ficha")).toBe(servicio(DE_ELIT, 828));
    // La miniatura de ELIT usa el tamaño mediano que publica el propio mayorista.
    expect(fotoLiviana(DE_ELIT)).toBe("https://images.elit.com.ar/p/123/foto_m.webp");
    expect(fotoLiviana("https://www.otro-sitio.com/foto.jpg")).toBe("https://www.otro-sitio.com/foto.jpg");
    expect(fotoLiviana("")).toBe("");
  });

  it("fuera del sitio publicado deja la dirección original, porque ese servicio no existe", () => {
    vi.stubEnv("PROD", false);
    expect(fotoLiviana(DE_NB)).toBe(DE_NB);
    expect(fotoLiviana(DEL_DEPOSITO)).toBe(DEL_DEPOSITO);
    expect(fotoLiviana(DEL_SITIO, "ficha")).toBe(DEL_SITIO);
    expect(fotoLiviana(DE_ELIT)).toBe("https://images.elit.com.ar/p/123/foto_m.webp");
  });
});
