/**
 * Si un producto tiene una foto de verdad, y cómo explicar que no se pudo publicar por no tenerla.
 *
 * La base no deja pasar un producto a publicado sin foto (migración 164, función tienda_tiene_foto, error TQ001).
 * Acá va la misma cuenta para que el panel avise antes y con el nombre de cada producto: si cambia acá, tiene que
 * cambiar allá. El panel viejo guardaba "/placeholder.png" cuando un producto no tenía imagen: eso no es una foto.
 */
import { esFotoReal, tieneFoto } from "../../../api/_shared/fotosReglas";

// La cuenta vive en api/_shared/fotosReglas.ts: la usa también el servidor al completar las fotos de AIR.
export { esFotoReal, tieneFoto };

/** La dirección a guardar en products.image: la foto, o nada. Nunca la imagen de relleno. */
export function fotoParaGuardar(url: string | null | undefined): string {
  return esFotoReal(url) ? url.trim() : "";
}

/** El código con el que la base rechaza publicar un producto sin foto. */
export const CODIGO_SIN_FOTO = "TQ001";

interface ErrorDeLaBase {
  code?: string | null;
  message?: string | null;
  hint?: string | null;
}

export function esErrorDeSinFoto(error: ErrorDeLaBase | null | undefined): boolean {
  return error?.code === CODIGO_SIN_FOTO;
}

/** El texto para mostrar cuando no se pudo cambiar la publicación de un producto. */
export function mensajeAlPublicar(error: ErrorDeLaBase | null | undefined): string {
  if (esErrorDeSinFoto(error)) {
    const partes = [error?.message, error?.hint].map((parte) => (parte ?? "").trim()).filter(Boolean);
    return partes.length > 0 ? partes.join(" ") : "No se puede publicar un producto sin foto.";
  }
  return `No se pudo cambiar la publicación: ${error?.message?.trim() || "error desconocido"}`;
}

/**
 * Las altas de una planilla: la que pide salir publicada y no trae foto entra sin publicar, porque la base
 * rechazaría la tanda entera por ella. No toca las filas originales; `sinFoto` son las que cambiaron.
 */
export function altasQueSePuedenPublicar<T extends { publicado?: unknown; image?: unknown; images?: unknown }>(
  altas: readonly T[],
): { altas: T[]; sinFoto: T[] } {
  const sinFoto: T[] = [];
  const listas = altas.map((alta) => {
    if (alta.publicado !== true || tieneFoto(alta)) return alta;
    sinFoto.push(alta);
    return { ...alta, publicado: false };
  });
  return { altas: listas, sinFoto };
}

/**
 * Guarda los cambios de un producto con `guardar`. Si la base los rechaza porque piden publicarlo y no tiene
 * foto, guarda el resto sin publicar en vez de perder todos los cambios de la fila.
 * guardado: si quedó algo escrito. sinPublicar: si la publicación quedó afuera por la falta de foto.
 */
export async function guardarAunqueNoSePublique(
  cambios: Record<string, unknown>,
  guardar: (cambios: Record<string, unknown>) => PromiseLike<{ error: ErrorDeLaBase | null }>,
): Promise<{ error: ErrorDeLaBase | null; guardado: boolean; sinPublicar: boolean }> {
  const { error } = await guardar(cambios);
  if (!error) return { error: null, guardado: true, sinPublicar: false };
  if (!esErrorDeSinFoto(error) || cambios.publicado !== true) return { error, guardado: false, sinPublicar: false };
  const { publicado: _publicado, ...resto } = cambios;
  if (Object.keys(resto).length === 0) return { error: null, guardado: false, sinPublicar: true };
  const segundo = await guardar(resto);
  if (segundo.error) return { error: segundo.error, guardado: false, sinPublicar: false };
  return { error: null, guardado: true, sinPublicar: true };
}

/** Los nombres de una lista para un aviso: hasta `tope`, y cuántos más quedan afuera. */
export function nombresParaAviso(nombres: string[], tope = 5): string {
  const visibles = nombres.slice(0, tope).map((nombre) => `· ${nombre}`);
  const resto = nombres.length - visibles.length;
  if (resto > 0) visibles.push(`· y ${resto} más`);
  return visibles.join("\n");
}
