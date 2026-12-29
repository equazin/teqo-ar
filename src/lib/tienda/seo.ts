/* eslint-disable react-hooks/rules-of-hooks -- son hooks con nombre en español (usarSeo, usarNoIndexar): la regla solo reconoce "use". */
import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { imagenesDe, preventaDe, rutaDelProducto, type ProductoPublico } from "@/lib/tienda/catalogo";
import type { OpinionesDelProducto } from "@/lib/tienda/opiniones";

const NOMBRE = "Teqo";

/** La dirección pública del sitio, sin barra final. */
export const SITIO = ((import.meta.env.VITE_SITE_URL as string | undefined) ?? window.location.origin).replace(/\/$/, "");

/** Los productos con esta etiqueta son de prueba: no se indexan ni entran al sitemap (ver scripts/prerender.mjs). */
export const ETIQUETA_DE_PRUEBA = "prueba";

function fijarMeta(selector: string, atributo: "name" | "property", valor: string, contenido: string) {
  let elemento = document.head.querySelector<HTMLMetaElement>(selector);
  if (!elemento) {
    elemento = document.createElement("meta");
    elemento.setAttribute(atributo, valor);
    document.head.appendChild(elemento);
  }
  elemento.setAttribute("content", contenido);
}

/**
 * Título y descripción de una página de la tienda. Corre después de que la página
 * tiene sus datos, así que pisa los valores genéricos de RouteSeo.
 */
export function usarSeo(titulo: string | null | undefined, descripcion?: string | null) {
  useEffect(() => {
    if (!titulo) return;
    const completo = `${titulo} | ${NOMBRE}`;
    document.title = completo;
    fijarMeta('meta[property="og:title"]', "property", "og:title", completo);
    fijarMeta('meta[name="twitter:title"]', "name", "twitter:title", completo);
    if (descripcion) {
      fijarMeta('meta[name="description"]', "name", "description", descripcion);
      fijarMeta('meta[property="og:description"]', "property", "og:description", descripcion);
      fijarMeta('meta[name="twitter:description"]', "name", "twitter:description", descripcion);
    }
  }, [titulo, descripcion]);
}

/**
 * Saca la página de los buscadores mientras está en pantalla: direcciones que no existen y productos de prueba.
 * RouteSeo vuelve a poner "index,follow" en cada cambio de dirección y este efecto corre después, así que
 * depende de la dirección para volver a marcarla.
 */
export function usarNoIndexar(activo = true) {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!activo) return;
    fijarMeta('meta[name="robots"]', "name", "robots", "noindex,nofollow");
    return () => {
      fijarMeta('meta[name="robots"]', "name", "robots", "index,follow");
    };
  }, [activo, pathname]);
}

/**
 * Datos estructurados (JSON-LD) de la página con lo que la aplicación tiene en este momento. Reemplaza a los
 * que dejó el prerender con la misma marca, que pueden traer el precio del último despliegue.
 */
export function usarDatosEstructurados(marca: string, datos: Record<string, unknown> | null) {
  const texto = datos ? JSON.stringify(datos).replace(/</g, "\\u003c") : null;
  useEffect(() => {
    if (!texto) return;
    document.head.querySelectorAll(`script[type="application/ld+json"][data-prerender="${marca}"]`).forEach((viejo) => viejo.remove());
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.id = `teqo-datos-${marca}`;
    script.textContent = texto;
    document.head.appendChild(script);
    return () => {
      script.remove();
    };
  }, [marca, texto]);
}

const absoluta = (url: string): string => (/^https?:\/\//i.test(url) ? url : `${SITIO}${url.startsWith("/") ? "" : "/"}${url}`);

/** Lo que hace falta de `leerOpinionesDelProducto` para los datos estructurados. */
type CalificacionParaGoogle = Pick<OpinionesDelProducto, "producto" | "opiniones">;

/** Cuántas opiniones van en los datos estructurados: el resto lo cuenta `reviewCount`. */
const OPINIONES_EN_LOS_DATOS = 5;

const FORMATO_ISO_DEL_DIA = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });

/** "2026-11-28", el día en la Argentina; null si la fecha no se puede leer. */
function diaISO(fecha: string): string | null {
  const momento = new Date(fecha);
  return Number.isNaN(momento.getTime()) ? null : FORMATO_ISO_DEL_DIA.format(momento);
}

/**
 * La calificación del producto para Google: el promedio y la cantidad, y las cinco opiniones más nuevas. Solo con
 * opiniones publicadas del producto; la calificación de la tienda nunca va acá, porque no es de este producto.
 */
function opinionesParaGoogle(calificacion: CalificacionParaGoogle | null | undefined): Record<string, unknown> {
  const resumen = calificacion?.producto;
  if (!calificacion || !resumen || resumen.cantidad <= 0 || resumen.promedio === null) return {};
  const opiniones = calificacion.opiniones.slice(0, OPINIONES_EN_LOS_DATOS).map((o) => {
    const dia = diaISO(o.creadaEn);
    return {
      "@type": "Review",
      author: { "@type": "Person", name: o.firma },
      reviewRating: { "@type": "Rating", ratingValue: o.estrellas, bestRating: 5 },
      ...(o.titulo ? { name: o.titulo } : {}),
      ...(o.texto ? { reviewBody: o.texto } : {}),
      ...(dia ? { datePublished: dia } : {}),
    };
  });
  return {
    aggregateRating: { "@type": "AggregateRating", ratingValue: resumen.promedio, reviewCount: resumen.cantidad, bestRating: 5, worstRating: 1 },
    ...(opiniones.length > 0 ? { review: opiniones } : {}),
  };
}

/**
 * El producto como lo lee Google: nombre, fotos, marca, la oferta con el precio más bajo (transferencia) y el stock y,
 * si tiene opiniones publicadas, su calificación. Sin `calificacion` queda como antes de las opiniones.
 */
export function datosDelProducto(p: ProductoPublico, calificacion?: CalificacionParaGoogle | null): Record<string, unknown> {
  const direccion = `${SITIO}${rutaDelProducto(p)}`;
  const imagenes = imagenesDe(p)
    .filter((url) => /^(https?:)?\//i.test(url))
    .slice(0, 6)
    .map(absoluta);
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.nombre,
    ...(imagenes.length > 0 ? { image: imagenes } : {}),
    description: p.descripcion_corta?.trim() || `${p.nombre} con envío a domicilio y precio final con IVA incluido.`,
    ...(p.sku ? { sku: p.sku } : {}),
    ...(p.marca ? { brand: { "@type": "Brand", name: p.marca } } : {}),
    ...(p.precio_final_ars !== null
      ? {
          offers: {
            "@type": "Offer",
            url: direccion,
            priceCurrency: "ARS",
            price: Number(p.precio_final_ars),
            // En preventa: se puede comprar y Google muestra desde cuándo se entrega.
            ...(preventaDe(p)
              ? { availability: "https://schema.org/PreOrder", availabilityStarts: preventaDe(p) }
              : { availability: p.hay_stock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock" }),
            itemCondition: "https://schema.org/NewCondition",
            seller: { "@type": "Organization", "@id": `${SITIO}/#organization`, name: NOMBRE, url: SITIO },
          },
        }
      : {}),
    ...opinionesParaGoogle(calificacion),
  };
}
