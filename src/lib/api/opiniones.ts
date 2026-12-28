import { supabase } from "@/lib/supabase";
import { encabezadosDelPanel } from "@/lib/api/encabezadosDelPanel";

/**
 * Opiniones de compras verificadas para el panel (Ventas › Opiniones). Las deja quien recibió su compra, desde el
 * enlace del mail que sale a los 10 días de entregada, y se publican cuando el panel las aprueba. La lista y el
 * encendido los arma la base (panel_opiniones, migración 158); publicar, ocultar, responder y editar pasan por el
 * servidor (api/_tienda/opiniones.ts, recurso revisar), que además le avisa por mail a quien opinó cuando corresponde.
 */

export type EstadoDeOpinion = "para_revisar" | "publicada" | "oculta";
export type MotivoDeOcultar = "insultos" | "datos_personales" | "enlaces" | "otro";

export interface OpinionDelPanel {
  id: number;
  order_id: number;
  /** ORD-0017. */
  numero: string;
  sobre: "tienda" | "producto";
  producto_id: number | null;
  /** El nombre de la línea de la compra, como se vendió. Nulo en las opiniones sobre la tienda. */
  producto_nombre: string | null;
  /** La ficha en la tienda (/monitores/aoc-27g4e-123). Nula si el producto ya no tiene ficha. */
  producto_ruta: string | null;
  estrellas: number;
  titulo: string | null;
  texto: string | null;
  /** "Martín G." o "Comprador de Teqo": como sale en la tienda. */
  firma: string;
  con_nombre: boolean;
  estado: EstadoDeOpinion;
  /** Por qué se ocultó. Nulo si no está oculta. */
  motivo: MotivoDeOcultar | null;
  /** La respuesta de Teqo, que se ve debajo de la opinión publicada. */
  respuesta: string | null;
  respondida_en: string | null;
  /** Cuándo la editó el panel para sacar datos personales. Nulo: nunca. */
  editada_en: string | null;
  revisada_en: string | null;
  creada_en: string;
}

export interface OpinionesDelPanel {
  /** Desde cuándo salen los pedidos de opinión por mail. Nulo: apagado. */
  encendido: { desde: string | null };
  /** Compras entregadas hace 10 a 40 días a las que todavía no se les pidió la opinión (sin mirar el encendido ni la hora). */
  por_pedir: number;
  resumen: { para_revisar: number; publicadas: number; ocultas: number; tienda: { promedio: number | null; cantidad: number } };
  /** Primero las que esperan revisión; después, de la más nueva a la más vieja. Como mucho 500. */
  opiniones: OpinionDelPanel[];
}

/** Lo que se le puede hacer a una opinión desde el panel. Va al servidor junto con el id. */
export type AccionSobreLaOpinion =
  | { accion: "publicar"; respuesta?: string }
  | { accion: "ocultar"; motivo: MotivoDeOcultar; avisar?: boolean }
  | { accion: "responder"; respuesta: string }
  | { accion: "editar"; titulo: string | null; texto: string | null }
  | { accion: "volver" };

/** Cómo se nombra en el panel cada motivo para no publicar una opinión. */
export const MOTIVO_DE_OCULTAR: Record<MotivoDeOcultar, string> = {
  insultos: "Insultos",
  datos_personales: "Datos personales",
  enlaces: "Enlaces",
  otro: "Otro motivo",
};

/** Lo que devuelve panel_opiniones trae el tope de la lista en la base: con 500 puede haber más. */
export const TOPE_DE_LA_LISTA = 500;

// ── Lectura defensiva: la base devuelve jsonb y los numéricos pueden llegar como texto. ───────────────────────────

type Dato = Record<string, unknown>;

const esObjeto = (v: unknown): v is Dato => typeof v === "object" && v !== null && !Array.isArray(v);
const objeto = (v: unknown): Dato => (esObjeto(v) ? v : {});
const lista = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const numero = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const numeroONulo = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const texto = (v: unknown): string => (typeof v === "string" ? v : "");
const textoONulo = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

const ESTADOS: readonly EstadoDeOpinion[] = ["para_revisar", "publicada", "oculta"];
const MOTIVOS = Object.keys(MOTIVO_DE_OCULTAR) as MotivoDeOcultar[];

const estadoDe = (v: unknown): EstadoDeOpinion => (ESTADOS.includes(v as EstadoDeOpinion) ? (v as EstadoDeOpinion) : "para_revisar");
const motivoDe = (v: unknown): MotivoDeOcultar | null => (MOTIVOS.includes(v as MotivoDeOcultar) ? (v as MotivoDeOcultar) : null);

function leerOpinion(crudo: unknown): OpinionDelPanel {
  const o = objeto(crudo);
  const productoId = numeroONulo(o.producto_id);
  return {
    id: numero(o.id),
    order_id: numero(o.order_id),
    numero: texto(o.numero),
    sobre: o.sobre === "producto" || (o.sobre !== "tienda" && productoId !== null) ? "producto" : "tienda",
    producto_id: productoId,
    producto_nombre: textoONulo(o.producto_nombre),
    producto_ruta: textoONulo(o.producto_ruta),
    estrellas: Math.min(5, Math.max(1, Math.round(numero(o.estrellas)) || 1)),
    titulo: textoONulo(o.titulo),
    texto: textoONulo(o.texto),
    firma: texto(o.firma) || "Comprador de Teqo",
    con_nombre: o.con_nombre === true,
    estado: estadoDe(o.estado),
    motivo: motivoDe(o.motivo),
    respuesta: textoONulo(o.respuesta),
    respondida_en: textoONulo(o.respondida_en),
    editada_en: textoONulo(o.editada_en),
    revisada_en: textoONulo(o.revisada_en),
    creada_en: texto(o.creada_en),
  };
}

export async function leerOpiniones(): Promise<OpinionesDelPanel> {
  const { data, error } = await supabase.rpc("panel_opiniones");
  if (error) throw new Error(`No se pudieron cargar las opiniones: ${error.message}`);
  const d = objeto(data);
  const resumen = objeto(d.resumen);
  const tienda = objeto(resumen.tienda);
  return {
    encendido: { desde: textoONulo(objeto(d.encendido).desde) },
    por_pedir: numero(d.por_pedir),
    resumen: {
      para_revisar: numero(resumen.para_revisar),
      publicadas: numero(resumen.publicadas),
      ocultas: numero(resumen.ocultas),
      tienda: { promedio: numeroONulo(tienda.promedio), cantidad: numero(tienda.cantidad) },
    },
    opiniones: lista(d.opiniones).map(leerOpinion),
  };
}

/** Enciende o apaga los pedidos de opinión por mail (solo administradores). Al volver a encender conserva el "desde". */
export async function encenderOpiniones(encender: boolean): Promise<{ desde: string | null }> {
  const { data, error } = await supabase.rpc("panel_encender_opiniones", { p_encender: encender });
  if (error) throw new Error(`No se pudo guardar: ${error.message}`);
  return { desde: textoONulo(objeto(data).desde) };
}

/**
 * Cuántas opiniones esperan revisión, para el número del menú y el tablero. Si no se puede leer devuelve 0: el
 * número es una ayuda y no debe romper el panel.
 */
export async function contarOpinionesParaRevisar(): Promise<number> {
  try {
    const { data, error } = await supabase.rpc("panel_opiniones_para_revisar");
    if (error) return 0;
    return numero(data);
  } catch {
    return 0;
  }
}

/** Publica, oculta, responde, edita o vuelve a revisar una opinión. Devuelve la opinión como quedó. */
export async function revisarOpinion(id: number, accion: AccionSobreLaOpinion): Promise<OpinionDelPanel> {
  const respuesta = await fetch("/api/tienda?modulo=opiniones&recurso=revisar", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await encabezadosDelPanel()) },
    body: JSON.stringify({ ...accion, id }),
  });
  const json = (await respuesta.json().catch(() => ({}))) as { ok?: boolean; data?: { opinion?: unknown }; error?: string };
  if (!respuesta.ok || json.ok === false) throw new Error(json.error ?? `No se pudo guardar la opinión (error ${respuesta.status}).`);
  const opinion = json.data?.opinion;
  if (!esObjeto(opinion)) throw new Error("El servidor no devolvió la opinión. Actualizá la lista para ver cómo quedó.");
  return leerOpinion(opinion);
}

export type SenalDeOpinion = "telefono" | "email" | "enlace";

// Ocho dígitos o más, con espacios, guiones o paréntesis en el medio (11 5555-5555, (011) 4555 5555). Los puntos no
// cuentan: así un precio como 1.250.000 no parece un teléfono.
const PARECE_UN_TELEFONO = /(?:\d[\s()-]{0,2}){7,}\d/;
const PARECE_UN_EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]{2,}/g;
const PARECE_UN_ENLACE = /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|ar|net|org)\b/i;

/**
 * Lo que conviene sacar antes de publicar: un teléfono, un email o un enlace en el título o el texto. Es una ayuda
 * para revisar, no un filtro: lo decide quien revisa.
 */
export function senalesDe(opinion: Pick<OpinionDelPanel, "titulo" | "texto">): Array<"telefono" | "email" | "enlace"> {
  const todo = [opinion.titulo, opinion.texto].filter(Boolean).join("\n");
  if (!todo) return [];
  // El dominio de un email (gmail.com) no cuenta además como enlace.
  const sinEmails = todo.replace(PARECE_UN_EMAIL, " ");
  const senales: SenalDeOpinion[] = [];
  if (PARECE_UN_TELEFONO.test(todo)) senales.push("telefono");
  if (sinEmails !== todo) senales.push("email");
  if (PARECE_UN_ENLACE.test(sinEmails)) senales.push("enlace");
  return senales;
}

// ── Pedirle la opinión a una compra antes del mail de los 10 días ───────────────────────────────────────────────────

/** Cómo está el pedido de opinión de una compra entregada (recurso pedir de api/_tienda/opiniones.ts). */
export interface PedidoDeOpinion {
  numero: string;
  /** Si se le puede pasar el enlace ahora. */
  disponible: boolean;
  motivo: string | null;
  /** El enlace para opinar: el mismo del mail. Nulo si no está disponible. */
  enlace: string | null;
  mail: { se_puede: boolean; motivo: string | null; enviado_en: string | null; confirmado: boolean };
  /** Cuántas opiniones dejó ya esa compra y si le queda algo por opinar. */
  opiniones: number;
  queda_por_opinar: boolean;
  /** Solo cuando se pidió mandar el mail: cómo terminó. */
  envio?: { enviado: boolean; motivo: string | null };
}

async function pedirOpinion(orderId: number, mandar: boolean): Promise<PedidoDeOpinion> {
  const respuesta = await fetch("/api/tienda?modulo=opiniones&recurso=pedir", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await encabezadosDelPanel()) },
    body: JSON.stringify({ order_id: orderId, mandar }),
  });
  const json = (await respuesta.json().catch(() => ({}))) as { ok?: boolean; data?: unknown; error?: string };
  if (!respuesta.ok || json.ok === false) throw new Error(json.error ?? `No se pudo leer el pedido de opinión (error ${respuesta.status}).`);
  if (!esObjeto(json.data)) throw new Error("El servidor no devolvió el pedido de opinión. Probá de nuevo en un rato.");
  return json.data as unknown as PedidoDeOpinion;
}

/** El enlace para opinar de una compra entregada y cómo está su pedido de opinión. */
export const leerPedidoDeOpinion = (orderId: number): Promise<PedidoDeOpinion> => pedirOpinion(orderId, false);

/** Le manda ahora el mail para opinar (el mismo que sale solo a los 10 días) y devuelve cómo quedó. */
export const mandarPedidoDeOpinion = (orderId: number): Promise<PedidoDeOpinion> => pedirOpinion(orderId, true);
