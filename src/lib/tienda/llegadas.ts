/**
 * "Avisame cuando llegue": el comprador deja su email en la ficha de un producto sin stock y recibe, como mucho, dos
 * correos por ese producto (si abre la preventa y cuando tiene stock). Se guarda solo el email y el producto.
 */

async function pedir<T>(recurso: string, cuerpo: unknown): Promise<{ estado: number; data?: T; error?: string }> {
  const respuesta = await fetch(`/api/tienda?modulo=llegadas&recurso=${recurso}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
  const json = (await respuesta.json().catch(() => ({}))) as { data?: T; error?: string };
  return { estado: respuesta.status, data: json.data, error: json.error };
}

export type ResultadoDelAviso = "anotado" | "se_puede_comprar";

/**
 * Anota el pedido de aviso. `sitio` es un campo trampa que las personas no ven: el servidor descarta lo que lo trae.
 * Con el producto de nuevo a la venta devuelve "se_puede_comprar" en vez de anotar.
 */
export async function pedirAvisoDeLlegada(productoId: number, email: string, sitio = ""): Promise<ResultadoDelAviso> {
  const { estado, data, error } = await pedir<{ anotado: boolean }>("pedir", { product_id: productoId, email: email.trim(), sitio });
  if (estado === 409) return "se_puede_comprar";
  if (estado !== 200 || !data) throw new Error(error ?? "No pudimos anotar el aviso. Probá de nuevo en un rato.");
  return "anotado";
}

const TOKEN = /^[0-9a-f]{64}$/;
const PARAMETRO = "cancelar-aviso";
const CLAVE_DE_LA_BAJA = "teqo:baja-del-aviso";

/** El token del enlace "No quiero que me avisen" del correo, si la dirección lo trae bien formado. */
export function tokenDeBaja(busqueda: string): string | null {
  const token = new URLSearchParams(busqueda).get(PARAMETRO);
  return token && TOKEN.test(token) ? token : null;
}

/**
 * Como el token de una compra (tokenDeCompra.ts): apenas carga la página, el token de la baja se guarda en esta
 * pestaña y se saca de la dirección, antes de que corra cualquier etiqueta de medición.
 */
export function guardarBajaDelAviso(): void {
  const { pathname, search, hash } = window.location;
  const parametros = new URLSearchParams(search);
  if (!parametros.has(PARAMETRO)) return;
  const token = tokenDeBaja(search);
  try {
    if (token) window.sessionStorage.setItem(CLAVE_DE_LA_BAJA, token);
  } catch {
    // Sin almacenamiento, el token sigue en la dirección y la ficha lo lee de ahí.
    return;
  }
  parametros.delete(PARAMETRO);
  const resto = parametros.toString();
  window.history.replaceState(window.history.state, "", `${pathname}${resto ? `?${resto}` : ""}${hash}`);
}

/** Lee la baja pedida desde el correo y la da por usada: recargar la página no la repite. */
export function tomarBajaDelAviso(): string | null {
  try {
    const guardado = window.sessionStorage.getItem(CLAVE_DE_LA_BAJA);
    window.sessionStorage.removeItem(CLAVE_DE_LA_BAJA);
    if (guardado && TOKEN.test(guardado)) return guardado;
  } catch {
    // Sin almacenamiento, el token sigue en la dirección.
  }
  return tokenDeBaja(window.location.search);
}

/** Borra el pedido de aviso del enlace del correo y dice si había alguno. */
export async function cancelarAvisoDeLlegada(token: string): Promise<boolean> {
  const { estado, data, error } = await pedir<{ habia: boolean }>("baja", { token });
  if (estado !== 200 || !data) throw new Error(error ?? "No pudimos cancelar el aviso.");
  return data.habia;
}
