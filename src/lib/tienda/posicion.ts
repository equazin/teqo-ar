/**
 * Dónde quedó cada página del historial, para volver al mismo lugar con el botón Atrás: al volver de una ficha al
 * listado, la página queda donde estaba y no arriba de todo. Vale mientras dura la visita (se guarda en memoria).
 */
const MAXIMO_DE_PAGINAS = 80;
const posiciones = new Map<string, number>();
const valores = new Map<string, number>();
let escuchando = false;

/** La entrada del historial en la que está el navegador ahora. react-router le pone una clave a cada una. */
export function paginaDelHistorial(): string {
  const estado = window.history.state as { key?: unknown } | null;
  return typeof estado?.key === "string" ? estado.key : "entrada";
}

function recordar(mapa: Map<string, number>, clave: string, valor: number) {
  mapa.delete(clave);
  mapa.set(clave, valor);
  if (mapa.size > MAXIMO_DE_PAGINAS) mapa.delete(mapa.keys().next().value as string);
}

/**
 * Empieza a anotar la posición de cada página mientras se desplaza. La clave se lee en el momento: si la página se
 * acorta porque ya se está yendo a otra, ese movimiento se anota en la nueva y no pisa lo guardado de la anterior.
 */
export function anotarPosiciones() {
  if (escuchando || typeof window === "undefined") return;
  escuchando = true;
  // El navegador no intenta acomodar la página por su cuenta: todavía no está el contenido y la dejaría en otro lado.
  if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
  window.addEventListener("scroll", () => recordar(posiciones, paginaDelHistorial(), window.scrollY), { passive: true });
}

export function posicionGuardada(): number | null {
  return posiciones.get(paginaDelHistorial()) ?? null;
}

/**
 * Lleva la página a `y`. El contenido puede estar llegando todavía (el listado se pide de nuevo), así que baja hasta
 * donde se puede y lo vuelve a intentar hasta llegar o hasta que pasen unos segundos. Si la persona toca la pantalla
 * o desplaza por su cuenta, deja de insistir. Devuelve cómo cancelarlo.
 */
export function volverALaPosicion(y: number): () => void {
  const limite = performance.now() + 4000;
  let cuadro = 0;
  const soltar = () => {
    if (cuadro) window.cancelAnimationFrame(cuadro);
    cuadro = 0;
    window.removeEventListener("touchstart", soltar);
    window.removeEventListener("wheel", soltar);
    window.removeEventListener("keydown", soltar);
  };
  const intentar = () => {
    const maximo = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: Math.min(y, maximo), behavior: "instant" });
    if (maximo >= y - 1 || performance.now() > limite) {
      soltar();
      return;
    }
    cuadro = window.requestAnimationFrame(intentar);
  };
  window.addEventListener("touchstart", soltar, { passive: true });
  window.addEventListener("wheel", soltar, { passive: true });
  window.addEventListener("keydown", soltar);
  intentar();
  return soltar;
}

/** Un número propio de la página del historial (cuántos productos se estaban mostrando), para reponerlo al volver. */
export function valorDeLaPagina(nombre: string): number | null {
  return valores.get(`${paginaDelHistorial()}:${nombre}`) ?? null;
}

export function guardarValorDeLaPagina(nombre: string, valor: number) {
  recordar(valores, `${paginaDelHistorial()}:${nombre}`, valor);
}
