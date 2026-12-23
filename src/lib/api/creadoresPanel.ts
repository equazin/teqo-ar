import { supabase } from "@/lib/supabase";
import type { CompraConCodigo, Modalidad, ResumenDeCreador } from "@/lib/tienda/creadores";

/** Panel › Marketing › Creadores: reglas, alta y cambios de creadores, sus compras y los pagos de la comisión. */

export interface ReglasDeCreadores {
  activo: boolean;
  porcentaje_credito: number;
  porcentaje_comision: number;
  dias_de_espera: number;
  dias_del_cupon: number;
  /** Un producto con más oferta que esta no suma (%). */
  oferta_maxima: number;
  /** La comisión de un producto no se lleva más que esta parte de lo que deja (%); si la pasa, ese producto no suma. */
  tope_sobre_ganancia: number;
}

export interface CreadorDelPanel {
  id: string;
  nombre: string;
  email: string;
  codigo: string;
  modalidad: Modalidad;
  porcentaje_credito: number;
  porcentaje_comision: number;
  activo: boolean;
  notas: string | null;
  creado_en: string;
  tiene_cuenta: boolean;
  resumen: ResumenDeCreador;
}

export interface CreadorAGuardar {
  id?: string;
  nombre: string;
  email: string;
  codigo: string;
  modalidad: Modalidad;
  porcentaje_credito: number;
  porcentaje_comision: number;
  activo: boolean;
  notas: string;
}

export interface PanelDeCreadores {
  configuracion: ReglasDeCreadores;
  creadores: CreadorDelPanel[];
}

export type CompraDelPanel = CompraConCodigo & { order_id: number };

const mensaje = (e: { message?: string } | null, porDefecto: string) => e?.message || porDefecto;

export async function leerPanelDeCreadores(): Promise<PanelDeCreadores> {
  const { data, error } = await supabase.rpc("tienda_creadores_panel");
  if (error) throw new Error(mensaje(error, "No se pudo leer el programa de creadores."));
  return data as PanelDeCreadores;
}

export async function guardarReglasDeCreadores(reglas: ReglasDeCreadores): Promise<ReglasDeCreadores> {
  const { data, error } = await supabase.rpc("tienda_creadores_guardar_configuracion", { p_valor: reglas });
  if (error) throw new Error(mensaje(error, "No se pudieron guardar las reglas."));
  return data as ReglasDeCreadores;
}

export async function guardarCreador(creador: CreadorAGuardar): Promise<PanelDeCreadores> {
  const { data, error } = await supabase.rpc("tienda_guardar_creador", { p_creador: creador });
  if (error) throw new Error(mensaje(error, "No se pudo guardar el creador."));
  return data as PanelDeCreadores;
}

export async function comprasDeCreador(id: string): Promise<CompraDelPanel[]> {
  const { data, error } = await supabase.rpc("tienda_compras_de_creador", { p_creador: id });
  if (error) throw new Error(mensaje(error, "No se pudieron leer las compras del creador."));
  return (data ?? []) as CompraDelPanel[];
}

export async function marcarPagoDeCreador(id: string, mes: string, nota: string): Promise<PanelDeCreadores> {
  const { data, error } = await supabase.rpc("tienda_marcar_pago_de_creador", { p_creador: id, p_mes: mes, p_nota: nota || null });
  if (error) throw new Error(mensaje(error, "No se pudo marcar el pago."));
  return data as PanelDeCreadores;
}

export async function deshacerPagoDeCreador(id: string, mes: string): Promise<PanelDeCreadores> {
  const { data, error } = await supabase.rpc("tienda_deshacer_pago_de_creador", { p_creador: id, p_mes: mes });
  if (error) throw new Error(mensaje(error, "No se pudo deshacer el pago."));
  return data as PanelDeCreadores;
}
