import { nombreDelMedio } from "./medios.js";
import { fechaLarga } from "./preventa.js";
import { ACLARACION_DEL_RETIRO, type DatosDelRetiro } from "./retiro.js";

/**
 * Emails al comprador de la tienda. En español rioplatense, con voseo, sin signos
 * de exclamación en los títulos y sin emojis. Los montos llegan en pesos.
 */

const formatoPesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });

export const pesos = (valor: number): string => formatoPesos.format(Math.round(valor));

function escapar(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

/** Hasta seis palabras de letras, con punto o coma al final de cada una («Ma. Elena», «Pérez, Juan»). */
const PARECE_UN_NOMBRE = /^\p{L}[\p{L}\p{M}'’-]*[.,]?(?: \p{L}[\p{L}\p{M}'’-]*[.,]?){0,5}$/u;
const LARGO_DEL_NOMBRE = 60;

/**
 * El nombre lo escribe quien compra y el email no se verifica: sin este control, cualquiera podría poner un mensaje o
 * una dirección web en el nombre y hacer que Teqo se lo mande a otra persona. Si no parece un nombre, saluda sin él.
 */
function saludo(nombre: string | null): string {
  const limpio = (nombre ?? "").trim().replace(/\s+/g, " ");
  return limpio.length <= LARGO_DEL_NOMBRE && PARECE_UN_NOMBRE.test(limpio) ? `Hola ${escapar(limpio)}` : "Hola";
}

function boton(enlace: string, texto: string): string {
  return `<p style="margin:24px 0 0;">
      <a href="${escapar(enlace)}" style="display:inline-block;background:#E80B2A;color:#FFFFFF;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:12px;">${escapar(texto)}</a>
    </p>`;
}

function base(titulo: string, cuerpo: string): string {
  return `<!doctype html>
<html lang="es">
<body style="margin:0;padding:0;background:#F4F4F5;font-family:Arial,Helvetica,sans-serif;color:#17191D;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F4F5;padding:24px 0;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:16px;overflow:hidden;">
        <tr><td style="background:#17191D;padding:20px 28px;">
          <span style="color:#FFFFFF;font-size:22px;font-weight:bold;letter-spacing:-0.5px;">teqo.</span>
        </td></tr>
        <tr><td style="padding:28px;">
          <h1 style="margin:0 0 16px;font-size:22px;line-height:28px;">${escapar(titulo)}</h1>
          ${cuerpo}
        </td></tr>
        <tr><td style="padding:16px 28px 24px;font-size:12px;line-height:18px;color:#676B73;border-top:1px solid #D5D7DC;">
          Teqo · Subí tu mundo. · Envío a domicilio a todo el país, salvo Tierra del Fuego.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export interface LineaDelEmail {
  nombre: string;
  cantidad: number;
  precioFinal: number;
}

function tablaDeLineas(lineas: LineaDelEmail[]): string {
  if (lineas.length === 0) return "";
  const filas = lineas
    .map(
      (l) => `<tr>
        <td style="padding:8px 0;border-bottom:1px solid #D5D7DC;font-size:14px;">${escapar(l.nombre)}<br><span style="color:#676B73;font-size:12px;">${l.cantidad} ${l.cantidad === 1 ? "unidad" : "unidades"}</span></td>
        <td align="right" style="padding:8px 0;border-bottom:1px solid #D5D7DC;font-size:14px;white-space:nowrap;">${pesos(l.precioFinal * l.cantidad)}</td>
      </tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;">${filas}</table>`;
}

/** Los productos sin precio: en los recordatorios va solo el total (que incluye envío y descuento) o ninguno. */
function listaDeProductos(lineas: Array<Pick<LineaDelEmail, "nombre" | "cantidad">>): string {
  if (lineas.length === 0) return "";
  const filas = lineas
    .map((l) => `<tr><td style="padding:8px 0;border-bottom:1px solid #D5D7DC;font-size:14px;">${escapar(l.nombre)}<br><span style="color:#676B73;font-size:12px;">${l.cantidad} ${l.cantidad === 1 ? "unidad" : "unidades"}</span></td></tr>`)
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;">${filas}</table>`;
}

const formatoDelPlazo = new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false });

const parrafo = (texto: string): string => `<p style="margin:0 0 12px;font-size:16px;line-height:24px;">${texto}</p>`;
const nota = (texto: string): string => `<p style="margin:16px 0 0;font-size:14px;line-height:22px;color:#676B73;">${texto}</p>`;

/**
 * El recuadro que dice desde cuándo se despacha una compra en preventa (o desde cuándo se prepara, si es con retiro en
 * el local). Va en la compra recibida y en el pago acreditado.
 */
function avisoDePreventa(fecha: string, retira = false): string {
  return `<p style="margin:0 0 12px;padding:12px 16px;font-size:15px;line-height:22px;background:#F4F4F5;border-left:4px solid #17191D;border-radius:8px;"><strong>Compra en preventa.</strong> ${retira ? "Se prepara" : "Se despacha"} completa desde el ${escapar(fechaLarga(fecha))}, cuando ingresen los productos que todavía no tienen stock.</p>`;
}

/** Con punto al final, si no termina ya en un signo de puntuación. */
const conPunto = (texto: string): string => (/[.!?…:;]$/.test(texto) ? texto : `${texto}.`);

/**
 * El recuadro de una compra con retiro en el local: dónde y cuándo se retira, y que hay que esperar el aviso de que el
 * pedido está listo. Va en la compra recibida y en el pago acreditado.
 */
function avisoDeRetiro(retiro: DatosDelRetiro): string {
  const donde = [retiro.direccion, retiro.horario].filter(Boolean).join(" · ");
  return `<p style="margin:0 0 12px;padding:12px 16px;font-size:15px;line-height:22px;background:#F4F4F5;border-left:4px solid #17191D;border-radius:8px;"><strong>Retiro en el local.</strong>${donde ? ` ${escapar(conPunto(donde))}` : ""} ${escapar(ACLARACION_DEL_RETIRO)}</p>`;
}

export function compraRecibidaHTML(params: {
  numero: string;
  nombre: string;
  lineas: LineaDelEmail[];
  subtotal: number;
  envio: number;
  descuento: number;
  total: number;
  medioPago: string;
  enlace: string;
  /** Si la compra lleva productos en preventa: desde qué fecha se despacha ("2027-01-15"). */
  preventaFecha?: string | null;
  /** Con retiro en el local: dónde y cuándo se retira. */
  retiro?: DatosDelRetiro | null;
}): string {
  const medio = nombreDelMedio(params.medioPago);
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, recibimos tu compra <strong>${escapar(params.numero)}</strong>. Queda pendiente de pago por ${escapar(medio)}.`)}
    ${params.preventaFecha ? avisoDePreventa(params.preventaFecha, Boolean(params.retiro)) : ""}
    ${params.retiro ? avisoDeRetiro(params.retiro) : ""}
    ${tablaDeLineas(params.lineas)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;">
      <tr><td style="padding:4px 0;color:#676B73;">Subtotal</td><td align="right" style="padding:4px 0;">${pesos(params.subtotal)}</td></tr>
      <tr><td style="padding:4px 0;color:#676B73;">${params.retiro ? "Retiro en el local" : "Envío"}</td><td align="right" style="padding:4px 0;">${params.envio > 0 ? pesos(params.envio) : "Sin cargo"}</td></tr>
      ${params.descuento > 0 ? `<tr><td style="padding:4px 0;color:#676B73;">Descuento</td><td align="right" style="padding:4px 0;">- ${pesos(params.descuento)}</td></tr>` : ""}
      <tr><td style="padding:8px 0;font-weight:bold;font-size:16px;">Total</td><td align="right" style="padding:8px 0;font-weight:bold;font-size:16px;">${pesos(params.total)}</td></tr>
    </table>
    ${nota("Todos los precios son finales, con IVA incluido.")}
    ${boton(params.enlace, "Ver mi compra y pagar")}
    ${nota("Con ese enlace vas a poder ver el estado del pedido y pagarlo. Si pagás por transferencia, ahí mismo cargás el comprobante. Si tenés dudas, respondé este email.")}`;
  return base("Recibimos tu compra", cuerpo);
}

/** Recordatorio a la mitad del plazo: la compra sigue en pie y falta el pago. */
export function faltaPagarHTML(params: { numero: string; nombre: string; total: number; medioPago: string | null; venceEn: Date | null; lineas: Array<Pick<LineaDelEmail, "nombre" | "cantidad">>; enlace: string }): string {
  const porTransferencia = params.medioPago === "transferencia";
  const plazo = params.venceEn ? ` Te guardamos los productos hasta el ${escapar(formatoDelPlazo.format(params.venceEn))}.` : "";
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, todavía no recibimos el pago de ${pesos(params.total)} de tu compra <strong>${escapar(params.numero)}</strong>.${plazo}`)}
    ${listaDeProductos(params.lineas)}
    ${boton(params.enlace, porTransferencia ? "Ver los datos para transferir" : "Pagar mi compra")}
    ${nota(
      porTransferencia
        ? "Si ya transferiste, no vuelvas a transferir: cargá el comprobante en la página de tu compra, con el botón de arriba, o respondé este email con el comprobante, y lo confirmamos. Si tuviste algún problema, escribinos por acá y te ayudamos."
        : "Si ya pagaste, no vuelvas a pagar: cuando se acredite te avisamos por email. Si tuviste algún problema con el pago, respondé este email y te ayudamos.",
    )}`;
  return base("Falta el pago de tu compra", cuerpo);
}

/** Al día siguiente de vencer: los productos se liberaron y la compra se puede armar de nuevo. */
export function compraVencidaHTML(params: { numero: string; nombre: string; lineas: Array<Pick<LineaDelEmail, "nombre" | "cantidad">>; enlace: string }): string {
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, venció el plazo para pagar tu compra <strong>${escapar(params.numero)}</strong> y liberamos los productos.`)}
    ${listaDeProductos(params.lineas)}
    ${parrafo("Si la seguís queriendo, la podés armar de nuevo desde acá, con el precio y el stock de este momento.")}
    ${boton(params.enlace, "Armar la compra de nuevo")}
    ${nota("Si ya pagaste, no vuelvas a pagar: respondé este email y lo revisamos. Si algo no te cerró o tuviste un problema, contanos por acá.")}`;
  return base("Venció tu compra", cuerpo);
}

/** A quien marcó en el checkout que quería un recordatorio y no llegó a confirmar la compra. */
export function carritoSinTerminarHTML(params: { nombre: string | null; lineas: Array<Pick<LineaDelEmail, "nombre" | "cantidad">>; enlace: string; enlaceParaOlvidar: string }): string {
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, nos pediste que te recordáramos la compra que no llegaste a terminar.`)}
    ${listaDeProductos(params.lineas)}
    ${boton(params.enlace, "Retomar mi compra")}
    ${nota("El precio y el stock son los del momento en que comprás. Si tenés alguna duda, respondé este email.")}
    ${nota(`Es el único recordatorio de este carrito. Si no querés que lo guardemos, <a href="${escapar(params.enlaceParaOlvidar)}" style="color:#676B73;">borralo acá</a>.`)}`;
  return base("Tu compra quedó sin terminar", cuerpo);
}

/** La foto del producto en los avisos de llegada. Solo direcciones https: lo demás no se muestra. */
function fotoDelProducto(imagen: string | null, nombre: string): string {
  if (!imagen || !/^https:\/\/[^\s"'<>]+$/.test(imagen)) return "";
  return `<p style="margin:16px 0;"><img src="${escapar(imagen)}" alt="${escapar(nombre)}" width="220" style="display:block;max-width:220px;width:100%;height:auto;border:1px solid #D5D7DC;border-radius:16px;"></p>`;
}

/**
 * A quien pidió «Avisame cuando llegue». `stock`: el producto ya se puede comprar y el pedido de aviso se cierra.
 * `preventa`: todavía no tiene stock, pero se puede comprar en preventa; el pedido sigue abierto para el aviso de stock.
 * Va sin precio: el que vale es el del momento de la compra.
 */
export function avisoDeLlegadaHTML(params: {
  tipo: "stock" | "preventa";
  producto: string;
  imagen: string | null;
  /** Solo en la preventa: desde qué fecha se despacha ("2027-01-15"). */
  preventaFecha: string | null;
  enlace: string;
  /** Solo en la preventa: para no recibir el aviso de stock que falta. */
  enlaceDeBaja: string | null;
}): string {
  const producto = `<strong>${escapar(params.producto)}</strong>`;
  if (params.tipo === "preventa") {
    const despacho = params.preventaFecha ? ` Se despacha desde el ${escapar(fechaLarga(params.preventaFecha))}.` : "";
    const cuerpo = `
    ${parrafo(`Hola, nos pediste que te avisáramos por ${producto}. Todavía no tiene stock, pero ya se puede comprar en preventa.${despacho}`)}
    ${fotoDelProducto(params.imagen, params.producto)}
    ${boton(params.enlace, "Ver el producto")}
    ${nota("Las unidades de la preventa no quedan reservadas con este aviso: se venden por orden de compra, con el precio de ese momento.")}
    ${nota(
      `Cuando tenga stock te avisamos una vez más.${params.enlaceDeBaja ? ` Si no querés ese aviso, <a href="${escapar(params.enlaceDeBaja)}" style="color:#676B73;">cancelalo acá</a>.` : ""}`,
    )}`;
    return base("Ya se puede comprar en preventa", cuerpo);
  }
  const cuerpo = `
    ${parrafo(`Hola, nos pediste que te avisáramos por ${producto}: ya tiene stock.`)}
    ${fotoDelProducto(params.imagen, params.producto)}
    ${boton(params.enlace, "Ver el producto")}
    ${nota("Las unidades no quedan reservadas con este aviso: el precio y el stock son los del momento en que comprás.")}
    ${nota("Es el último aviso por este producto. Si tenés alguna duda, respondé este email.")}`;
  return base("Ya tiene stock", cuerpo);
}

export function pagoAcreditadoHTML(params: {
  numero: string;
  nombre: string;
  total: number;
  demora: string | null;
  enlace: string;
  preventaFecha?: string | null;
  /** Con retiro en el local: dónde y cuándo se retira. No lleva plazo ni número de seguimiento. */
  retiro?: DatosDelRetiro | null;
}): string {
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, se acreditó el pago de ${pesos(params.total)} de tu compra <strong>${escapar(params.numero)}</strong>.${params.preventaFecha ? "" : " Ya empezamos a prepararla."}`)}
    ${params.preventaFecha ? avisoDePreventa(params.preventaFecha, Boolean(params.retiro)) : ""}
    ${params.retiro ? avisoDeRetiro(params.retiro) : ""}
    ${!params.retiro && params.demora ? parrafo(escapar(params.demora)) : ""}
    ${boton(params.enlace, "Ver mi compra")}
    ${params.retiro ? "" : nota("Cuando despachemos el pedido te mandamos el número de seguimiento por este mismo medio.")}`;
  return base("Pago acreditado", cuerpo);
}

export function pedidoEnviadoHTML(params: {
  numero: string;
  nombre: string;
  transporte: string | null;
  seguimiento: string | null;
  demora: string | null;
  enlace: string;
  /** Link de seguimiento del envío (Zipnova o el transporte). */
  enlaceSeguimiento?: string | null;
  /** Si retira en una sucursal del transporte: cuál. */
  sucursal?: string | null;
}): string {
  const seguimiento = params.seguimiento
    ? parrafo(`Número de seguimiento${params.transporte ? ` de ${escapar(params.transporte)}` : ""}: <strong>${escapar(params.seguimiento)}</strong>`)
    : params.transporte
      ? parrafo(`Lo lleva ${escapar(params.transporte)}.`)
      : "";
  const destino = params.sucursal
    ? `ya está en camino a la sucursal donde lo retirás: ${escapar(params.sucursal)}. Te avisan cuando esté listo para retirar.`
    : "ya salió hacia tu domicilio.";
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, tu compra <strong>${escapar(params.numero)}</strong> ${destino}`)}
    ${seguimiento}
    ${params.demora ? parrafo(escapar(params.demora)) : ""}
    ${params.enlaceSeguimiento ? boton(params.enlaceSeguimiento, "Seguir el envío") : ""}
    ${boton(params.enlace, "Ver mi compra")}`;
  return base("Tu pedido está en camino", cuerpo);
}

/**
 * El aviso de pedido preparado y listo de una compra con retiro en el local: recién con este mail se pasa a retirar.
 * Sale cuando el panel marca la compra como lista para retirar (el paso "enviado" de una compra con retiro).
 */
export function listaParaRetirarHTML(params: { numero: string; nombre: string; retiro: DatosDelRetiro; enlace: string }): string {
  const { direccion, horario, indicaciones } = params.retiro;
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, tu compra <strong>${escapar(params.numero)}</strong> está preparada y lista para retirar en el local.`)}
    ${direccion ? parrafo(`<strong>Dónde:</strong> ${escapar(direccion)}`) : ""}
    ${horario ? parrafo(`<strong>Cuándo:</strong> ${escapar(horario)}`) : ""}
    ${indicaciones ? parrafo(escapar(indicaciones)) : ""}
    ${boton(params.enlace, "Ver mi compra")}
    ${nota("Si tenés dudas, respondé este email.")}`;
  return base("Tu pedido está listo para retirar", cuerpo);
}

/**
 * Se cargó el transporte y el número de seguimiento desde el panel. No dice que el pedido ya salió: eso lo
 * avisa pedidoEnviadoHTML cuando la compra pasa a enviada.
 */
export function seguimientoCargadoHTML(params: {
  numero: string;
  nombre: string;
  transporte: string | null;
  seguimiento: string;
  enlace: string;
  /** Link de seguimiento del envío (Zipnova o el transporte), si se conoce. */
  enlaceSeguimiento?: string | null;
  /** Si retira en una sucursal del transporte: cuál. */
  sucursal?: string | null;
}): string {
  const dondeSeguirlo = params.enlaceSeguimiento
    ? boton(params.enlaceSeguimiento, "Seguir el envío")
    : params.transporte
      ? nota(`Con ese número lo seguís en el sitio de ${escapar(params.transporte)}.`)
      : "";
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, ya podés seguir el envío de tu compra <strong>${escapar(params.numero)}</strong>.`)}
    ${parrafo(`Número de seguimiento${params.transporte ? ` de ${escapar(params.transporte)}` : ""}: <strong>${escapar(params.seguimiento)}</strong>`)}
    ${params.sucursal ? parrafo(`Lo retirás en esta sucursal: ${escapar(params.sucursal)}. Te avisan cuando esté listo para retirar.`) : ""}
    ${dondeSeguirlo}
    ${boton(params.enlace, "Ver mi compra")}`;
  return base("Tu compra ya tiene seguimiento", cuerpo);
}

export interface CuponDelEmail {
  codigo: string;
  tipo: "percentage" | "fixed";
  valor: number;
  minimo: number | null;
  tope: number | null;
  venceEn: string | null;
}

const formatoFecha = new Intl.DateTimeFormat("es-AR", { dateStyle: "long", timeZone: "America/Argentina/Buenos_Aires" });

/** "10% de descuento en compras desde $ 100.000, hasta $ 20.000": lo mismo que muestra Mi cuenta. */
export function describirCupon(c: { tipo: string; valor: number; minimo: number | null; tope: number | null }): string {
  const descuento = c.tipo === "fixed" ? `${pesos(c.valor)} de descuento` : `${Number(c.valor)}% de descuento`;
  const desde = c.minimo && c.minimo > 0 ? ` en compras desde ${pesos(c.minimo)}` : "";
  const hasta = c.tipo !== "fixed" && c.tope && c.tope > 0 ? `, hasta ${pesos(c.tope)}` : "";
  return `${descuento}${desde}${hasta}`;
}

function bloqueDeCupon(cupon: CuponDelEmail, email: string, enlaceCuenta: string): string {
  const vence = cupon.venceEn ? ` Vence el ${formatoFecha.format(new Date(cupon.venceEn))}.` : "";
  return `<div style="margin:24px 0 0;padding:20px;border:1px dashed #17191D;border-radius:16px;">
      <p style="margin:0 0 8px;font-size:14px;line-height:20px;color:#676B73;">Para tu próxima compra</p>
      <p style="margin:0 0 8px;font-size:26px;line-height:32px;font-weight:bold;letter-spacing:2px;">${escapar(cupon.codigo)}</p>
      <p style="margin:0 0 12px;font-size:15px;line-height:22px;">${escapar(describirCupon(cupon))}.${escapar(vence)}</p>
      <p style="margin:0;font-size:14px;line-height:21px;color:#676B73;">Para usarlo, activalo en Mi cuenta: entrás con este email (${escapar(email)}), con Google o con una contraseña. Después lo cargás al finalizar la compra, con la sesión abierta.</p>
      ${boton(enlaceCuenta, "Activar mi cupón")}
    </div>`;
}

export function pedidoEntregadoHTML(params: {
  numero: string;
  nombre: string;
  enlace: string;
  enlaceArrepentimiento: string;
  /** Cupón para la próxima compra, si está activo en el panel. */
  cupon?: CuponDelEmail | null;
  email?: string;
  enlaceCuenta?: string;
  /** Puntos Teqo que sumó la compra, si el programa está activo. */
  puntos?: { cantidad: number; desde: string | null; enlace: string } | null;
  /** La compra era con retiro en el local: se retiró, no la llevó un transporte. */
  retirada?: boolean;
}): string {
  const puntos = params.puntos
    ? nota(
        `Sumaste <strong>${new Intl.NumberFormat("es-AR").format(params.puntos.cantidad)} puntos Teqo</strong> con esta compra.${
          params.puntos.desde ? ` Los podés usar desde el ${escapar(formatoFecha.format(new Date(params.puntos.desde)))},` : " Los ves"
        } en <a href="${escapar(params.puntos.enlace)}" style="color:#17191D;">Mi cuenta</a>.`,
      )
    : "";
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, tu compra <strong>${escapar(params.numero)}</strong> figura como ${params.retirada ? "retirada" : "entregada"}.`)}
    ${parrafo("Si algo no está bien, respondé este email y lo resolvemos.")}
    ${nota(`Podés arrepentirte de la compra dentro de los 10 días corridos desde hoy, sin dar motivos, con el <a href="${escapar(params.enlaceArrepentimiento)}" style="color:#17191D;">botón de arrepentimiento</a>.`)}
    ${boton(params.enlace, "Ver mi compra")}
    ${puntos}
    ${params.cupon && params.email && params.enlaceCuenta ? bloqueDeCupon(params.cupon, params.email, params.enlaceCuenta) : ""}`;
  return base(params.retirada ? "Retiraste tu pedido" : "Entregamos tu pedido", cuerpo);
}

export function facturaDisponibleHTML(params: { numero: string; nombre: string; enlace: string; enlaceFactura: string }): string {
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, te mandamos la factura de tu compra <strong>${escapar(params.numero)}</strong>. Va adjunta en PDF.`)}
    ${boton(params.enlaceFactura, "Bajar la factura")}
    ${nota(`También la tenés en <a href="${escapar(params.enlace)}" style="color:#17191D;">tu compra</a> y en Mi cuenta. Si ves un dato mal, respondé este email.`)}`;
  return base("Tu factura", cuerpo);
}

export function pedidoCanceladoHTML(params: { numero: string; nombre: string; motivo: string | null; pagado: boolean; enlace: string }): string {
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, tu compra <strong>${escapar(params.numero)}</strong> quedó cancelada${params.motivo ? `: ${escapar(params.motivo)}` : "."}`)}
    ${params.pagado ? parrafo("Como ya estaba paga, te devolvemos el dinero por el mismo medio con el que pagaste. Te avisamos cuando esté hecho.") : ""}
    ${boton(params.enlace, "Ver mi compra")}
    ${nota("Si tenés dudas, respondé este email.")}`;
  return base("Compra cancelada", cuerpo);
}

/**
 * El reintegro ya está hecho. `cancelada` distingue la compra que no llegó a salir (se cancela con el reintegro,
 * por ejemplo cuando el proveedor ya no tiene el producto) de la devolución de una compra entregada.
 */
export function pedidoReintegradoHTML(params: {
  numero: string;
  nombre: string;
  motivo: string | null;
  monto: string;
  /** El proveedor que cobró (Mercado Pago, Mobbex u Openpay); nulo si se pagó por transferencia. */
  pagadoCon: string | null;
  cancelada: boolean;
  enlace: string;
}): string {
  const numero = `<strong>${escapar(params.numero)}</strong>`;
  const queda = params.cancelada ? `tu compra ${numero} quedó cancelada` : `hicimos un reintegro de tu compra ${numero}`;
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, ${queda}${params.motivo ? `: ${escapar(params.motivo)}` : "."}`)}
    ${parrafo(
      params.pagadoCon
        ? `Te devolvimos <strong>${escapar(params.monto)}</strong> por ${escapar(params.pagadoCon)}, al mismo medio con el que pagaste. Cuándo lo ves acreditado depende de ${escapar(params.pagadoCon)} y de tu banco o tarjeta.`
        : `Te devolvimos <strong>${escapar(params.monto)}</strong> por transferencia bancaria.`,
    )}
    ${boton(params.enlace, "Ver mi compra")}
    ${nota("Si tenés dudas, respondé este email.")}`;
  return base(params.cancelada ? "Compra cancelada y reintegrada" : "Reintegro de tu compra", cuerpo);
}

export function arrepentimientoRecibidoHTML(params: { codigo: string; nombre: string | null; numero: string | null }): string {
  const cuerpo = `
    ${parrafo(`${saludo(params.nombre)}, recibimos tu pedido de arrepentimiento${params.numero ? ` sobre la compra <strong>${escapar(params.numero)}</strong>` : ""}.`)}
    ${parrafo(`Tu código de identificación es <strong style="font-size:20px;letter-spacing:1px;">${escapar(params.codigo)}</strong>. Guardalo: con él seguimos el trámite.`)}
    ${parrafo("Dentro de las 24 horas te escribimos por este medio con los pasos para la devolución y el reintegro.")}
    ${nota("Podés arrepentirte dentro de los 10 días corridos desde que recibiste el producto. Si tenés dudas, respondé este email.")}`;
  return base("Recibimos tu arrepentimiento", cuerpo);
}

// ── Opiniones de compras verificadas ────────────────────────────────────────

const notaChica = (texto: string): string => `<p style="margin:20px 0 0;font-size:12px;line-height:18px;color:#676B73;">${texto}</p>`;

/** "la tienda" o el nombre del producto en negrita: de qué es la opinión, dicho dentro de una oración. */
const sobreQue = (sobre: string | null): string => (sobre ? `<strong>${escapar(sobre)}</strong>` : "la tienda");

/**
 * Cinco estrellas, cada una un enlace de 40×40 al formulario con esa calificación ya marcada. Van como caracteres y
 * no como imágenes (muchos clientes de correo las bloquean) y en una tabla, que es lo único que todos respetan para
 * el tamaño y la separación. `enlaceDe(n)` arma el enlace de n estrellas.
 */
function estrellasEnlazadas(enlaceDe: (estrellas: number) => string): string {
  const celdas = [1, 2, 3, 4, 5]
    .map((n) => {
      const etiqueta = `${n} ${n === 1 ? "estrella" : "estrellas"}`;
      return `<td width="40" height="40" align="center" valign="middle" style="width:40px;height:40px;padding:0;">
          <a href="${escapar(enlaceDe(n))}" title="${etiqueta}" aria-label="${etiqueta}" style="display:block;width:40px;height:40px;line-height:40px;text-align:center;font-size:28px;color:#C9CCD2;text-decoration:none;">&#9733;</a>
        </td>`;
    })
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 0;"><tr>${celdas}</tr></table>`;
}

/** Una caja con lo que se califica (la tienda o un producto) y sus estrellas. Sin foto: los clientes de correo bloquean imágenes. */
function cajaParaCalificar(titulo: string, detalle: string | null, estrellas: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;border:1px solid #D5D7DC;border-radius:12px;border-collapse:separate;">
      <tr><td style="padding:16px 18px;">
        <p style="margin:0;font-size:15px;line-height:22px;font-weight:bold;">${escapar(titulo)}</p>
        ${detalle ? `<p style="margin:0;font-size:13px;line-height:20px;color:#676B73;">${escapar(detalle)}</p>` : ""}
        ${estrellas}
      </td></tr>
    </table>`;
}

/**
 * Pide la opinión de una compra entregada: sale una sola vez, 10 días después de la entrega. Tocar una estrella abre
 * el formulario con esa calificación marcada; `enlace` es el del formulario (ya trae `?t=`), así que lo demás va con `&`.
 */
export function pedirOpinionHTML(p: {
  nombre: string | null;
  numero: string;
  enlace: string;
  productos: Array<{ id: number; nombre: string }>;
  /** Los productos de la compra que no entraron en el mail: se califican en el formulario. */
  masProductos: number;
  enlaceParaFrenar: string;
}): string {
  // "Hola, Martín." en su propio párrafo, como en la maqueta. El nombre puede terminar en punto o coma ("Juan P."):
  // se saca para no cerrar con dos signos.
  const hola = saludo(p.nombre).replace(/^Hola /, "Hola, ").replace(/[.,]$/, "");
  const tienda = cajaParaCalificar(
    "La tienda",
    "Cómo te atendimos y cómo te llegó la compra",
    estrellasEnlazadas((n) => `${p.enlace}&tienda=${n}`),
  );
  const productos = p.productos
    .map((producto) => cajaParaCalificar(producto.nombre, null, estrellasEnlazadas((n) => `${p.enlace}&producto=${producto.id}&estrellas=${n}`)))
    .join("");
  const mas =
    p.masProductos > 0
      ? `<p style="margin:0 0 12px;font-size:14px;line-height:22px;color:#676B73;">Y ${p.masProductos} ${p.masProductos === 1 ? "producto más" : "productos más"}: los calificás desde «Escribir mi opinión».</p>`
      : "";
  const cuerpo = `
    ${parrafo(`${hola}.`)}
    ${parrafo(`Hace unos días recibiste tu compra <strong>${escapar(p.numero)}</strong>. Contanos cómo te fue: tu opinión ayuda a quien está por comprar y a nosotros a mejorar. Tocá las estrellas y listo.`)}
    ${tienda}
    ${productos}
    ${mas}
    ${boton(p.enlace, "Escribir mi opinión")}
    ${nota("Publicamos todas las opiniones, también las negativas. Solo sacamos insultos, datos personales y enlaces. Opinar es voluntario y no te damos nada a cambio.")}
    ${nota("¿Tuviste un problema con la compra? Respondé este mail y lo vemos aparte.")}
    ${notaChica(`Te escribimos una sola vez por esta compra. Si no querés recibir más pedidos de opinión, <a href="${escapar(p.enlaceParaFrenar)}" style="color:#676B73;">dejá de recibirlos</a>.`)}`;
  return base("¿Cómo te fue con tu compra?", cuerpo);
}

/** Teqo respondió una opinión publicada. Sale la primera vez que se responde. */
export function opinionRespondidaHTML(p: { nombre: string | null; numero: string; sobre: string | null; respuesta: string; enlace: string }): string {
  // La respuesta la escribe el panel: se escapa igual y se respetan sus saltos de línea.
  const respuesta = escapar(p.respuesta).replace(/\r?\n/g, "<br>");
  const cuerpo = `
    ${parrafo(`${saludo(p.nombre)}, respondimos la opinión que dejaste por tu compra <strong>${escapar(p.numero)}</strong>, sobre ${sobreQue(p.sobre)}.`)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0 0;background:#F4F4F5;border-radius:12px;">
      <tr><td style="padding:16px 18px;">
        <p style="margin:0 0 6px;font-size:13px;line-height:20px;color:#676B73;">Respondió el equipo de Teqo</p>
        <p style="margin:0;font-size:15px;line-height:22px;">${respuesta}</p>
      </td></tr>
    </table>
    ${boton(p.enlace, "Ver tu opinión publicada")}
    ${nota("Si querés agregar algo, respondé este mail.")}`;
  return base("Te respondimos tu opinión", cuerpo);
}

/**
 * La opinión no se publicó. `motivo` llega como texto para completar "No la publicamos porque…" (por ejemplo,
 * "tiene datos personales"). Tono neutro: dice qué pasó, sin culpar a nadie.
 */
export function opinionOcultaHTML(p: { nombre: string | null; numero: string; sobre: string | null; motivo: string }): string {
  const cuerpo = `
    ${parrafo(`${saludo(p.nombre)}, leímos la opinión que dejaste por tu compra <strong>${escapar(p.numero)}</strong>, sobre ${sobreQue(p.sobre)}. Gracias por tomarte el tiempo.`)}
    ${parrafo(`No la publicamos porque ${escapar(p.motivo)}.`)}
    ${nota("Si querés, podés escribirnos respondiendo este mail.")}`;
  return base("Sobre tu opinión", cuerpo);
}
