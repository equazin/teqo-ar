import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CODIGOS_POR_CONSULTA,
  cotizacionDeAir,
  errorDeAir,
  ErrorDeAir,
  hayCredencialesDeAir,
  leerJsonDeAir,
  metadatosDeAir,
  olvidarSesionDeAir,
  pedirAAir,
  stockYPrecioDeAir,
} from "../../api/_shared/airServidor";

interface Pedido {
  url: string;
  metodo: string;
  autorizacion: string | null;
  cuerpo: unknown;
}

const pedidos: Pedido[] = [];
/** Qué contesta AIR a cada consulta (q=...). Si no hay nada cargado, una lista vacía. */
let alConsultar: (consulta: string, pedido: Pedido) => { status?: number; cuerpo: unknown } | Promise<never>;
let ingresos = 0;

const respuesta = (cuerpo: unknown, status = 200) =>
  new Response(typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });

function articulo(codigo: string, precio = 10) {
  return { codigo, precio, moneda: "DOL", ros: { disponible: 1 } };
}

beforeEach(() => {
  pedidos.length = 0;
  ingresos = 0;
  olvidarSesionDeAir();
  vi.stubEnv("AIR_API_USER", "usuario-de-prueba");
  vi.stubEnv("AIR_API_PASS", "clave-secreta-123");
  vi.stubEnv("AIR_API_TOKEN", "");
  vi.stubEnv("AIR_TOKEN", "");
  alConsultar = () => ({ cuerpo: [] });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (entrada: string | URL, opciones: RequestInit = {}) => {
      const url = String(entrada);
      const consulta = new URL(url).searchParams.get("q") ?? "";
      const encabezados = new Headers(opciones.headers);
      const pedido: Pedido = {
        url,
        metodo: opciones.method ?? "GET",
        autorizacion: encabezados.get("Authorization"),
        cuerpo: typeof opciones.body === "string" ? JSON.parse(opciones.body) : null,
      };
      pedidos.push(pedido);
      if (consulta === "login") {
        ingresos += 1;
        const r = await alConsultar("login", pedido);
        return respuesta(r.cuerpo, r.status ?? 200);
      }
      const r = await alConsultar(consulta, pedido);
      return respuesta(r.cuerpo, r.status ?? 200);
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const ingresoBueno = () => ({ cuerpo: { codigo: "00001", cotiza: "1480.00", token: `token-${ingresos}` } });

describe("AIR: leer las respuestas", () => {
  it("lee JSON limpio y JSON con texto alrededor", () => {
    expect(leerJsonDeAir('[{"codigo":"1"}]')).toEqual([{ codigo: "1" }]);
    expect(leerJsonDeAir('\uFEFF<br />Notice: algo\n{"token":"x"}\n')).toEqual({ token: "x" });
    expect(leerJsonDeAir('aviso [1,2,3] fin')).toEqual([1, 2, 3]);
    expect(leerJsonDeAir("")).toBeNull();
    expect(leerJsonDeAir("   ")).toBeNull();
    expect(leerJsonDeAir("Servicio no disponible")).toBeUndefined();
    expect(leerJsonDeAir("{roto")).toBeUndefined();
  });

  it("traduce los errores de AIR a un motivo", () => {
    expect(errorDeAir([{ codigo: "1" }])).toBeNull();
    expect(errorDeAir({ token: "x" })).toBeNull();
    expect(errorDeAir({ error_id: 403, error_name: "Too many queries detected" })?.motivo).toBe("espera");
    expect(errorDeAir({ error_id: 403, error_name: "Usuario o password incorrectos" })?.motivo).toBe("credenciales");
    expect(errorDeAir({ error_id: 404, error_name: "Usuario no registrado" })?.motivo).toBe("cuenta");
    expect(errorDeAir({ error_id: 404, error_name: "Su cuenta está inactiva" })?.motivo).toBe("cuenta");
    expect(errorDeAir({ error_id: 401, error_name: "Token Vencido" })?.motivo).toBe("token");
    expect(errorDeAir({ error_id: 401, error_name: "Acceso denegado" })?.motivo).toBe("token");
    expect(errorDeAir({ error_id: 500, error_name: "Algo raro" })).toMatchObject({ motivo: "respuesta", message: 'AIR respondió "Algo raro".' });
  });
});

describe("AIR: ingreso", () => {
  it("sabe si hay credenciales", () => {
    expect(hayCredencialesDeAir()).toBe(true);
    vi.stubEnv("AIR_API_PASS", "");
    expect(hayCredencialesDeAir()).toBe(false);
    vi.stubEnv("AIR_API_TOKEN", "token-fijo");
    expect(hayCredencialesDeAir()).toBe(true);
  });

  it("ingresa una sola vez y manda el token en cada consulta", async () => {
    alConsultar = (consulta) => (consulta === "login" ? ingresoBueno() : { cuerpo: [articulo("1")] });
    await pedirAAir("syp_list", ["1"]);
    await pedirAAir("syp_list", ["2"]);
    expect(ingresos).toBe(1);
    expect(pedidos.filter((p) => p.metodo === "POST").map((p) => p.autorizacion)).toEqual(["Bearer token-1", "Bearer token-1"]);
    expect(pedidos[1].cuerpo).toEqual(["1"]);
  });

  it("si el token venció, ingresa de nuevo y reintenta una sola vez", async () => {
    let consultas = 0;
    alConsultar = (consulta) => {
      if (consulta === "login") return ingresoBueno();
      consultas += 1;
      return consultas === 1 ? { cuerpo: { error_id: 401, error_name: "Token Vencido" } } : { cuerpo: [articulo("1")] };
    };
    await expect(pedirAAir("syp_list", ["1"])).resolves.toEqual([articulo("1")]);
    expect(ingresos).toBe(2);
    expect(pedidos.at(-1)?.autorizacion).toBe("Bearer token-2");
  });

  it("un error de ingreso nunca muestra la contraseña ni la dirección del ingreso", async () => {
    const casos: Array<() => { status?: number; cuerpo: unknown } | Promise<never>> = [
      () => ({ cuerpo: { error_id: 403, error_name: "Usuario o password incorrectos", error_detail: "pass=clave-secreta-123" } }),
      () => ({ cuerpo: { error_id: 404, error_name: "Su cuenta está inactiva" } }),
      () => ({ cuerpo: { error_id: 401, error_name: "Acceso denegado" } }),
      () => ({ status: 500, cuerpo: "Error interno en /v2/?q=login&user=usuario-de-prueba&pass=clave-secreta-123" }),
      () => ({ cuerpo: { nombre: "sin token" } }),
      () => Promise.reject(new TypeError("fetch failed: https://api.air-intra.com/v2/?q=login&user=usuario-de-prueba&pass=clave-secreta-123")),
    ];
    const motivos: string[] = [];
    for (const caso of casos) {
      olvidarSesionDeAir();
      alConsultar = caso;
      const error = await pedirAAir("syp_list", ["1"]).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ErrorDeAir);
      const texto = (error as ErrorDeAir).message;
      motivos.push((error as ErrorDeAir).motivo);
      expect(texto).not.toContain("clave-secreta-123");
      expect(texto).not.toContain("usuario-de-prueba");
      expect(texto).not.toContain("q=login");
    }
    expect(motivos).toEqual(["credenciales", "cuenta", "credenciales", "respuesta", "respuesta", "red"]);
  });

  it("con un token fijo no ingresa, y si AIR lo rechaza pide cargar usuario y contraseña", async () => {
    vi.stubEnv("AIR_API_USER", "");
    vi.stubEnv("AIR_API_PASS", "");
    vi.stubEnv("AIR_API_TOKEN", "token-fijo");
    alConsultar = () => ({ cuerpo: [articulo("1")] });
    await pedirAAir("syp_list", ["1"]);
    expect(ingresos).toBe(0);
    expect(pedidos[0].autorizacion).toBe("Bearer token-fijo");

    alConsultar = () => ({ cuerpo: { error_id: 401, error_name: "Token Vencido" } });
    await expect(pedirAAir("syp_list", ["1"])).rejects.toMatchObject({ motivo: "credenciales" });
  });

  it("sin credenciales avisa cuáles faltan", async () => {
    vi.stubEnv("AIR_API_USER", "");
    vi.stubEnv("AIR_API_PASS", "");
    await expect(pedirAAir("syp_list", ["1"])).rejects.toMatchObject({ motivo: "credenciales", message: "Faltan AIR_API_USER y AIR_API_PASS en Vercel." });
    expect(pedidos).toHaveLength(0);
  });
});

describe("AIR: stock y precio por lista", () => {
  const codigos = (cuantos: number) => Array.from({ length: cuantos }, (_, i) => String(1000 + i));
  const lejos = () => Date.now() + 60_000;
  const consultas = () => pedidos.filter((p) => p.metodo === "POST").map((p) => p.cuerpo as string[]);
  /** AIR conoce estos códigos y devuelve, de lo pedido, hasta `tope` artículos. */
  const airCon = (conocidos: Set<string>, tope = Number.POSITIVE_INFINITY) => (consulta: string, pedido: Pedido) =>
    consulta === "login"
      ? ingresoBueno()
      : { cuerpo: (pedido.cuerpo as string[]).filter((codigo) => conocidos.has(codigo)).slice(0, tope).map((codigo) => articulo(`00${codigo}`)) };

  it("consulta de a tandas y devuelve los artículos por código, aunque AIR los mande con ceros adelante", async () => {
    const lista = codigos(CODIGOS_POR_CONSULTA + 20);
    alConsultar = airCon(new Set(lista));
    const lectura = await stockYPrecioDeAir(lista, lejos());

    expect(consultas().map((c) => c.length)).toEqual([CODIGOS_POR_CONSULTA, 20]);
    expect(lectura).toMatchObject({ completo: true, corte: null, cotizacion: 1480 });
    expect(lectura.consultados.size).toBe(lista.length);
    expect(lectura.preguntados.size).toBe(lista.length);
    expect(lectura.articulos.size).toBe(lista.length);
    expect(lectura.articulos.has("1000")).toBe(true);
  });

  it("vuelve a preguntar por los que faltan antes de darlos por perdidos", async () => {
    const lista = codigos(10);
    alConsultar = airCon(new Set(lista.slice(0, 8)));
    const lectura = await stockYPrecioDeAir(lista, lejos());

    // Una consulta por los diez y otra solo por los dos que no vinieron.
    expect(consultas()).toEqual([lista, ["1008", "1009"]]);
    expect(lectura.completo).toBe(true);
    expect(lectura.consultados.size).toBe(10);
    expect(lectura.articulos.has("1008")).toBe(false);
    expect(lectura.articulos.has("1009")).toBe(false);
  });

  it("si AIR recorta las listas largas, sigue preguntando y no da de baja lo que sí existe", async () => {
    const lista = codigos(10);
    alConsultar = airCon(new Set(lista.slice(0, 9)), 4);
    const lectura = await stockYPrecioDeAir(lista, lejos());

    // 4 + 4 + 1 encontrados; la última vuelta, por el único que no existe, vuelve vacía y lo confirma.
    expect(consultas().map((c) => c.length)).toEqual([10, 6, 2, 1]);
    expect(lectura.articulos.size).toBe(9);
    expect(lectura.consultados.size).toBe(10);
    expect(lectura.articulos.has("1009")).toBe(false);
    expect(lectura.completo).toBe(true);
  });

  it("si la primera consulta falla, no se sabe nada y el error sube", async () => {
    alConsultar = (consulta) => (consulta === "login" ? ingresoBueno() : { cuerpo: { error_id: 403, error_name: "Too many queries detected" } });
    await expect(stockYPrecioDeAir(codigos(10), lejos())).rejects.toMatchObject({ motivo: "espera" });
  });

  it("si falla una tanda posterior, devuelve lo leído y deja el resto para la próxima corrida", async () => {
    const lista = codigos(CODIGOS_POR_CONSULTA * 3);
    let numero = 0;
    alConsultar = (consulta, pedido) => {
      if (consulta === "login") return ingresoBueno();
      numero += 1;
      if (numero === 2) return { cuerpo: { error_id: 403, error_name: "Too many queries detected" } };
      return { cuerpo: (pedido.cuerpo as string[]).map((codigo) => articulo(codigo)) };
    };
    const lectura = await stockYPrecioDeAir(lista, lejos());
    expect(lectura).toMatchObject({ completo: false, corte: "espera" });
    expect(lectura.consultados.size).toBe(CODIGOS_POR_CONSULTA);
    expect(lectura.preguntados.size).toBe(CODIGOS_POR_CONSULTA);
    expect(consultas()).toHaveLength(2);
  });

  it("si no puede confirmar los que faltan, de esos no dice nada", async () => {
    const lista = codigos(10);
    let numero = 0;
    alConsultar = (consulta, pedido) => {
      if (consulta === "login") return ingresoBueno();
      numero += 1;
      if (numero === 2) return { cuerpo: { error_id: 403, error_name: "Too many queries detected" } };
      return { cuerpo: (pedido.cuerpo as string[]).slice(0, 7).map((codigo) => articulo(codigo)) };
    };
    const lectura = await stockYPrecioDeAir(lista, lejos());
    expect(lectura).toMatchObject({ completo: false, corte: "espera" });
    expect([...lectura.consultados].sort()).toEqual(lista.slice(0, 7));
    expect(lectura.preguntados.size).toBe(10);
  });

  it("una lista vacía, o con otros códigos, para toda una tanda no dice nada de esos productos", async () => {
    const lista = codigos(CODIGOS_POR_CONSULTA + 5);
    let numero = 0;
    alConsultar = (consulta, pedido) => {
      if (consulta === "login") return ingresoBueno();
      numero += 1;
      if (numero === 1) return { cuerpo: [articulo("999999")] };
      return { cuerpo: (pedido.cuerpo as string[]).map((codigo) => articulo(codigo)) };
    };
    const lectura = await stockYPrecioDeAir(lista, lejos());
    expect(lectura.consultados.size).toBe(5);
    expect(lectura.preguntados.size).toBe(lista.length);
    expect(lectura.completo).toBe(true);
    expect(consultas()).toHaveLength(2);

    pedidos.length = 0;
    alConsultar = (consulta) => (consulta === "login" ? ingresoBueno() : { cuerpo: [] });
    const vacia = await stockYPrecioDeAir(codigos(3), lejos());
    expect(vacia.consultados.size).toBe(0);
    expect(vacia.preguntados.size).toBe(3);
    // Sin ninguna coincidencia no hay a quién volver a preguntarle.
    expect(consultas()).toHaveLength(1);
  });

  it("corta cuando se acaba el tiempo, sin consultar de más", async () => {
    alConsultar = airCon(new Set(codigos(10)));
    const lectura = await stockYPrecioDeAir(codigos(10), Date.now() + 1_000);
    expect(lectura.completo).toBe(false);
    expect(lectura.consultados.size).toBe(0);
    expect(lectura.preguntados.size).toBe(0);
    expect(pedidos).toHaveLength(0);
  });

  it("acepta la lista envuelta en un objeto", async () => {
    alConsultar = (consulta) => (consulta === "login" ? ingresoBueno() : { cuerpo: { data: [articulo("1000"), "ruido", null] } });
    const lectura = await stockYPrecioDeAir(["1000"], lejos());
    expect(lectura.articulos.size).toBe(1);
    expect(lectura.consultados.has("1000")).toBe(true);
  });
});

describe("AIR: cotización y metadatos", () => {
  it("usa la cotización del ingreso sin volver a preguntar", async () => {
    alConsultar = (consulta) => (consulta === "login" ? ingresoBueno() : { cuerpo: [articulo("1")] });
    await pedirAAir("syp_list", ["1"]);
    await expect(cotizacionDeAir()).resolves.toBe(1480);
    expect(pedidos.filter((p) => p.url.includes("check_token"))).toHaveLength(0);
  });

  it("con un token fijo le pregunta la cotización a AIR, y si no puede devuelve nulo", async () => {
    vi.stubEnv("AIR_API_USER", "");
    vi.stubEnv("AIR_API_PASS", "");
    vi.stubEnv("AIR_API_TOKEN", "token-fijo");
    alConsultar = (consulta) => (consulta === "check_token" ? { cuerpo: { cotiza: "1.500,25" } } : { cuerpo: [] });
    await expect(cotizacionDeAir()).resolves.toBe(1500.25);

    olvidarSesionDeAir();
    alConsultar = () => ({ cuerpo: { error_id: 500, error_name: "Caído" } });
    await expect(cotizacionDeAir()).resolves.toBeNull();
  });

  it("pide los metadatos de un código, con el código codificado", async () => {
    alConsultar = (consulta) => (consulta === "login" ? ingresoBueno() : { cuerpo: { imagenes: [] } });
    await expect(metadatosDeAir("CX 5600/A")).resolves.toEqual({ imagenes: [] });
    const pedido = pedidos.at(-1)!;
    expect(pedido.metodo).toBe("POST");
    expect(pedido.url).toBe("https://api.air-intra.com/v2/?q=get_meta&codiart=CX%205600%2FA");
  });

  it("una respuesta que no es JSON es un error de respuesta, no un dato", async () => {
    alConsultar = (consulta) => (consulta === "login" ? ingresoBueno() : { cuerpo: "<html>Mantenimiento</html>" });
    await expect(metadatosDeAir("214402")).rejects.toMatchObject({ motivo: "respuesta" });
  });

  it("no le pide a AIR la misma ficha dos veces en 5 minutos", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-22T15:00:00Z"));
      let fichasPedidas = 0;
      alConsultar = (consulta) => {
        if (consulta === "login") return ingresoBueno();
        fichasPedidas += 1;
        return { cuerpo: { pictures: [{ source: `https://www.air-intra.com/fotos/${fichasPedidas}.jpg` }] } };
      };
      const primera = await metadatosDeAir("38283");
      // La prueba de metadatos y el paso de las fotos pueden pedir la misma ficha en una corrida: va una sola consulta.
      await expect(metadatosDeAir(" 38283 ")).resolves.toBe(primera);
      expect(fichasPedidas).toBe(1);
      // Otro código es otra consulta.
      await metadatosDeAir("35865");
      expect(fichasPedidas).toBe(2);
      // Pasados los 5 minutos se vuelve a preguntar.
      vi.setSystemTime(new Date("2026-12-22T15:05:01Z"));
      await expect(metadatosDeAir("38283")).resolves.toEqual({ pictures: [{ source: "https://www.air-intra.com/fotos/3.jpg" }] });
      expect(fichasPedidas).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("una ficha que falló no queda guardada: la próxima vez se vuelve a pedir", async () => {
    let intentos = 0;
    alConsultar = (consulta) => {
      if (consulta === "login") return ingresoBueno();
      intentos += 1;
      return intentos === 1 ? { cuerpo: { error_id: 403, error_name: "Too many queries detected" } } : { cuerpo: { pictures: [] } };
    };
    await expect(metadatosDeAir("38283")).rejects.toMatchObject({ motivo: "espera" });
    await expect(metadatosDeAir("38283")).resolves.toEqual({ pictures: [] });
    expect(intentos).toBe(2);
  });
});
