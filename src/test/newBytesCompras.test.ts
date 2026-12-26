import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  baseDeCompras,
  comprarConDropshipping,
  direccionParaNewBytes,
  envioParaCobrar,
  enviosParaElegir,
  ErrorDeNewBytes,
  estadoPorIntento,
  leerCotizacionDelCarrito,
  leerCotizacionDropshipping,
  leerMediosDePago,
  leerProvincias,
  modoDeCompras,
  motivoParaNoComprar,
  provinciaQueCoincide,
} from "../../api/_shared/newBytesCompras";
import { NB_API_PRODUCCION, NB_API_PRUEBA, olvidarTokenDeNewBytes } from "../../api/_shared/newBytesServidor";

describe("modo de las compras a New Bytes", () => {
  it("sin valor queda apagado y no deja comprar", () => {
    expect(modoDeCompras(undefined)).toBe("apagado");
    expect(modoDeCompras("cualquiera")).toBe("apagado");
    expect(motivoParaNoComprar("apagado", NB_API_PRODUCCION)).toMatch(/apagadas/);
  });

  it("prueba apunta al entorno de prueba y nunca a producción", () => {
    expect(modoDeCompras("sandbox")).toBe("prueba");
    expect(baseDeCompras("prueba")).toBe(NB_API_PRUEBA);
    expect(motivoParaNoComprar("prueba", NB_API_PRUEBA)).toBeNull();
    expect(motivoParaNoComprar("prueba", NB_API_PRODUCCION)).not.toBeNull();
  });

  it("producción solo con la API real", () => {
    expect(modoDeCompras("Producción")).toBe("produccion");
    expect(baseDeCompras("produccion")).toBe(NB_API_PRODUCCION);
    expect(motivoParaNoComprar("produccion", NB_API_PRODUCCION)).toBeNull();
    expect(motivoParaNoComprar("produccion", NB_API_PRUEBA)).not.toBeNull();
  });
});

describe("intentos anteriores", () => {
  const intento = (action: string) => ({ action, created_at: "2026-12-17T12:00:00Z", metadata: { modo: "prueba" } });
  it("una compra hecha no se repite y una dudosa pide revisar", () => {
    expect(estadoPorIntento(null)).toBe("libre");
    expect(estadoPorIntento(intento("nb_compra_fallida"))).toBe("libre");
    expect(estadoPorIntento(intento("nb_compra_hecha"))).toBe("hecha");
    expect(estadoPorIntento(intento("nb_compra_dudosa"))).toBe("revisar");
    expect(estadoPorIntento(intento("nb_compra_iniciada"))).toBe("revisar");
  });
});

describe("lectura de las respuestas de New Bytes", () => {
  it("cotización de dropshipping (ejemplo de la documentación)", () => {
    const leida = leerCotizacionDropshipping({
      estimated: true,
      quotes: [
        { carrierId: 3030, carrierName: "Andreani", total: 8500.5, deliveryEstimate: "3 a 5 días", deliveryDays: 5, dropshippingEnabled: true },
        { carrierId: 12, carrierName: "Moto", total: 3000, deliveryDays: 1, dropshippingEnabled: false },
      ],
      package: { weightKg: 2.4, sizeCm: "40x30x10", amount: 1 },
    });
    expect(leida.estimada).toBe(true);
    expect(leida.opciones).toEqual([
      { id: 3030, nombre: "Andreani", costo: 8500.5, dias: 5, estimado: "3 a 5 días", dropshipping: true },
      { id: 12, nombre: "Moto", costo: 3000, dias: 1, estimado: null, dropshipping: false },
    ]);
    expect(leida.paquete).toEqual({ weightKg: 2.4, sizeCm: "40x30x10", amount: 1 });
  });

  it("cotización del carrito", () => {
    const leida = leerCotizacionDelCarrito({
      cotizacion: [{ id: 3030, description: "OCA a domicilio", plazoEntrega: "72 hs", plazoEntregaNumero: 3, total: "9100,00" }],
      datosBulto: { weightKg: 0.6, sizeCm: "12.16x12.16x12.16", amount: 1 },
    });
    expect(leida.opciones[0]).toMatchObject({ id: 3030, nombre: "OCA a domicilio", costo: 9100, dias: 3, dropshipping: null });
    expect(leida.paquete).toEqual({ weightKg: 0.6, sizeCm: "12.16x12.16x12.16", amount: 1 });
  });

  it("medios de pago: efectivo en caja es solo para retirar", () => {
    const medios = leerMediosDePago([
      { payMethodId: 3, description: "Depósito en Banco", interest: 0 },
      { payMethodId: 5, description: "Efectivo Caja", interest: 0 },
    ]);
    expect(medios.map((m) => [m.id, m.soloRetiro])).toEqual([
      [3, false],
      [5, true],
    ]);
  });

  it("provincias: CABA y Buenos Aires no se confunden", () => {
    const provincias = leerProvincias({ data: [{ id: 1, description: "Capital Federal" }, { id: 2, description: "Buenos Aires" }, { id: 21, name: "Santa Fe" }, { id: 7, nombre: "Córdoba" }] });
    expect(provinciaQueCoincide(provincias, "Ciudad Autónoma de Buenos Aires")?.id).toBe(1);
    expect(provinciaQueCoincide(provincias, "CABA")?.id).toBe(1);
    expect(provinciaQueCoincide(provincias, "Buenos Aires")?.id).toBe(2);
    expect(provinciaQueCoincide(provincias, "Provincia de Buenos Aires")?.id).toBe(2);
    expect(provinciaQueCoincide(provincias, "santa fe")?.id).toBe(21);
    expect(provinciaQueCoincide(provincias, "Cordoba")?.id).toBe(7);
    expect(provinciaQueCoincide(provincias, "Tierra del Fuego")).toBeNull();
  });
});

describe("dirección para New Bytes", () => {
  it("arma calle, número y piso y deja solo los números del teléfono", () => {
    const r = direccionParaNewBytes(
      { calle: "Av. Pellegrini", numero: "1500", piso: "3 B", codigo_postal: "2000", localidad: "Rosario", provincia: "Santa Fe" },
      "+54 9 341 555-1234",
    );
    expect(r).toEqual({ direccion: { direccion: "Av. Pellegrini 1500, 3 B", telefono: "5493415551234", codigoPostal: "2000", localidad: "Rosario", provincia: "Santa Fe" } });
  });

  it("dice qué falta", () => {
    const r = direccionParaNewBytes({ calle: "Mitre", codigo_postal: "20" }, "123");
    expect(r).toEqual({ faltan: ["calle y número", "código postal", "localidad", "provincia", "teléfono"] });
  });
});

describe("compra con dropshipping (API simulada)", () => {
  const llamadas: Array<{ metodo: string; url: string; cuerpo: unknown }> = [];
  let procesar: () => Response;

  const respuesta = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });

  beforeEach(() => {
    llamadas.length = 0;
    olvidarTokenDeNewBytes();
    process.env.NB_API_USER = "usuario";
    process.env.NB_API_PASSWORD = "clave";
    procesar = () => respuesta({ success: "ok", orderId: 999 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const metodo = init.method ?? "GET";
        const cuerpo = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
        llamadas.push({ metodo, url, cuerpo });
        const ruta = url.replace(NB_API_PRUEBA, "");
        if (ruta === "/auth/login") return respuesta({ token: "tok" });
        if (ruta === "/provinces") return respuesta([{ id: 21, description: "Santa Fe" }]);
        if (ruta === "/carrito/new" || ruta === "/carrito/item") return respuesta({ success: "ok" });
        if (ruta === "/miCuenta/shippingAddress" && metodo === "POST") return respuesta({ success: "ok", addressId: 31540 });
        if (ruta.startsWith("/carrito/calcularEnvioPara/2000/31540"))
          return respuesta({ cotizacion: [{ id: 3030, description: "Andreani", total: 8000, plazoEntregaNumero: 4 }], datosBulto: { weightKg: 1.2, sizeCm: "30x20x10", amount: 1 } });
        if (ruta === "/carrito/process") return procesar();
        if (ruta.startsWith("/miCuenta/shippingAddress/") && metodo === "DELETE") return respuesta({ success: "ok" });
        return respuesta({ error: "ruta no simulada" }, 404);
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const compra = (envioId = 3030) => ({
    base: NB_API_PRUEBA,
    items: [{ productId: 109150, cantidad: 2 }],
    direccion: { direccion: "Av. Pellegrini 1500", telefono: "3415551234", codigoPostal: "2000", localidad: "Rosario", provincia: "Santa Fe" },
    comprador: { nombre: "Ana Pérez", email: "ana@example.com" },
    medioDePagoId: 3,
    envioId,
    nota: "Teqo TQ-1001",
  });

  it("hace los pasos en orden y manda dropshipping con el nombre y el email del comprador", async () => {
    const hecha = await comprarConDropshipping(compra());
    expect(hecha.direccionId).toBe(31540);
    expect(hecha.respuesta).toEqual({ success: "ok", orderId: 999 });
    const rutas = llamadas.map((l) => `${l.metodo} ${l.url.replace(NB_API_PRUEBA, "")}`);
    expect(rutas).toEqual([
      "POST /auth/login",
      "GET /provinces",
      "POST /carrito/new",
      "POST /carrito/item",
      "POST /miCuenta/shippingAddress",
      "GET /carrito/calcularEnvioPara/2000/31540",
      "POST /carrito/process",
    ]);
    expect(llamadas.every((l) => l.url.startsWith(NB_API_PRUEBA))).toBe(true);
    expect(llamadas[3].cuerpo).toEqual([{ productId: 109150, amount: 2, type: 0 }]);
    expect(llamadas[4].cuerpo).toMatchObject({ provinceId: 21, placeString: "Rosario", codigoPostal: "2000", predeterminado: false });
    expect(llamadas[6].cuerpo).toEqual({
      note: "Teqo TQ-1001",
      medioDePagoId: 3,
      codigoPostalFavorito: "2000",
      mediodeEnvioId: 3030,
      idDirCli: "31540",
      datosBultos: { weightKg: 1.2, sizeCm: "30x20x10", amount: 1 },
      dropShipping: true,
      dpPayload: { clientName: "Ana Pérez", clientEmail: "ana@example.com" },
    });
  });

  it("si el envío elegido ya no está, no procesa y borra la dirección cargada", async () => {
    await expect(comprarConDropshipping(compra(1))).rejects.toThrow(/ya no ofrece el envío/);
    const rutas = llamadas.map((l) => `${l.metodo} ${l.url.replace(NB_API_PRUEBA, "")}`);
    expect(rutas).not.toContain("POST /carrito/process");
    expect(rutas).toContain("DELETE /miCuenta/shippingAddress/31540");
  });

  it("un error al procesar queda marcado como dudoso", async () => {
    procesar = () => respuesta({ msg: "Sin stock" }, 400);
    const error = await comprarConDropshipping(compra()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorDeNewBytes);
    expect((error as ErrorDeNewBytes).paso).toBe("procesar la compra");
    expect((error as Error).message).toMatch(/400.*Sin stock/);
  });

  it("no acepta el medio de pago de retiro en sucursal", async () => {
    await expect(comprarConDropshipping({ ...compra(), medioDePagoId: 5 })).rejects.toThrow(/solo para retirar/);
    expect(llamadas).toHaveLength(0);
  });
});

describe("envíos para elegir en la compra con dropshipping", () => {
  const opcion = (id: number, nombre: string, dropshipping: boolean | null) => ({ id, nombre, costo: 1000, dias: 3, estimado: null, dropshipping });

  it("con Entregar habilitado no hay nada que aclarar", () => {
    const r = enviosParaElegir([opcion(4041, "A domicilio por OCA", true), opcion(4065, "A domicilio por Andreani", true), opcion(4069, "A domicilio por Entregar", true)]);
    expect(r.elegibles.map((o) => o.id)).toEqual([4041, 4065, 4069]);
    expect(r.sinDropshipping).toEqual([]);
    expect(r.notaDeEntregar).toBeNull();
  });

  it("si New Bytes no cotiza Entregar, lo dice", () => {
    const r = enviosParaElegir([opcion(4065, "A domicilio por Andreani", true)]);
    expect(r.elegibles.map((o) => o.id)).toEqual([4065]);
    expect(r.sinDropshipping).toEqual([]);
    expect(r.notaDeEntregar).toBe("New Bytes no cotizó Entregar para este código postal y estos productos.");
  });

  it("un envío sin dropshipping queda a la vista, pero no se puede elegir", () => {
    const r = enviosParaElegir([opcion(4065, "A domicilio por Andreani", true), opcion(4069, "A domicilio por Entregar", false)]);
    expect(r.elegibles.map((o) => o.id)).toEqual([4065]);
    expect(r.sinDropshipping.map((o) => o.id)).toEqual([4069]);
    expect(r.notaDeEntregar).toBe("New Bytes cotizó Entregar para este envío, pero no lo marca como habilitado para dropshipping.");
  });

  it("si ningún envío tiene dropshipping, no queda ninguno para elegir y todos a la vista", () => {
    const r = enviosParaElegir([opcion(4065, "A domicilio por Andreani", false), opcion(4069, "A domicilio por Entregar", false)]);
    expect(r.elegibles).toEqual([]);
    expect(r.sinDropshipping.map((o) => o.id)).toEqual([4065, 4069]);
  });

  it("si New Bytes no dice cuáles tienen dropshipping, se pueden elegir todos", () => {
    const r = enviosParaElegir([opcion(4065, "A domicilio por Andreani", null), opcion(4069, "A domicilio por Entregar", null)]);
    expect(r.elegibles.map((o) => o.id)).toEqual([4065, 4069]);
    expect(r.sinDropshipping).toEqual([]);
    expect(r.notaDeEntregar).toBeNull();
  });

  it("sin ninguna cotización no agrega una nota", () => {
    expect(enviosParaElegir([])).toEqual({ elegibles: [], sinDropshipping: [], notaDeEntregar: null });
  });

  it("no toma por Entregar un nombre que solo se le parece", () => {
    const r = enviosParaElegir([opcion(1, "A entregarse en sucursal", true)]);
    expect(r.notaDeEntregar).toBe("New Bytes no cotizó Entregar para este código postal y estos productos.");
  });
});


describe("el envío que se le cobra al comprador por lo que despacha New Bytes", () => {
  const opcion = (id: number, nombre: string, costo: number | null, dropshipping: boolean | null = true) => ({ id, nombre, costo, dias: 3, estimado: null, dropshipping });

  it("el más barato entre Entregar y Andreani, aunque otro transporte salga menos", () => {
    const elegido = envioParaCobrar([opcion(4041, "A domicilio por OCA", 900), opcion(4065, "A domicilio por Andreani", 3000), opcion(4069, "A domicilio por Entregar", 2500)]);
    expect(elegido?.id).toBe(4069);
    expect(envioParaCobrar([opcion(4065, "Andreani", 2000), opcion(4069, "Entregar", 2500)])?.id).toBe(4065);
  });

  it("no cuenta los que New Bytes no habilita para dropshipping ni los que vienen sin precio", () => {
    const elegido = envioParaCobrar([opcion(4069, "A domicilio por Entregar", 2500, false), opcion(4065, "A domicilio por Andreani", null), opcion(4070, "Entregar", 4000)]);
    expect(elegido?.id).toBe(4070);
  });

  it("nunca cobra sobre moto, camioneta, OCA, un retiro ni un envío unido a otro", () => {
    const otros = [
      opcion(3030, "Moto (Capital Federal)", 500),
      opcion(3031, "Camioneta", 700),
      opcion(4041, "A domicilio por OCA", 900),
      opcion(4071, "Unido a otro envio", 100),
      opcion(4080, "Retiro en sucursal Andreani", 300),
    ];
    expect(envioParaCobrar(otros)).toBeNull();
    expect(envioParaCobrar([...otros, opcion(4065, "A domicilio por Andreani", 3000)])?.id).toBe(4065);
  });

  it("si la consulta no dice cuáles admiten dropshipping, valen todos", () => {
    expect(envioParaCobrar([opcion(4065, "Andreani", 3000, null), opcion(4069, "Entregar", 2800, null)])?.id).toBe(4069);
  });

  it("si la respuesta viene sin el nombre del transporte, los reconoce por su número", () => {
    expect(envioParaCobrar([opcion(4041, "Envío 4041", 900), opcion(4065, "Envío 4065", 3000), opcion(4069, "Envío 4069", 2500)])?.id).toBe(4069);
  });

  it("sin Entregar ni Andreani con precio que se puedan elegir, no hay nada para cobrar", () => {
    expect(envioParaCobrar([])).toBeNull();
    expect(envioParaCobrar([opcion(4065, "Andreani", 3000, false)])).toBeNull();
    expect(envioParaCobrar([opcion(4065, "Andreani", 0)])).toBeNull();
  });
});
