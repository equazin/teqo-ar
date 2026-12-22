import { describe, expect, it } from "vitest";
import {
  compacto,
  consultasPara,
  elegirFotos,
  esCodigoParaBuscar,
  esDelFabricante,
  esIpInterna,
  marcaEnElNombre,
  nombreDelDominio,
  puntajeDeFoto,
  servidorDe,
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
