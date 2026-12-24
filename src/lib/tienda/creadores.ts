import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { supabase } from "@/lib/supabase";

/**
 * Programa de creadores (migración 178). Cada creador tiene un código; una compra hecha con su código le suma crédito
 * para comprar en Teqo o una comisión en efectivo, según lo que elija. Sobre cuánto suma cada compra lo fija el servidor
 * al crearla (api/_tienda/checkout.ts) y el resto lo calcula la base: acá solo se lee y se muestra. El creador ve sus números en Mi cuenta › Creadores, con la sesión del email que tiene cargado en el panel.
 */

export type Modalidad = "credito" | "comision";
export type EstadoDeCompra = "pendiente" | "disponible" | "anulada";

export interface MesDeComision {
  mes: string;
  generado: number;
  pagado: number | null;
  pagado_en: string | null;
  nota: string | null;
  cerrado: boolean;
  /**
   * Solo en un mes cerrado y sin pagar: lo que hay que pagar por ese mes. Es lo generado con el ajuste de los meses ya
   * pagados (menos, si después del pago se devolvió una compra; más, si una compra se liberó después).
   */
  a_pagar: number | null;
}

export interface ResumenDeCreador {
  compras: number;
  vendido: number;
  credito_disponible: number;
  credito_a_descontar: number;
  credito_pendiente: number;
  credito_usado: number;
  comision_pendiente: number;
  comision_ganada: number;
  comision_pagada: number;
  comision_a_pagar: number;
  proxima_liberacion: string | null;
  meses: MesDeComision[];
}

export interface CompraConCodigo {
  numero: string | null;
  fecha: string;
  estado: EstadoDeCompra;
  modalidad: Modalidad;
  porcentaje: number;
  base: number;
  monto: number;
  disponible_desde: string | null;
  /** Cuántos productos de la compra no sumaron, por estar en oferta o en liquidación. */
  sin_comision: number;
  /** Se devolvió una parte de la compra: suma solo por lo que quedó cobrado. */
  reintegro_parcial: boolean;
}

export interface CanjeDeCredito {
  codigo: string;
  monto: number;
  fecha: string;
  vence_en: string | null;
  usado: boolean;
  vencido: boolean;
}

export interface MiProgramaDeCreador {
  creador: {
    nombre: string;
    codigo: string;
    modalidad: Modalidad;
    activo: boolean;
    porcentaje_credito: number;
    porcentaje_comision: number;
  };
  programa: { dias_de_espera: number; dias_del_cupon: number; oferta_maxima: number };
  resumen: ResumenDeCreador;
  compras: CompraConCodigo[];
  canjes: CanjeDeCredito[];
}

export interface CuponDeCredito {
  codigo: string;
  valor: number;
  vence_en: string;
}

const mensajeDe = (e: { message?: string } | null, porDefecto: string) => (e?.message && !/^[A-Z0-9]{5}$/.test(e.message) ? e.message : porDefecto);

/** Mayúsculas, sin espacios ni signos: como se guarda el código. */
export function limpiarCodigo(texto: string): string {
  return texto.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);
}

/** El nombre del creador de un código activo, o null si no existe. */
export async function creadorPorCodigo(codigo: string): Promise<{ codigo: string; nombre: string } | null> {
  const limpio = limpiarCodigo(codigo);
  if (limpio.length < 3) return null;
  const { data, error } = await supabase.rpc("tienda_creador_por_codigo", { p_codigo: limpio });
  if (error) throw new Error(mensajeDe(error, "No pudimos revisar el código."));
  return (data as { codigo: string; nombre: string } | null) ?? null;
}

/** Los números del creador de la sesión, o null si ese email no es de un creador. */
export async function miProgramaDeCreador(): Promise<MiProgramaDeCreador | null> {
  const { data, error } = await supabase.rpc("tienda_mi_programa_de_creador");
  if (error) throw new Error(mensajeDe(error, "No pudimos cargar tu sección de creador."));
  return (data as MiProgramaDeCreador | null) ?? null;
}

export async function elegirModalidad(modalidad: Modalidad): Promise<MiProgramaDeCreador> {
  const { data, error } = await supabase.rpc("tienda_elegir_modalidad_de_creador", { p_modalidad: modalidad });
  if (error) throw new Error(mensajeDe(error, "No pudimos guardar tu elección."));
  return data as MiProgramaDeCreador;
}

export async function canjearCredito(monto: number): Promise<CuponDeCredito> {
  const { data, error } = await supabase.rpc("tienda_canjear_credito_de_creador", { p_monto: Math.floor(monto) });
  if (error) throw new Error(mensajeDe(error, "No pudimos generar el cupón. Probá de nuevo en un momento."));
  return data as CuponDeCredito;
}

// ── El código que llega en el enlace del creador (teqo.com.ar/?creador=CODIGO) ──
// Queda recordado 30 días en este navegador y completa el campo del checkout; el comprador lo puede borrar.
const CLAVE = "teqo:codigo-de-creador";
const DIAS_RECORDADO = 30;

export function recordarCodigoDeCreador(codigo: string, ahora: number = Date.now()): void {
  const limpio = limpiarCodigo(codigo);
  if (limpio.length < 3) return;
  try {
    window.localStorage.setItem(CLAVE, JSON.stringify({ codigo: limpio, hasta: ahora + DIAS_RECORDADO * 86_400_000 }));
  } catch {
    // Sin almacenamiento (modo privado estricto): el comprador lo escribe a mano.
  }
}

export function codigoDeCreadorRecordado(ahora: number = Date.now()): string {
  try {
    const crudo = window.localStorage.getItem(CLAVE);
    if (!crudo) return "";
    const leido = JSON.parse(crudo) as { codigo?: unknown; hasta?: unknown };
    if (typeof leido.codigo !== "string" || typeof leido.hasta !== "number" || leido.hasta < ahora) {
      window.localStorage.removeItem(CLAVE);
      return "";
    }
    return limpiarCodigo(leido.codigo);
  } catch {
    return "";
  }
}

export function olvidarCodigoDeCreador(): void {
  try {
    window.localStorage.removeItem(CLAVE);
  } catch {
    // Nada que borrar.
  }
}

/** Anota el código del enlace (?creador=CODIGO) en cualquier página de la tienda. */
export function useCodigoDeCreadorDelEnlace(): void {
  const { search } = useLocation();
  useEffect(() => {
    const codigo = new URLSearchParams(search).get("creador");
    if (codigo) recordarCodigoDeCreador(codigo);
  }, [search]);
}
