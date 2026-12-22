import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";

/** Desde este ancho Tailwind aplica `md:`. Si el corte cambia en tailwind.config.ts, cambiarlo acá también. */
const PANTALLA_ANCHA = "(min-width: 768px)";

function suscribir(avisar: () => void): () => void {
  const consulta = window.matchMedia(PANTALLA_ANCHA);
  consulta.addEventListener("change", avisar);
  return () => consulta.removeEventListener("change", avisar);
}

const esCelularAhora = (): boolean => !window.matchMedia(PANTALLA_ANCHA).matches;

/**
 * Si la pantalla es más angosta que el corte `md` de Tailwind: celulares y tablets chicas. Se sabe desde el primer
 * dibujo, sin esperar a un efecto, así lo que depende de esto no salta de lugar al cargar. Sirve para cambiar el
 * orden de los bloques; para tamaños y columnas alcanza con las clases `md:`.
 */
export function useEsCelular(): boolean {
  return useSyncExternalStore(suscribir, esCelularAhora, () => false);
}

/**
 * Dónde está el elemento respecto de la pantalla: si quedó arriba, fuera de ella (el visitante bajó más allá de él), y
 * si no se ve, esté arriba o abajo. Hasta que el navegador lo mide, ninguna de las dos. La usan las barras fijas de
 * la ficha y del carrito, que aparecen cuando el botón de la página no está a la vista.
 */
export function useLugarEnPantalla(ref: RefObject<HTMLElement>): { pasado: boolean; fueraDeVista: boolean } {
  const [lugar, setLugar] = useState({ pasado: false, fueraDeVista: false });
  useEffect(() => {
    const elemento = ref.current;
    if (!elemento || typeof IntersectionObserver === "undefined") return;
    const observador = new IntersectionObserver(([entrada]) =>
      setLugar({ pasado: !entrada.isIntersecting && entrada.boundingClientRect.bottom <= 0, fueraDeVista: !entrada.isIntersecting }),
    );
    observador.observe(elemento);
    return () => observador.disconnect();
  }, [ref]);
  return lugar;
}
