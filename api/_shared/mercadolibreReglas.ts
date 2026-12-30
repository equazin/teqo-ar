import { z } from "zod";

/**
 * Las reglas de Mercado Libre (docs/plan-mercadolibre.md, etapa 1), sin red, sin base, sin reloj y sin variables de
 * entorno. Las usan el módulo (api/_tienda/mercadolibre.ts), el cliente de la API
 * (api/_shared/mercadolibreServidor.ts) y el panel, que toma de acá los tipos de cada respuesta.
 *
 * Este archivo no importa nada de node: el panel lo puede importar sin romper el armado del navegador. Por eso la
 * firma del state se recibe ya armada (firmaCon, en api/_shared/cifrado.ts) y el código de barras llega ya validado
 * (gtinValido, en api/_tienda/feed.ts).
 *
 * Qué trae:
 *   1. Tipos de publicación y cuotas, y cómo se llaman en Mercado Libre.
 *   2. La cuenta de ganancia y el precio sugerido.
 *   3. Qué le falta a un producto, el paquete y el stock publicable.
 *   4. El state de la autorización y los resultados de un intento de vincular.
 *   5. Las reglas de la renovación del token.
 *   6. Los lectores de las respuestas de Mercado Libre.
 *   7. Las filas de la base, lo que guarda una lectura y el producto como lo ve el panel.
 *   8. El contrato del módulo: pedido, respuesta y errores de cada recurso.
 *
 * Unidades: los pesos de la cuenta van en centavos enteros (`Centavos`); el costo de AIR entra como está en la
 * fila, en su moneda y con hasta cuatro decimales; lo que sale por el módulo va en pesos con dos decimales
 * (`*_ars`). Nada de lo que se dice acá de la API de Mercado Libre se probó con la cuenta real: sale de su
 * documentación.
 */

// ── 1. Constantes, tipos de publicación y cuotas ────────────────────────────

export const SITIO = "MLA";
export const MONEDA = "ARS";
export const API_URL_POR_DEFECTO = "https://api.mercadolibre.com";
export const AUTH_URL_POR_DEFECTO = "https://auth.mercadolibre.com.ar";

/** Sin estas tres, el módulo responde "falta configurar". */
export const VARIABLES_OBLIGATORIAS = ["MERCADOLIBRE_APP_ID", "MERCADOLIBRE_CLIENT_SECRET", "MERCADOLIBRE_CLAVE_DE_CIFRADO"] as const;
/** Opcionales, con el valor de producción por defecto: sirven para las pruebas. */
export const VARIABLES_OPCIONALES = ["MERCADOLIBRE_API_URL", "MERCADOLIBRE_AUTH_URL"] as const;

/** La ruta pública a la que vuelve Mercado Libre (rewrite de vercel.json al recurso retorno). */
export const RUTA_DE_RETORNO = "/api/mercadolibre/retorno";
/** A dónde redirige el retorno, salga bien o mal: sin el código ni ningún dato de Mercado Libre en la dirección. */
export const DESTINO_DEL_RETORNO = "/admin";
/** La cookie que ata la vuelta al navegador que pidió vincular: __Host-, HttpOnly, Secure, SameSite=Lax, Path=/. */
export const COOKIE_DEL_INTENTO = "__Host-teqo-ml-intento";
export const MINUTOS_DEL_STATE = 10;
/** Con qué texto se deriva (claveDerivada) la clave que firma el state: no es la que cifra los tokens. */
export const USO_DE_LA_CLAVE_DEL_STATE = "teqo:mercadolibre:state";

/** `tienda_llamadas.tarea` de la clave de un solo uso con que la base llama al recurso mantener. */
export const TAREA_DE_LA_BASE = "mercadolibre";
/** `tienda_tareas.clave` donde queda la última corrida de mantener. */
export const CLAVE_DE_LA_TAREA = "mercadolibre_mantener";

/** Con menos de esto por delante, el token de acceso se renueva antes de usarlo. */
export const MARGEN_DE_RENOVACION_MS = 10 * 60_000;
/** Cada llamada a Mercado Libre espera esto como mucho. La renovación tiene que terminar antes de que venza su turno (30 s). */
export const TIEMPO_DE_ESPERA_MS = 10_000;
export const PEDIDOS_A_LA_VEZ = 2;
/** Pasado este tiempo, "Leer cargos" no empieza otro producto: la función de Vercel se corta a los 60 segundos. */
export const PRESUPUESTO_DE_LECTURA_MS = 40_000;
/** Cuántos productos acepta "Leer cargos" por pedido. */
export const MAXIMO_POR_LECTURA = 20;

export const TIPOS_DE_PUBLICACION = ["clasica", "premium"] as const;
export type TipoDePublicacion = (typeof TIPOS_DE_PUBLICACION)[number];

export const OPCIONES_DE_CUOTAS = ["sin_cuotas", "interes_bajo", "cuotas_3", "cuotas_6", "cuotas_9", "cuotas_12"] as const;
export type OpcionDeCuotas = (typeof OPCIONES_DE_CUOTAS)[number];

/**
 * Cómo se pide cada opción a Mercado Libre: el tipo de publicación (`listing_type_id`) y la campaña de cuotas
 * (`tags`). Seis cuotas es lo que trae la Premium sin campaña. Cada opción tiene su costo.
 */
export const PUBLICACION_EN_MERCADOLIBRE: Record<OpcionDeCuotas, { tipo: TipoDePublicacion; listingTypeId: "gold_special" | "gold_pro"; tag: string | null }> = {
  sin_cuotas: { tipo: "clasica", listingTypeId: "gold_special", tag: null },
  interes_bajo: { tipo: "clasica", listingTypeId: "gold_special", tag: "pcj-co-funded" },
  cuotas_3: { tipo: "premium", listingTypeId: "gold_pro", tag: "3x_campaign" },
  cuotas_6: { tipo: "premium", listingTypeId: "gold_pro", tag: null },
  cuotas_9: { tipo: "premium", listingTypeId: "gold_pro", tag: "9x_campaign" },
  cuotas_12: { tipo: "premium", listingTypeId: "gold_pro", tag: "12x_campaign" },
};

/** La opción de cuotas de un tipo cuando el producto no eligió ninguna (decisión 7 del plan). */
export const OPCION_POR_DEFECTO: Record<TipoDePublicacion, OpcionDeCuotas> = { clasica: "sin_cuotas", premium: "cuotas_6" };

export const NOMBRES_DE_TIPOS: Record<TipoDePublicacion, string> = { clasica: "Clásica", premium: "Premium" };
export const NOMBRES_DE_CUOTAS: Record<OpcionDeCuotas, string> = {
  sin_cuotas: "Sin cuotas",
  interes_bajo: "3 a 12 cuotas con interés bajo",
  cuotas_3: "3 cuotas al mismo precio",
  cuotas_6: "6 cuotas al mismo precio",
  cuotas_9: "9 cuotas al mismo precio",
  cuotas_12: "12 cuotas al mismo precio",
};

export const esTipoDePublicacion = (valor: unknown): valor is TipoDePublicacion => (TIPOS_DE_PUBLICACION as readonly unknown[]).includes(valor);
export const esOpcionDeCuotas = (valor: unknown): valor is OpcionDeCuotas => (OPCIONES_DE_CUOTAS as readonly unknown[]).includes(valor);

export interface PublicacionElegida {
  tipo: TipoDePublicacion;
  opcion: OpcionDeCuotas;
  listingTypeId: "gold_special" | "gold_pro";
  tag: string | null;
  /** Verdadero si el producto no eligió nada y vale el tipo de los ajustes. */
  porDefecto: boolean;
}

/**
 * El tipo y las cuotas con que se cotiza un producto: los suyos o, si no eligió, el tipo de los ajustes con la
 * opción por defecto de ese tipo. Una opción que no es del tipo no se usa.
 */
export function publicacionElegida(
  guardado: { tipo_de_publicacion: unknown; opcion_de_cuotas: unknown } | null | undefined,
  ajustes: { tipo_de_publicacion: TipoDePublicacion },
): PublicacionElegida {
  const elegido = esTipoDePublicacion(guardado?.tipo_de_publicacion) ? guardado?.tipo_de_publicacion : null;
  const tipo = elegido ?? ajustes.tipo_de_publicacion;
  const pedida = esOpcionDeCuotas(guardado?.opcion_de_cuotas) ? guardado?.opcion_de_cuotas : null;
  const opcion = elegido && pedida && PUBLICACION_EN_MERCADOLIBRE[pedida].tipo === tipo ? pedida : OPCION_POR_DEFECTO[tipo];
  const { listingTypeId, tag } = PUBLICACION_EN_MERCADOLIBRE[opcion];
  return { tipo, opcion, listingTypeId, tag, porDefecto: elegido === null };
}

// ── 2. La cuenta de ganancia ────────────────────────────────────────────────
//
//   ganancia = ingreso − cargo por venta − envío − impuestos estimados − publicidad − costo de AIR − embalaje
//
// El porcentaje es siempre sobre el ingreso: el precio de venta, o el precio sin IVA si la cuenta se hace sin IVA.
// No es comparable con el margen de la tienda, que es recargo sobre el costo.

/** Pesos en centavos enteros. */
export type Centavos = number;

/** De pesos con decimales (como vienen de la base y de Mercado Libre) a centavos. */
export const aCentavos = (pesos: number): Centavos => Math.round(pesos * 100);
/** De centavos a pesos con dos decimales, para guardar o responder. */
export const aPesos = (centavos: Centavos): number => centavos / 100;

/** Un dato con el que no se puede hacer la cuenta, o un precio que no existe. El mensaje empieza con el campo. */
export class PrecioInvalido extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "PrecioInvalido";
  }
}

/** `con_iva`: todo en importes finales (el IVA no se recupera). `sin_iva`: el IVA es crédito fiscal y se saca. */
export const CRITERIOS_FISCALES = ["con_iva", "sin_iva"] as const;
export type CriterioFiscal = (typeof CRITERIOS_FISCALES)[number];

/**
 * [A CONFIRMAR CON EL CONTADOR] Con el criterio `sin_iva`, el cargo por venta, el envío, la publicidad y el
 * embalaje se toman con 21 % de IVA incluido: la documentación de Mercado Libre no dice si vienen con IVA. Si el
 * contador dice otra cosa, cambia solo este número.
 */
export const IVA_DE_LOS_CARGOS_PCT = 21;

/** El IVA de un producto que no lo tiene cargado (`products.iva_rate` nulo), igual que en los precios de la tienda. */
export const IVA_POR_DEFECTO_PCT = 21;

/** Cuántas veces se vuelve a cotizar, como mucho, para encontrar el precio sugerido: hasta 4 precios por producto. */
export const VUELTAS_DEL_PRECIO = 3;

/** El costo de AIR de una unidad, como sale de su fila de `product_suppliers` (ver `costoDeLaFila`). */
export interface CostoDeAir {
  /** Costo del artículo sin IVA ni impuesto interno, en `moneda`: `source_cost_price` menos `impuesto_interno`. */
  costo: number;
  /** El impuesto interno, en la misma moneda. */
  interno: number;
  /** Un costo en pesos no se pasa por el dólar. */
  moneda: "USD" | "ARS";
  /** IVA del producto: `products.iva_rate`, 21 si falta. */
  ivaPct: number;
  /** `dolar_vigente()`, en pesos por dólar. Solo hace falta si la moneda es USD. */
  dolar: number | null;
}

/** Lo que sale de `mercadolibre_ajustes` (ver `reglasDe`). */
export interface ReglasDeGanancia {
  criterio: CriterioFiscal;
  iibbPct: number;
  otrosImpuestosPct: number;
  /** Porcentaje del precio de venta que se piensa gastar en publicidad de Mercado Libre. */
  publicidadPct: number;
  /** Costo de embalaje por venta, como se paga (con IVA). */
  embalaje: Centavos;
  objetivoPct: number;
  minimaPct: number;
}

export interface DatosDeGanancia extends ReglasDeGanancia {
  /** Precio de venta en Mercado Libre: final, con IVA. */
  precio: Centavos;
  /** Cargo por venta leído de Mercado Libre, tal cual lo cobra (ya incluye el costo fijo). */
  cargo: Centavos;
  /** Envío a cargo de Teqo leído de Mercado Libre, tal cual lo cobra. */
  envio: Centavos;
  costo: CostoDeAir;
}

export const ESTADOS_DE_GANANCIA = ["cumple", "bajo_el_objetivo", "bajo_la_minima", "pierde"] as const;
export type EstadoDeGanancia = (typeof ESTADOS_DE_GANANCIA)[number];

/** El estado va siempre con su texto: nunca depende solo del color. */
export const NOMBRES_DE_ESTADOS: Record<EstadoDeGanancia, string> = {
  cumple: "Cumple el objetivo",
  bajo_el_objetivo: "Bajo el objetivo",
  bajo_la_minima: "Bajo la mínima",
  pierde: "Pierde",
};

/**
 * La cuenta, término por término y ya en el criterio fiscal elegido. Cierra exacto:
 * `ganancia === ingreso − cargo − envio − impuestos − publicidad − costo − embalaje`.
 */
export interface Ganancia {
  criterio: CriterioFiscal;
  /** Sobre qué se mide el porcentaje: el precio, o el precio sin IVA. */
  ingreso: Centavos;
  cargo: Centavos;
  envio: Centavos;
  impuestos: Centavos;
  publicidad: Centavos;
  costo: Centavos;
  embalaje: Centavos;
  ganancia: Centavos;
  /** Porcentaje sobre el ingreso con dos decimales, cortado hacia abajo: nunca muestra más de lo que queda. */
  gananciaPct: number;
  estado: EstadoDeGanancia;
}

function invalido(campo: string, motivo: string): never {
  throw new PrecioInvalido(`${campo}: ${motivo}`);
}

function monto(campo: string, valor: Centavos): Centavos {
  if (!Number.isSafeInteger(valor) || valor < 0) invalido(campo, "tiene que ser un entero en centavos, cero o más.");
  return valor;
}

function pct(campo: string, valor: number): number {
  if (typeof valor !== "number" || !Number.isFinite(valor) || valor < 0) invalido(campo, "tiene que ser un porcentaje, cero o más.");
  return valor;
}

function importe(campo: string, valor: number): number {
  if (typeof valor !== "number" || !Number.isFinite(valor) || valor < 0) invalido(campo, "tiene que ser un importe, cero o más.");
  return valor;
}

const sinIva = (conIva: Centavos, ivaPct: number): Centavos => Math.round(conIva / (1 + ivaPct / 100));

/**
 * El costo de AIR en centavos de peso. Con IVA, el IVA va solo sobre el costo del artículo; el impuesto interno se
 * suma sin IVA en los dos criterios, [A CONFIRMAR CON EL CONTADOR]. Un costo en pesos no se multiplica por el dólar.
 * No se aplica ningún multiplicador ni costo fijo del mayorista: acá no existen.
 */
export function costoDeAirEnPesos(costo: CostoDeAir, criterio: CriterioFiscal): Centavos {
  // En diezmilésimos enteros, que es la precisión de la columna: así la cuenta no arrastra decimales de más.
  const articulo = Math.round(importe("costo", costo.costo) * 10_000);
  const interno = Math.round(importe("interno", costo.interno) * 10_000);
  const ivaPct = pct("ivaPct", costo.ivaPct);
  const conIva = criterio === "con_iva" ? articulo * (1 + ivaPct / 100) : articulo;
  const enSuMoneda = conIva + interno;
  if (costo.moneda === "ARS") return Math.round(enSuMoneda / 100);
  if (costo.moneda !== "USD") invalido("moneda", "tiene que ser USD o ARS.");
  const dolar = costo.dolar;
  if (typeof dolar !== "number" || !Number.isFinite(dolar) || dolar <= 0) invalido("dolar", "hace falta la cotización para un costo en dólares.");
  return Math.round((enSuMoneda * Math.round((dolar as number) * 100)) / 10_000);
}

function estadoDe(ganancia: Centavos, ingreso: Centavos, objetivoPct: number, minimaPct: number): EstadoDeGanancia {
  // Contra los centavos y no contra el porcentaje redondeado: 19,996 % no cumple un objetivo de 20.
  // Los porcentajes van en centésimos enteros: 0,07 × 10.000 en coma flotante da un pelo más que 700 y una ganancia
  // que llega justo quedaría como que no llega.
  const llega = (pctPedido: number) => ganancia * 10_000 >= Math.round(pctPedido * 100) * ingreso;
  if (ganancia < 0) return "pierde";
  if (!llega(minimaPct)) return "bajo_la_minima";
  if (!llega(objetivoPct)) return "bajo_el_objetivo";
  return "cumple";
}

export function calcularGanancia(d: DatosDeGanancia): Ganancia {
  const precio = monto("precio", d.precio);
  if (precio === 0) invalido("precio", "tiene que ser mayor a cero.");
  const conIva = d.criterio === "con_iva";
  const deCargos = (campo: string, valor: Centavos) => (conIva ? monto(campo, valor) : sinIva(monto(campo, valor), IVA_DE_LOS_CARGOS_PCT));

  const ingreso = conIva ? precio : sinIva(precio, pct("ivaPct", d.costo.ivaPct));
  if (ingreso === 0) invalido("precio", "tiene que ser mayor a cero.");
  const cargo = deCargos("cargo", d.cargo);
  const envio = deCargos("envio", d.envio);
  const embalaje = deCargos("embalaje", d.embalaje);
  // Los impuestos estimados van sobre el precio con IVA en los dos criterios: es lo que se cobra.
  const impuestos = Math.round((precio * (pct("iibbPct", d.iibbPct) + pct("otrosImpuestosPct", d.otrosImpuestosPct))) / 100);
  // La publicidad es un porcentaje del precio con IVA y se trata como los demás cargos de Mercado Libre.
  const publicidad = deCargos("publicidad", Math.round((precio * pct("publicidadPct", d.publicidadPct)) / 100));
  const costo = costoDeAirEnPesos(d.costo, d.criterio);
  const ganancia = ingreso - cargo - envio - impuestos - publicidad - costo - embalaje;

  return {
    criterio: d.criterio,
    ingreso,
    cargo,
    envio,
    impuestos,
    publicidad,
    costo,
    embalaje,
    ganancia,
    gananciaPct: Math.floor((ganancia * 10_000) / ingreso) / 100,
    estado: estadoDe(ganancia, ingreso, pct("objetivoPct", d.objetivoPct), pct("minimaPct", d.minimaPct)),
  };
}

/** Lo que hace falta para buscar un precio: las reglas, el costo y el redondeo de la tienda. */
export interface DatosDelPrecio extends ReglasDeGanancia {
  costo: CostoDeAir;
  /** `redondeo_pesos` de la tienda, de 1 a 100.000. Acá se redondea siempre hacia arriba, a propósito. */
  redondeoPesos: number;
}

/** Lo que cobra Mercado Libre a un precio dado, tal cual lo informa (con IVA). */
export interface CotizacionDeVenta {
  precio: Centavos;
  cargo: Centavos;
  envio: Centavos;
  /** El porcentaje del cargo por venta, si Mercado Libre lo informa. Sin él se usa `cargo ÷ precio`. */
  cargoPct?: number | null;
}

/** Con qué cargos se supone que se vende, para despejar el precio. */
export interface SupuestosDeVenta {
  /** Parte del cargo que crece con el precio, en porcentaje del precio con IVA. */
  cargoPct: number;
  /** Parte del cargo que no depende del precio, en centavos y con IVA. Puede ser negativa (ver `proximoPrecio`). */
  cargoFijo: Centavos;
  envio: Centavos;
}

/** El paso del redondeo en centavos. La tienda admite de 1 a 100.000 pesos. */
function pasoDe(redondeoPesos: number): Centavos {
  if (!Number.isInteger(redondeoPesos) || redondeoPesos < 1 || redondeoPesos > 100_000) invalido("redondeoPesos", "va de 1 a 100.000 pesos, sin decimales.");
  return redondeoPesos * 100;
}

/** Lleva un monto al múltiplo de `redondeoPesos` de arriba. La tienda redondea al más cercano; Mercado Libre, hacia arriba. */
export function redondearHaciaArriba(centavos: Centavos, redondeoPesos: number): Centavos {
  const paso = pasoDe(redondeoPesos);
  return Math.ceil(centavos / paso) * paso;
}

export function gananciaDeLaCotizacion(datos: DatosDelPrecio, cotizacion: CotizacionDeVenta): Ganancia {
  return calcularGanancia({ ...datos, precio: cotizacion.precio, cargo: cotizacion.cargo, envio: cotizacion.envio });
}

/**
 * El menor precio, con el redondeo de la tienda hacia arriba, que deja la ganancia objetivo si los cargos son los
 * supuestos. Sale de despejar el precio en la cuenta de `calcularGanancia`:
 *
 *   precio = (costo + (envío + cargo fijo + embalaje) × f) ÷ ((1 − objetivo) × g − (cargo % + publicidad %) × f − impuestos %)
 *
 * con f = g = 1 con IVA; sin IVA, f = 1 ÷ 1,21 (IVA de los cargos) y g = 1 ÷ (1 + IVA del producto).
 * Tira PrecioInvalido si ningún precio alcanza (el denominador no es positivo) o si la cuenta no da un precio.
 */
export function precioInicial(datos: DatosDelPrecio, supuestos: SupuestosDeVenta = { cargoPct: 0, cargoFijo: 0, envio: 0 }): Centavos {
  const conIva = datos.criterio === "con_iva";
  const f = conIva ? 1 : 1 / (1 + IVA_DE_LOS_CARGOS_PCT / 100);
  const g = conIva ? 1 : 1 / (1 + pct("ivaPct", datos.costo.ivaPct) / 100);
  const costo = costoDeAirEnPesos(datos.costo, datos.criterio);
  if (costo === 0) invalido("costo", "tiene que ser mayor a cero.");
  if (typeof supuestos.cargoFijo !== "number" || !Number.isFinite(supuestos.cargoFijo)) invalido("cargoFijo", "tiene que ser un monto en centavos.");

  const fijos = costo + (monto("envio", supuestos.envio) + supuestos.cargoFijo + monto("embalaje", datos.embalaje)) * f;
  const impuestosPct = pct("iibbPct", datos.iibbPct) + pct("otrosImpuestosPct", datos.otrosImpuestosPct);
  const cargosPct = pct("cargoPct", supuestos.cargoPct) + pct("publicidadPct", datos.publicidadPct);
  const queda = (1 - pct("objetivoPct", datos.objetivoPct) / 100) * g - (cargosPct / 100) * f - impuestosPct / 100;
  if (!(queda > 0)) {
    throw new PrecioInvalido("Entre el cargo por venta, los impuestos, la publicidad y la ganancia objetivo se llevan todo el precio: ningún precio alcanza.");
  }
  // El margen de una millonésima de centavo evita que un error de coma flotante suba el precio un escalón de más.
  return redondearHaciaArriba(Math.ceil(fijos / queda - 1e-6), datos.redondeoPesos);
}

/**
 * Con lo que cobró Mercado Libre a un precio, el precio que hay que probar después. El cargo se supone lineal
 * alrededor de la cotización (pasa por el cargo leído, con la pendiente del porcentaje), así la cuenta es exacta en
 * el precio cotizado. Si la cotización no llega al objetivo, el resultado es siempre mayor que su precio: la
 * búsqueda nunca se queda en el mismo lugar.
 */
export function proximoPrecio(datos: DatosDelPrecio, cotizacion: CotizacionDeVenta): Centavos {
  const precio = monto("precio", cotizacion.precio);
  if (precio === 0) invalido("precio", "tiene que ser mayor a cero.");
  const cargoPct = cotizacion.cargoPct ?? (monto("cargo", cotizacion.cargo) / precio) * 100;
  const cargoFijo = cotizacion.cargo - (precio * cargoPct) / 100;
  const despejado = precioInicial(datos, { cargoPct, cargoFijo, envio: cotizacion.envio });
  if (despejado > precio || gananciaDeLaCotizacion(datos, cotizacion).estado === "cumple") return despejado;
  // No cumple por centavos de redondeo, o el envío bajó: un escalón del redondeo más arriba.
  const paso = pasoDe(datos.redondeoPesos);
  return precio + paso - (precio % paso);
}

/** Lee de Mercado Libre el cargo y el envío a un precio. Lo inyecta quien llama; acá no se llama a nada. */
export type Cotizador = (precio: Centavos) => CotizacionDeVenta | Promise<CotizacionDeVenta>;

export interface OpcionesDeBusqueda {
  /** Una cotización ya leída (por ejemplo, la guardada) para arrancar sin cotizar el precio de partida. */
  primera?: CotizacionDeVenta;
  /** Por defecto, VUELTAS_DEL_PRECIO. */
  vueltas?: number;
}

export type PrecioSugerido =
  | {
      ok: true;
      /** Falso si después de todas las vueltas ningún precio probado deja el objetivo: va el último que se probó. */
      converge: boolean;
      precio: Centavos;
      /** La cotización del precio sugerido: es la que se guarda. */
      cotizacion: CotizacionDeVenta;
      ganancia: Ganancia;
      /** Cuántas veces se cotizó un precio candidato (sin contar la cotización de partida). */
      vueltas: number;
    }
  | { ok: false; motivo: string };

/**
 * Busca el precio sugerido probando: una primera cotización (la que llega en `opciones.primera`, o una al precio que
 * da la cuenta sin cargos ni envío) da el porcentaje del cargo; con eso se despeja un precio, se cotiza a ese precio
 * y se repite. Que un precio cumpla no alcanza para quedarse con él: si Mercado Libre cobra distinto de un lado y del
 * otro de un monto (un costo fijo que solo corre para los precios bajos, un envío que cambia de franja), el primer
 * precio que cumple puede quedar bien arriba del menor. Por eso, con la cotización que cumple se vuelve a despejar y,
 * si da un precio más bajo, también se prueba. Se devuelve el menor precio cotizado que cumple; si ninguno cumplió
 * después de todas las vueltas, el último que se probó. Los errores del cotizador pasan de largo.
 */
export async function buscarPrecioSugerido(datos: DatosDelPrecio, cotizar: Cotizador, opciones: OpcionesDeBusqueda = {}): Promise<PrecioSugerido> {
  const vueltas = opciones.vueltas ?? VUELTAS_DEL_PRECIO;
  let partida: Centavos;
  try {
    partida = precioInicial(datos);
  } catch (error) {
    if (error instanceof PrecioInvalido) return { ok: false, motivo: error.message };
    throw error;
  }
  let cotizacion = opciones.primera ?? (await cotizar(partida));
  let ganancia = gananciaDeLaCotizacion(datos, cotizacion);
  let mejor: { cotizacion: CotizacionDeVenta; ganancia: Ganancia } | null = null;
  const probados = new Set<Centavos>();
  let hechas = 0;
  for (;;) {
    probados.add(cotizacion.precio);
    if (ganancia.estado === "cumple" && (!mejor || cotizacion.precio < mejor.cotizacion.precio)) mejor = { cotizacion, ganancia };
    let candidato: Centavos | null;
    try {
      candidato = proximoPrecio(datos, cotizacion);
    } catch (error) {
      if (!(error instanceof PrecioInvalido)) throw error;
      if (!mejor) return { ok: false, motivo: error.message };
      candidato = null;
    }
    // No se vuelve a preguntar por un precio ya cotizado, ni por uno que no mejora al menor que ya cumple.
    if (candidato === null || hechas >= vueltas || probados.has(candidato) || (mejor && candidato >= mejor.cotizacion.precio)) break;
    cotizacion = await cotizar(candidato);
    ganancia = gananciaDeLaCotizacion(datos, cotizacion);
    hechas += 1;
  }
  if (mejor) return { ok: true, converge: true, precio: mejor.cotizacion.precio, cotizacion: mejor.cotizacion, ganancia: mejor.ganancia, vueltas: hechas };
  return { ok: true, converge: false, precio: cotizacion.precio, cotizacion, ganancia, vueltas: hechas };
}

// ── 3. Faltantes, paquete y stock publicable ────────────────────────────────

export const FALTANTES = ["sin_codigo_de_barras", "sin_fotos", "sin_peso", "sin_medidas", "sin_marca", "sin_modelo", "sin_categoria"] as const;
export type Faltante = (typeof FALTANTES)[number];

export const NOMBRES_DE_FALTANTES: Record<Faltante, string> = {
  sin_codigo_de_barras: "Le falta el código de barras",
  sin_fotos: "Le faltan las fotos",
  sin_peso: "Le falta el peso",
  sin_medidas: "Le faltan las medidas",
  sin_marca: "Le falta la marca",
  sin_modelo: "Le falta el modelo",
  sin_categoria: "Le falta la categoría de Mercado Libre",
};

/**
 * Las medidas de la caja, en centímetros. Acá no hay medidas por producto: son las de su categoría en
 * `envio_medidas` o las de la categoría padre, y son estimadas. Con la caja por defecto de la tienda no se cotiza
 * (decisión 10 del plan): cuenta como "le faltan las medidas".
 */
export interface MedidasDeEnvio {
  altoCm: number;
  anchoCm: number;
  largoCm: number;
  origen: "categoria" | "categoria_padre" | "por_defecto";
}

/** Lo que se mira de un producto para saber qué le falta. Alcanza para cotizar; para publicar hace falta más (etapa 2). */
export interface ProductoParaPublicar {
  /** `specs.ean` ya pasado por `gtinValido` (api/_tienda/feed.ts): nulo si no hay o si no cierra el verificador. */
  codigoDeBarras: string | null;
  /** Cuántas fotos reales tiene. */
  fotos: number;
  /** `products.weight_kg`. No se usa el peso por defecto de la tienda. */
  pesoKg: number | null;
  medidas: MedidasDeEnvio | null;
  marca: string | null;
  /** El modelo confirmado por una persona (`mercadolibre_productos.modelo`). */
  modelo: string | null;
  /** La categoría de Mercado Libre guardada (`mercadolibre_productos.categoria_id`). */
  categoriaId: string | null;
}

const vacio = (texto: string | null | undefined): boolean => typeof texto !== "string" || texto.trim() === "";
const positivo = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

const medidasUtiles = (m: MedidasDeEnvio | null | undefined): m is MedidasDeEnvio =>
  !!m && m.origen !== "por_defecto" && positivo(m.altoCm) && positivo(m.anchoCm) && positivo(m.largoCm);

/** Qué le falta, en el orden de FALTANTES. Una lista vacía quiere decir que no le falta nada de lo que se mira. */
export function faltantesDe(p: ProductoParaPublicar): Faltante[] {
  const falta: Record<Faltante, boolean> = {
    sin_codigo_de_barras: vacio(p.codigoDeBarras),
    sin_fotos: !positivo(p.fotos),
    sin_peso: !positivo(p.pesoKg),
    sin_medidas: !medidasUtiles(p.medidas),
    sin_marca: vacio(p.marca),
    sin_modelo: vacio(p.modelo),
    sin_categoria: vacio(p.categoriaId),
  };
  return FALTANTES.filter((f) => falta[f]);
}

/** Sin peso o sin medidas no se puede cotizar el envío; sin categoría, tampoco el cargo. Lo demás no impide cotizar. */
export const IMPIDEN_COTIZAR: readonly Faltante[] = ["sin_peso", "sin_medidas", "sin_categoria"];

export function sePuedeCotizar(faltantes: readonly Faltante[]): boolean {
  return !faltantes.some((f) => IMPIDEN_COTIZAR.includes(f));
}

/** El paquete como lo pide Mercado Libre: centímetros y gramos enteros. */
export interface Paquete {
  altoCm: number;
  anchoCm: number;
  largoCm: number;
  pesoGramos: number;
  /** De dónde salieron las medidas. Son siempre estimadas: las de la categoría, no las del producto. */
  medidasDe: "categoria" | "categoria_padre";
}

/** El paquete de un producto, o nulo si le falta el peso o las medidas. Se redondea hacia arriba, que es el lado prudente para el costo. */
export function paqueteDe(pesoKg: number | null | undefined, medidas: MedidasDeEnvio | null | undefined): Paquete | null {
  if (!positivo(pesoKg) || !medidasUtiles(medidas) || medidas.origen === "por_defecto") return null;
  const entero = (n: number) => Math.max(1, Math.ceil(n - 1e-9));
  return {
    altoCm: entero(medidas.altoCm),
    anchoCm: entero(medidas.anchoCm),
    largoCm: entero(medidas.largoCm),
    pesoGramos: entero(pesoKg * 1000),
    medidasDe: medidas.origen,
  };
}

/** `alto x ancho x largo, peso`, en centímetros y gramos enteros: el parámetro `dimensions`. */
export const dimensionesDe = (p: Pick<Paquete, "altoCm" | "anchoCm" | "largoCm" | "pesoGramos">): string =>
  `${p.altoCm}x${p.anchoCm}x${p.largoCm},${p.pesoGramos}`;

/** Los depósitos de AIR, con la clave que usa `stock_por_deposito`. Rosario es el único que cuenta para Mercado Libre. */
export const SUCURSALES_DE_AIR = ["ros", "lug", "cba", "mza"] as const;
export type SucursalDeAir = (typeof SUCURSALES_DE_AIR)[number];

/**
 * al_dia: el dato de AIR sirve. falta_leer_air: la fila no tiene `stock_por_deposito` o `impuesto_interno` (se
 * cargó a mano, por migración, o todavía no se releyó). dato_vencido: la última lectura es más vieja que el tope.
 * fila_inactiva: AIR dejó de ofrecerlo; conserva el último costo.
 */
export const ESTADOS_DE_AIR = ["al_dia", "falta_leer_air", "dato_vencido", "fila_inactiva"] as const;
export type EstadoDeAir = (typeof ESTADOS_DE_AIR)[number];

export const NOMBRES_DE_ESTADOS_DE_AIR: Record<EstadoDeAir, string> = {
  al_dia: "Dato de AIR al día",
  falta_leer_air: "Falta leer AIR",
  dato_vencido: "El dato de AIR está vencido",
  fila_inactiva: "AIR ya no lo ofrece",
};

const numeroDe = (valor: unknown): number | null => {
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  if (typeof valor === "string" && valor.trim() !== "" && Number.isFinite(Number(valor))) return Number(valor);
  return null;
};

const esObjeto = (valor: unknown): valor is Record<string, unknown> => typeof valor === "object" && valor !== null && !Array.isArray(valor);

/** Si a la fila de AIR le falta lo que escribe su lectura. Con eso en nulo no hay stock publicable ni ganancia. */
export function faltaLeerAir(fila: { stock_por_deposito: unknown; impuesto_interno: unknown }): boolean {
  return !esObjeto(fila.stock_por_deposito) || numeroDe(fila.impuesto_interno) === null;
}

/** Lo disponible en un depósito según `stock_por_deposito`. Nulo si el dato no está; un depósito que no figura vale cero. */
export function stockEnLaSucursal(stockPorDeposito: unknown, sucursal: string): number | null {
  if (!esObjeto(stockPorDeposito)) return null;
  const unidades = numeroDe(stockPorDeposito[sucursal]);
  return unidades === null ? 0 : Math.max(0, Math.floor(unidades));
}

export interface DatosDeStock {
  /** `product_suppliers.stock_por_deposito` de la fila de AIR. Nunca `stock_available`: es la suma de los depósitos de la tienda. */
  stockPorDeposito: unknown;
  /** `product_suppliers.impuesto_interno`: si falta, la fila todavía no se releyó. */
  impuestoInterno: unknown;
  /** `mercadolibre_ajustes.sucursal_de_retiro`. */
  sucursal: string;
  /** `products.stock_reserved`: lo que la tienda ya vendió y todavía no se retiró. */
  reservadoEnLaTienda: number | null;
  /** `product_suppliers.stock_reserved` de la fila. */
  reservadoEnLaFila: number | null;
  unidadesDeSeguridad: number;
  /** `product_suppliers.last_synced_at`: una edición a mano en Stock no la cambia. */
  ultimaLectura: string | Date | null;
  antiguedadMaximaHoras: number;
  /** `product_suppliers.active`. */
  activa: boolean | null;
  ahora: Date;
}

export interface StockPublicable {
  /** Lo que se puede ofrecer en Mercado Libre. Nunca menos de cero. */
  publicable: number;
  /** Lo que AIR informó en la sucursal, sin restar nada. Nulo si falta leer AIR. */
  enLaSucursal: number | null;
  /** Lo que se resta por las reservas de la tienda y de la fila. */
  reservado: number;
  estado: EstadoDeAir;
}

/**
 * Cuánto se puede ofrecer: lo de Rosario, menos lo que la tienda ya reservó, menos lo reservado en la fila, menos
 * las unidades de seguridad. Es cero si falta leer AIR, si la fila está inactiva o si el dato es más viejo que el
 * tope: mejor no ofrecer que vender algo que AIR ya no tiene.
 */
export function stockPublicable(d: DatosDeStock): StockPublicable {
  const reservado = Math.max(0, Math.floor(numeroDe(d.reservadoEnLaTienda) ?? 0)) + Math.max(0, Math.floor(numeroDe(d.reservadoEnLaFila) ?? 0));
  if (faltaLeerAir({ stock_por_deposito: d.stockPorDeposito, impuesto_interno: d.impuestoInterno })) {
    return { publicable: 0, enLaSucursal: null, reservado, estado: "falta_leer_air" };
  }
  const enLaSucursal = stockEnLaSucursal(d.stockPorDeposito, d.sucursal) ?? 0;
  if (d.activa === false) return { publicable: 0, enLaSucursal, reservado, estado: "fila_inactiva" };
  const leida = d.ultimaLectura === null ? Number.NaN : new Date(d.ultimaLectura).getTime();
  const tope = positivo(d.antiguedadMaximaHoras) ? d.antiguedadMaximaHoras * 3_600_000 : 0;
  // Una fecha que no se entiende o del futuro tampoco se da por buena.
  if (!Number.isFinite(leida) || d.ahora.getTime() - leida > tope || leida - d.ahora.getTime() > 5 * 60_000) {
    return { publicable: 0, enLaSucursal, reservado, estado: "dato_vencido" };
  }
  const seguridad = Math.max(0, Math.floor(numeroDe(d.unidadesDeSeguridad) ?? 0));
  return { publicable: Math.max(0, enLaSucursal - reservado - seguridad), enLaSucursal, reservado, estado: "al_dia" };
}

// ── 4. El state de la autorización y los intentos de vincular ───────────────
//
// Mercado Libre devuelve el state tal cual y no lo valida. Lo firma el servidor al pedir la dirección para vincular
// y lo comprueba a la vuelta: vale diez minutos y solo para la persona del panel que lo pidió. Cada uno lleva el
// valor al azar de su intento; con él la base lo acepta una sola vez (mercadolibre_usar_intento).

/** Quien firma: `firmaCon(claveDerivada(claveDeCifrado(), USO_DE_LA_CLAVE_DEL_STATE))` de api/_shared/cifrado.ts. */
export interface FirmaDelState {
  firmar(texto: string): string;
  /** Tiene que comparar en tiempo constante. */
  valida(texto: string, firma: string): boolean;
}

const VERSION_DEL_STATE = "v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 32 bytes en base64url, como los deja `valorAlAzar` y como los exige `mercadolibre_intentos.valor`. */
export const FORMA_DEL_INTENTO = /^[A-Za-z0-9_-]{43}$/;
/** Uno nuestro mide menos de 150 caracteres. */
const LARGO_MAXIMO_DEL_STATE = 400;

/** El state firmado: `v1.<usuario>.<vencimiento en ms>.<intento>.<firma>`. Ninguna parte lleva puntos. */
export function armarState(firma: FirmaDelState, datos: { usuarioId: string; venceEn: Date; intento: string }): string {
  const vence = datos.venceEn.getTime();
  if (!UUID.test(datos.usuarioId)) throw new Error("El state necesita el id del usuario que pide vincular.");
  if (!FORMA_DEL_INTENTO.test(datos.intento)) throw new Error("El state necesita el valor al azar del intento.");
  if (!Number.isSafeInteger(vence) || vence <= 0) throw new Error("El state necesita un vencimiento.");
  const carga = [VERSION_DEL_STATE, datos.usuarioId.toLowerCase(), String(vence), datos.intento].join(".");
  return `${carga}.${firma.firmar(carga)}`;
}

export interface StateLeido {
  usuarioId: string;
  /** El valor al azar de este intento: es `mercadolibre_intentos.valor` y el contenido de la cookie. */
  intento: string;
  venceEn: Date;
}

/** De quién es el state, si es nuestro y no venció; si no, nulo. Uno vencido, tocado o de otra clave se lee como nulo. */
export function leerState(firma: FirmaDelState, state: unknown, ahora: Date): StateLeido | null {
  if (typeof state !== "string" || state.length > LARGO_MAXIMO_DEL_STATE) return null;
  const partes = state.split(".");
  if (partes.length !== 5) return null;
  const [version, usuarioId, vence, intento, sello] = partes;
  if (version !== VERSION_DEL_STATE || !sello) return null;
  // Primero la firma: de un state que no firmamos no se lee nada.
  if (!firma.valida([version, usuarioId, vence, intento].join("."), sello)) return null;
  if (!UUID.test(usuarioId) || !FORMA_DEL_INTENTO.test(intento) || !/^[0-9]{1,16}$/.test(vence)) return null;
  const venceEn = Number(vence);
  if (!(venceEn > ahora.getTime())) return null;
  return { usuarioId, intento, venceEn: new Date(venceEn) };
}

/** Cuándo vence un state pedido ahora. */
export const vencimientoDelState = (ahora: Date): Date => new Date(ahora.getTime() + MINUTOS_DEL_STATE * 60_000);

/**
 * La dirección de retorno que se registra en la aplicación de Mercado Libre: la de la tienda (VITE_SITE_URL, sin
 * barra final) más la ruta. Mercado Libre la compara letra por letra: esta misma cadena va al pedir el permiso y
 * otra vez al canjear el código.
 */
export const direccionDeRetorno = (sitio: string): string => `${sitio.replace(/\/+$/, "")}${RUTA_DE_RETORNO}`;

/** El dominio de una dirección, para comparar el del pedido con el de la dirección de retorno. Nulo si no se entiende. */
export function dominioDe(direccion: string | null | undefined): string | null {
  const texto = (direccion ?? "").trim().toLowerCase();
  if (!texto) return null;
  const sinEsquema = texto.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  const dominio = sinEsquema.split(/[/?#]/)[0];
  return dominio || null;
}

/** La dirección de Mercado Libre a la que va el navegador para dar el permiso. No lleva `scope`: se piden todos los de la aplicación. */
export function direccionParaVincular(p: { authUrl?: string | null; appId: string; direccionDeRetorno: string; state: string }): string {
  const base = (p.authUrl?.trim() || AUTH_URL_POR_DEFECTO).replace(/\/+$/, "");
  const consulta = [
    ["response_type", "code"],
    ["client_id", p.appId],
    ["redirect_uri", p.direccionDeRetorno],
    ["state", p.state],
  ]
    .map(([clave, valor]) => `${clave}=${encodeURIComponent(valor)}`)
    .join("&");
  return `${base}/authorization?${consulta}`;
}

/**
 * Cómo puede terminar un intento de vincular. Es lo único que se guarda en `mercadolibre_intentos.resultado`: un
 * código propio, nunca un texto de Mercado Libre. El mensaje es el que muestra Ajustes.
 */
export const RESULTADOS_DEL_INTENTO = {
  vinculada: "La cuenta quedó vinculada.",
  sin_cookie: "La vuelta de Mercado Libre llegó a otro navegador que el que pidió vincular. Probá de nuevo desde este panel.",
  no_es_administrador: "Quien pidió vincular ya no es administrador.",
  sin_codigo: "Mercado Libre no devolvió el permiso: puede que lo hayas rechazado o que hayas entrado con un colaborador. Tiene que entrar la cuenta titular.",
  canje_rechazado: "Mercado Libre rechazó el canje del permiso. Probá vincular de nuevo.",
  sin_token_de_renovacion: "Mercado Libre no entregó el token de renovación: a la aplicación le falta el acceso sin conexión.",
  otro_usuario: "La cuenta que respondió no es la misma que dio el permiso.",
  otro_sitio: "La cuenta no es de Mercado Libre Argentina.",
  mercadolibre_no_responde: "Mercado Libre no respondió. Probá de nuevo en unos minutos.",
  respuesta_inesperada: "Mercado Libre respondió algo que no esperábamos.",
  falta_configurar: "Falta configurar Mercado Libre en el servidor.",
  error: "No se pudo terminar de vincular.",
} as const;
export type ResultadoDelIntento = keyof typeof RESULTADOS_DEL_INTENTO;

export const esResultadoDelIntento = (valor: unknown): valor is ResultadoDelIntento =>
  typeof valor === "string" && Object.prototype.hasOwnProperty.call(RESULTADOS_DEL_INTENTO, valor);

/** El último intento como lo muestra Ajustes. `pendiente` y `vencido` no se guardan: salen de las fechas. */
export interface IntentoDelPanel {
  creado_en: string;
  usado_en: string | null;
  resultado: ResultadoDelIntento | "pendiente" | "vencido";
  mensaje: string;
}

export function intentoDelPanel(fila: Pick<FilaDeIntento, "creado_en" | "vence_en" | "usado_en" | "resultado">, ahora: Date): IntentoDelPanel {
  const base = { creado_en: fila.creado_en, usado_en: fila.usado_en };
  if (esResultadoDelIntento(fila.resultado)) return { ...base, resultado: fila.resultado, mensaje: RESULTADOS_DEL_INTENTO[fila.resultado] };
  // Usado y sin resultado: el servidor se cortó en el medio.
  if (fila.usado_en) return { ...base, resultado: "error", mensaje: RESULTADOS_DEL_INTENTO.error };
  if (new Date(fila.vence_en).getTime() > ahora.getTime()) return { ...base, resultado: "pendiente", mensaje: "Falta terminar de dar el permiso en Mercado Libre." };
  return { ...base, resultado: "vencido", mensaje: "El pedido de vincular venció sin usarse. Pedilo de nuevo." };
}

// ── 5. La renovación del token ──────────────────────────────────────────────

export const ESTADOS_DE_LA_CUENTA = ["vinculada", "caida", "aplicacion_bloqueada"] as const;
export type EstadoDeLaCuenta = (typeof ESTADOS_DE_LA_CUENTA)[number];

/** Si al token de acceso le queda menos que el margen y hay que renovarlo antes de usarlo. */
export function hayQueRenovar(accesoVenceEn: string | Date, ahora: Date): boolean {
  const vence = new Date(accesoVenceEn).getTime();
  return !Number.isFinite(vence) || vence - ahora.getTime() < MARGEN_DE_RENOVACION_MS;
}

/** Solo se repite lo que tiene sentido repetir: 429, 5xx y cortes de red (sin estado). Repetir otros 4xx puede hacer que Mercado Libre bloquee la aplicación. */
export function seReintenta(estado: number | null): boolean {
  return estado === null || estado === 429 || estado >= 500;
}

/**
 * Qué quiere decir un error de /oauth/token al renovar:
 * - caida: `invalid_grant` o `unauthorized_client`. Antes de marcar nada hay que releer la fila: si el token de
 *   renovación guardado ya no es el que se mandó, otro pedido renovó y la cuenta está bien
 *   (mercadolibre_marcar_caida lo comprueba).
 * - aplicacion_bloqueada: `invalid_client` o `unauthorized_application`. Vincular de nuevo no sirve.
 * - transitorio: 429, 5xx o corte de red. No cambia el estado; el pedido siguiente prueba con el mismo token.
 * - otro: cualquier otro error. No cambia el estado y no se repite.
 */
export type ErrorDeRenovacion = "caida" | "aplicacion_bloqueada" | "transitorio" | "otro";

export function errorDeRenovacion(estado: number | null, codigo: string | null): ErrorDeRenovacion {
  if (codigo === "invalid_grant" || codigo === "unauthorized_client") return "caida";
  if (codigo === "invalid_client" || codigo === "unauthorized_application") return "aplicacion_bloqueada";
  return seReintenta(estado) ? "transitorio" : "otro";
}

// ── 6. Los lectores de las respuestas de Mercado Libre ──────────────────────
//
// Funciones puras: reciben el JSON y devuelven solo lo que se usa. Los ejemplos de la documentación no siempre
// coinciden entre sí (un arreglo o un objeto, un número o un texto), así que cada lector acepta las formas que
// muestra; si falta un dato que hace falta para la cuenta, falla con "respuesta inesperada" en vez de poner un cero.

export const RESPUESTA_INESPERADA = "respuesta_inesperada";
export const RESPUESTA_NO_JSON = "respuesta_no_json";

/** Una respuesta que llegó bien pero no trae lo que se esperaba: nunca se reemplaza por un cero. */
export class RespuestaInesperada extends Error {
  readonly codigo = RESPUESTA_INESPERADA;
  constructor(donde: string, queFalta: string) {
    super(`Respuesta inesperada de Mercado Libre en ${donde}: ${queFalta}.`);
    this.name = "RespuestaInesperada";
  }
}

const comoObjeto = (valor: unknown): Record<string, unknown> => (esObjeto(valor) ? valor : {});
const comoLista = (valor: unknown): unknown[] => (Array.isArray(valor) ? valor : []);
const comoTexto = (valor: unknown): string | null => {
  if (typeof valor === "number" && Number.isFinite(valor)) return String(valor);
  return typeof valor === "string" && valor.trim() !== "" ? valor.trim() : null;
};

/** Los tokens y los códigos de Mercado Libre empiezan así ("APP_USR-…" los de acceso, "TG-…" los de renovación y los códigos). */
const CON_FORMA_DE_TOKEN = /\b(?:APP_USR|TG)-[\w-]{8,}/g;

/**
 * Saca los secretos de un texto que va a un error o a un registro: los que usó el pedido y, por si Mercado Libre
 * repite uno que el pedido no conoce, todo lo que tenga forma de token.
 */
export function tachar(texto: string, secretos: readonly string[] = []): string {
  let limpio = texto;
  for (const secreto of secretos) {
    if (typeof secreto === "string" && secreto.length >= 4) limpio = limpio.split(secreto).join("***");
  }
  return limpio.replace(CON_FORMA_DE_TOKEN, "***");
}

/**
 * Una copia chica de una respuesta, para guardarla y poder revisar una cuenta que no cierra: textos cortos y sin
 * nada con forma de token, listas de hasta diez elementos y cuatro niveles.
 */
export function recortar(valor: unknown, niveles = 4): unknown {
  if (typeof valor === "string") return tachar(valor.length > 200 ? `${valor.slice(0, 200)}…` : valor);
  if (typeof valor !== "object" || valor === null) return valor;
  if (niveles === 0) return Array.isArray(valor) ? "[…]" : "{…}";
  if (Array.isArray(valor)) return valor.slice(0, 10).map((v) => recortar(v, niveles - 1));
  const salida: Record<string, unknown> = {};
  for (const [clave, v] of Object.entries(valor).slice(0, 40)) salida[clave] = recortar(v, niveles - 1);
  return salida;
}

/**
 * El error como lo manda Mercado Libre, corto y sin secretos. La API general usa `message`; /oauth/token,
 * `error_description`. El código está en `error` o en `code`. Un cuerpo que no es JSON no viene de la API sino de
 * lo que tiene adelante (una página entera): no se cita, y queda con el código RESPUESTA_NO_JSON.
 */
export function leerErrorDeMercadoLibre(cuerpo: string, secretos: readonly string[] = []): { codigo: string | null; detalle: string } {
  let json: unknown;
  try {
    json = JSON.parse(cuerpo);
  } catch {
    return { codigo: RESPUESTA_NO_JSON, detalle: "" };
  }
  const o = comoObjeto(json);
  const partes = [o.message, o.error_description].filter((v): v is string => typeof v === "string" && v.trim() !== "");
  const codigo = [o.error, o.code].find((v): v is string => typeof v === "string" && v.trim() !== "") ?? null;
  const texto = tachar([...(codigo ? [codigo] : []), ...partes].join(": ").replace(/\s+/g, " ").trim(), secretos);
  return { codigo, detalle: texto.length > 200 ? `${texto.slice(0, 200)}…` : texto };
}

// /oauth/token

export interface TokensLeidos {
  acceso: string;
  /** Nulo si la aplicación no tiene acceso sin conexión: Mercado Libre no manda token de renovación. */
  renovacion: string | null;
  /** En segundos: 21.600 (6 horas) según la documentación. */
  duraSegundos: number;
  /** El id de quien dio el permiso. */
  vendedorId: string | null;
  /** Los permisos (`scope`), separados por espacios. */
  permisos: string | null;
}

export function leerTokens(json: unknown): TokensLeidos {
  const o = comoObjeto(json);
  const acceso = comoTexto(o.access_token);
  const dura = numeroDe(o.expires_in);
  if (!acceso) throw new RespuestaInesperada("/oauth/token", "falta el token de acceso");
  if (dura === null || dura <= 0) throw new RespuestaInesperada("/oauth/token", "falta cuánto dura el token");
  return { acceso, renovacion: comoTexto(o.refresh_token), duraSegundos: dura, vendedorId: comoTexto(o.user_id), permisos: comoTexto(o.scope) };
}

// /users/me

export interface UsuarioLeido {
  id: string;
  apodo: string;
  sitio: string | null;
}

/** La cuenta que respondió. Puede venir incompleta (206): alcanza con el id y el apodo. */
export function leerUsuario(json: unknown): UsuarioLeido {
  const o = comoObjeto(json);
  const id = comoTexto(o.id);
  const apodo = comoTexto(o.nickname);
  if (!id || !apodo) throw new RespuestaInesperada("/users/me", "faltan el id o el apodo de la cuenta");
  return { id, apodo, sitio: comoTexto(o.site_id) };
}

/** La reputación como se guarda en `mercadolibre_cuenta.reputacion` y como sale por el recurso cuenta. */
export interface ReputacionGuardada {
  /** El color (`level_id`). Una cuenta nueva no tiene: nulo no es un error. */
  nivel: string | null;
  estado_de_vendedor: string | null;
  ventas_completadas: number | null;
  metricas: Array<{ clave: "reclamos" | "demoras" | "cancelaciones"; porcentaje: number | null; periodo: string | null }>;
}

const METRICAS: Array<[ReputacionGuardada["metricas"][number]["clave"], string]> = [
  ["reclamos", "claims"],
  ["demoras", "delayed_handling_time"],
  ["cancelaciones", "cancellations"],
];

/** Dos decimales: 0,0912 es 9,12 %. */
const aPorcentaje = (proporcion: number): number => Math.round(proporcion * 10_000) / 100;

/** La reputación de vendedor. Nula si la respuesta no la trae (Mercado Libre puede contestar la cuenta incompleta, con 206). */
export function leerReputacion(json: unknown): ReputacionGuardada | null {
  const cuenta = comoObjeto(json);
  if (!esObjeto(cuenta.seller_reputation)) return null;
  const r = cuenta.seller_reputation;
  const metricas = comoObjeto(r.metrics);
  return {
    nivel: comoTexto(r.level_id),
    estado_de_vendedor: comoTexto(r.power_seller_status),
    ventas_completadas: numeroDe(comoObjeto(r.transactions).completed) ?? numeroDe(comoObjeto(metricas.sales).completed),
    metricas: METRICAS.map(([clave, suya]) => {
      const m = comoObjeto(metricas[suya]);
      const proporcion = numeroDe(m.rate);
      return { clave, porcentaje: proporcion === null ? null : aPorcentaje(proporcion), periodo: comoTexto(m.period) };
    }),
  };
}

// /users/{id}/shipping_preferences

/**
 * La modalidad de envío de la cuenta: dentro del modo me2, el tipo activo marcado por defecto y, si ninguno lo
 * está, el primero activo. Nula si la cuenta no tiene ninguna activa. La asigna Mercado Libre: no se cambia por API.
 * Una respuesta incompleta (206) o que no se entiende no dice que no tenga: tira, para que no se borre la guardada.
 */
export function leerModalidad(json: unknown): string | null {
  const donde = "/users/{id}/shipping_preferences";
  const { logistics } = comoObjeto(json);
  if (!Array.isArray(logistics)) throw new RespuestaInesperada(donde, "faltan los modos de envío");
  const me2 = logistics.map(comoObjeto).find((l) => l.mode === "me2");
  if (!me2) return null;
  if (!Array.isArray(me2.types)) throw new RespuestaInesperada(donde, "faltan los tipos de Mercado Envíos");
  const activos = me2.types.map(comoObjeto).filter((t) => t.status === undefined || t.status === "active");
  const elegido = activos.find((t) => t.default === true) ?? activos[0];
  if (!elegido) return null;
  const tipo = comoTexto(elegido.type);
  // Lo que se guarda tiene la forma de un código: cualquier otra cosa no es una modalidad.
  if (tipo === null || !/^[a-z0-9_]{1,40}$/.test(tipo)) throw new RespuestaInesperada(donde, "el tipo de envío activo no se entiende");
  return tipo;
}

// /sites/MLA/domain_discovery/search

/** Una categoría que sugiere Mercado Libre para un nombre. La confirma una persona: el predictor se equivoca con nombres cortos. */
export interface CategoriaSugerida {
  categoria_id: string;
  categoria_nombre: string;
  dominio_id: string | null;
  dominio_nombre: string | null;
}

export const FORMA_DE_LA_CATEGORIA = /^MLA[0-9]{1,12}$/;

/** Las sugerencias, de la más probable a la menos. Una lista vacía quiere decir que no sugirió ninguna. */
export function leerSugerencias(json: unknown, maximo = 3): CategoriaSugerida[] {
  const sugerencias: CategoriaSugerida[] = [];
  for (const cruda of comoLista(json)) {
    const o = comoObjeto(cruda);
    const id = comoTexto(o.category_id);
    if (!id || !FORMA_DE_LA_CATEGORIA.test(id) || sugerencias.some((s) => s.categoria_id === id)) continue;
    sugerencias.push({ categoria_id: id, categoria_nombre: comoTexto(o.category_name) ?? id, dominio_id: comoTexto(o.domain_id), dominio_nombre: comoTexto(o.domain_name) });
    if (sugerencias.length >= maximo) break;
  }
  return sugerencias;
}

// /categories/{id}

export interface CategoriaLeida {
  id: string;
  nombre: string;
  /** Falso: no es una categoría final y Mercado Libre no deja publicar en ella. */
  sePublica: boolean;
}

export function leerCategoria(json: unknown): CategoriaLeida {
  const o = comoObjeto(json);
  const id = comoTexto(o.id);
  if (!id) throw new RespuestaInesperada("/categories", "falta el id de la categoría");
  const ajustes = comoObjeto(o.settings);
  return { id, nombre: comoTexto(o.name) ?? id, sePublica: ajustes.listing_allowed !== false && comoLista(o.children_categories).length === 0 };
}

// /users/{id}/shipping_options/free

export interface EnvioLeido {
  /** Lo que paga Teqo por el envío, ya con el descuento que le corresponda a la cuenta. */
  costo: Centavos;
  /** En gramos: es el que hay que mandar para pedir el cargo por vender. */
  pesoFacturable: number;
  /** La respuesta recortada, para guardarla. */
  detalle: unknown;
}

const DE_ENVIO = "el costo de envío";

export function leerEnvio(json: unknown): EnvioLeido {
  const cobertura = comoObjeto(comoObjeto(json).coverage);
  const pais = comoObjeto(cobertura.all_country);
  const costo = numeroDe(pais.list_cost);
  const peso = numeroDe(pais.billable_weight);
  if (costo === null) throw new RespuestaInesperada(DE_ENVIO, "falta el costo (coverage.all_country.list_cost)");
  // Con pocos datos Mercado Libre contesta 0 en vez de un error: un cero es dato faltante, no "envío sin costo".
  if (!(costo > 0)) throw new RespuestaInesperada(DE_ENVIO, "el costo vino en 0, que es como contesta cuando no puede calcularlo");
  if (peso === null || !(peso > 0)) throw new RespuestaInesperada(DE_ENVIO, "falta el peso facturable (coverage.all_country.billable_weight)");
  return { costo: aCentavos(costo), pesoFacturable: Math.round(peso), detalle: recortar(cobertura) };
}

// /sites/MLA/listing_prices

export interface CargoLeido {
  /** El cargo por vender, en centavos: ya incluye el costo fijo y el costo de las cuotas. */
  cargo: Centavos;
  /** El porcentaje total del cargo, si vino. */
  cargoPct: number | null;
  /** El costo fijo por unidad, ya incluido en `cargo`. */
  costoFijo: Centavos | null;
  /** La respuesta recortada, para guardarla. */
  detalle: unknown;
}

const DE_CARGO = "el cargo por vender";

/**
 * El cargo de un tipo de publicación. La documentación muestra la respuesta como un arreglo (uno por tipo, o de un
 * solo elemento) y también como un objeto suelto: se aceptan las dos.
 */
export function leerCargo(json: unknown, listingTypeId: string): CargoLeido {
  const opciones = (Array.isArray(json) ? json : [json]).map(comoObjeto);
  const elegida = opciones.find((o) => o.listing_type_id === listingTypeId) ?? (opciones.length === 1 && opciones[0].listing_type_id === undefined ? opciones[0] : undefined);
  if (!elegida) throw new RespuestaInesperada(DE_CARGO, `no vino el tipo de publicación ${listingTypeId}`);
  const cargo = numeroDe(elegida.sale_fee_amount);
  if (cargo === null) throw new RespuestaInesperada(DE_CARGO, "falta el monto (sale_fee_amount)");
  // Los tipos que no aplican a la categoría vienen con todo en cero.
  if (!(cargo > 0)) throw new RespuestaInesperada(DE_CARGO, `el monto vino en 0: puede que ${listingTypeId} no esté disponible en esa categoría`);
  const detalle = comoObjeto(elegida.sale_fee_details);
  const fijo = numeroDe(detalle.fixed_fee);
  return { cargo: aCentavos(cargo), cargoPct: numeroDe(detalle.percentage_fee), costoFijo: fijo === null ? null : aCentavos(fijo), detalle: recortar(elegida) };
}

// Con qué se le pide a Mercado Libre una cotización. Primero el envío, que devuelve el peso facturable, y después
// el cargo, que en Argentina pide ese peso: dos llamadas por cada precio probado.

export interface PedidoDeCotizacion {
  /** La cuenta para la que se cotiza (`mercadolibre_cuenta.vendedor_id`). */
  vendedorId: string;
  /** Final con IVA. */
  precio: Centavos;
  categoriaId: string;
  opcion: OpcionDeCuotas;
  /** La modalidad de envío de la cuenta (`mercadolibre_cuenta.modalidad_de_envio`). */
  modalidad: string;
  paquete: Paquete;
}

/** El modo de Mercado Envíos con que se cotiza. */
export const MODO_DE_ENVIO = "me2";

const enPesos = (centavos: Centavos): string => String(centavos / 100);

/** La consulta de `GET /users/{vendedor}/shipping_options/free`. Siempre con envío gratis (decisión 15 del plan). */
export function consultaDeEnvio(p: PedidoDeCotizacion): Record<string, string> {
  return {
    dimensions: dimensionesDe(p.paquete),
    item_price: enPesos(p.precio),
    category_id: p.categoriaId,
    listing_type_id: PUBLICACION_EN_MERCADOLIBRE[p.opcion].listingTypeId,
    mode: MODO_DE_ENVIO,
    logistic_type: p.modalidad,
    condition: "new",
    free_shipping: "True",
    verbose: "true",
  };
}

/** La consulta de `GET /sites/MLA/listing_prices`, con el peso facturable que devolvió el envío. */
export function consultaDeCargo(p: PedidoDeCotizacion, pesoFacturable: number): Record<string, string> {
  const { listingTypeId, tag } = PUBLICACION_EN_MERCADOLIBRE[p.opcion];
  return {
    price: enPesos(p.precio),
    currency_id: MONEDA,
    category_id: p.categoriaId,
    listing_type_id: listingTypeId,
    logistic_type: p.modalidad,
    shipping_mode: MODO_DE_ENVIO,
    billable_weight: String(pesoFacturable),
    ...(tag ? { tags: tag } : {}),
  };
}

// ── 7. Las filas de la base y el producto como lo ve el panel ───────────────

/** `mercadolibre_cuenta` (una sola fila, id = 1). Los dos tokens no salen nunca del servidor. */
export interface FilaDeCuenta {
  id: number;
  vendedor_id: string;
  apodo: string;
  sitio: string;
  acceso_cifrado: string;
  renovacion_cifrada: string;
  acceso_vence_en: string;
  renovada_en: string | null;
  permisos: string | null;
  vinculada_por: string | null;
  vinculada_en: string;
  estado: EstadoDeLaCuenta;
  estado_motivo: string | null;
  estado_en: string;
  reputacion: ReputacionGuardada | null;
  reputacion_leida_en: string | null;
  modalidad_de_envio: string | null;
  modalidad_leida_en: string | null;
  renovando_hasta: string | null;
  turno_de_renovacion: string | null;
  actualizado_en: string;
}

/** Lo que devuelve `mercadolibre_tomar_turno()`: cero filas si no hay turno, una si se consiguió. */
export interface TurnoDeRenovacion {
  turno: string;
  acceso_cifrado: string;
  renovacion_cifrada: string;
  acceso_vence_en: string;
  estado: EstadoDeLaCuenta;
}

/** `mercadolibre_intentos`. */
export interface FilaDeIntento {
  id: string;
  valor: string;
  usuario_id: string;
  creado_en: string;
  vence_en: string;
  usado_en: string | null;
  resultado: string | null;
}

/** `mercadolibre_ajustes` (una sola fila, id = 1). */
export interface FilaDeAjustes {
  id: number;
  ganancia_objetivo_pct: number;
  ganancia_minima_pct: number;
  tipo_de_publicacion: TipoDePublicacion;
  unidades_de_seguridad: number;
  antiguedad_maxima_horas: number;
  sucursal_de_retiro: SucursalDeAir;
  criterio_fiscal: CriterioFiscal;
  iibb_pct: number;
  otros_impuestos_pct: number;
  embalaje_ars: number;
  publicidad_pct: number;
  actualizado_en: string;
  actualizado_por: string | null;
}

/** Los ajustes como salen por el módulo. `sucursal_de_retiro` se muestra y no se edita: solo Rosario. */
export type AjustesDeMercadoLibre = Omit<FilaDeAjustes, "id" | "actualizado_por">;

/** Los ajustes de una base recién migrada. */
export const AJUSTES_POR_DEFECTO: Omit<AjustesDeMercadoLibre, "actualizado_en"> = {
  ganancia_objetivo_pct: 20,
  ganancia_minima_pct: 10,
  tipo_de_publicacion: "clasica",
  unidades_de_seguridad: 1,
  antiguedad_maxima_horas: 24,
  sucursal_de_retiro: "ros",
  criterio_fiscal: "con_iva",
  iibb_pct: 0,
  otros_impuestos_pct: 0,
  embalaje_ars: 0,
  publicidad_pct: 0,
};

/** De la fila de la base a los ajustes del módulo, con los números como números. */
export function ajustesDeLaFila(fila: Record<string, unknown>): AjustesDeMercadoLibre {
  const n = (clave: keyof typeof AJUSTES_POR_DEFECTO): number => numeroDe(fila[clave]) ?? (AJUSTES_POR_DEFECTO[clave] as number);
  return {
    ganancia_objetivo_pct: n("ganancia_objetivo_pct"),
    ganancia_minima_pct: n("ganancia_minima_pct"),
    tipo_de_publicacion: esTipoDePublicacion(fila.tipo_de_publicacion) ? fila.tipo_de_publicacion : AJUSTES_POR_DEFECTO.tipo_de_publicacion,
    unidades_de_seguridad: n("unidades_de_seguridad"),
    antiguedad_maxima_horas: n("antiguedad_maxima_horas"),
    sucursal_de_retiro: (SUCURSALES_DE_AIR as readonly unknown[]).includes(fila.sucursal_de_retiro) ? (fila.sucursal_de_retiro as SucursalDeAir) : AJUSTES_POR_DEFECTO.sucursal_de_retiro,
    criterio_fiscal: fila.criterio_fiscal === "sin_iva" ? "sin_iva" : "con_iva",
    iibb_pct: n("iibb_pct"),
    otros_impuestos_pct: n("otros_impuestos_pct"),
    embalaje_ars: n("embalaje_ars"),
    publicidad_pct: n("publicidad_pct"),
    actualizado_en: typeof fila.actualizado_en === "string" ? fila.actualizado_en : "",
  };
}

/** Las reglas de la cuenta que salen de los ajustes. */
export function reglasDe(ajustes: AjustesDeMercadoLibre): ReglasDeGanancia {
  return {
    criterio: ajustes.criterio_fiscal,
    iibbPct: ajustes.iibb_pct,
    otrosImpuestosPct: ajustes.otros_impuestos_pct,
    publicidadPct: ajustes.publicidad_pct,
    embalaje: aCentavos(ajustes.embalaje_ars),
    objetivoPct: ajustes.ganancia_objetivo_pct,
    minimaPct: ajustes.ganancia_minima_pct,
  };
}

/** De dónde salió el precio de una lectura. `prueba` es el simulador de "Ver cuenta" y nunca se guarda. */
export type OrigenDelPrecio = "precio_guardado" | "precio_sugerido" | "prueba";

/** `mercadolibre_productos.lectura_pedido`: con qué se le pidió a Mercado Libre la última lectura. */
export interface PedidoGuardado {
  /** La cuenta con la que se leyó: con otra vinculada, los cargos pueden ser otros. */
  vendedor_id: string;
  precio_ars: number;
  categoria_id: string;
  tipo_de_publicacion: TipoDePublicacion;
  opcion_de_cuotas: OpcionDeCuotas;
  listing_type_id: string;
  tag: string | null;
  modalidad: string;
  modo: string;
  /** El parámetro `dimensions` tal cual se mandó. */
  dimensiones: string;
  medidas_de: "categoria" | "categoria_padre";
  envio_gratis: boolean;
  /** El dólar de la tienda al momento de leer. La ganancia se recalcula con el de hoy; este queda para comparar. */
  dolar: number | null;
  origen: OrigenDelPrecio;
  /** Solo con `precio_sugerido`: falso si ningún precio probado llegó al objetivo. */
  converge: boolean | null;
  /** La respuesta del envío, recortada. */
  envio_detalle: unknown;
}

/** `mercadolibre_productos.cargo_detalle`. */
export interface CargoGuardado {
  cargo_pct: number | null;
  costo_fijo_ars: number | null;
  /** La respuesta del cargo, recortada. */
  respuesta: unknown;
}

/** `mercadolibre_productos`. La lectura va entera o no va (lo exige la tabla). */
export interface FilaDeProducto {
  product_id: number;
  categoria_id: string | null;
  categoria_nombre: string | null;
  modelo: string | null;
  tipo_de_publicacion: TipoDePublicacion | null;
  opcion_de_cuotas: OpcionDeCuotas | null;
  precio_ars: number | null;
  lectura_en: string | null;
  lectura_precio_ars: number | null;
  cargo_ars: number | null;
  cargo_detalle: CargoGuardado | null;
  envio_ars: number | null;
  peso_facturable_g: number | null;
  lectura_pedido: PedidoGuardado | null;
  lectura_error: string | null;
  lectura_error_en: string | null;
  /** El último precio sugerido, con su lectura, si se buscó con otro precio ya guardado. */
  sugerencia: LecturaGuardada | null;
  actualizado_en: string;
  actualizado_por: string | null;
}

/** Una lectura recién hecha: el pedido, lo que volvió y de dónde salió el precio. */
export interface LecturaHecha {
  pedido: PedidoDeCotizacion;
  envio: EnvioLeido;
  cargo: CargoLeido;
  dolar: number | null;
  origen: OrigenDelPrecio;
  converge?: boolean | null;
}

export type ColumnasDeLaLectura = Pick<
  FilaDeProducto,
  "lectura_en" | "lectura_precio_ars" | "cargo_ars" | "cargo_detalle" | "envio_ars" | "peso_facturable_g" | "lectura_pedido" | "lectura_error" | "lectura_error_en"
>;

/** Una lectura entera, sin el error: es lo que va en `mercadolibre_productos.sugerencia`. */
export type LecturaGuardada = Omit<ColumnasDeLaLectura, "lectura_error" | "lectura_error_en">;

/** Las columnas de `mercadolibre_productos` que guarda una lectura que salió bien. Borra el error anterior. */
export function columnasDeLaLectura(lectura: LecturaHecha, ahora: Date): ColumnasDeLaLectura {
  const { pedido, envio, cargo } = lectura;
  const publicacion = PUBLICACION_EN_MERCADOLIBRE[pedido.opcion];
  return {
    lectura_en: ahora.toISOString(),
    lectura_precio_ars: aPesos(pedido.precio),
    cargo_ars: aPesos(cargo.cargo),
    cargo_detalle: { cargo_pct: cargo.cargoPct, costo_fijo_ars: cargo.costoFijo === null ? null : aPesos(cargo.costoFijo), respuesta: cargo.detalle },
    envio_ars: aPesos(envio.costo),
    peso_facturable_g: envio.pesoFacturable,
    lectura_pedido: {
      vendedor_id: pedido.vendedorId,
      precio_ars: aPesos(pedido.precio),
      categoria_id: pedido.categoriaId,
      tipo_de_publicacion: publicacion.tipo,
      opcion_de_cuotas: pedido.opcion,
      listing_type_id: publicacion.listingTypeId,
      tag: publicacion.tag,
      modalidad: pedido.modalidad,
      modo: MODO_DE_ENVIO,
      dimensiones: dimensionesDe(pedido.paquete),
      medidas_de: pedido.paquete.medidasDe,
      envio_gratis: true,
      dolar: lectura.dolar,
      origen: lectura.origen,
      converge: lectura.converge ?? null,
      envio_detalle: envio.detalle,
    },
    lectura_error: null,
    lectura_error_en: null,
  };
}

const mismoPrecio = (a: number, b: number): boolean => aCentavos(a) === aCentavos(b);

/**
 * Lo que guarda la búsqueda del precio sugerido. Si el producto ya tiene otro precio elegido va aparte, en
 * `sugerencia`: la lectura de ese precio es la única que hay y sin ella se perdería de vista su ganancia.
 */
export function columnasDelSugerido(encontrado: ColumnasDeLaLectura, precioGuardado: number | null): Partial<FilaDeProducto> {
  if (precioGuardado === null || mismoPrecio(precioGuardado, Number(encontrado.lectura_precio_ars))) return { ...encontrado, sugerencia: null };
  const { lectura_error, lectura_error_en, ...sugerencia } = encontrado;
  return { sugerencia, lectura_error, lectura_error_en };
}

/**
 * Al elegir el precio sugerido, o al borrar el que había, la lectura del sugerido pasa a ser la del producto: así su
 * ganancia se ve sin volver a leer los cargos.
 */
export function conLaSugerencia(guardado: FilaDeProducto | null, columnas: Partial<FilaDeProducto>): Partial<FilaDeProducto> {
  const sugerencia = guardado?.sugerencia;
  const precio = columnas.precio_ars;
  if (!sugerencia || precio === undefined || (precio !== null && !mismoPrecio(precio, Number(sugerencia.lectura_precio_ars)))) return columnas;
  return { ...columnas, ...sugerencia, sugerencia: null };
}

/** Las columnas que guarda una lectura que falló: la lectura anterior queda con su fecha. El mensaje va sin secretos y corto. */
export function columnasDelError(mensaje: string, ahora: Date): Pick<FilaDeProducto, "lectura_error" | "lectura_error_en"> {
  return { lectura_error: tachar(mensaje).slice(0, 500), lectura_error_en: ahora.toISOString() };
}

/**
 * al_dia: la lectura es de lo que el producto tiene hoy. de_otro_precio: se leyó a un precio que no es el guardado, o
 * a uno que después se borró. de_otros_datos: cambió la cuenta vinculada o su modalidad, la categoría, el tipo, las
 * cuotas o el paquete desde que se leyó.
 * En los dos últimos casos no se calcula la ganancia: hay que leer los cargos de nuevo.
 */
export type EstadoDeLaLectura = "al_dia" | "de_otro_precio" | "de_otros_datos";

/** Con qué se cotizaría hoy un producto, para comparar con lo que se mandó en una lectura. */
interface DatosDeHoy {
  vendedorId: string | null;
  categoriaId: string | null;
  opcion: OpcionDeCuotas;
  modalidad: string | null;
  dimensiones: string | null;
}

const seLeyoConLosDatosDeHoy = (pedido: PedidoGuardado, hoy: DatosDeHoy): boolean =>
  pedido.vendedor_id === hoy.vendedorId && pedido.categoria_id === hoy.categoriaId && pedido.opcion_de_cuotas === hoy.opcion && pedido.modalidad === hoy.modalidad && pedido.dimensiones === hoy.dimensiones;

export function estadoDeLaLectura(guardado: Pick<FilaDeProducto, "precio_ars" | "lectura_precio_ars" | "lectura_pedido">, hoy: DatosDeHoy): EstadoDeLaLectura {
  const pedido = guardado.lectura_pedido;
  if (!pedido || !seLeyoConLosDatosDeHoy(pedido, hoy)) return "de_otros_datos";
  const precio = numeroDe(guardado.precio_ars);
  const leido = numeroDe(guardado.lectura_precio_ars);
  // Sin precio elegido vale el sugerido, pero no uno que se eligió a mano y después se borró.
  if (precio === null && pedido.origen !== "precio_sugerido") return "de_otro_precio";
  if (precio !== null && (leido === null || aCentavos(precio) !== aCentavos(leido))) return "de_otro_precio";
  return "al_dia";
}

/** Lo que hace falta de la fila de AIR en `product_suppliers`. */
export interface FilaDeAirParaMercadoLibre {
  external_id: string | null;
  /** El precio de AIR con el impuesto interno ya sumado, sin IVA, en `source_currency`. */
  source_cost_price: number | null;
  source_currency: string | null;
  impuesto_interno: number | null;
  impuesto_interno_alicuota: number | null;
  stock_por_deposito: unknown;
  stock_reserved: number | null;
  price_multiplier: number | null;
  active: boolean | null;
  last_synced_at: string | null;
}

export type MotivoSinCosto = "falta_leer_air" | "sin_costo" | "sin_dolar";

/**
 * El costo de AIR para la cuenta, desde su fila: `source_cost_price` menos `impuesto_interno`, en la moneda de la
 * fila. Usa el precio original y no `cost_price`, que para un artículo en pesos ya pasó por la cotización de AIR.
 * No aplica `price_multiplier` ni `products.supplier_multiplier`.
 */
export function costoDeLaFila(
  fila: Pick<FilaDeAirParaMercadoLibre, "source_cost_price" | "source_currency" | "impuesto_interno" | "stock_por_deposito">,
  ivaPct: number | null | undefined,
  dolar: number | null | undefined,
): { ok: true; costo: CostoDeAir } | { ok: false; motivo: MotivoSinCosto } {
  if (faltaLeerAir(fila)) return { ok: false, motivo: "falta_leer_air" };
  const conInterno = numeroDe(fila.source_cost_price);
  const interno = numeroDe(fila.impuesto_interno) ?? 0;
  if (conInterno === null || !(conInterno > 0) || interno < 0) return { ok: false, motivo: "sin_costo" };
  // En diezmilésimos, que es la precisión de las dos columnas: la resta no deja decimales sueltos.
  const articulo = (Math.round(conInterno * 10_000) - Math.round(interno * 10_000)) / 10_000;
  if (!(articulo > 0)) return { ok: false, motivo: "sin_costo" };
  const moneda = fila.source_currency === "ARS" ? "ARS" : "USD";
  const cotizacion = positivo(dolar) ? dolar : null;
  if (moneda === "USD" && cotizacion === null) return { ok: false, motivo: "sin_dolar" };
  const iva = numeroDe(ivaPct);
  return { ok: true, costo: { costo: articulo, interno, moneda, ivaPct: iva !== null && iva >= 0 ? iva : IVA_POR_DEFECTO_PCT, dolar: cotizacion } };
}

/** La cuenta como sale por el módulo: en pesos con centavos, para que los términos sumen "Te queda". */
export interface GananciaDelPanel {
  criterio: CriterioFiscal;
  estado: EstadoDeGanancia;
  /** El precio de venta al que se hizo la cuenta, final con IVA. */
  precio_ars: number;
  ingreso_ars: number;
  cargo_ars: number;
  envio_ars: number;
  impuestos_ars: number;
  publicidad_ars: number;
  costo_ars: number;
  embalaje_ars: number;
  /** "Te queda": ingreso menos todo lo demás. Negativo si pierde. */
  ganancia_ars: number;
  /** Sobre el ingreso, con dos decimales y cortado hacia abajo: 19,96 no se muestra como 20. */
  ganancia_pct: number;
}

export function gananciaDelPanel(precio: Centavos, g: Ganancia): GananciaDelPanel {
  return {
    criterio: g.criterio,
    estado: g.estado,
    precio_ars: aPesos(precio),
    ingreso_ars: aPesos(g.ingreso),
    cargo_ars: aPesos(g.cargo),
    envio_ars: aPesos(g.envio),
    impuestos_ars: aPesos(g.impuestos),
    publicidad_ars: aPesos(g.publicidad),
    costo_ars: aPesos(g.costo),
    embalaje_ars: aPesos(g.embalaje),
    ganancia_ars: aPesos(g.ganancia),
    ganancia_pct: g.gananciaPct,
  };
}

/** La última lectura de cargos de un producto, como sale por el módulo. */
export interface LecturaDelPanel {
  leida_en: string;
  /** El precio al que se leyó. */
  precio_ars: number;
  cargo_ars: number;
  cargo_pct: number | null;
  costo_fijo_ars: number | null;
  envio_ars: number;
  peso_facturable_g: number;
  origen: OrigenDelPrecio;
  /** Solo con `precio_sugerido`: falso si ningún precio probado llegó al objetivo. */
  converge: boolean | null;
  estado: EstadoDeLaLectura;
}

export type MotivoSinGanancia = MotivoSinCosto | "sin_lectura" | "sin_modalidad" | "lectura_de_otro_precio" | "lectura_de_otros_datos";

export const NOMBRES_DE_MOTIVOS: Record<MotivoSinGanancia, string> = {
  falta_leer_air: "Falta leer AIR",
  sin_costo: "AIR no informa el costo",
  sin_dolar: "Falta la cotización del dólar",
  sin_lectura: "Faltan leer los cargos",
  sin_modalidad: "Falta la modalidad de envío de la cuenta de Mercado Libre: vinculá la cuenta o, si ya está vinculada, leé los cargos",
  lectura_de_otro_precio: "Los cargos se leyeron a otro precio: leelos de nuevo",
  lectura_de_otros_datos: "Cambiaron los datos desde la última lectura: leé los cargos de nuevo",
};

/** Lo que el servidor junta de la base para armar un producto. */
export interface DatosDelProducto {
  producto: {
    id: number;
    nombre: string;
    sku: string | null;
    marca: string | null;
    imagen: string | null;
    /** Cuántas fotos reales tiene. */
    fotos: number;
    /** `specs.ean` ya pasado por `gtinValido`. */
    codigoDeBarras: string | null;
    /** `products.weight_kg`. */
    pesoKg: number | null;
    /** `products.iva_rate`. */
    ivaPct: number | null;
    /** `products.stock_reserved`. */
    stockReservado: number | null;
    /** `products.supplier_multiplier`: no se aplica, solo se avisa si no vale 1. */
    multiplicador: number | null;
  };
  /** La fila de AIR en `product_suppliers`. */
  fila: FilaDeAirParaMercadoLibre;
  /** Las medidas de la categoría del producto o de su categoría padre; nulo si no hay. */
  medidas: MedidasDeEnvio | null;
  /** La fila de `mercadolibre_productos`, si existe. */
  guardado: FilaDeProducto | null;
}

/** Lo que vale para todos los productos de una misma respuesta. */
export interface ContextoDeLosProductos {
  ajustes: AjustesDeMercadoLibre;
  /** `dolar_vigente()`. */
  dolar: number | null;
  /** `mercadolibre_cuenta.vendedor_id`; nulo si no hay cuenta. */
  vendedorId: string | null;
  /** `mercadolibre_cuenta.modalidad_de_envio`; nula si no hay cuenta o todavía no se leyó. */
  modalidad: string | null;
  ahora: Date;
}

/** El precio que se buscó para llegar al objetivo. */
export interface SugeridoDelPanel {
  precio_ars: number;
  leido_en: string;
  /** Si al buscarlo llegó al objetivo de ese momento. */
  converge: boolean;
  /** La cuenta a ese precio con el dólar y los ajustes de hoy: es la que dice si todavía sirve (`cumple`). */
  ganancia: GananciaDelPanel;
}

/** Un producto de AIR como lo ve el panel en Publicaciones y ganancia. Solo sale por recursos de administrador. */
export interface ProductoDeMercadoLibre {
  product_id: number;
  nombre: string;
  sku: string | null;
  marca: string | null;
  imagen: string | null;
  codigo_de_air: string | null;
  air: {
    estado: EstadoDeAir;
    /** `last_synced_at` de la fila: la fecha del dato de AIR. */
    leido_en: string | null;
    moneda: "USD" | "ARS" | null;
    /** Costo sin IVA ni interno, en `moneda`. */
    costo: number | null;
    impuesto_interno: number | null;
    /** El costo en pesos como entra en la cuenta, con el dólar de hoy y el criterio fiscal de los ajustes. */
    costo_ars: number | null;
    /** Verdadero si `price_multiplier` o `supplier_multiplier` no valen 1: la cuenta no los aplica y la pantalla lo avisa. */
    multiplicador_distinto_de_uno: boolean;
  };
  stock: {
    publicable: number;
    en_la_sucursal: number | null;
    reservado: number;
  };
  faltantes: Faltante[];
  se_puede_cotizar: boolean;
  categoria_id: string | null;
  categoria_nombre: string | null;
  modelo: string | null;
  /** El tipo y las cuotas con que se cotiza: los del producto o los de los ajustes. */
  tipo_de_publicacion: TipoDePublicacion;
  opcion_de_cuotas: OpcionDeCuotas;
  /** Verdadero si el producto no eligió y vale el tipo de los ajustes. */
  publicacion_por_defecto: boolean;
  /** El precio de venta guardado para Mercado Libre. Nulo: todavía no se eligió. */
  precio_ars: number | null;
  /** El paquete con que se cotiza. Las medidas son las de la categoría: estimadas. Nulo si falta el peso o las medidas. */
  paquete: { peso_g: number; alto_cm: number; ancho_cm: number; largo_cm: number; medidas_de: "categoria" | "categoria_padre" } | null;
  lectura: LecturaDelPanel | null;
  /** El último intento de lectura que falló, si no hubo una lectura buena después. */
  lectura_error: { mensaje: string; en: string | null } | null;
  /** La cuenta al precio de la lectura. Nula si no se puede hacer: `sin_ganancia` dice por qué. */
  ganancia: GananciaDelPanel | null;
  sin_ganancia: MotivoSinGanancia | null;
  /** Nulo si no se buscó, si se buscó con otros datos o si ya es el precio guardado. */
  sugerido: SugeridoDelPanel | null;
}

/**
 * Arma un producto para el panel con lo leído de la base. La ganancia se recalcula cada vez con el dólar y los
 * ajustes de hoy; el cargo y el envío son los de la última lectura, con su fecha.
 */
export function armarProducto(datos: DatosDelProducto, contexto: ContextoDeLosProductos): ProductoDeMercadoLibre {
  const { producto, fila, medidas, guardado } = datos;
  const { ajustes } = contexto;
  const publicacion = publicacionElegida(guardado, ajustes);
  const paquete = paqueteDe(producto.pesoKg, medidas);
  const faltantes = faltantesDe({
    codigoDeBarras: producto.codigoDeBarras,
    fotos: producto.fotos,
    pesoKg: producto.pesoKg,
    medidas,
    marca: producto.marca,
    modelo: guardado?.modelo ?? null,
    categoriaId: guardado?.categoria_id ?? null,
  });
  const stock = stockPublicable({
    stockPorDeposito: fila.stock_por_deposito,
    impuestoInterno: fila.impuesto_interno,
    sucursal: ajustes.sucursal_de_retiro,
    reservadoEnLaTienda: producto.stockReservado,
    reservadoEnLaFila: fila.stock_reserved,
    unidadesDeSeguridad: ajustes.unidades_de_seguridad,
    ultimaLectura: fila.last_synced_at,
    antiguedadMaximaHoras: ajustes.antiguedad_maxima_horas,
    activa: fila.active,
    ahora: contexto.ahora,
  });
  const costo = costoDeLaFila(fila, producto.ivaPct, contexto.dolar);
  const distintoDeUno = (m: number | null) => numeroDe(m) !== null && Math.abs((numeroDe(m) as number) - 1) > 1e-9;

  const hoy: DatosDeHoy = {
    vendedorId: contexto.vendedorId,
    categoriaId: guardado?.categoria_id ?? null,
    opcion: publicacion.opcion,
    modalidad: contexto.modalidad,
    dimensiones: paquete ? dimensionesDe(paquete) : null,
  };
  /** La cuenta con los cargos de una lectura y todo lo demás de hoy. */
  const cuentaCon = (l: LecturaGuardada, suCosto: CostoDeAir): GananciaDelPanel => {
    const precio = aCentavos(numeroDe(l.lectura_precio_ars) ?? 0);
    const cargos = { cargo: aCentavos(numeroDe(l.cargo_ars) ?? 0), envio: aCentavos(numeroDe(l.envio_ars) ?? 0) };
    return gananciaDelPanel(precio, calcularGanancia({ ...reglasDe(ajustes), precio, ...cargos, costo: suCosto }));
  };

  let lectura: LecturaDelPanel | null = null;
  if (guardado && guardado.lectura_en && guardado.lectura_pedido) {
    lectura = {
      leida_en: guardado.lectura_en,
      precio_ars: numeroDe(guardado.lectura_precio_ars) ?? 0,
      cargo_ars: numeroDe(guardado.cargo_ars) ?? 0,
      cargo_pct: numeroDe(guardado.cargo_detalle?.cargo_pct),
      costo_fijo_ars: numeroDe(guardado.cargo_detalle?.costo_fijo_ars),
      envio_ars: numeroDe(guardado.envio_ars) ?? 0,
      peso_facturable_g: numeroDe(guardado.peso_facturable_g) ?? 0,
      origen: guardado.lectura_pedido.origen === "precio_sugerido" ? "precio_sugerido" : "precio_guardado",
      converge: typeof guardado.lectura_pedido.converge === "boolean" ? guardado.lectura_pedido.converge : null,
      estado: estadoDeLaLectura(guardado, hoy),
    };
  }

  let ganancia: GananciaDelPanel | null = null;
  let sinGanancia: MotivoSinGanancia | null = null;
  if (costo.ok === false) sinGanancia = costo.motivo;
  else if (!lectura || !guardado) sinGanancia = "sin_lectura";
  // Sin cuenta no hay modalidad con qué comparar la lectura: no es que haya cambiado un dato del producto.
  else if (contexto.modalidad === null) sinGanancia = "sin_modalidad";
  else if (lectura.estado === "de_otro_precio") sinGanancia = "lectura_de_otro_precio";
  else if (lectura.estado === "de_otros_datos") sinGanancia = "lectura_de_otros_datos";
  else ganancia = cuentaCon(guardado, costo.costo);

  const precioGuardado = numeroDe(guardado?.precio_ars);
  const buscado = guardado?.sugerencia ?? (guardado?.lectura_pedido?.origen === "precio_sugerido" ? guardado : null);
  let sugerido: SugeridoDelPanel | null = null;
  if (buscado?.lectura_en && buscado.lectura_pedido && costo.ok && contexto.modalidad !== null && seLeyoConLosDatosDeHoy(buscado.lectura_pedido, hoy)) {
    const suGanancia = cuentaCon(buscado, costo.costo);
    if (precioGuardado === null || !mismoPrecio(precioGuardado, suGanancia.precio_ars)) {
      sugerido = { precio_ars: suGanancia.precio_ars, leido_en: buscado.lectura_en, converge: buscado.lectura_pedido.converge !== false, ganancia: suGanancia };
    }
  }

  return {
    product_id: producto.id,
    nombre: producto.nombre,
    sku: producto.sku,
    marca: producto.marca,
    imagen: producto.imagen,
    codigo_de_air: fila.external_id,
    air: {
      estado: stock.estado,
      leido_en: fila.last_synced_at,
      moneda: costo.ok ? costo.costo.moneda : null,
      costo: costo.ok ? costo.costo.costo : null,
      impuesto_interno: costo.ok ? costo.costo.interno : null,
      costo_ars: costo.ok ? aPesos(costoDeAirEnPesos(costo.costo, ajustes.criterio_fiscal)) : null,
      multiplicador_distinto_de_uno: distintoDeUno(fila.price_multiplier) || distintoDeUno(producto.multiplicador),
    },
    stock: { publicable: stock.publicable, en_la_sucursal: stock.enLaSucursal, reservado: stock.reservado },
    faltantes,
    se_puede_cotizar: sePuedeCotizar(faltantes) && costo.ok && contexto.modalidad !== null,
    categoria_id: guardado?.categoria_id ?? null,
    categoria_nombre: guardado?.categoria_nombre ?? null,
    modelo: guardado?.modelo ?? null,
    tipo_de_publicacion: publicacion.tipo,
    opcion_de_cuotas: publicacion.opcion,
    publicacion_por_defecto: publicacion.porDefecto,
    precio_ars: precioGuardado,
    paquete: paquete ? { peso_g: paquete.pesoGramos, alto_cm: paquete.altoCm, ancho_cm: paquete.anchoCm, largo_cm: paquete.largoCm, medidas_de: paquete.medidasDe } : null,
    lectura,
    lectura_error: guardado?.lectura_error ? { mensaje: guardado.lectura_error, en: guardado.lectura_error_en } : null,
    ganancia,
    sin_ganancia: sinGanancia,
    sugerido,
  };
}

// ── 8. El contrato del módulo ───────────────────────────────────────────────
//
// /api/tienda?modulo=mercadolibre&recurso=…  Todas las respuestas usan ok y fail de api/_shared/http.ts:
//   éxito  → { ok: true, data: <Respuesta…> }
//   error  → { ok: false, error: <mensaje para mostrar>, details: { codigo: <CodigoDeError>, … } }
// Todos los recursos exigen administrador, salvo retorno (público, protegido por el state y la cookie; responde solo
// una redirección) y mantener (la base con su clave de un solo uso, o un administrador).

/** Los errores del módulo: el estado HTTP y el mensaje. `{dominio}` se reemplaza en `errorDelModulo`. */
export const ERRORES = {
  solo_administradores: { estado: 403, mensaje: "Solo para administradores" },
  llamada_invalida: { estado: 401, mensaje: "La llamada no es válida." },
  recurso_desconocido: { estado: 404, mensaje: "No existe ese recurso de Mercado Libre." },
  falta_configurar: { estado: 503, mensaje: "Falta configurar Mercado Libre: cargá MERCADOLIBRE_APP_ID, MERCADOLIBRE_CLIENT_SECRET y MERCADOLIBRE_CLAVE_DE_CIFRADO en Vercel." },
  falta_la_direccion: { estado: 503, mensaje: "Falta VITE_SITE_URL: la tienda no sabe su propia dirección para volver de Mercado Libre." },
  otro_dominio: { estado: 409, mensaje: "Abrí el panel en {dominio} para vincular." },
  sin_cuenta: { estado: 409, mensaje: "Todavía no hay una cuenta de Mercado Libre vinculada." },
  cuenta_caida: { estado: 409, mensaje: "La conexión con Mercado Libre se cayó: vinculá la cuenta de nuevo desde Ajustes." },
  aplicacion_bloqueada: { estado: 409, mensaje: "Mercado Libre no está aceptando la aplicación de Teqo. Vincular de nuevo no lo arregla: hay que revisar la aplicación en Mercado Libre." },
  sin_modalidad: { estado: 409, mensaje: "Todavía no se leyó la modalidad de envío de la cuenta: sin eso no se cotiza ningún producto." },
  datos_invalidos: { estado: 400, mensaje: "Revisá los datos." },
  producto_desconocido: { estado: 404, mensaje: "Ese producto no existe o no es de AIR." },
  no_se_puede_cotizar: { estado: 409, mensaje: "A este producto le faltan datos para leer los cargos." },
  ningun_precio_alcanza: { estado: 409, mensaje: "Con estos costos ningún precio deja la ganancia objetivo." },
  mercadolibre_no_responde: { estado: 502, mensaje: "Mercado Libre no respondió. Probá de nuevo en unos minutos." },
  mercadolibre_rechazo: { estado: 502, mensaje: "Mercado Libre rechazó el pedido." },
  respuesta_inesperada: { estado: 502, mensaje: "Mercado Libre respondió algo que no esperábamos." },
  error: { estado: 500, mensaje: "No se pudo completar el pedido." },
} as const;
export type CodigoDeError = keyof typeof ERRORES;

/** El cuerpo de un error del módulo. */
export interface ErrorDelModulo {
  ok: false;
  error: string;
  details: { codigo: CodigoDeError } & Record<string, unknown>;
}

/**
 * Lo que hay que pasarle a `fail(res, error, estado, details)`. `mensaje` reemplaza al de la tabla cuando hace
 * falta decir algo más preciso (qué campo revisar, qué le falta al producto); nunca lleva un token ni un costo.
 */
export function errorDelModulo(codigo: CodigoDeError, extra: { mensaje?: string; dominio?: string } & Record<string, unknown> = {}): { estado: number; error: string; details: ErrorDelModulo["details"] } {
  const { mensaje, ...resto } = extra;
  const base: string = ERRORES[codigo].mensaje;
  const error = mensaje ?? base.replace("{dominio}", typeof extra.dominio === "string" ? extra.dominio : "el dominio de la tienda");
  return { estado: ERRORES[codigo].estado, error, details: { ...resto, codigo } };
}

/** Cómo se nombra en el panel cada campo de un pedido: a la persona no le sirve el nombre de la columna. */
const NOMBRES_DE_CAMPOS: Record<string, string> = {
  product_id: "el producto",
  product_ids: "los productos",
  precio: "qué precio se lee",
  categoria_id: "la categoría",
  categoria_nombre: "el nombre de la categoría",
  modelo: "el modelo",
  tipo_de_publicacion: "el tipo de publicación",
  opcion_de_cuotas: "las cuotas",
  precio_ars: "el precio",
  ganancia_objetivo_pct: "la ganancia objetivo",
  ganancia_minima_pct: "la ganancia mínima",
  unidades_de_seguridad: "las unidades de seguridad",
  antiguedad_maxima_horas: "la antigüedad máxima del stock",
  criterio_fiscal: "el criterio de la cuenta",
  iibb_pct: "Ingresos Brutos",
  otros_impuestos_pct: "los otros impuestos",
  embalaje_ars: "el embalaje",
  publicidad_pct: "la publicidad",
};
const revisar = (campo: string | number | undefined, problema: string) => `Revisá ${NOMBRES_DE_CAMPOS[String(campo)] ?? "los datos"}: ${problema}`;

/** "Revisá el precio: tiene que ser mayor a cero", con el primer problema de una validación. */
export function mensajeDeValidacion(error: z.ZodError): string {
  const primero = error.issues[0];
  if (!primero) return ERRORES.datos_invalidos.mensaje;
  return revisar(primero.path[0], primero.message);
}

/** Un pedido con solo los campos que se nombran. Los mensajes van en español también si el cuerpo no es un objeto. */
const pedidoCon = <Campos extends z.ZodRawShape>(campos: Campos, siSobra = "hay un campo que no va") =>
  z.object(campos, { required_error: "falta el pedido", invalid_type_error: "el pedido tiene que ser un objeto" }).strict(siSobra);
const numero = (nombre: string) => z.number({ required_error: `falta ${nombre}`, invalid_type_error: "tiene que ser un número" }).finite("tiene que ser un número");
const porcentaje = (maximo: number) =>
  numero("el porcentaje").min(0, "no puede ser negativo").max(maximo, `no puede pasar de ${String(maximo).replace(".", ",")}`).multipleOf(0.01, "lleva hasta dos decimales");
const idDeProducto = z
  .number({ required_error: "falta el producto", invalid_type_error: "tiene que ser el número del producto" })
  .int("tiene que ser el número del producto")
  .positive("tiene que ser el número del producto")
  // El tope es el de la columna: un número más grande haría fallar las consultas.
  .max(2_147_483_647, "tiene que ser el número del producto");
const pesos = numero("el importe").max(999_999_999.99, "es demasiado grande").multipleOf(0.01, "lleva hasta dos decimales");
const precioDeVenta = pesos.min(0.01, "tiene que ser mayor a cero");
const tipoDePublicacion = z.enum(TIPOS_DE_PUBLICACION, { errorMap: () => ({ message: "tiene que ser clasica o premium" }) });
const opcionDeCuotas = z.enum(OPCIONES_DE_CUOTAS, { errorMap: () => ({ message: "no es una opción de cuotas que exista" }) });

// cuenta (GET) ─ sin pedido.

/** La cuenta como la muestra Ajustes. Nunca trae los tokens, ni cifrados. */
export interface CuentaDelPanel {
  estado: EstadoDeLaCuenta;
  /** Un código propio de por qué quedó así (por ejemplo `invalid_grant`); nulo si está vinculada. */
  estado_motivo: string | null;
  estado_en: string;
  vendedor_id: string;
  apodo: string;
  sitio: string;
  vinculada_en: string;
  renovada_en: string | null;
  /** Los permisos que devolvió Mercado Libre. */
  permisos: string[];
  reputacion: ReputacionGuardada | null;
  reputacion_leida_en: string | null;
  modalidad_de_envio: string | null;
  modalidad_leida_en: string | null;
}

/** De la fila a lo que sale por el módulo: la lista de campos es cerrada, así un token no puede salir por descuido. */
export function cuentaDelPanel(fila: FilaDeCuenta): CuentaDelPanel {
  return {
    estado: fila.estado,
    estado_motivo: fila.estado_motivo,
    estado_en: fila.estado_en,
    vendedor_id: fila.vendedor_id,
    apodo: fila.apodo,
    sitio: fila.sitio,
    vinculada_en: fila.vinculada_en,
    renovada_en: fila.renovada_en,
    permisos: (fila.permisos ?? "").split(/\s+/).filter(Boolean),
    reputacion: fila.reputacion,
    reputacion_leida_en: fila.reputacion_leida_en,
    modalidad_de_envio: fila.modalidad_de_envio,
    modalidad_leida_en: fila.modalidad_leida_en,
  };
}

/** Lo que queda en `tienda_tareas` (clave CLAVE_DE_LA_TAREA) y lo que responde mantener. Nunca un mensaje crudo de Mercado Libre. */
export interface CorridaDeMantener {
  corrio_en: string;
  ok: boolean;
  /** Un código propio, de ERRORES. Nulo si salió bien. */
  error: CodigoDeError | null;
  disparada_por: "base" | "panel";
}

export interface RespuestaDeCuenta {
  /** Falso si falta alguna de las tres variables obligatorias. */
  configurado: boolean;
  /** Los nombres de las variables que faltan. Nunca sus valores. */
  faltan: string[];
  /** La dirección que hay que registrar en la aplicación de Mercado Libre. Nula si falta VITE_SITE_URL. */
  direccion_de_retorno: string | null;
  /** El dominio desde el que hay que abrir el panel para vincular. */
  dominio_para_vincular: string | null;
  /** Nula: no hay cuenta vinculada. */
  cuenta: CuentaDelPanel | null;
  ultimo_intento: IntentoDelPanel | null;
  ultima_corrida: CorridaDeMantener | null;
}

// vincular (POST) ─ pedido {}.
export const esquemaDeVincular = pedidoCon({});
export interface RespuestaDeVincular {
  /** La dirección de Mercado Libre a la que tiene que ir el navegador. */
  direccion: string;
}

// retorno (GET, público) ─ consulta: code, state (y error, si Mercado Libre rechazó). Responde 302 a DESTINO_DEL_RETORNO.

// desvincular (POST) ─ pedido {}.
export const esquemaDeDesvincular = pedidoCon({});
export interface RespuestaDeDesvincular {
  desvinculada: true;
  /** Falso si Mercado Libre no confirmó la baja del permiso: los tokens se borran igual. */
  revocada_en_mercadolibre: boolean;
}

// ajustes (GET, PATCH)

const camposDeAjustes = {
  ganancia_objetivo_pct: porcentaje(99.99),
  ganancia_minima_pct: porcentaje(99.99),
  tipo_de_publicacion: tipoDePublicacion,
  unidades_de_seguridad: numero("las unidades").int("va sin decimales").min(0, "no puede ser negativo").max(1000, "no puede pasar de 1000"),
  antiguedad_maxima_horas: numero("las horas").int("va sin decimales").min(1, "va de 1 a 168 horas").max(168, "va de 1 a 168 horas"),
  criterio_fiscal: z.enum(CRITERIOS_FISCALES, { errorMap: () => ({ message: "tiene que ser con_iva o sin_iva" }) }),
  iibb_pct: porcentaje(100),
  otros_impuestos_pct: porcentaje(100),
  embalaje_ars: pesos.min(0, "no puede ser negativo"),
  publicidad_pct: porcentaje(100),
};

/** El pedido de PATCH ajustes: cualquier subconjunto de los ajustes editables. `sucursal_de_retiro` no se edita. */
export const esquemaDeAjustes = pedidoCon(camposDeAjustes, "hay un campo que no es un ajuste")
  .partial()
  .refine((cambios) => Object.keys(cambios).length > 0, "no hay nada para cambiar");
export type CambiosDeAjustes = z.infer<typeof esquemaDeAjustes>;

/**
 * Valida el pedido de PATCH ajustes contra los ajustes guardados: la mínima no puede pasar el objetivo, también
 * cuando se cambia uno solo de los dos. Devuelve los ajustes como quedan y solo las columnas que cambian.
 */
export function validarAjustes(actuales: AjustesDeMercadoLibre, cuerpo: unknown): { ok: true; ajustes: AjustesDeMercadoLibre; cambios: CambiosDeAjustes } | { ok: false; error: string } {
  const leido = esquemaDeAjustes.safeParse(cuerpo ?? {});
  if (!leido.success) return { ok: false, error: mensajeDeValidacion(leido.error) };
  const ajustes: AjustesDeMercadoLibre = { ...actuales, ...leido.data };
  if (ajustes.ganancia_minima_pct > ajustes.ganancia_objetivo_pct) return { ok: false, error: revisar("ganancia_minima_pct", "no puede ser mayor que la ganancia objetivo") };
  return { ok: true, ajustes, cambios: leido.data };
}

export interface RespuestaDeAjustes {
  ajustes: AjustesDeMercadoLibre;
}

// productos (GET) ─ sin pedido.
export interface RespuestaDeProductos {
  productos: ProductoDeMercadoLibre[];
  ajustes: AjustesDeMercadoLibre;
  /** El dólar de la tienda con que se hizo la cuenta. */
  dolar: number | null;
  /** `sin_vincular` y `falta_configurar` no impiden ver los productos: solo no se pueden leer cargos. */
  conexion: EstadoDeLaCuenta | "sin_vincular" | "falta_configurar";
  modalidad_de_envio: string | null;
}

// producto (PATCH)

/** El pedido de PATCH producto: el producto y lo que cambia. Un nulo borra el dato. */
export const esquemaDeProducto = pedidoCon(
  {
    product_id: idDeProducto,
    categoria_id: z.string({ invalid_type_error: "tiene que ser un código de categoría" }).trim().regex(FORMA_DE_LA_CATEGORIA, "tiene que ser un código de categoría de Mercado Libre, como MLA1652").nullable().optional(),
    categoria_nombre: z.string({ invalid_type_error: "tiene que ser un texto" }).trim().min(1, "no puede quedar vacío").max(200, "es demasiado largo").nullable().optional(),
    modelo: z.string({ invalid_type_error: "tiene que ser un texto" }).trim().min(1, "no puede quedar vacío").max(120, "es demasiado largo").nullable().optional(),
    tipo_de_publicacion: tipoDePublicacion.nullable().optional(),
    opcion_de_cuotas: opcionDeCuotas.nullable().optional(),
    precio_ars: precioDeVenta.nullable().optional(),
  },
  "hay un campo que no se puede guardar",
).refine((cambios) => Object.keys(cambios).length > 1, "no hay nada para cambiar");
export type CambiosDelProducto = z.infer<typeof esquemaDeProducto>;

export type ColumnasDelProducto = Partial<Pick<FilaDeProducto, "categoria_id" | "categoria_nombre" | "modelo" | "tipo_de_publicacion" | "opcion_de_cuotas" | "precio_ars">>;

/**
 * Valida el pedido de PATCH producto contra lo guardado y devuelve las columnas a escribir. Si cambia el tipo de
 * publicación y no llega una opción de cuotas, la opción vuelve a la de por defecto de ese tipo. Una opción que no
 * es del tipo se rechaza, igual que una opción sin tipo (la tabla tampoco la acepta). Si cambia la categoría y no
 * llega su nombre, el nombre anterior se borra: era el de la otra.
 */
export function validarProducto(guardado: Pick<FilaDeProducto, "categoria_id" | "tipo_de_publicacion" | "opcion_de_cuotas"> | null, cuerpo: unknown): { ok: true; productId: number; columnas: ColumnasDelProducto } | { ok: false; error: string } {
  const leido = esquemaDeProducto.safeParse(cuerpo ?? {});
  if (!leido.success) return { ok: false, error: mensajeDeValidacion(leido.error) };
  const { product_id, ...cambios } = leido.data;
  const columnas: ColumnasDelProducto = { ...cambios };
  const cambiaLaCategoria = cambios.categoria_id !== undefined && cambios.categoria_id !== (guardado?.categoria_id ?? null);
  if (cambios.categoria_id === null || (cambiaLaCategoria && cambios.categoria_nombre === undefined)) columnas.categoria_nombre = null;

  const cambiaElTipo = cambios.tipo_de_publicacion !== undefined && cambios.tipo_de_publicacion !== (guardado?.tipo_de_publicacion ?? null);
  const tipo = cambios.tipo_de_publicacion !== undefined ? cambios.tipo_de_publicacion : (guardado?.tipo_de_publicacion ?? null);
  if (cambiaElTipo && cambios.opcion_de_cuotas === undefined) columnas.opcion_de_cuotas = null;
  const opcion = columnas.opcion_de_cuotas !== undefined ? columnas.opcion_de_cuotas : (guardado?.opcion_de_cuotas ?? null);
  if (opcion !== null) {
    if (tipo === null) return { ok: false, error: revisar("opcion_de_cuotas", "primero elegí el tipo de publicación") };
    if (PUBLICACION_EN_MERCADOLIBRE[opcion].tipo !== tipo) return { ok: false, error: revisar("opcion_de_cuotas", `no es una opción de la publicación ${NOMBRES_DE_TIPOS[tipo]}`) };
  }
  return { ok: true, productId: product_id, columnas };
}

export interface RespuestaDeProducto {
  producto: ProductoDeMercadoLibre;
  /** El dólar con que se hizo la cuenta: si no es el de la lista que está en pantalla, hay que releerla. */
  dolar: number | null;
}

// cotizar (POST) ─ "Leer cargos".

/**
 * El pedido de POST cotizar. `precio`: con `guardado` (por defecto) se lee al precio guardado del producto y, si
 * no tiene, se busca el sugerido; con `sugerido` se busca siempre el precio sugerido, y si ya hay otro precio guardado
 * el resultado va aparte (`sugerido`) sin tocar su lectura. El precio guardado no cambia nunca solo.
 */
export const esquemaDeCotizar = pedidoCon({
  product_ids: z
    .array(idDeProducto, { required_error: "faltan los productos", invalid_type_error: "tiene que ser una lista de productos" })
    .min(1, "elegí por lo menos un producto")
    .max(MAXIMO_POR_LECTURA, `van hasta ${MAXIMO_POR_LECTURA} productos por vez`),
  precio: z.enum(["guardado", "sugerido"], { errorMap: () => ({ message: "tiene que ser guardado o sugerido" }) }).optional(),
});
export type PedidoDeCotizar = z.infer<typeof esquemaDeCotizar>;

export interface RespuestaDeCotizar {
  /** Los productos que se alcanzaron a procesar, como quedaron (con su lectura nueva o con su error). */
  productos: ProductoDeMercadoLibre[];
  /** Los que no se llegaron a empezar: la pantalla los vuelve a pedir. */
  pendientes: number[];
  /** Por qué se cortó antes de terminar: se acabó el tiempo, Mercado Libre limitó los pedidos (429) o dejó de responder. */
  cortada: "tiempo" | "limite" | "sin_respuesta" | null;
  /** El dólar con que se hicieron las cuentas. */
  dolar: number | null;
}

// calcular (POST) ─ el simulador de "Ver cuenta": lee en vivo a un precio de prueba y no guarda nada.
export const esquemaDeCalcular = pedidoCon({
  product_id: idDeProducto,
  precio_ars: precioDeVenta,
  tipo_de_publicacion: tipoDePublicacion.optional(),
  opcion_de_cuotas: opcionDeCuotas.optional(),
}).refine((p) => p.opcion_de_cuotas === undefined || (p.tipo_de_publicacion !== undefined && PUBLICACION_EN_MERCADOLIBRE[p.opcion_de_cuotas].tipo === p.tipo_de_publicacion), {
  message: "tiene que ser una opción del tipo de publicación elegido",
  path: ["opcion_de_cuotas"],
});
export type PedidoDeCalcular = z.infer<typeof esquemaDeCalcular>;

export interface RespuestaDeCalcular {
  ganancia: GananciaDelPanel;
  /** La lectura de prueba: `origen` es "prueba" y `estado` es "al_dia". */
  lectura: LecturaDelPanel;
  /** El dólar con que se hizo la cuenta. */
  dolar: number | null;
}

// categoria (GET) ─ consulta: product_id.
export const esquemaDeCategoria = z.object({ product_id: z.coerce.number({ invalid_type_error: "tiene que ser el número del producto" }).pipe(idDeProducto) });
export interface RespuestaDeCategoria {
  /** De la más probable a la menos. Vacía si Mercado Libre no sugirió ninguna. */
  sugerencias: CategoriaSugerida[];
}

// mantener (GET, POST) ─ sin pedido. Cabecera x-teqo-llamada con la clave de un solo uso, o sesión de administrador.
export type RespuestaDeMantener = CorridaDeMantener;
