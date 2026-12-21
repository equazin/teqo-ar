import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { CUOTAS_SIN_INTERES } from "./precios";

/**
 * El diseño de fiestas (pedido de Nico del 16/12/2026): una capa sobre la tienda que va del 16/12/2026 al 6/1/2027 y
 * cambia sola de etapa por fecha, con la hora de la Argentina. El 7/1 se apaga sin tocar nada.
 *   · Navidad, 16 al 24/12 · Fin de año, 25 al 31/12 · Reyes, 1 al 6/1.
 * Lo que depende de un plazo (hasta qué día pagar para que llegue antes de Navidad o de Reyes) se carga en el panel
 * (Marketing › Portada del inicio › Fiestas). Sin esa fecha, la tienda no nombra ninguna: nunca inventa un plazo.
 */

export type EtapaDeFiestas = "navidad" | "anio" | "reyes";

/** Las etapas, con el primer y el último día de cada una (los dos incluidos). */
export const CALENDARIO_DE_FIESTAS: Array<{ etapa: EtapaDeFiestas; desde: string; hasta: string }> = [
  { etapa: "navidad", desde: "2026-12-16", hasta: "2026-12-24" },
  { etapa: "anio", desde: "2026-12-25", hasta: "2026-12-31" },
  { etapa: "reyes", desde: "2027-01-01", hasta: "2027-01-06" },
];

const FORMATO_DEL_DIA = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });

/** El día de hoy en la Argentina, como "2026-12-16". */
export function diaEnArgentina(ahora: Date = new Date()): string {
  return FORMATO_DEL_DIA.format(ahora);
}

/** La etapa que corresponde a un día, o null fuera de las fiestas. */
export function etapaDelDia(dia: string): EtapaDeFiestas | null {
  return CALENDARIO_DE_FIESTAS.find((c) => dia >= c.desde && dia <= c.hasta)?.etapa ?? null;
}

const CLAVE_DE_LA_VISTA_PREVIA = "teqo:fiestas";
const ETAPAS: EtapaDeFiestas[] = ["navidad", "anio", "reyes"];

/**
 * Para mirar una etapa antes de que llegue: abrir la tienda con ?fiestas=navidad, ?fiestas=anio, ?fiestas=reyes o
 * ?fiestas=no (sin fiestas). Vale para esa pestaña; ?fiestas=hoy vuelve a la fecha real.
 */
function etapaDeVistaPrevia(): EtapaDeFiestas | "no" | null {
  if (typeof window === "undefined") return null;
  try {
    const pedida = new URLSearchParams(window.location.search).get("fiestas");
    if (pedida === "hoy") window.sessionStorage.removeItem(CLAVE_DE_LA_VISTA_PREVIA);
    else if (pedida === "no" || ETAPAS.includes(pedida as EtapaDeFiestas)) window.sessionStorage.setItem(CLAVE_DE_LA_VISTA_PREVIA, pedida as string);
    const guardada = window.sessionStorage.getItem(CLAVE_DE_LA_VISTA_PREVIA);
    return guardada === "no" || ETAPAS.includes(guardada as EtapaDeFiestas) ? (guardada as EtapaDeFiestas | "no") : null;
  } catch {
    // Sin almacenamiento (modo privado estricto): vale la fecha real.
    return null;
  }
}

let etapaSabida: EtapaDeFiestas | null | undefined;

/** La etapa de fiestas de hoy, o null si no hay fiestas. Se calcula una vez por visita. */
export function etapaDeFiestas(): EtapaDeFiestas | null {
  if (etapaSabida === undefined) {
    const previa = etapaDeVistaPrevia();
    etapaSabida = previa === "no" ? null : (previa ?? etapaDelDia(diaEnArgentina()));
  }
  return etapaSabida;
}

/** Lo que carga el panel: las fechas de los envíos y los productos con la etiqueta "Idea de regalo". */
export interface DatosDeFiestas {
  /** Los pedidos pagados hasta este día llegan antes de Navidad. */
  limite_navidad: string | null;
  /** Los pedidos pagados desde este día salen después de Año Nuevo. */
  despachos_desde: string | null;
  /** Los pedidos pagados hasta este día llegan antes del 6 de enero. */
  limite_reyes: string | null;
  ideas_de_regalo: number[];
}

export const SIN_DATOS_DE_FIESTAS: DatosDeFiestas = { limite_navidad: null, despachos_desde: null, limite_reyes: null, ideas_de_regalo: [] };

const ES_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaO = (valor: unknown): string | null => (typeof valor === "string" && ES_FECHA.test(valor) ? valor : null);

export function normalizarFiestas(crudo: Partial<Record<keyof DatosDeFiestas, unknown>> | null | undefined): DatosDeFiestas {
  const ideas = Array.isArray(crudo?.ideas_de_regalo) ? (crudo.ideas_de_regalo as unknown[]).filter((id): id is number => Number.isInteger(id)) : [];
  return { limite_navidad: fechaO(crudo?.limite_navidad), despachos_desde: fechaO(crudo?.despachos_desde), limite_reyes: fechaO(crudo?.limite_reyes), ideas_de_regalo: ideas };
}

let sabidos: DatosDeFiestas | null = null;
let enMemoria: Promise<DatosDeFiestas> | null = null;

/** Las fechas y las ideas de regalo cargadas en el panel, una sola vez por visita. Si la base no responde, todo vacío. */
export function leerFiestas(): Promise<DatosDeFiestas> {
  if (!enMemoria) {
    // Promise.resolve: la consulta de Supabase es "thenable" pero no una promesa completa (no tiene catch).
    enMemoria = Promise.resolve(supabase.from("tienda_fiestas").select("limite_navidad, despachos_desde, limite_reyes, ideas_de_regalo").maybeSingle())
      .then(({ data, error }) => {
        if (error) throw new Error(error.message);
        sabidos = normalizarFiestas(data as Partial<Record<keyof DatosDeFiestas, unknown>> | null);
        return sabidos;
      })
      .catch(() => {
        enMemoria = null;
        return SIN_DATOS_DE_FIESTAS;
      });
  }
  return enMemoria;
}

/** La etapa de hoy y lo cargado en el panel. Fuera de las fiestas no consulta nada. */
export function useFiestas(): { etapa: EtapaDeFiestas | null; datos: DatosDeFiestas } {
  const etapa = etapaDeFiestas();
  const [datos, setDatos] = useState<DatosDeFiestas>(() => sabidos ?? SIN_DATOS_DE_FIESTAS);
  useEffect(() => {
    if (!etapa) return;
    let cancelado = false;
    leerFiestas().then((leidos) => {
      if (!cancelado) setDatos(leidos);
    });
    return () => {
      cancelado = true;
    };
  }, [etapa]);
  return { etapa, datos };
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "2026-12-19" → "19 de diciembre". */
export function fechaLarga(dia: string): string {
  const [, mes, numero] = dia.split("-").map(Number);
  return `${numero} de ${MESES[mes - 1]}`;
}

/** "2026-12-19" → "19/12". */
export function fechaCorta(dia: string): string {
  const [, mes, numero] = dia.split("-").map(Number);
  return `${numero}/${mes}`;
}

export interface TextosDeEtapa {
  /** El título de la franja de arriba y el texto de su enlace a la guía. */
  franja: { titulo: string; enlace: string };
  /** El bloque de regalos por presupuesto del inicio. */
  bloque: string;
  /** El saludo del pie. */
  saludo: { titulo: string; texto: string };
  /** El título del aviso de envíos. */
  aviso: string;
}

export const TEXTOS_DE_FIESTAS: Record<EtapaDeFiestas, TextosDeEtapa> = {
  navidad: {
    franja: { titulo: "Fiestas en Teqo", enlace: "Ver regalos" },
    bloque: "Regalos por presupuesto",
    saludo: { titulo: "Felices fiestas.", texto: "Gracias por elegirnos este año." },
    aviso: "Envíos en las fiestas.",
  },
  anio: {
    franja: { titulo: "Año nuevo, setup nuevo", enlace: "Renová tu setup" },
    bloque: "Renová tu setup por presupuesto",
    saludo: { titulo: "Feliz año nuevo.", texto: "Gracias por elegirnos este año." },
    aviso: "Envíos en las fiestas.",
  },
  reyes: {
    franja: { titulo: "Llegan los Reyes", enlace: "Ver regalos de Reyes" },
    bloque: "Regalos de Reyes por presupuesto",
    saludo: { titulo: "Felices Reyes.", texto: "Gracias por elegirnos." },
    aviso: "Envíos para Reyes.",
  },
};

export const BAJADA_DEL_BLOQUE_DE_REGALOS = "Elegí cuánto querés gastar y mirá las ideas. Precio final con transferencia.";

/** El plazo de la etapa que todavía se puede cumplir: la fecha cargada, si hoy no la pasó. */
function plazoVigente(etapa: EtapaDeFiestas, datos: DatosDeFiestas, hoy: string): string | null {
  const plazo = etapa === "navidad" ? datos.limite_navidad : datos.limite_reyes;
  return plazo && hoy <= plazo ? plazo : null;
}

/**
 * El mensaje del medio de la franja: el plazo de la etapa si está cargado y todavía se llega; si no, las cuotas.
 * `corto` es el del celular, donde la franja tiene un solo renglón.
 */
export function mensajeDeLaFranja(etapa: EtapaDeFiestas, datos: DatosDeFiestas, hoy: string = diaEnArgentina()): { largo: string; corto: string } {
  const plazo = plazoVigente(etapa, datos, hoy);
  if (!plazo) return { largo: `${CUOTAS_SIN_INTERES} cuotas sin interés con tarjeta de crédito`, corto: `${CUOTAS_SIN_INTERES} cuotas sin interés` };
  if (etapa === "navidad") return { largo: `Pedidos pagados hasta el ${fechaLarga(plazo)} llegan antes de Navidad`, corto: `Pedí hasta el ${fechaCorta(plazo)}` };
  if (etapa === "anio") return { largo: `Para Reyes, pedí hasta el ${fechaLarga(plazo)}`, corto: `Reyes: hasta el ${fechaCorta(plazo)}` };
  return { largo: `Pedidos pagados hasta el ${fechaLarga(plazo)} llegan antes del 6 de enero`, corto: `Pedí hasta el ${fechaCorta(plazo)}` };
}

/**
 * El aviso de envíos del inicio, armado con las fechas del panel. Sin la fecha que le toca a la etapa no hay aviso.
 * Pasado el plazo, dice lo que se desprende de él: lo que se paga después llega después.
 */
export function avisoDeEnvios(etapa: EtapaDeFiestas, datos: DatosDeFiestas, hoy: string = diaEnArgentina()): string | null {
  if (etapa === "navidad") {
    const plazo = datos.limite_navidad;
    if (!plazo) return null;
    return hoy <= plazo ? `Los pedidos pagados hasta el ${fechaLarga(plazo)} llegan antes de Navidad.` : `Los pedidos pagados después del ${fechaLarga(plazo)} llegan después de Navidad.`;
  }
  const reyes = datos.limite_reyes;
  const fraseDeReyes = !reyes
    ? null
    : hoy <= reyes
      ? etapa === "anio"
        ? `Para Reyes, pedí hasta el ${fechaLarga(reyes)}.`
        : `Los pedidos pagados hasta el ${fechaLarga(reyes)} llegan antes del 6 de enero.`
      : `Los pedidos pagados después del ${fechaLarga(reyes)} llegan después del 6 de enero.`;
  if (etapa === "reyes") return fraseDeReyes;
  const fraseDeAnio = datos.despachos_desde ? `Los pedidos pagados desde el ${fechaLarga(datos.despachos_desde)} salen después de Año Nuevo.` : null;
  const frases = [fraseDeAnio, fraseDeReyes].filter((f): f is string => Boolean(f));
  return frases.length > 0 ? frases.join(" ") : null;
}
