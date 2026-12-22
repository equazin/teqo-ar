import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  compacto,
  consultasPara,
  elegirFotos,
  esCodigoParaBuscar,
  esDelFabricante,
  esFotoReal,
  esIpInterna,
  marcaEnElNombre,
  medidasDeFoto,
  motivoParaNoUsarFoto,
  nombreDelDominio,
  puntajeDeFoto,
  servidorDe,
  tieneFoto,
  tipoDeFoto,
  type CandidatoDeFoto,
  type ProductoParaFotos,
} from "../../api/_shared/fotosReglas";

const placa: ProductoParaFotos = { id: 113, nombre: "Motherboard ASUS Prime B760M-A AX6 II, LGA1700, DDR5, Micro ATX", marca: "ASUS", codigo: "PRIME B760M-A AX6 II" };

describe("fotos: de qué sitio es una dirección", () => {
  it("saca el servidor solo de direcciones https", () => {
    expect(servidorDe("https://www.asus.com/ar/placa/")).toBe("asus.com");
    expect(servidorDe("https://DLCDNWEBIMGS.asus.com/gain/abc/w800")).toBe("dlcdnwebimgs.asus.com");
    expect(servidorDe("http://www.asus.com/")).toBe("");
    expect(servidorDe("ftp://asus.com/a.jpg")).toBe("");
    expect(servidorDe("no es una dirección")).toBe("");
    expect(servidorDe(null)).toBe("");
  });

  it("toma el nombre propio del dominio, no un subdominio", () => {
    expect(nombreDelDominio("dlcdnwebimgs.asus.com")).toBe("asus");
    expect(nombreDelDominio("lg.com.ar")).toBe("lg");
    expect(nombreDelDominio("static.tp-link.com")).toBe("tplink");
    expect(nombreDelDominio("asus.otratienda.com")).toBe("otratienda");
    expect(nombreDelDominio("tienda.asus.com.ar")).toBe("asus");
    expect(nombreDelDominio("localhost")).toBe("");
  });

  it("reconoce los sitios del fabricante", () => {
    expect(esDelFabricante("ASUS", "https://dlcdnwebimgs.asus.com/gain/abc/w800")).toBe(true);
    expect(esDelFabricante("ASUS", "https://rog.asus.com/ar/placas/")).toBe(true);
    expect(esDelFabricante("TP-Link", "https://static.tp-link.com/upload/a.jpg")).toBe(true);
    expect(esDelFabricante("Cooler Master", "https://a.storyblok.coolermaster.com/f/1.png")).toBe(true);
    expect(esDelFabricante("Logitech", "https://resource.logitechg.com/w_692/a.png")).toBe(true);
    expect(esDelFabricante("Western Digital", "https://www.wd.com/content/a.png")).toBe(true);
    expect(esDelFabricante("Gigabyte", "https://www.aorus.com/image/a.png")).toBe(true);
    expect(esDelFabricante("HP", "https://www.hp.com/ar-es/a.png")).toBe(true);
  });

  it("no toma por fabricante a tiendas ni a marcas parecidas", () => {
    expect(esDelFabricante("ASUS", "https://http2.mlstatic.com/D_NQ_NP_asus-prime.jpg")).toBe(false);
    expect(esDelFabricante("ASUS", "https://asus.otratienda.com/a.jpg")).toBe(false);
    expect(esDelFabricante("ASUS", "https://www.compragamer.com/asus/a.jpg")).toBe(false);
    expect(esDelFabricante("HP", "https://www.hpe.com/a.png")).toBe(false);
    expect(esDelFabricante("LG", "https://www.lge.com/a.png")).toBe(false);
    expect(esDelFabricante("ASUS", "http://www.asus.com/a.jpg")).toBe(false);
    expect(esDelFabricante("", "https://www.asus.com/a.jpg")).toBe(false);
    expect(esDelFabricante(null, "https://www.asus.com/a.jpg")).toBe(false);
    expect(esDelFabricante("A", "https://www.a.com/a.jpg")).toBe(false);
  });
});

describe("fotos: qué se busca", () => {
  it("un número de parte sirve para buscar; un código de barras o un código interno no", () => {
    expect(esCodigoParaBuscar("PRIME B760M-A AX6 II")).toBe(true);
    expect(esCodigoParaBuscar("90MB1EV0-M0EAY0")).toBe(true);
    expect(esCodigoParaBuscar("SA400S37/480G")).toBe(true);
    expect(esCodigoParaBuscar("910-005790")).toBe(true);
    expect(esCodigoParaBuscar("7798026131718")).toBe(false);
    expect(esCodigoParaBuscar("7-798026-131718")).toBe(false);
    expect(esCodigoParaBuscar("214402")).toBe(false);
    expect(esCodigoParaBuscar("12-34")).toBe(false);
    expect(esCodigoParaBuscar("B760")).toBe(false);
    expect(esCodigoParaBuscar("TECLADO")).toBe(false);
    expect(esCodigoParaBuscar("")).toBe(false);
    expect(esCodigoParaBuscar(null)).toBe(false);
  });

  it("busca primero por marca y número de parte, después por marca y nombre", () => {
    expect(consultasPara(placa)).toEqual(["ASUS PRIME B760M-A AX6 II", "ASUS motherboard prime b760m-a ax6 ii lga1700 ddr5 micro"]);
    expect(consultasPara({ ...placa, codigo: "7798026131718" })).toEqual(["ASUS motherboard prime b760m-a ax6 ii lga1700 ddr5 micro"]);
  });

  it("sin marca no busca: no podría saber cuál es el sitio del fabricante", () => {
    expect(consultasPara({ ...placa, marca: null })).toEqual([]);
    expect(consultasPara({ ...placa, marca: "  " })).toEqual([]);
  });

  it("sin marca cargada, toma del nombre una marca conocida", () => {
    const conocidas = ["Western Digital", "ASUS", "HP", "Lenovo", "TP-Link", "Intel", "Cooler Master", "LG"];
    expect(marcaEnElNombre("MOTHER ASUS PRIME B760M-A AX6 II DDR5", conocidas)).toBe("ASUS");
    expect(marcaEnElNombre("Notebook Lenovo IdeaPad 15 Intel Core i5", conocidas)).toBe("Lenovo");
    expect(marcaEnElNombre("DISCO WESTERN DIGITAL BLUE 1TB", conocidas)).toBe("Western Digital");
    expect(marcaEnElNombre("ROUTER TP-LINK ARCHER AX12", conocidas)).toBe("TP-Link");
    expect(marcaEnElNombre("Router TP Link Archer AX12", conocidas)).toBe("TP-Link");
    expect(marcaEnElNombre("FUENTE COOLER MASTER 650W", conocidas)).toBe("Cooler Master");
    expect(marcaEnElNombre("Monitor LG 24MR400", conocidas)).toBe("LG");
  });

  it("no toma por marca una palabra parecida ni la marca con la que es compatible", () => {
    const conocidas = ["HP", "LG", "ASUS"];
    expect(marcaEnElNombre("Servidor HPE ProLiant", conocidas)).toBeNull();
    expect(marcaEnElNombre("CARTUCHO GTC ALTERNATIVO PARA HP 664", conocidas)).toBeNull();
    expect(marcaEnElNombre("Cargador compatible HP 65W", conocidas)).toBeNull();
    expect(marcaEnElNombre("Teclado genérico USB", conocidas)).toBeNull();
    expect(marcaEnElNombre("Cable para HP y funda ASUS", conocidas)).toBe("ASUS");
    expect(marcaEnElNombre("", conocidas)).toBeNull();
    expect(marcaEnElNombre(null, conocidas)).toBeNull();
    expect(marcaEnElNombre("Monitor LG", [])).toBeNull();
  });

  it("compacta textos para comparar", () => {
    expect(compacto("PRIME B760M-A AX6 II")).toBe("primeb760maax6ii");
    expect(compacto("Cámara Ñandú")).toBe("camaranandu");
    expect(compacto(null)).toBe("");
  });
});

describe("fotos: qué se propone", () => {
  const oficial: CandidatoDeFoto = { url: "https://dlcdnwebimgs.asus.com/gain/47f840e6/w800", pagina: "https://www.asus.com/ar/motherboards-components/motherboards/prime/prime-b760m-a-ax6-ii/", titulo: "PRIME B760M-A AX6 II | Motherboards | ASUS Argentina", ancho: 800, alto: 800 };

  it("deja solo lo publicado en sitios del fabricante y cuenta lo demás", () => {
    const eleccion = elegirFotos(
      [
        { url: "https://http2.mlstatic.com/D_NQ_NP_prime-b760m-a-ax6-ii.jpg", pagina: "https://articulo.mercadolibre.com.ar/MLA-1", titulo: "Motherboard Asus Prime B760M-A AX6 II", ancho: 1200, alto: 1200 },
        oficial,
        { url: "https://www.otratienda.com.ar/img/prime-b760m-a-ax6-ii.jpg", pagina: "https://www.otratienda.com.ar/p/1", titulo: "ASUS PRIME B760M-A AX6 II", ancho: 1000, alto: 1000 },
      ],
      placa,
    );
    expect(eleccion.deOtrosSitios).toBe(2);
    expect(eleccion.elegidas).toEqual([{ url: oficial.url, sitio: "asus.com", puntaje: expect.any(Number) }]);
  });

  it("vale una foto alojada en otro servidor si la página es del fabricante", () => {
    const eleccion = elegirFotos([{ url: "https://cdn.ejemplo-imagenes.net/asus/prime.jpg", pagina: "https://www.asus.com/ar/placa/", titulo: "PRIME B760M-A AX6 II", ancho: 900, alto: 900 }], placa);
    expect(eleccion.elegidas).toHaveLength(1);
    expect(eleccion.elegidas[0].sitio).toBe("asus.com");
  });

  it("descarta logos, miniaturas, fotos chicas, direcciones sin https y repetidas", () => {
    const eleccion = elegirFotos(
      [
        { ...oficial, url: "https://www.asus.com/media/logo-asus.png" },
        { ...oficial, url: "https://www.asus.com/media/thumb/prime.jpg" },
        { ...oficial, url: "https://www.asus.com/media/chica.jpg", ancho: 200, alto: 200 },
        { ...oficial, url: "http://www.asus.com/media/insegura.jpg" },
        { ...oficial, url: "https://www.asus.com/media/animada.gif" },
        oficial,
        { ...oficial, url: `${oficial.url}?v=2` },
      ],
      placa,
    );
    expect(eleccion.elegidas.map((f) => f.url)).toEqual([oficial.url]);
    expect(eleccion.deOtrosSitios).toBe(0);
  });

  it("ordena por puntaje y corta en el máximo", () => {
    const otra: CandidatoDeFoto = { url: "https://www.asus.com/media/generica.jpg", pagina: "https://www.asus.com/ar/", titulo: "ASUS Argentina", ancho: 500, alto: 900 };
    const eleccion = elegirFotos([otra, oficial, { ...oficial, url: "https://dlcdnwebimgs.asus.com/gain/otra/w800" }], placa, 2);
    expect(eleccion.elegidas).toHaveLength(2);
    expect(eleccion.elegidas.every((f) => f.url !== otra.url)).toBe(true);
  });

  it("puntúa más alto lo que nombra el número de parte, es grande y cuadrado", () => {
    const alto = puntajeDeFoto({ ...oficial, ancho: 1200, alto: 1200 }, placa);
    const bajo = puntajeDeFoto({ url: "https://www.asus.com/media/generica.jpg", titulo: "ASUS Argentina", ancho: 500, alto: 900 }, placa);
    expect(alto).toBeGreaterThan(0.8);
    expect(alto).toBeLessThanOrEqual(1);
    expect(bajo).toBeLessThan(0.3);
  });
});

describe("fotos: la descarga", () => {
  it("reconoce el tipo por los primeros bytes", () => {
    expect(tipoDeFoto(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(tipoDeFoto(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(tipoDeFoto(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe("image/webp");
    expect(tipoDeFoto(new TextEncoder().encode("<html><body>no soy una foto</body></html>"))).toBeNull();
    expect(tipoDeFoto(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(tipoDeFoto(new Uint8Array([]))).toBeNull();
  });

  it("no deja descargar de redes internas", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fd00::1", "fc00::1", "ff02::1", "::ffff:10.0.0.1", "::ffff:7f00:1", "999.1.1.1", "no-es-ip"]) {
      expect(esIpInterna(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "172.32.0.1", "172.15.0.1", "100.63.0.1", "192.169.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
      expect(esIpInterna(ip), ip).toBe(false);
    }
  });
});

describe("fotos: las medidas de una imagen", () => {
  const deBase64 = (texto: string) => new Uint8Array(Buffer.from(texto, "base64"));
  const delRepositorio = (ruta: string) => new Uint8Array(readFileSync(resolve(process.cwd(), ruta)));
  /** Un PNG al que solo le importa el encabezado: firma y primer bloque con el ancho y el alto. */
  const png = (ancho: number, alto: number, relleno = 0) => {
    const bytes = new Uint8Array(33 + relleno);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(bytes.buffer).setUint32(16, ancho);
    new DataView(bytes.buffer).setUint32(20, alto);
    return bytes;
  };
  // Imágenes de verdad, de un solo color, hechas con un codificador real.
  const WEBP_SIN_PERDIDA_640_480 = "UklGRjAAAABXRUJQVlA4TCQAAAAvf8J3AAfQhaJXpf8BAUnS//9hRP8z/vOf//znP//5z3/+fwA=";
  const WEBP_CON_PERDIDA_416_208 =
    "UklGRuIAAABXRUJQVlA4INYAAABwFQCdASqgAdAAP83m8XO/uDOsoCgD8DmJaW7hd2EbQAwwi5OQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2Tkf88nIe+2TkPfbJyP+eTkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbHAAA/v8kr6b1/9St+uij+zdZQmmt0K8+/AmUFAAAAAAAAAAA";
  const WEBP_CON_TRANSPARENCIA_416_208 =
    "UklGRjABAABXRUJQVlA4WAoAAAAQAAAAnwEAzwAAQUxQSBwAAAABDzD/ERFCaQACjOj/t1ckov8TgGopcf/f/4srVlA4IO4AAAAwFQCdASqgAdAAP83m8XO/uDOsoCgD8DmJaW7hd1AAE9gHvtk5D32ych77ZOQ99snIe+2TkPfbMZae2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkN4AP7/ZF/4ed/er//UrfroosGXgb/xg1IRxQjihHFCOKEcUI4oRxRj9RWDThFQBPKExs4EAAAAAAAAAAAA";

  it("lee el ancho y el alto de un JPG, un PNG y los tres formatos de WEBP", () => {
    expect(medidasDeFoto(delRepositorio("public/fotos/asus-prime-b760m-a-ax6-ii/1.jpg"))).toEqual({ ancho: 1000, alto: 1000 });
    expect(medidasDeFoto(delRepositorio("public/marca/teqo-logo-blanco.png"))).toEqual({ ancho: 540, alto: 234 });
    expect(medidasDeFoto(png(1200, 800))).toEqual({ ancho: 1200, alto: 800 });
    expect(medidasDeFoto(deBase64(WEBP_SIN_PERDIDA_640_480))).toEqual({ ancho: 640, alto: 480 });
    expect(medidasDeFoto(deBase64(WEBP_CON_PERDIDA_416_208))).toEqual({ ancho: 416, alto: 208 });
    expect(medidasDeFoto(deBase64(WEBP_CON_TRANSPARENCIA_416_208))).toEqual({ ancho: 416, alto: 208 });
  });

  it("en un JPG no toma las medidas de la miniatura que va adentro de los datos de la cámara", () => {
    const foto = delRepositorio("public/fotos/asus-prime-b760m-a-ax6-ii/1.jpg");
    // Un bloque de datos de cámara (APP1) con otro JPG entero adentro: el encabezado de un JPG de 160 × 120.
    const miniatura = [0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x78, 0x00, 0xa0, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
    const contenido = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...miniatura];
    const bloque = [0xff, 0xe1, (contenido.length + 2) >> 8, (contenido.length + 2) & 0xff, ...contenido];
    const conMiniatura = new Uint8Array([...foto.slice(0, 2), ...bloque, ...foto.slice(2)]);
    expect(medidasDeFoto(conMiniatura)).toEqual({ ancho: 1000, alto: 1000 });
  });

  it("devuelve null cuando no puede leerlas", () => {
    expect(medidasDeFoto(new Uint8Array([]))).toBeNull();
    expect(medidasDeFoto(new TextEncoder().encode("<html>no soy una foto</html>"))).toBeNull();
    // Encabezados cortados o sin el bloque de las medidas.
    expect(medidasDeFoto(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]))).toBeNull();
    expect(medidasDeFoto(png(1200, 800).slice(0, 20))).toBeNull();
    expect(medidasDeFoto(png(0, 800))).toBeNull();
    expect(medidasDeFoto(deBase64(WEBP_SIN_PERDIDA_640_480).slice(0, 22))).toBeNull();
  });

  it("no acepta como foto de producto una imagen chica", () => {
    expect(motivoParaNoUsarFoto(png(1000, 1000))).toBeNull();
    expect(motivoParaNoUsarFoto(png(400, 200))).toBeNull();
    expect(motivoParaNoUsarFoto(png(1200, 300))).toBeNull();
    expect(motivoParaNoUsarFoto(png(399, 399))).toBe("La imagen mide 399 × 399: es muy chica para ser la foto de un producto.");
    expect(motivoParaNoUsarFoto(png(1200, 199))).toContain("1200 × 199");
    expect(motivoParaNoUsarFoto(png(120, 90))).toContain("es muy chica");
    // Sin poder leer las medidas decide el peso: un JPG de 3 bytes útiles no es una foto; uno de 20 KB se acepta.
    expect(motivoParaNoUsarFoto(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toContain("pesa muy poco");
    const pesada = new Uint8Array(20 * 1024);
    pesada.set([0xff, 0xd8, 0xff, 0xd9]);
    expect(motivoParaNoUsarFoto(pesada)).toBeNull();
  });
});

describe("fotos: si un producto tiene foto", () => {
  it("no cuenta lo vacío ni la imagen de relleno del panel viejo", () => {
    for (const url of ["https://teqo.com.ar/fotos/a/1.jpg", "/fotos/a/1.jpg", "https://x.supabase.co/storage/v1/object/public/products/air/3018/1-ab12.jpg"]) {
      expect(esFotoReal(url), url).toBe(true);
    }
    for (const url of ["", "   ", null, undefined, 7, "/placeholder.png", "https://teqo.com.ar/placeholder.svg?v=2", "/img/Placeholder-producto.jpg#x"]) {
      expect(esFotoReal(url), String(url)).toBe(false);
    }
    expect(tieneFoto({ image: "", images: [] })).toBe(false);
    expect(tieneFoto({ image: "/placeholder.png", images: ["", "/placeholder.png"] })).toBe(false);
    expect(tieneFoto({ image: null, images: ["/placeholder.png", "https://teqo.com.ar/fotos/a/1.jpg"] })).toBe(true);
    expect(tieneFoto({ image: "https://teqo.com.ar/fotos/a/1.jpg", images: null })).toBe(true);
    expect(tieneFoto({})).toBe(false);
  });
});
