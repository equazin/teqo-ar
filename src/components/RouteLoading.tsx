import { useLocation } from "react-router-dom";
import { AvisoDeCookies } from "@/components/tienda/AvisoDeCookies";

/**
 * La vista previa que el servidor entrega dentro de #root (scripts/prerender.mjs), tal como llegó, y la dirección en
 * la que llegó. Se leen al cargar este módulo, antes de que React dibuje y la reemplace.
 */
const raiz = typeof document === "undefined" ? null : document.getElementById("root");
const VISTA_PREVIA = raiz?.querySelector(":scope > .previa") ? raiz.innerHTML : "";
const RUTA_DE_LA_VISTA_PREVIA = typeof window === "undefined" ? "" : window.location.pathname;
let vigente = VISTA_PREVIA !== "";

/** Si la vista previa todavía sirve para esta dirección: es la página por la que se entró y no se dibujó ninguna aún. */
export function hayVistaPrevia(pathname: string): boolean {
  return vigente && pathname === RUTA_DE_LA_VISTA_PREVIA;
}

/** La tienda ya dibujó una página: de acá en más las esperas son las de siempre. La llama el marco de la tienda. */
export function terminarVistaPrevia() {
  vigente = false;
}

export function RouteLoading() {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="h-8 w-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
    </div>
  );
}

/**
 * La espera mientras baja el código de una página de la tienda, o mientras la ficha y el listado piden sus datos por
 * primera vez. En la página por la que se entró sigue a la vista la vista previa que mandó el servidor (el mismo
 * contenido, ya con el diseño), en vez de reemplazarla por una pantalla en blanco con el indicador de carga; en las
 * demás, el indicador de siempre. El aviso de cookies va también acá: aparece apenas arranca la aplicación y no
 * recién cuando llega la página, que es cuando el visitante ya empezó a mirar.
 */
export function EsperaDePagina() {
  const { pathname } = useLocation();
  return (
    <>
      {hayVistaPrevia(pathname) ? <div dangerouslySetInnerHTML={{ __html: VISTA_PREVIA }} /> : <RouteLoading />}
      <AvisoDeCookies />
    </>
  );
}
