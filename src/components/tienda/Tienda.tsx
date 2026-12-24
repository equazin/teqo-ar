import { useEffect, useRef, type ReactNode } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { Encabezado } from "./Encabezado";
import { Pie } from "./Pie";
import { AvisoDeCookies } from "./AvisoDeCookies";
import { BandejaComparador } from "./BandejaComparador";
import { BotonDeWhatsApp } from "./BotonDeWhatsApp";
import { AsesoramientoGamer } from "./AsesoramientoGamer";
import { CarritoLateral } from "./CarritoLateral";
import { anotarPosiciones, posicionGuardada, volverALaPosicion } from "@/lib/tienda/posicion";
import { useCodigoDeCreadorDelEnlace } from "@/lib/tienda/creadores";
import { terminarVistaPrevia } from "@/components/RouteLoading";
import { useBarraDeCompraVisible } from "@/lib/tienda/barrasFijas";
import { useEsCelular } from "@/lib/tienda/pantalla";
import { cn } from "@/lib/utils";

/** El elemento que nombra el "#algo" de la dirección, o null si no nombra ninguno. */
function parteDeLaPagina(hash: string): HTMLElement | null {
  if (hash.length < 2) return null;
  try {
    return document.getElementById(decodeURIComponent(hash.slice(1)));
  } catch {
    return null;
  }
}

/** Estructura de todas las páginas públicas: encabezado con menú de categorías, contenido, pie y comparador. */
export function Tienda({ children }: { children: ReactNode }) {
  const { pathname, hash } = useLocation();
  const comoSeLlego = useNavigationType();
  const paginaAnterior = useRef<string | null>(null);
  // En el celular la barra de compra va fija al pie: mientras está, la página termina más abajo y la barra no tapa
  // los últimos renglones.
  const hayBarraDeCompra = useBarraDeCompraVisible();
  const celular = useEsCelular();
  const conBarraAlPie = hayBarraDeCompra && celular;
  // El enlace de un creador (?creador=CODIGO) deja su código listo para el checkout.
  useCodigoDeCreadorDelEnlace();

  // Cada página arranca arriba, salvo que la dirección apunte a una parte de la página ("/ayuda#contacto"): ahí se
  // lleva esa parte a la vista. Un cambio que no es de página ni nombra una parte que exista no mueve nada.
  // Siempre de un salto: el desplazamiento suave del sitio es para los enlaces dentro de una página; al cambiar de
  // página haría que la nueva apareciera a la altura de la anterior y se fuera corriendo hasta su lugar.
  // Con el botón Atrás (o Adelante) la página vuelve adonde había quedado: quien vuelve de una ficha sigue mirando
  // el listado desde el mismo producto, no desde arriba.
  useEffect(() => {
    terminarVistaPrevia();
    anotarPosiciones();
    const cambioDePagina = paginaAnterior.current !== pathname;
    paginaAnterior.current = pathname;
    const destino = parteDeLaPagina(hash);
    if (destino) {
      destino.scrollIntoView({ behavior: "instant" });
      return;
    }
    if (!cambioDePagina) return;
    const guardada = comoSeLlego === "POP" ? posicionGuardada() : null;
    if (guardada !== null && guardada > 0) return volverALaPosicion(guardada);
    window.scrollTo({ top: 0, behavior: "instant" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, hash]);

  return (
    <div className={cn("flex min-h-screen flex-col bg-background text-foreground", conBarraAlPie && "pb-[calc(76px+env(safe-area-inset-bottom))]")}>
      <Encabezado />
      {/* Al menos una pantalla de alto: el pie arranca fuera de la vista y no salta cuando llega el contenido. */}
      <main className="min-h-screen flex-1">{children}</main>
      <Pie />
      <BandejaComparador />
      <BotonDeWhatsApp />
      <CarritoLateral />
      <AsesoramientoGamer />
      <AvisoDeCookies />
    </div>
  );
}
