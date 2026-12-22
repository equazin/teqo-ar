import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { caminoEnElSitio, esDelDeposito, fotoLiviana } from "@/lib/tienda/fotos";

const DE_NB = "https://static.nb.com.ar/i/nb_foto.png";
const DE_ELIT = "https://images.elit.com.ar/p/123/foto_l.webp";
const DEL_DEPOSITO = "https://proyecto.supabase.co/storage/v1/object/public/products/1766412000000-ab12cd.jpg";
const DEL_SITIO = "https://teqo.com.ar/fotos/asus-prime-b760m-a-ax6-ii/1.jpg";
const servicio = (origen: string, ancho: number) => `/_vercel/image?url=${encodeURIComponent(origen)}&w=${ancho}&q=75`;

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://proyecto.supabase.co/");
  vi.stubEnv("VITE_SITE_URL", "https://teqo.com.ar");
});

afterEach(() => vi.unstubAllEnvs());

describe("fotos livianas de la tienda", () => {
  it("reconoce las fotos de la carpeta /fotos del sitio y devuelve su camino", () => {
    expect(caminoEnElSitio(DEL_SITIO)).toBe("/fotos/asus-prime-b760m-a-ax6-ii/1.jpg");
    expect(caminoEnElSitio("/fotos/modelo/2.jpg")).toBe("/fotos/modelo/2.jpg");
    expect(caminoEnElSitio("https://teqo.com.ar/portada/portada.jpg")).toBeNull();
    expect(caminoEnElSitio("https://teqo.com.ar.otro.com/fotos/a.jpg")).toBeNull();
    expect(caminoEnElSitio("https://otro-sitio.com/fotos/a.jpg")).toBeNull();
    // Con parámetros no se pide por el servicio: no está probado que los acepte.
    expect(caminoEnElSitio("/fotos/modelo/2.jpg?v=3")).toBeNull();
    expect(caminoEnElSitio(DE_NB)).toBeNull();
  });

  it("reconoce las fotos del depósito de la tienda y de ningún otro", () => {
    expect(esDelDeposito(DEL_DEPOSITO)).toBe(true);
    expect(esDelDeposito("https://otro.supabase.co/storage/v1/object/public/products/a.jpg")).toBe(false);
    expect(esDelDeposito("https://proyecto.supabase.co/storage/v1/object/public/otro-deposito/a.jpg")).toBe(false);
    expect(esDelDeposito(DEL_SITIO)).toBe(false);
  });

  it("sin las direcciones del sitio y de la base solo vale el camino escrito tal cual", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SITE_URL", "");
    expect(esDelDeposito(DEL_DEPOSITO)).toBe(false);
    expect(esDelDeposito("/storage/v1/object/public/products/a.jpg")).toBe(false);
    expect(caminoEnElSitio(DEL_SITIO)).toBeNull();
    expect(caminoEnElSitio("/fotos/a.jpg")).toBe("/fotos/a.jpg");
  });

  it("en el sitio publicado pasa por el servicio de imágenes las de New Bytes, ELIT y las propias", () => {
    vi.stubEnv("PROD", true);
    expect(fotoLiviana(DE_NB)).toBe(servicio(DE_NB, 384));
    expect(fotoLiviana(DE_NB, "ficha")).toBe(servicio(DE_NB, 828));
    expect(fotoLiviana(DEL_DEPOSITO)).toBe(servicio(DEL_DEPOSITO, 384));
    expect(fotoLiviana(DEL_DEPOSITO, "ficha")).toBe(servicio(DEL_DEPOSITO, 828));
    expect(fotoLiviana(DE_ELIT, "ficha")).toBe(servicio(DE_ELIT, 828));
    // La miniatura de ELIT usa el tamaño mediano que publica el propio mayorista.
    expect(fotoLiviana(DE_ELIT)).toBe("https://images.elit.com.ar/p/123/foto_m.webp");
    expect(fotoLiviana("https://www.otro-sitio.com/foto.jpg")).toBe("https://www.otro-sitio.com/foto.jpg");
    expect(fotoLiviana("")).toBe("");
  });

  it("las fotos del propio sitio se piden por su camino, no por la dirección completa", () => {
    vi.stubEnv("PROD", true);
    expect(fotoLiviana(DEL_SITIO)).toBe("/_vercel/image?url=%2Ffotos%2Fasus-prime-b760m-a-ax6-ii%2F1.jpg&w=384&q=75");
    expect(fotoLiviana(DEL_SITIO, "ficha")).toBe("/_vercel/image?url=%2Ffotos%2Fasus-prime-b760m-a-ax6-ii%2F1.jpg&w=828&q=75");
    expect(fotoLiviana("/fotos/modelo/2.jpg")).toBe("/_vercel/image?url=%2Ffotos%2Fmodelo%2F2.jpg&w=384&q=75");
    expect(fotoLiviana("/fotos/modelo/2.jpg?v=3")).toBe("/fotos/modelo/2.jpg?v=3");
  });

  it("fuera del sitio publicado deja la dirección original, porque ese servicio no existe", () => {
    vi.stubEnv("PROD", false);
    expect(fotoLiviana(DE_NB)).toBe(DE_NB);
    expect(fotoLiviana(DEL_DEPOSITO)).toBe(DEL_DEPOSITO);
    expect(fotoLiviana(DEL_SITIO, "ficha")).toBe(DEL_SITIO);
    expect(fotoLiviana(DE_ELIT)).toBe("https://images.elit.com.ar/p/123/foto_m.webp");
  });
});
