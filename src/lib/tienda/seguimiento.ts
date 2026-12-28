import { ACLARACION_DEL_RETIRO, retiroDeLaCompra, textoDeDemora } from "@/lib/tienda/envios";
import { esFecha, fechaLarga } from "@/lib/tienda/preventa";
import type { MovimientoDelEnvio, PedidoPublico, TransporteConSeguimiento } from "@/lib/tienda/pedidos";

/**
 * El estado del envío que ve el comprador en la página de la compra y en "Seguir mi compra".
 *
 * Los pasos usan las fechas que se cargan en el panel al cambiar el estado (pagado, preparando, enviado y entregado).
 * Con Andreani (conectado) y con Entregar se suman sus movimientos, en palabras simples, y un paso más: "En
 * distribución" o, con retiro en sucursal, "Listo para retirar". Con los demás transportes (o si el transporte todavía
 * no informó nada) queda el botón para seguirlo en la página del transporte.
 *
 * Entregar no pasa la compra a entregada: si informa la entrega antes de que se marque en el panel, la tarjeta ya la
 * muestra entregada, con lo que dice Entregar.
 *
 * Con retiro en el local no hay transporte: los pasos son pago acreditado, en preparación, listo para retirar y
 * retirado. Se pasa a retirar recién con el aviso de pedido listo.
 */

/** Las fechas se muestran en hora de Argentina, la del comprador y la de los transportes. */
export const ZONA_HORARIA = "America/Argentina/Buenos_Aires";

/** Al abrir la compra se vuelve a consultar el transporte si la última consulta tiene más de una hora. */
export const MINUTOS_ENTRE_CONSULTAS = 60;

const ESTADOS_CON_SEGUIMIENTO = ["pagado", "preparando", "enviado", "entregado"];

export type IconoDelPaso = "pago" | "caja" | "camion" | "domicilio" | "sucursal" | "listo";
export type EstadoDelPaso = "hecho" | "actual" | "pendiente" | "final";

export interface PasoDelEnvio {
  nombre: string;
  /** La fecha del paso, solo si ya pasó. */
  fecha: string | null;
  estado: EstadoDelPaso;
  icono: IconoDelPaso;
  /** Debajo del paso actual, en el celular: la sucursal. */
  detalle: string | null;
}

export interface MovimientoVisible {
  fecha: string | null;
  texto: string;
  lugar: string | null;
}

export interface SeguimientoDelEnvio {
  titulo: string;
  detalle: string;
  pasos: PasoDelEnvio[];
  /** Los movimientos del transporte, del más nuevo al más viejo. Vacío con los que no se consultan. */
  movimientos: MovimientoVisible[];
  transporte: string | null;
  /** El transporte que informó los movimientos ("Andreani" o "Entregar"), si hay movimientos. */
  fuente: string | null;
  numero: string | null;
  enlace: string | null;
  /** Cuándo se le preguntó al transporte por última vez, si se muestran sus movimientos. */
  consultadoEn: string | null;
}

// ── Fechas ───────────────────────────────────────────────────────────────────

const formatoHora = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: ZONA_HORARIA });
const formatoDiaYMes = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", timeZone: ZONA_HORARIA });
const formatoDiaLargo = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "long", timeZone: ZONA_HORARIA });
const formatoDelDia = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA_HORARIA });

const fechaValida = (iso: string | null | undefined): Date | null => {
  if (!iso) return null;
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
};

/** Hoy, ayer u otro día, en hora de Argentina. */
function queDia(fecha: Date, ahora: Date): "hoy" | "ayer" | null {
  const dia = formatoDelDia.format(fecha);
  if (dia === formatoDelDia.format(ahora)) return "hoy";
  if (dia === formatoDelDia.format(new Date(ahora.getTime() - 24 * 60 * 60 * 1000))) return "ayer";
  return null;
}

/** "Hoy, 08:30", "Ayer, 22:40" o "14/12, 07:55". */
export function fechaCorta(iso: string | null | undefined, ahora: Date): string | null {
  const fecha = fechaValida(iso);
  if (!fecha) return null;
  const dia = queDia(fecha, ahora);
  return `${dia === "hoy" ? "Hoy" : dia === "ayer" ? "Ayer" : formatoDiaYMes.format(fecha)}, ${formatoHora.format(fecha)}`;
}

/** "hoy a las 08:30", "ayer a las 22:40" o "el 14 de diciembre a las 07:55". */
function cuando(fecha: Date, ahora: Date): string {
  const dia = queDia(fecha, ahora);
  return `${dia ?? `el ${formatoDiaLargo.format(fecha)}`} a las ${formatoHora.format(fecha)}`;
}

/** "hoy", "ayer" o "el 14 de diciembre". */
function queFecha(fecha: Date, ahora: Date): string {
  return queDia(fecha, ahora) ?? `el ${formatoDiaLargo.format(fecha)}`;
}

const conMayuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

/** "hace un momento", "hace 12 minutos", "hace 3 horas" o "el 14 de diciembre a las 07:55". */
export function haceCuanto(iso: string | null | undefined, ahora: Date): string | null {
  const fecha = fechaValida(iso);
  if (!fecha) return null;
  const minutos = Math.floor((ahora.getTime() - fecha.getTime()) / 60_000);
  if (minutos < 1) return "hace un momento";
  if (minutos < 60) return `hace ${minutos} ${minutos === 1 ? "minuto" : "minutos"}`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `hace ${horas} ${horas === 1 ? "hora" : "horas"}`;
  return cuando(fecha, ahora);
}

// ── Transporte ───────────────────────────────────────────────────────────────

const NOMBRES_DE_TRANSPORTE: Record<string, string | null> = { andreani: "Andreani", oca: "OCA", entregar: "Entregar", propio: null, otro: null, zipnova: null };

export function nombreDelTransporte(transporte: string | null | undefined): string | null {
  const limpio = transporte?.trim();
  if (!limpio) return null;
  const clave = limpio.toLowerCase();
  return clave in NOMBRES_DE_TRANSPORTE ? NOMBRES_DE_TRANSPORTE[clave] : limpio;
}

/** El transporte que se consulta solo, si la compra va con uno. Las compras leídas antes de sumar Entregar no lo dicen. */
function transporteSeguido(pedido: PedidoPublico): TransporteConSeguimiento | null {
  if (!pedido.envio) return null;
  return pedido.envio.transporte ?? (pedido.envio.andreani ? "andreani" : null);
}

const PAGINAS_DE_SEGUIMIENTO: Record<TransporteConSeguimiento, string> = {
  andreani: "https://www.andreani.com/envio/",
  entregar: "https://app.entregarweb.com/tracking/",
};

/** El enlace al seguimiento: el que se cargó o la página pública de Andreani o de Entregar. */
function enlaceDelEnvio(pedido: PedidoPublico): string | null {
  if (pedido.seguimiento_url) return pedido.seguimiento_url;
  const seguido = transporteSeguido(pedido);
  if (seguido && pedido.seguimiento) return `${PAGINAS_DE_SEGUIMIENTO[seguido]}${encodeURIComponent(pedido.seguimiento.trim())}`;
  return null;
}

// ── Movimientos del transporte ───────────────────────────────────────────────

const evento = (m: MovimientoDelEnvio) => (m.evento ?? "").toLowerCase().replace(/[^a-z]/g, "");
const EVENTOS_DE_REPARTO = new Set(["distribucion", "visita"]);
const EVENTOS_DE_SUCURSAL = new Set(["comienzocustodiaensucursal", "asignacionacaja", "incorporarmarcadecustodia"]);

/** El texto sin la sucursal del final, que se muestra aparte. */
function textoPrincipal(m: MovimientoDelEnvio): string {
  const sufijo = m.sucursal ? ` · Sucursal ${m.sucursal}` : "";
  return sufijo && m.texto.endsWith(sufijo) ? m.texto.slice(0, -sufijo.length) : m.texto;
}

const lugarDe = (m: MovimientoDelEnvio) => (m.sucursal ? `Sucursal ${m.sucursal}` : null);

// ── El seguimiento ───────────────────────────────────────────────────────────

/** Con Andreani o Entregar y la compra en camino: hay que volver a consultar si la última consulta tiene más de una hora. */
export function debeConsultarElTransporte(pedido: PedidoPublico, ahora: Date): boolean {
  if (!transporteSeguido(pedido) || pedido.estado !== "enviado" || !pedido.seguimiento) return false;
  const consultado = fechaValida(pedido.envio?.consultado_en);
  return !consultado || ahora.getTime() - consultado.getTime() > MINUTOS_ENTRE_CONSULTAS * 60_000;
}

/** Con punto al final, si no termina ya en un signo de puntuación. */
const conPunto = (texto: string) => (/[.!?…:;]$/.test(texto) ? texto : `${texto}.`);

/**
 * El estado de una compra con retiro en el local. El paso "enviado" de la compra es "Listo para retirar" (ahí sale el
 * aviso de pedido preparado y listo) y "entregado", "Retirado".
 */
function seguimientoDelRetiro(pedido: PedidoPublico, ahora: Date): SeguimientoDelEnvio {
  const retiro = retiroDeLaCompra(pedido.sucursal);
  const lista: Array<Omit<PasoDelEnvio, "estado">> = [
    { nombre: "Pago acreditado", fecha: pedido.pagado_en, icono: "pago", detalle: null },
    { nombre: "En preparación", fecha: pedido.preparando_en ?? null, icono: "caja", detalle: null },
    { nombre: "Listo para retirar", fecha: pedido.enviado_en ?? null, icono: "sucursal", detalle: retiro?.direccion ?? null },
    { nombre: "Retirado", fecha: pedido.entregado_en ?? null, icono: "listo", detalle: null },
  ];
  const retirado = pedido.estado === "entregado";
  const actual = pedido.estado === "pagado" ? 0 : pedido.estado === "preparando" ? 1 : retirado ? 3 : 2;
  const pasos: PasoDelEnvio[] = lista.map((paso, i) => {
    const estado: EstadoDelPaso = i < actual ? "hecho" : i > actual ? "pendiente" : retirado ? "final" : "actual";
    return { ...paso, estado, fecha: estado === "pendiente" ? null : paso.fecha, detalle: estado === "actual" ? paso.detalle : null };
  });

  const preventa = esFecha(pedido.preventa_fecha) ? pedido.preventa_fecha : null;
  let titulo: string;
  let detalle: string;
  if (pedido.estado === "pagado") {
    titulo = "Recibimos tu pago";
    detalle = `${preventa ? `Tu compra es una preventa: se prepara desde el ${fechaLarga(preventa)}.` : "Ahora preparamos tu compra."} ${ACLARACION_DEL_RETIRO}`;
  } else if (pedido.estado === "preparando") {
    titulo = "Estamos preparando tu compra";
    detalle = ACLARACION_DEL_RETIRO;
  } else if (retirado) {
    titulo = "Retirado";
    const fecha = fechaValida(pedido.entregado_en);
    detalle = `${fecha ? `Lo retiraste ${queFecha(fecha, ahora)}. ` : ""}Gracias por comprar en Teqo.`;
  } else {
    titulo = "Listo para retirar";
    const fecha = fechaValida(pedido.enviado_en);
    detalle = [
      `Tu compra está preparada y lista${fecha ? ` desde ${queFecha(fecha, ahora)}` : ""}: ya podés pasar a retirarla.`,
      retiro?.direccion ? `Dónde: ${conPunto(retiro.direccion)}` : "",
      retiro?.horario ? `Cuándo: ${conPunto(retiro.horario)}` : "",
      retiro?.indicaciones ? conPunto(retiro.indicaciones) : "",
    ]
      .filter(Boolean)
      .join(" ");
  }
  return { titulo, detalle, pasos, movimientos: [], transporte: null, fuente: null, numero: null, enlace: null, consultadoEn: null };
}

export function armarSeguimiento(pedido: PedidoPublico, ahora: Date = new Date()): SeguimientoDelEnvio | null {
  if (!ESTADOS_CON_SEGUIMIENTO.includes(pedido.estado)) return null;
  if (pedido.envio_opcion === "local") return seguimientoDelRetiro(pedido, ahora);

  const enSucursal = pedido.envio_opcion === "sucursal";
  const seguido = transporteSeguido(pedido);
  const transporte = nombreDelTransporte(pedido.transporte) ?? nombreDelTransporte(seguido);
  const movimientos = (seguido ? (pedido.envio?.movimientos ?? []) : []).filter((m) => m.texto);
  const conMovimientos = movimientos.length > 0;
  const fuente = conMovimientos ? nombreDelTransporte(seguido) : null;
  const vuelve = Boolean(pedido.envio?.vuelve);
  const ultimo = movimientos[0] ?? null;
  // Entregar lo entregó y todavía no se marcó en el panel. (En Andreani "EnvioEntregado" también puede ser la vuelta al
  // remitente, y la compra pasa sola a entregada.)
  const informaLaEntrega = pedido.estado === "enviado" && seguido === "entregar" && ultimo !== null && evento(ultimo) === "envioentregado";
  const entregado = pedido.estado === "entregado" || informaLaEntrega;
  // El último tramo: en reparto hacia el domicilio, o esperando en la sucursal para que lo retiren.
  const tramo = movimientos.find((m) => (enSucursal ? EVENTOS_DE_SUCURSAL : EVENTOS_DE_REPARTO).has(evento(m))) ?? null;
  const masViejo = movimientos[movimientos.length - 1] ?? null;

  const base: Array<Omit<PasoDelEnvio, "estado">> = [
    { nombre: "Pago acreditado", fecha: pedido.pagado_en, icono: "pago", detalle: null },
    { nombre: "En preparación", fecha: pedido.preparando_en ?? null, icono: "caja", detalle: null },
  ];
  const fechaDeEntrega = pedido.entregado_en ?? (informaLaEntrega ? ultimo.fecha : null);
  const final: Omit<PasoDelEnvio, "estado"> = { nombre: enSucursal ? "Retirado" : "Entregado", fecha: fechaDeEntrega, icono: "listo", detalle: null };
  const lista = conMovimientos
    ? [
        ...base,
        { nombre: "En camino", fecha: pedido.enviado_en ?? masViejo?.fecha ?? null, icono: "camion" as const, detalle: null },
        enSucursal
          ? { nombre: "Listo para retirar", fecha: tramo?.fecha ?? null, icono: "sucursal" as const, detalle: (tramo && lugarDe(tramo)) ?? pedido.sucursal ?? null }
          : { nombre: "En distribución", fecha: tramo?.fecha ?? null, icono: "domicilio" as const, detalle: tramo ? lugarDe(tramo) : null },
        final,
      ]
    : [...base, { nombre: "Despachado", fecha: pedido.enviado_en ?? null, icono: "camion" as const, detalle: null }, final];

  const actual =
    pedido.estado === "pagado" ? 0 : pedido.estado === "preparando" ? 1 : entregado ? lista.length - 1 : conMovimientos && tramo && !vuelve ? 3 : 2;
  const pasos: PasoDelEnvio[] = lista.map((paso, i) => {
    const estado: EstadoDelPaso = i < actual ? "hecho" : i > actual ? "pendiente" : entregado ? "final" : "actual";
    return { ...paso, estado, fecha: estado === "pendiente" ? null : paso.fecha, detalle: estado === "actual" ? paso.detalle : null };
  });

  const demora = textoDeDemora({ demora_dias_min: pedido.envio_demora_dias_min, demora_dias_max: pedido.envio_demora_dias_max });
  // En una preventa el plazo del transporte corre desde el despacho, no desde el pago.
  const preventa = esFecha(pedido.preventa_fecha) ? pedido.preventa_fecha : null;
  const conDemora = (texto: string) => (demora ? `${texto} ${demora} ${preventa ? "desde el despacho" : "desde que se acreditó el pago"}.` : texto);

  let titulo: string;
  let detalle: string;
  if (pedido.estado === "pagado") {
    titulo = "Recibimos tu pago";
    detalle = conDemora(
      preventa
        ? `Tu compra es una preventa: se despacha desde el ${fechaLarga(preventa)}. Cuando la despachemos, vas a ver acá el número de seguimiento.`
        : "Ahora preparamos tu compra. Cuando la despachemos, vas a ver acá el número de seguimiento.",
    );
  } else if (pedido.estado === "preparando") {
    titulo = "Estamos preparando tu compra";
    detalle = conDemora("Cuando la despachemos, vas a ver acá el número de seguimiento.");
  } else if (informaLaEntrega) {
    titulo = enSucursal ? "Retirado" : "Entregado";
    const fecha = fechaValida(ultimo.fecha);
    detalle = `${fuente} informa que ${enSucursal ? "lo retiraste" : "lo entregó"}${fecha ? ` ${cuando(fecha, ahora)}` : ""}.`;
  } else if (entregado) {
    titulo = enSucursal ? "Retirado" : "Entregado";
    const fecha = fechaValida(pedido.entregado_en);
    detalle = `${fecha ? `${enSucursal ? "Lo retiraste" : "Lo recibiste"} ${queFecha(fecha, ahora)}. ` : ""}Gracias por comprar en Teqo.`;
  } else if (conMovimientos && ultimo) {
    titulo = textoPrincipal(ultimo);
    const fecha = fechaValida(ultimo.fecha);
    const cuandoFue = fecha ? `${conMayuscula(cuando(fecha, ahora))}.` : "";
    if (vuelve) {
      detalle = `${cuandoFue} Si tenés dudas, respondé el email de la compra.`.trim();
    } else if (tramo && enSucursal) {
      const desde = fechaValida(tramo.fecha);
      detalle = `Te espera en ${tramo.sucursal ? `la Sucursal ${tramo.sucursal}` : "la sucursal"} de ${fuente}${desde ? ` desde ${queFecha(desde, ahora)}` : ""}. Para retirarlo, llevá tu DNI y el número de seguimiento.`;
    } else if (tramo === ultimo && evento(ultimo) === "distribucion") {
      detalle = `${cuandoFue} El repartidor de ${fuente} lo lleva a tu domicilio.`.trim();
    } else {
      detalle = cuandoFue ? `${cuandoFue.slice(0, -1)}${ultimo.sucursal ? `, en la Sucursal ${ultimo.sucursal}` : ""}.` : "";
    }
  } else {
    titulo = "En camino";
    const fecha = fechaValida(pedido.enviado_en);
    const despacho = `Lo despachamos${transporte ? ` por ${transporte}` : ""}${fecha ? ` ${queFecha(fecha, ahora)}` : ""}.`;
    const dondeSeguirlo = enlaceDelEnvio(pedido) ? ` Los movimientos del envío los ves en la página de ${transporte ?? "el transporte"}.` : "";
    detalle = conDemora(`${despacho}${dondeSeguirlo}`);
  }

  return {
    titulo,
    detalle,
    pasos,
    movimientos: movimientos.map((m) => ({ fecha: m.fecha, texto: textoPrincipal(m), lugar: lugarDe(m) })),
    transporte,
    fuente,
    numero: pedido.estado === "enviado" || entregado ? (pedido.seguimiento?.trim() || null) : null,
    enlace: pedido.estado === "enviado" || entregado ? enlaceDelEnvio(pedido) : null,
    consultadoEn: conMovimientos ? (pedido.envio?.consultado_en ?? null) : null,
  };
}

// ── La consulta al abrir la compra ───────────────────────────────────────────

/** Cómo abrió la compra el comprador: con el enlace del email (id y token) o con su email y el número de pedido. */
export type AccesoALaCompra = { id: number; token: string } | { email: string; numero: string };

/** Le pide al servidor que vuelva a consultar el transporte. Devuelve si hay algo nuevo para mostrar. */
export async function actualizarSeguimiento(acceso: AccesoALaCompra): Promise<boolean> {
  const respuesta = await fetch("/api/tienda?modulo=seguimiento&recurso=actualizar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(acceso),
  });
  const json = (await respuesta.json().catch(() => ({}))) as { data?: { actualizado?: boolean } };
  return respuesta.ok && json.data?.actualizado === true;
}
