import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const resolver = vi.fn();
vi.mock("node:dns/promises", () => {
  const lookup = (...args: unknown[]) => resolver(...args);
  return { lookup, default: { lookup } };
});

import { descargarFoto, ErrorDeDescarga, PESO_MAXIMO_DE_FOTO } from "../../api/_shared/descargaDeFotos";

const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const pedidos: string[] = [];
const referentes: Array<string | undefined> = [];
let alPedir: (url: string) => Response;

const foto = (bytes: Uint8Array, encabezados: Record<string, string> = {}) => new Response(bytes, { status: 200, headers: { "content-type": "image/jpeg", ...encabezados } });
const redireccion = (destino: string) => new Response(null, { status: 302, headers: { location: destino } });

beforeEach(() => {
  pedidos.length = 0;
  referentes.length = 0;
  resolver.mockReset();
  resolver.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  alPedir = () => foto(JPG);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (entrada: URL | string, opciones?: RequestInit) => {
      pedidos.push(String(entrada));
      referentes.push((opciones?.headers as Record<string, string> | undefined)?.Referer);
      expect(opciones?.redirect).toBe("manual");
      return alPedir(String(entrada));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("descarga de una foto aprobada", () => {
  it("baja la foto y devuelve su tipo real", async () => {
    const descargada = await descargarFoto("https://dlcdnwebimgs.asus.com/gain/abc/w800");
    expect(descargada.tipo).toBe("image/jpeg");
    expect(descargada.extension).toBe("jpg");
    expect([...descargada.bytes]).toEqual([...JPG]);
    expect(pedidos).toEqual(["https://dlcdnwebimgs.asus.com/gain/abc/w800"]);
  });

  it("manda como referente el sitio del fabricante, solo si es un nombre de sitio", async () => {
    await descargarFoto("https://dlcdnwebimgs.asus.com/gain/abc/w800", "asus.com");
    await descargarFoto("https://dlcdnwebimgs.asus.com/gain/abc/w800");
    await descargarFoto("https://dlcdnwebimgs.asus.com/gain/abc/w800", "ninguno");
    await descargarFoto("https://dlcdnwebimgs.asus.com/gain/abc/w800", "asus.com/\r\nX-Otro: 1");
    expect(referentes).toEqual(["https://asus.com/", undefined, undefined, undefined]);
  });

  it("no confía en el tipo que declara el sitio: mira los bytes", async () => {
    alPedir = () => new Response("<html>no soy una foto</html>", { status: 200, headers: { "content-type": "image/jpeg" } });
    await expect(descargarFoto("https://www.asus.com/a.jpg")).rejects.toThrow("no es una foto");
    alPedir = () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), { status: 200, headers: { "content-type": "text/html" } });
    expect((await descargarFoto("https://www.asus.com/a")).tipo).toBe("image/png");
  });

  it("rechaza lo que no es https, lleva usuario o usa otro puerto, sin pedir nada", async () => {
    for (const direccion of ["http://www.asus.com/a.jpg", "https://usuario:clave@www.asus.com/a.jpg", "https://www.asus.com:8443/a.jpg", "ftp://www.asus.com/a.jpg", "cualquier cosa"]) {
      await expect(descargarFoto(direccion), direccion).rejects.toBeInstanceOf(ErrorDeDescarga);
    }
    expect(pedidos).toHaveLength(0);
  });

  it("no descarga de una red interna, ni por nombre ni por número", async () => {
    resolver.mockResolvedValue([{ address: "10.0.0.5", family: 4 }]);
    await expect(descargarFoto("https://interno.ejemplo.com/a.jpg")).rejects.toThrow("no es pública");
    await expect(descargarFoto("https://169.254.169.254/latest/meta-data")).rejects.toThrow("no es pública");
    await expect(descargarFoto("https://[::1]/a.jpg")).rejects.toThrow("no es pública");
    // Un nombre que resuelve a una pública y a una interna tampoco pasa.
    resolver.mockResolvedValue([{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }]);
    await expect(descargarFoto("https://mezcla.ejemplo.com/a.jpg")).rejects.toThrow("no es pública");
    expect(pedidos).toHaveLength(0);
  });

  it("sigue redirecciones volviendo a revisar cada destino", async () => {
    alPedir = (url) => (url.includes("/vieja") ? redireccion("/nueva.jpg") : foto(JPG));
    await descargarFoto("https://www.asus.com/vieja");
    expect(pedidos).toEqual(["https://www.asus.com/vieja", "https://www.asus.com/nueva.jpg"]);

    pedidos.length = 0;
    alPedir = () => redireccion("http://www.asus.com/insegura.jpg");
    await expect(descargarFoto("https://www.asus.com/vieja")).rejects.toThrow("https");
    expect(pedidos).toHaveLength(1);

    pedidos.length = 0;
    resolver.mockImplementation(async (nombre: string) => [{ address: nombre === "interno.local" ? "192.168.0.10" : "93.184.216.34", family: 4 }]);
    alPedir = () => redireccion("https://interno.local/a.jpg");
    await expect(descargarFoto("https://www.asus.com/vieja")).rejects.toThrow("no es pública");
    expect(pedidos).toHaveLength(1);
  });

  it("corta las cadenas largas de redirecciones", async () => {
    let n = 0;
    alPedir = () => redireccion(`/salto-${(n += 1)}`);
    await expect(descargarFoto("https://www.asus.com/a")).rejects.toThrow("demasiadas veces");
    expect(pedidos).toHaveLength(4);
  });

  it("rechaza fotos de más de 12 MB, las declare el sitio o no", async () => {
    alPedir = () => foto(JPG, { "content-length": String(PESO_MAXIMO_DE_FOTO + 1) });
    await expect(descargarFoto("https://www.asus.com/enorme.jpg")).rejects.toThrow("12 MB");

    const pedazo = new Uint8Array(1024 * 1024).fill(7);
    alPedir = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(control) {
            control.enqueue(pedazo);
          },
        }),
        { status: 200 },
      );
    await expect(descargarFoto("https://www.asus.com/sin-fin.jpg")).rejects.toThrow("12 MB");
  });

  it("explica los errores del sitio sin romper", async () => {
    alPedir = () => new Response("no", { status: 404 });
    await expect(descargarFoto("https://www.asus.com/a.jpg")).rejects.toThrow("respondió 404");
    resolver.mockRejectedValue(new Error("ENOTFOUND"));
    await expect(descargarFoto("https://no-existe.ejemplo.com/a.jpg")).rejects.toThrow("No se encontró el sitio");
    resolver.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    await expect(descargarFoto("https://www.asus.com/a.jpg")).rejects.toThrow("No se pudo bajar la foto");
  });
});
