import jsPDF from "jspdf";
import { llamarPagos, NOMBRE_DEL_MEDIO } from "@/lib/api/pagos";
import { nombreDelNumeroDeCuenta } from "@/lib/tienda/pagos";

/**
 * El PDF del pedido para mandarle al comprador (Ventas › Pagos › Descargar PDF). Diseño elegido por Nico el 22/12/2026:
 * la maqueta B, "franja grafito" (encabezado grafito con el logo blanco, franja roja, tarjetas de comprador, envío y
 * pago, la lista de productos, y abajo los datos para transferir junto al total). Solo lleva lo que el comprador ya ve en
 * la página de su compra: nunca costos ni márgenes.
 */

export interface DatosDelComprobante {
  numero: string;
  fecha: string;
  estado: string;
  medio_pago: string | null;
  comprador: { nombre: string | null; email: string | null; telefono: string | null; documento: string | null };
  direccion: Record<string, string | number | null> | null;
  /** `opcion` "local" es retiro en el local: ahí `sucursal` trae dónde y cuándo se retira, un dato por renglón. */
  envio: { costo: number; transporte: string | null; sucursal: string | null; opcion?: string | null };
  lineas: Array<{ nombre: string; cantidad: number; precio: number }>;
  subtotal: number;
  descuento: number;
  total: number;
  cuenta: { titular: string | null; cuit: string | null; banco: string | null; cbu: string | null; alias: string | null } | null;
  vence_en: string | null;
  enlace: string | null;
}

export const leerComprobante = (orderId: number) => llamarPagos<DatosDelComprobante>("comprobante", { consulta: { order_id: orderId } });

const ESTADO: Record<string, string> = {
  pendiente_pago: "Pendiente de pago",
  pagado: "Pagado",
  preparando: "En preparación",
  enviado: "Enviado",
  entregado: "Entregado",
  cancelado: "Cancelado",
  reintegrado: "Reintegrado",
  vencido: "Vencido",
};

/** Con retiro en el local, dos estados se llaman distinto. */
const ESTADO_CON_RETIRO: Record<string, string> = { enviado: "Listo para retirar", entregado: "Retirado" };

// Colores de la marca (Prisma × Central), en RGB para jsPDF.
const GRAFITO: [number, number, number] = [22, 24, 28];
const ROJO: [number, number, number] = [232, 11, 42];
const GRIS_TEXTO: [number, number, number] = [95, 99, 107];
const GRIS_CLARO: [number, number, number] = [201, 203, 208];
const BORDE: [number, number, number] = [212, 214, 219];
const FONDO: [number, number, number] = [244, 244, 245];

const ZONA = "America/Argentina/Buenos_Aires";
const pesos = (n: number) => `$ ${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(Math.round(n))}`;
const fecha = (iso: string) => new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: ZONA }).format(new Date(iso));
const fechaYHora = (iso: string) =>
  new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: ZONA }).format(new Date(iso));
const texto = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/** Arma el PDF (A4, en milímetros). `logo` es el logo blanco en PNG como data URL; sin él, el nombre va en texto. */
export function armarPdfDelPedido(d: DatosDelComprobante, logo: string | null): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const ancho = 210;
  const margen = 17;
  const util = ancho - margen * 2;

  // Encabezado grafito con el logo, el número y el estado.
  doc.setFillColor(...GRAFITO);
  doc.rect(0, 0, ancho, 50, "F");
  if (logo) doc.addImage(logo, "PNG", margen, 11, 34, 14.7, undefined, "FAST");
  else {
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(22);
    doc.text("teqo.", margen, 22);
  }
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(24);
  doc.text(`Tu pedido ${d.numero}`, margen, 41);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...GRIS_CLARO);
  doc.text(fecha(d.fecha), ancho - margen, 31, { align: "right" });
  const retira = d.envio.opcion === "local";
  const estado = (retira ? ESTADO_CON_RETIRO[d.estado] : undefined) ?? ESTADO[d.estado] ?? d.estado;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  const anchoEstado = doc.getTextWidth(estado) + 8;
  doc.setFillColor(...ROJO);
  doc.roundedRect(ancho - margen - anchoEstado, 35, anchoEstado, 6.5, 3.25, 3.25, "F");
  doc.setTextColor(255, 255, 255);
  doc.text(estado, ancho - margen - anchoEstado / 2, 39.4, { align: "center" });
  doc.setFillColor(...ROJO);
  doc.rect(0, 50, ancho, 1.6, "F");

  // Tarjetas: para quién, a dónde y cómo se paga.
  const dir = d.direccion ?? {};
  const calle = [texto(dir.calle), texto(dir.numero), texto(dir.piso)].filter(Boolean).join(" ");
  const zona = [texto(dir.localidad), texto(dir.provincia)].filter(Boolean).join(", ");
  const tarjetas: Array<{ titulo: string; lineas: string[]; envuelve?: boolean }> = [
    {
      titulo: "PARA",
      lineas: [texto(d.comprador.nombre) || "Sin nombre", texto(d.comprador.email), d.comprador.documento ? `DNI/CUIT ${texto(d.comprador.documento)}` : texto(d.comprador.telefono)].filter(Boolean),
    },
    {
      titulo: retira ? "RETIRA EN EL LOCAL" : d.envio.sucursal ? "RETIRA EN" : "ENVÍO A",
      // La dirección del local ocupa los renglones que necesite: en este comprobante no se corta.
      envuelve: retira,
      lineas: retira
        ? texto(d.envio.sucursal)
            .split("\n")
            .map((renglon) => renglon.trim())
            .filter(Boolean)
        : d.envio.sucursal
          ? [texto(d.envio.sucursal), zona].filter(Boolean)
          : [calle, zona, dir.codigo_postal ? `CP ${texto(dir.codigo_postal)}` : ""].filter(Boolean),
    },
    {
      titulo: "PAGO",
      lineas: [
        NOMBRE_DEL_MEDIO[d.medio_pago ?? ""] ?? texto(d.medio_pago),
        d.vence_en ? `Hasta el ${fechaYHora(d.vence_en)}` : "",
      ].filter(Boolean),
    },
  ];
  const anchoTarjeta = (util - 8) / 3;
  tarjetas.forEach((t, i) => {
    const x = margen + i * (anchoTarjeta + 4);
    doc.setDrawColor(...BORDE);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, 60, anchoTarjeta, 29, 3, 3, "S");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(...GRIS_TEXTO);
    doc.text(t.titulo, x + 4, 66);
    doc.setFontSize(9);
    doc.setTextColor(...GRAFITO);
    let y = 71.5;
    const renglones = t.envuelve ? t.lineas.flatMap((linea) => doc.splitTextToSize(linea, anchoTarjeta - 8) as string[]) : t.lineas;
    renglones.slice(0, 3).forEach((linea, j) => {
      doc.setFont("helvetica", j === 0 ? "bold" : "normal");
      const corta = doc.splitTextToSize(linea, anchoTarjeta - 8)[0] as string;
      doc.text(corta, x + 4, y);
      y += 5;
    });
  });

  // Productos.
  let y = 99;
  const encabezado = () => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(...GRIS_TEXTO);
    doc.text("PRODUCTO", margen, y);
    doc.text("PRECIO", ancho - margen, y, { align: "right" });
    y += 2.5;
    doc.setDrawColor(...GRAFITO);
    doc.setLineWidth(0.4);
    doc.line(margen, y, ancho - margen, y);
    y += 6;
  };
  encabezado();
  const fila = (izquierda: string, derecha: string, gris = false, linea = true) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...(gris ? GRIS_TEXTO : GRAFITO));
    const partes = doc.splitTextToSize(izquierda, util - 40) as string[];
    if (y + partes.length * 4.6 > 228) {
      doc.addPage();
      y = 20;
      encabezado();
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      doc.setTextColor(...(gris ? GRIS_TEXTO : GRAFITO));
    }
    doc.text(partes, margen, y);
    doc.text(derecha, ancho - margen, y, { align: "right" });
    y += partes.length * 4.6 + 1.6;
    if (linea) {
      doc.setDrawColor(...BORDE);
      doc.setLineWidth(0.25);
      doc.line(margen, y, ancho - margen, y);
    }
    y += 5;
  };
  for (const l of d.lineas) fila(`${l.cantidad} × ${l.nombre}`, pesos(l.precio));
  if (d.descuento > 0) fila("Descuento", `- ${pesos(d.descuento)}`, true);
  const envioTexto = d.envio.costo > 0 ? pesos(d.envio.costo) : d.envio.transporte === "A coordinar" ? "A coordinar" : "Sin cargo";
  // Una compra que se hizo con envío y al final se retira conserva lo que se pagó de envío.
  fila(retira && !(d.envio.costo > 0) ? "Retiro en el local" : d.envio.transporte && d.envio.transporte !== "A coordinar" ? `Envío (${d.envio.transporte})` : "Envío", envioTexto, true, false);

  // Abajo: datos para transferir (o el enlace para pagar) y el total.
  const alto = 40;
  if (y + alto > 270) {
    doc.addPage();
    y = 20;
  }
  const mitad = (util - 4) / 2;
  doc.setFillColor(...FONDO);
  doc.roundedRect(margen, y, mitad, alto, 3, 3, "F");
  doc.setTextColor(...GRAFITO);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  let yIzq = y + 7.5;
  const dato = (etiqueta: string, valor: string | null) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...GRIS_TEXTO);
    doc.text(`${etiqueta}:`, margen + 5, yIzq);
    doc.setTextColor(...GRAFITO);
    doc.text(texto(valor) || "-", margen + 5 + doc.getTextWidth(`${etiqueta}: `), yIzq);
    yIzq += 5.6;
  };
  if (d.cuenta) {
    doc.text("Datos para transferir", margen + 5, yIzq);
    yIzq += 6.5;
    dato("Titular", d.cuenta.titular);
    dato("CUIT", d.cuenta.cuit);
    dato("Banco", d.cuenta.banco);
    dato(nombreDelNumeroDeCuenta(d.cuenta.cbu), d.cuenta.cbu);
    dato("Alias", d.cuenta.alias);
  } else if (d.enlace) {
    doc.text("Para pagar", margen + 5, yIzq);
    yIzq += 6.5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text(doc.splitTextToSize("Entrá a tu compra desde este enlace:", mitad - 10) as string[], margen + 5, yIzq);
    yIzq += 5.6;
    doc.setTextColor(...ROJO);
    doc.setFontSize(7.5);
    doc.textWithLink(doc.splitTextToSize(d.enlace, mitad - 10)[0] as string, margen + 5, yIzq, { url: d.enlace });
  } else {
    doc.text(estado, margen + 5, yIzq);
  }

  const xDer = margen + mitad + 4;
  doc.setFillColor(...GRAFITO);
  doc.roundedRect(xDer, y, mitad, alto, 3, 3, "F");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...GRIS_CLARO);
  const etiquetaTotal = d.medio_pago === "transferencia" ? "Total por transferencia" : "Total";
  doc.text(etiquetaTotal, xDer + mitad - 5, y + 11, { align: "right" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(28);
  doc.setTextColor(255, 255, 255);
  doc.text(pesos(d.total), xDer + mitad - 5, y + 25, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...GRIS_CLARO);
  doc.text("Precios finales con IVA incluido", xDer + mitad - 5, y + 33, { align: "right" });

  // Pie.
  doc.setDrawColor(...BORDE);
  doc.setLineWidth(0.25);
  doc.line(margen, 281, ancho - margen, 281);
  doc.setFontSize(8.5);
  doc.setTextColor(...GRIS_TEXTO);
  doc.text(d.estado === "pendiente_pago" ? "El pedido se prepara cuando se acredita el pago." : "Gracias por tu compra.", margen, 286);
  doc.text("teqo.com.ar", ancho - margen, 286, { align: "right" });
  return doc;
}

async function logoBlanco(): Promise<string | null> {
  try {
    const respuesta = await fetch("/marca/teqo-logo-blanco.png");
    if (!respuesta.ok) return null;
    const blob = await respuesta.blob();
    return await new Promise<string | null>((listo) => {
      const lector = new FileReader();
      lector.onload = () => listo(typeof lector.result === "string" ? lector.result : null);
      lector.onerror = () => listo(null);
      lector.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** Baja el PDF del pedido con el nombre "Teqo-ORD-0022.pdf". */
export async function descargarPdfDelPedido(orderId: number): Promise<void> {
  const [datos, logo] = await Promise.all([leerComprobante(orderId), logoBlanco()]);
  armarPdfDelPedido(datos, logo).save(`Teqo-${datos.numero}.pdf`);
}
