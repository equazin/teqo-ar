import type { VercelRequest, VercelResponse } from "@vercel/node";

import andreani from "./_tienda/andreani.js";
import checkout from "./_tienda/checkout.js";
import cuenta from "./_tienda/cuenta.js";
import envios from "./_tienda/envios.js";
import feed from "./_tienda/feed.js";
import legal from "./_tienda/legal.js";
import llegadas from "./_tienda/llegadas.js";
import medicion from "./_tienda/medicion.js";
import mercadolibre from "./_tienda/mercadolibre.js";
import opiniones from "./_tienda/opiniones.js";
import orders from "./_tienda/orders.js";
import pagina from "./_tienda/pagina.js";
import pagos from "./_tienda/pagos.js";
import precios from "./_tienda/precios.js";
import recordatorios from "./_tienda/recordatorios.js";
import seguimiento from "./_tienda/seguimiento.js";
import sincronizacion from "./_tienda/sincronizacion.js";

/**
 * Tienda: una sola función para las cinco rutas de la tienda, porque el plan Hobby de
 * Vercel admite 12 funciones por deploy. vercel.json reescribe /api/checkout, /api/legal,
 * /api/orders, /api/pagos y /api/precios a /api/tienda?modulo=... conservando la consulta,
 * así el front, los crons y el aviso de Mercado Pago siguen usando las direcciones de siempre.
 * La sincronización automática (dólar del BNA y costos y stock de ELIT, New Bytes y AIR) se llama directo:
 * /api/tienda?modulo=sincronizacion.
 * El seguimiento de los envíos de Andreani, también: /api/tienda?modulo=andreani (crons, panel y avisos de Andreani).
 * Lo que consulta la página de la compra al abrirla y el seguimiento de Entregar: /api/tienda?modulo=seguimiento.
 * Los recordatorios de compras y carritos sin terminar: /api/tienda?modulo=recordatorios (la base, la tienda y el panel).
 * Las opiniones de compras verificadas: /api/tienda?modulo=opiniones (la base, el formulario del mail y el panel).
 * «Avisame cuando llegue»: /api/tienda?modulo=llegadas (la ficha del producto, el enlace del mail y la base).
 * El feed de productos para Google sale por /feed-google.xml (modulo=feed).
 * La compra que cuenta la página de la compra, reenviada a la API de Conversiones de Meta: modulo=medicion.
 * Mercado Libre: /api/tienda?modulo=mercadolibre (el panel y la base). La vuelta de la autorización llega por
 * /api/mercadolibre/retorno, que vercel.json reescribe a recurso=retorno.
 * Las direcciones de categoría o de producto sin página propia en el despliegue pasan por modulo=pagina, que
 * responde 200 o 404 según existan.
 */

export const config = { maxDuration: 60 };

type Manejador = (req: VercelRequest, res: VercelResponse) => Promise<unknown> | unknown;

const MODULOS: Record<string, Manejador> = { andreani, checkout, cuenta, envios, feed, legal, llegadas, medicion, mercadolibre, opiniones, orders, pagina, pagos, precios, recordatorios, seguimiento, sincronizacion };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const modulo = typeof req.query.modulo === "string" ? req.query.modulo : "";
  // Solo los módulos propios: "constructor" o "toString" vienen del prototipo y dejarían la llamada sin respuesta.
  const manejador = Object.prototype.hasOwnProperty.call(MODULOS, modulo) ? MODULOS[modulo] : undefined;
  if (!manejador) {
    res.status(404).json({ success: false, error: "No existe ese módulo de la tienda." });
    return;
  }
  return manejador(req, res);
}
