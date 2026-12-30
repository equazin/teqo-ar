import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cifrar, claveDeCifrado, descifrar } from "../../api/_shared/cifrado";
import type { FilaDeCuenta } from "../../api/_shared/mercadolibreReglas";

// ── La base de mentira: la fila de la cuenta y las funciones de la migración 183 ──
const base = {
  cuenta: null as FilaDeCuenta | null,
  rpc: [] as Array<{ nombre: string; args: Record<string, unknown> }>,
  /** Se corre justo antes de guardar: sirve para que otro le saque el turno. */
  antesDeGuardar: null as (() => void) | null,
  fallaAlGuardar: 0,
  turnos: 0,
};

const funciones: Record<string, (a: Record<string, string>) => unknown> = {
  mercadolibre_tomar_turno: () => {
    const c = base.cuenta;
    if (!c || c.estado === "caida" || (c.renovando_hasta && new Date(c.renovando_hasta).getTime() > Date.now())) return [];
    base.turnos += 1;
    c.renovando_hasta = new Date(Date.now() + 30_000).toISOString();
    c.turno_de_renovacion = `turno-${base.turnos}`;
    return [{ turno: c.turno_de_renovacion, acceso_cifrado: c.acceso_cifrado, renovacion_cifrada: c.renovacion_cifrada, acceso_vence_en: c.acceso_vence_en, estado: c.estado }];
  },
  mercadolibre_guardar_tokens: (a) => {
    base.antesDeGuardar?.();
    const c = base.cuenta;
    if (!c || c.turno_de_renovacion !== a.p_turno) return false;
    Object.assign(c, { acceso_cifrado: a.p_acceso_cifrado, renovacion_cifrada: a.p_renovacion_cifrada, acceso_vence_en: a.p_acceso_vence_en, estado: "vinculada", estado_motivo: null, renovando_hasta: null, turno_de_renovacion: null });
    return true;
  },
  mercadolibre_soltar_turno: (a) => {
    const c = base.cuenta;
    if (!c || c.turno_de_renovacion !== a.p_turno) return false;
    Object.assign(c, { renovando_hasta: null, turno_de_renovacion: null });
    return true;
  },
  mercadolibre_marcar_caida: (a) => {
    const c = base.cuenta;
    if (!c || c.turno_de_renovacion !== a.p_turno || c.renovacion_cifrada !== a.p_renovacion_cifrada) return false;
    Object.assign(c, { estado: a.p_estado, estado_motivo: a.p_motivo, renovando_hasta: null, turno_de_renovacion: null });
    return true;
  },
};

vi.mock("../../api/_shared/supabaseServer.js", () => ({
  getSupabaseAdmin: () => ({
    from: (tabla: string) => {
      expect(tabla).toBe("mercadolibre_cuenta");
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: base.cuenta && { ...base.cuenta }, error: null }) }) }) };
    },
    rpc: async (nombre: string, args: Record<string, string> = {}) => {
      base.rpc.push({ nombre, args });
      if (nombre === "mercadolibre_guardar_tokens" && base.fallaAlGuardar > 0) {
        base.fallaAlGuardar -= 1;
        return { data: null, error: { message: "se cortó la conexión con la base" } };
      }
      return { data: funciones[nombre](args), error: null };
    },
  }),
}));

const { canjearCodigo, cotizarAUnPrecio, crearCliente, leerModalidadDeEnvio, sugerirCategorias, variablesQueFaltan, ErrorDeMercadoLibre } = await import("../../api/_shared/mercadolibreServidor");

// ── Mercado Libre de mentira ──
interface Llamada {
  metodo: string;
  url: URL;
  autorizacion: string | null;
  cuerpo: URLSearchParams;
}
const SECRETO = "secreto-de-la-aplicacion";
const ACCESO = "APP_USR-1234567890-acceso-viejo";
const RENOVACION = "TG-renovacion-vieja-123";
const ACCESO_NUEVO = "APP_USR-1234567890-acceso-nuevo";
const RENOVACION_NUEVA = "TG-renovacion-nueva-456";
const TOKENS = { access_token: ACCESO_NUEVO, refresh_token: RENOVACION_NUEVA, expires_in: 21_600, user_id: 555, scope: "offline_access read" };

const llamadas: Llamada[] = [];
let responder: (l: Llamada) => Response | Promise<Response>;
const json = (cuerpo: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(cuerpo), { status, headers });
const deRuta = (ruta: string) => llamadas.filter((l) => l.url.pathname === ruta);
const renovaciones = () => deRuta("/oauth/token");
const nombresDeRpc = () => base.rpc.map((r) => r.nombre);

const enMinutos = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
function vincular(cambios: Partial<FilaDeCuenta> = {}) {
  base.cuenta = {
    id: 1,
    vendedor_id: "555",
    apodo: "TIENDA",
    sitio: "MLA",
    acceso_cifrado: cifrar(ACCESO, claveDeCifrado()),
    renovacion_cifrada: cifrar(RENOVACION, claveDeCifrado()),
    acceso_vence_en: enMinutos(120),
    renovada_en: null,
    permisos: null,
    vinculada_por: null,
    vinculada_en: enMinutos(-60),
    estado: "vinculada",
    estado_motivo: null,
    estado_en: enMinutos(-60),
    reputacion: null,
    reputacion_leida_en: null,
    modalidad_de_envio: "drop_off",
    modalidad_leida_en: null,
    renovando_hasta: null,
    turno_de_renovacion: null,
    actualizado_en: enMinutos(-60),
    ...cambios,
  };
}

const cliente = (segundos = 55) => crearCliente({ hasta: Date.now() + segundos * 1000 });

/** Deja pasar las esperas sin esperar de verdad. */
async function terminar<T>(promesa: Promise<T>): Promise<T> {
  const asentada = promesa.then(
    (valor) => ({ valor }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  const r = await asentada;
  if ("error" in r) throw r.error;
  return r.valor;
}
async function fallo(promesa: Promise<unknown>): Promise<InstanceType<typeof ErrorDeMercadoLibre>> {
  try {
    await terminar(promesa);
  } catch (e) {
    return e as InstanceType<typeof ErrorDeMercadoLibre>;
  }
  throw new Error("tenía que fallar");
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date("2026-12-30T15:00:00Z") });
  vi.stubEnv("MERCADOLIBRE_APP_ID", "1234567890");
  vi.stubEnv("MERCADOLIBRE_CLIENT_SECRET", SECRETO);
  vi.stubEnv("MERCADOLIBRE_CLAVE_DE_CIFRADO", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("MERCADOLIBRE_API_URL", "");
  vi.stubEnv("MERCADOLIBRE_AUTH_URL", "");
  llamadas.length = 0;
  Object.assign(base, { rpc: [], antesDeGuardar: null, fallaAlGuardar: 0, turnos: 0 });
  vincular();
  responder = (l) => (l.url.pathname === "/oauth/token" ? json(TOKENS) : json({ bien: true }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (direccion: string, o: RequestInit) => {
      const l: Llamada = { metodo: o.method ?? "GET", url: new URL(direccion), autorizacion: new Headers(o.headers).get("authorization"), cuerpo: new URLSearchParams((o.body as string | undefined) ?? "") };
      llamadas.push(l);
      return responder(l);
    }),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("los tokens", () => {
  it("con más de diez minutos por delante usa el guardado, sin pedir turno", async () => {
    await terminar(cliente().leer("/users/me"));
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0].autorizacion).toBe(`Bearer ${ACCESO}`);
    expect(base.rpc).toHaveLength(0);
  });

  it("con menos de diez minutos renueva antes de llamar y guarda los dos tokens cifrados", async () => {
    vincular({ acceso_vence_en: enMinutos(9) });
    await terminar(cliente().leer("/users/me"));

    expect(llamadas.map((l) => l.url.pathname)).toEqual(["/oauth/token", "/users/me"]);
    const [pedido] = renovaciones();
    expect(pedido.metodo).toBe("POST");
    expect(pedido.url.search).toBe("");
    expect(Object.fromEntries(pedido.cuerpo)).toEqual({ grant_type: "refresh_token", client_id: "1234567890", client_secret: SECRETO, refresh_token: RENOVACION });
    expect(llamadas[1].autorizacion).toBe(`Bearer ${ACCESO_NUEVO}`);

    expect(nombresDeRpc()).toEqual(["mercadolibre_tomar_turno", "mercadolibre_guardar_tokens"]);
    expect(JSON.stringify(base.rpc)).not.toContain(ACCESO_NUEVO);
    expect(JSON.stringify(base.rpc)).not.toContain(RENOVACION_NUEVA);
    expect(descifrar(base.cuenta!.acceso_cifrado, claveDeCifrado())).toBe(ACCESO_NUEVO);
    expect(descifrar(base.cuenta!.renovacion_cifrada, claveDeCifrado())).toBe(RENOVACION_NUEVA);
    expect(base.cuenta!.acceso_vence_en).toBe(enMinutos(360));
    expect(base.cuenta!.turno_de_renovacion).toBeNull();
  });

  it("un 401 renueva una sola vez y repite la llamada una sola vez", async () => {
    responder = (l) => (l.url.pathname === "/oauth/token" ? json(TOKENS) : l.autorizacion === `Bearer ${ACCESO}` ? json({ message: "invalid_token" }, 401) : json({ bien: true }));
    await expect(terminar(cliente().leer("/users/me"))).resolves.toEqual({ bien: true });
    expect(llamadas.map((l) => l.url.pathname)).toEqual(["/users/me", "/oauth/token", "/users/me"]);
  });

  it("con dos llamadas a la vez que dan 401 también renueva una sola vez", async () => {
    responder = (l) => (l.url.pathname === "/oauth/token" ? json(TOKENS) : l.autorizacion === `Bearer ${ACCESO}` ? json({}, 401) : json({ bien: true }));
    const c = cliente();
    await terminar(Promise.all([c.leer("/uno"), c.leer("/dos")]));
    expect(renovaciones()).toHaveLength(1);
    expect(deRuta("/uno")).toHaveLength(2);
    expect(deRuta("/dos")).toHaveLength(2);
  });

  it("un segundo 401 no insiste", async () => {
    responder = (l) => (l.url.pathname === "/oauth/token" ? json(TOKENS) : json({ message: "invalid_token" }, 401));
    const c = cliente();
    const e = await fallo(c.leer("/users/me"));
    expect(e).toMatchObject({ codigo: "mercadolibre_rechazo", estado: 401 });
    expect(deRuta("/users/me")).toHaveLength(2);
    // Otra llamada del mismo pedido tampoco vuelve a renovar.
    await fallo(c.leer("/otra"));
    expect(renovaciones()).toHaveLength(1);
    expect(deRuta("/otra")).toHaveLength(1);
  });

  it("un 403 no renueva ni repite", async () => {
    responder = () => json({ code: "PA_UNAUTHORIZED_RESULT_FROM_POLICIES" }, 403);
    expect(await fallo(cliente().leer("/users/me"))).toMatchObject({ codigo: "mercadolibre_rechazo", estado: 403 });
    expect(llamadas).toHaveLength(1);
  });

  it("dos pedidos a la vez renuevan una sola vez: el otro espera y usa el token nuevo", async () => {
    vincular({ acceso_vence_en: enMinutos(-5) });
    await terminar(Promise.all([cliente().leer("/uno"), cliente().leer("/dos")]));
    expect(renovaciones()).toHaveLength(1);
    expect(deRuta("/uno")[0].autorizacion).toBe(`Bearer ${ACCESO_NUEVO}`);
    expect(deRuta("/dos")[0].autorizacion).toBe(`Bearer ${ACCESO_NUEVO}`);
  });

  it("si al tomar el turno otro ya había renovado, lo suelta y usa ese token", async () => {
    vincular({ acceso_vence_en: enMinutos(1) });
    const tomar = funciones.mercadolibre_tomar_turno;
    funciones.mercadolibre_tomar_turno = (a) => {
      Object.assign(base.cuenta!, { acceso_cifrado: cifrar("APP_USR-de-otro-pedido", claveDeCifrado()), acceso_vence_en: enMinutos(300) });
      return tomar(a);
    };
    try {
      await terminar(cliente().leer("/users/me"));
    } finally {
      funciones.mercadolibre_tomar_turno = tomar;
    }
    expect(renovaciones()).toHaveLength(0);
    expect(nombresDeRpc()).toEqual(["mercadolibre_tomar_turno", "mercadolibre_soltar_turno"]);
    expect(llamadas[0].autorizacion).toBe("Bearer APP_USR-de-otro-pedido");
  });

  it("quien perdió el turno no guarda: vale lo que dejó el otro", async () => {
    vincular({ acceso_vence_en: enMinutos(1) });
    base.antesDeGuardar = () => Object.assign(base.cuenta!, { turno_de_renovacion: "de-otro", acceso_cifrado: cifrar("APP_USR-del-otro", claveDeCifrado()), acceso_vence_en: enMinutos(300) });
    await terminar(cliente().leer("/users/me"));
    expect(descifrar(base.cuenta!.acceso_cifrado, claveDeCifrado())).toBe("APP_USR-del-otro");
    expect(deRuta("/users/me")[0].autorizacion).toBe("Bearer APP_USR-del-otro");
  });

  it("si la base falla al guardar el par nuevo, insiste: el token anterior ya no sirve", async () => {
    vincular({ acceso_vence_en: enMinutos(1) });
    base.fallaAlGuardar = 2;
    await terminar(cliente().leer("/users/me"));
    expect(renovaciones()).toHaveLength(1);
    expect(descifrar(base.cuenta!.renovacion_cifrada, claveDeCifrado())).toBe(RENOVACION_NUEVA);
  });

  it("si nadie suelta el turno, espera un rato y se rinde sin renovar", async () => {
    vincular({ acceso_vence_en: enMinutos(1), renovando_hasta: enMinutos(10), turno_de_renovacion: "de-otro" });
    const antes = Date.now();
    expect(await fallo(cliente().leer("/users/me"))).toMatchObject({ codigo: "mercadolibre_no_responde", sinTiempo: true });
    expect(Date.now() - antes).toBeLessThanOrEqual(14_000);
    expect(llamadas).toHaveLength(0);
  });

  it("no empieza una renovación que puede no terminar antes del corte: el par nuevo se perdería", async () => {
    // Lo peor que puede tardar: los 10 segundos que se espera a Mercado Libre y los tres intentos de guardar.
    responder = async () => {
      await new Promise((seguir) => setTimeout(seguir, 9_900));
      return json(TOKENS);
    };
    for (const quedan of [6, 8, 10, 11, 12, 13, 14]) {
      vincular({ acceso_vence_en: enMinutos(1) });
      llamadas.length = 0;
      base.fallaAlGuardar = 2;
      const corte = Date.now() + quedan * 1000;
      let guardadoEn: number | null = null;
      base.antesDeGuardar = () => (guardadoEn = Date.now());
      await terminar(cliente(quedan).vendedorId()).catch(() => null);
      if (renovaciones().length > 0) expect([quedan, guardadoEn !== null && (guardadoEn as number) <= corte]).toEqual([quedan, true]);
    }
    expect(renovaciones()).toHaveLength(1);
  });

  it("invalid_grant con el mismo token guardado deja la cuenta caída", async () => {
    vincular({ acceso_vence_en: enMinutos(1) });
    responder = () => json({ error: "invalid_grant", error_description: "token expirado" }, 400);
    expect(await fallo(cliente().leer("/users/me"))).toMatchObject({ codigo: "cuenta_caida" });
    expect(base.cuenta).toMatchObject({ estado: "caida", estado_motivo: "invalid_grant", turno_de_renovacion: null });
    expect(renovaciones()).toHaveLength(1);

    // Ya caída, ni siquiera se intenta.
    llamadas.length = 0;
    expect(await fallo(cliente().leer("/users/me"))).toMatchObject({ codigo: "cuenta_caida" });
    expect(llamadas).toHaveLength(0);
  });

  it("invalid_grant con el token ya cambiado por otro no marca nada", async () => {
    vincular({ acceso_vence_en: enMinutos(1) });
    responder = (l) => {
      if (l.url.pathname !== "/oauth/token") return json({ bien: true });
      Object.assign(base.cuenta!, { acceso_cifrado: cifrar("APP_USR-del-otro", claveDeCifrado()), renovacion_cifrada: cifrar("TG-del-otro-pedido", claveDeCifrado()), acceso_vence_en: enMinutos(300) });
      return json({ error: "invalid_grant" }, 400);
    };
    await expect(terminar(cliente().leer("/users/me"))).resolves.toEqual({ bien: true });
    expect(base.cuenta!.estado).toBe("vinculada");
    expect(base.cuenta!.turno_de_renovacion).toBeNull();
    expect(deRuta("/users/me")[0].autorizacion).toBe("Bearer APP_USR-del-otro");
  });

  it("invalid_client es un problema de la aplicación, y se arregla solo cuando Mercado Libre la acepta", async () => {
    vincular({ acceso_vence_en: enMinutos(1) });
    responder = () => json({ error: "invalid_client" }, 400);
    expect(await fallo(cliente().leer("/users/me"))).toMatchObject({ codigo: "aplicacion_bloqueada" });
    expect(base.cuenta).toMatchObject({ estado: "aplicacion_bloqueada", estado_motivo: "invalid_client" });

    responder = (l) => (l.url.pathname === "/oauth/token" ? json(TOKENS) : json({ bien: true }));
    await terminar(cliente().leer("/users/me"));
    expect(base.cuenta).toMatchObject({ estado: "vinculada", estado_motivo: null });
  });

  it.each([
    ["500", () => json({}, 500)],
    ["429", () => json({ error: "local_rate_limited" }, 429)],
    ["corte de red", () => Promise.reject(new TypeError("fetch failed"))],
  ])("si la renovación da %s no cambia nada, suelta el turno y no la reintenta", async (_que, respuesta) => {
    vincular({ acceso_vence_en: enMinutos(1) });
    const antes = { ...base.cuenta! };
    responder = respuesta;
    expect(await fallo(cliente().leer("/users/me"))).toMatchObject({ codigo: "mercadolibre_no_responde" });
    expect(renovaciones()).toHaveLength(1);
    expect(base.cuenta).toEqual(antes);
    expect(nombresDeRpc()).toEqual(["mercadolibre_tomar_turno", "mercadolibre_soltar_turno"]);
  });

  it("si la renovación no trae un token de renovación nuevo, no guarda nada", async () => {
    vincular({ acceso_vence_en: enMinutos(1) });
    responder = () => json({ ...TOKENS, refresh_token: undefined });
    expect((await fallo(cliente().leer("/users/me"))).message).toMatch(/falta el token de renovación/);
    expect(nombresDeRpc()).toEqual(["mercadolibre_tomar_turno", "mercadolibre_soltar_turno"]);
  });

  it("si cambió la clave de cifrado pide vincular de nuevo, sin marcar nada en la base", async () => {
    vi.stubEnv("MERCADOLIBRE_CLAVE_DE_CIFRADO", Buffer.alloc(32, 9).toString("base64"));
    expect(await fallo(cliente().leer("/users/me"))).toMatchObject({ codigo: "cuenta_caida" });
    base.cuenta!.acceso_vence_en = enMinutos(1);
    expect(await fallo(cliente().leer("/users/me"))).toMatchObject({ codigo: "cuenta_caida" });
    expect(base.cuenta).toMatchObject({ estado: "vinculada", turno_de_renovacion: null });
    expect(llamadas).toHaveLength(0);
  });

  it("sin cuenta o sin variables no llama a nada", async () => {
    base.cuenta = null;
    expect(await fallo(cliente().leer("/users/me"))).toMatchObject({ codigo: "sin_cuenta" });
    vi.stubEnv("MERCADOLIBRE_CLIENT_SECRET", " ");
    vi.stubEnv("MERCADOLIBRE_CLAVE_DE_CIFRADO", "corta");
    expect(variablesQueFaltan()).toEqual(["MERCADOLIBRE_CLIENT_SECRET", "MERCADOLIBRE_CLAVE_DE_CIFRADO"]);
    expect(() => cliente()).toThrow(expect.objectContaining({ codigo: "falta_configurar" }));
    expect(llamadas).toHaveLength(0);
  });

  it("el canje va una sola vez, en el cuerpo, con la dirección de retorno exacta", async () => {
    const retorno = "https://tienda.example/api/mercadolibre/retorno";
    await expect(terminar(canjearCodigo("TG-codigo-de-un-uso", retorno))).resolves.toMatchObject({ acceso: ACCESO_NUEVO, renovacion: RENOVACION_NUEVA, vendedorId: "555" });
    expect(Object.fromEntries(renovaciones()[0].cuerpo)).toEqual({ grant_type: "authorization_code", client_id: "1234567890", client_secret: SECRETO, code: "TG-codigo-de-un-uso", redirect_uri: retorno });
    expect(renovaciones()[0].url.search).toBe("");

    llamadas.length = 0;
    responder = () => json({}, 503);
    expect(await fallo(canjearCodigo("TG-codigo-de-un-uso", retorno))).toMatchObject({ codigo: "mercadolibre_no_responde" });
    expect(llamadas).toHaveLength(1);
  });
});

describe("el cliente", () => {
  it.each([
    ["429", () => json({}, 429)],
    ["503", () => json({}, 503)],
    ["corte de red", () => Promise.reject(new TypeError("fetch failed"))],
    ["tiempo agotado", () => Promise.reject(new DOMException("tardó", "TimeoutError"))],
  ])("reintenta ante %s y sigue si después anda", async (_que, falla) => {
    responder = () => (llamadas.length < 3 ? falla() : json({ bien: true }));
    await expect(terminar(cliente().leer("/users/me"))).resolves.toEqual({ bien: true });
    expect(llamadas).toHaveLength(3);
  });

  it("después de tres intentos informa el último estado", async () => {
    responder = () => json({ message: "too many requests" }, 429);
    expect(await fallo(cliente().leer("/users/me"))).toMatchObject({ codigo: "mercadolibre_no_responde", estado: 429, sinTiempo: false });
    expect(llamadas).toHaveLength(3);
  });

  it("respeta la espera que pide un 429 y, si pide demasiado, no insiste", async () => {
    responder = () => (llamadas.length < 2 ? json({}, 429, { "Retry-After": "7" }) : json({ bien: true }));
    const antes = Date.now();
    await terminar(cliente().leer("/users/me"));
    expect(Date.now() - antes).toBe(7_000);

    llamadas.length = 0;
    responder = () => json({}, 429, { "Retry-After": "120" });
    await fallo(cliente().leer("/users/me"));
    expect(llamadas).toHaveLength(1);
  });

  it.each([400, 404, 409, 422])("no reintenta un %i", async (estado) => {
    responder = () => json({ message: "mal pedido", error: "bad_request" }, estado);
    expect(await fallo(cliente().leer("/users/me"))).toMatchObject({ codigo: "mercadolibre_rechazo", estado, codigoDeMercadoLibre: "bad_request" });
    expect(llamadas).toHaveLength(1);
  });

  it("no empieza otro intento si no le queda tiempo", async () => {
    responder = () => json({}, 500);
    expect(await fallo(cliente(1.5).leer("/users/me"))).toMatchObject({ codigo: "mercadolibre_no_responde", estado: 500 });
    expect(llamadas).toHaveLength(1);
    expect(await fallo(cliente(0.5).leer("/users/me"))).toMatchObject({ sinTiempo: true });
    expect(llamadas).toHaveLength(1);
  });

  it("nunca salen más de dos pedidos a la vez, ni siquiera desde clientes distintos", async () => {
    let enCurso = 0;
    let maximo = 0;
    responder = async () => {
      enCurso += 1;
      maximo = Math.max(maximo, enCurso);
      await new Promise((seguir) => setTimeout(seguir, 50));
      enCurso -= 1;
      return json({});
    };
    const [uno, otro] = [cliente(), cliente()];
    await terminar(Promise.all(Array.from({ length: 9 }, (_, i) => (i % 2 ? uno : otro).leer(`/pedido/${i}`))));
    expect(llamadas).toHaveLength(9);
    expect(maximo).toBe(2);
  });

  it("un pedido que falla deja libre su lugar", async () => {
    responder = (l) => (l.url.pathname.startsWith("/mal") ? json({}, 400) : json({}));
    const c = cliente();
    await terminar(Promise.allSettled([1, 2, 3, 4].map((i) => c.leer(`/mal/${i}`))));
    await expect(terminar(c.leer("/bien"))).resolves.toEqual({});
  });

  it("una respuesta que no es JSON es inesperada y no se cita", async () => {
    responder = () => new Response("<html>mantenimiento</html>", { status: 200 });
    const e = await fallo(cliente().leer("/users/me"));
    expect(e.codigo).toBe("respuesta_inesperada");
    expect(e.message).not.toContain("html");
  });

  it("acepta una respuesta incompleta (206)", async () => {
    responder = () => json({ id: 555 }, 206);
    await expect(terminar(cliente().leer("/users/me"))).resolves.toEqual({ id: 555 });
  });

  it("los tokens y las claves no aparecen en la dirección ni en los errores", async () => {
    vincular({ acceso_vence_en: enMinutos(1) });
    responder = (l) => (l.url.pathname === "/oauth/token" ? json(TOKENS) : json({ message: `token ${ACCESO_NUEVO} con ${SECRETO} y ${RENOVACION_NUEVA}`, error: "bad_request" }, 400));
    const errores = [await fallo(cliente().leer("/users/me", { q: "algo" }))];
    vincular({ acceso_vence_en: enMinutos(1) });
    responder = () => json({ error: "invalid_grant", error_description: `${RENOVACION} de ${SECRETO}` }, 400);
    errores.push(await fallo(cliente().leer("/users/me")));

    const visible = [...llamadas.map((l) => l.url.href), ...errores.flatMap((e) => [e.message, JSON.stringify(e)])].join("\n");
    for (const secreto of [ACCESO, ACCESO_NUEVO, RENOVACION, RENOVACION_NUEVA, SECRETO]) expect(visible).not.toContain(secreto);
    expect(vi.mocked(console.error)).not.toHaveBeenCalled();
  });
});

describe("los pedidos a Mercado Libre", () => {
  const pedido = {
    vendedorId: "555",
    precio: 123_456_00,
    categoriaId: "MLA1652",
    opcion: "cuotas_6" as const,
    modalidad: "xd_drop_off",
    paquete: { altoCm: 10, anchoCm: 30, largoCm: 40, pesoGramos: 2_000, medidasDe: "categoria" as const },
  };

  it("cotiza primero el envío y después el cargo, con el peso facturable del envío", async () => {
    responder = (l) =>
      l.url.pathname === "/users/555/shipping_options/free"
        ? json({ coverage: { all_country: { list_cost: 8_990.5, currency_id: "ARS", billable_weight: 3_100 } } })
        : json([{ listing_type_id: "gold_pro", sale_fee_amount: 33_000, sale_fee_details: { percentage_fee: 26.7, fixed_fee: 0 } }]);
    const { envio, cargo } = await terminar(cotizarAUnPrecio(cliente(), pedido));
    expect(envio).toMatchObject({ costo: 899_050, pesoFacturable: 3_100 });
    expect(cargo).toMatchObject({ cargo: 3_300_000, cargoPct: 26.7 });

    expect(llamadas.map((l) => `${l.metodo} ${l.url.origin}${l.url.pathname}`)).toEqual(["GET https://api.mercadolibre.com/users/555/shipping_options/free", "GET https://api.mercadolibre.com/sites/MLA/listing_prices"]);
    const [delEnvio, delCargo] = llamadas.map((l) => Object.fromEntries(l.url.searchParams));
    expect(delEnvio).toEqual({
      dimensions: expect.stringMatching(/^\d+x\d+x\d+,2000$/),
      item_price: "123456",
      category_id: "MLA1652",
      listing_type_id: "gold_pro",
      mode: "me2",
      logistic_type: "xd_drop_off",
      condition: "new",
      free_shipping: "True",
      verbose: "true",
    });
    expect(delCargo).toMatchObject({ price: "123456", currency_id: "ARS", category_id: "MLA1652", listing_type_id: "gold_pro", logistic_type: "xd_drop_off", shipping_mode: "me2", billable_weight: "3100" });
  });

  it("si el envío falla no pide el cargo", async () => {
    responder = () => json({ message: "invalid dimensions" }, 400);
    await fallo(cotizarAUnPrecio(cliente(), pedido));
    expect(llamadas).toHaveLength(1);
  });

  it("lee la modalidad y las categorías sugeridas de sus direcciones", async () => {
    responder = (l) =>
      l.url.pathname.endsWith("/shipping_preferences")
        ? json({ logistics: [{ mode: "me2", types: [{ type: "drop_off", default: true, status: "active" }] }] })
        : json([{ domain_id: "MLA-NOTEBOOKS", domain_name: "Notebooks", category_id: "MLA1652", category_name: "Notebooks", attributes: [] }]);
    await expect(terminar(leerModalidadDeEnvio(cliente(), "555"))).resolves.toBe("drop_off");
    expect(llamadas[0].url.pathname).toBe("/users/555/shipping_preferences");
    await expect(terminar(sugerirCategorias(cliente(), "Notebook Ñandú 15\" & más"))).resolves.toHaveLength(1);
    expect(llamadas[1].url.pathname).toBe("/sites/MLA/domain_discovery/search");
    expect(Object.fromEntries(llamadas[1].url.searchParams)).toEqual({ q: "Notebook Ñandú 15\" & más", limit: "3" });
  });

  it("revoca el permiso de la aplicación en la cuenta", async () => {
    await terminar(cliente().revocarPermiso());
    expect(`${llamadas[0].metodo} ${llamadas[0].url.pathname}`).toBe("DELETE /users/555/applications/1234567890");
  });
});
