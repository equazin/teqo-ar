import { supabase } from "@/lib/supabase";
import { CUOTAS_SIN_INTERES } from "@/lib/tienda/precios";
import { esFecha } from "@/lib/tienda/preventa";

export type MedioDePago = "mercadopago" | "mercadopago_cuotas" | "transferencia" | "mobbex" | "openpay";

export interface MedioDisponible {
  id: MedioDePago;
  nombre: string;
  detalle: string;
}

/** Los medios que ofrece el checkout. La fase de pagos los toma de la configuración del panel. */
export const MEDIOS_DE_PAGO: MedioDisponible[] = [
  { id: "transferencia", nombre: "Transferencia bancaria", detalle: "Te damos los datos de la cuenta al confirmar. El pedido se prepara cuando se acredita." },
  { id: "mercadopago", nombre: "Mercado Pago", detalle: "Débito, crédito en 1 pago o dinero en cuenta. Pagás en Mercado Pago y volvés a la tienda." },
  {
    id: "mercadopago_cuotas",
    nombre: `${CUOTAS_SIN_INTERES} cuotas sin interés`,
    detalle: `Con tarjeta de crédito, salvo American Express, por Mercado Pago: el total en ${CUOTAS_SIN_INTERES} cuotas sin interés. Pagás en Mercado Pago y volvés a la tienda.`,
  },
];

export interface DatosDelComprador {
  nombre: string;
  email: string;
  telefono: string;
  /** DNI o CUIT: el transporte lo pide para entregar y es el dato de la factura. */
  documento: string;
}

export interface DireccionDeEnvio {
  calle: string;
  numero: string;
  piso?: string;
  codigo_postal: string;
  localidad: string;
  provincia: string;
  /** El id de la opción de envío elegida (un transporte, a domicilio o con retiro en sucursal). */
  opcion: string;
  sucursal_id?: number;
  /** El precio del envío que se mostró: si al confirmar cambió, el servidor pide elegir de nuevo. */
  precio_visto?: number;
}

/** Una compra con retiro en el local: no lleva dirección de quien compra, solo la opción. */
export interface RetiroDelPedido {
  opcion: "local";
  precio_visto?: number;
}

export interface PedidoNuevo {
  items: Array<{ product_id: number; quantity: number }>;
  /** Servicios sumados (armado, sistema y drivers...), por id. */
  servicios?: string[];
  comprador: DatosDelComprador;
  envio: DireccionDeEnvio | RetiroDelPedido;
  medio_pago: MedioDePago;
  cupon?: string;
  /** El código de un creador (programa de creadores): no descuenta nada. */
  codigo_creador?: string;
  notas?: string;
  /** Con productos en preventa: la fecha de despacho que el comprador vio y aceptó ("2027-01-15"). */
  preventa_aceptada?: string;
}

export interface PedidoCreado {
  id: number;
  numero: string;
  token: string;
  /** Desde cuándo se despacha, si la compra lleva productos en preventa. */
  preventa_fecha?: string | null;
}

/**
 * El pedido lleva productos en preventa y falta aceptar la fecha de despacho (o cambió desde que se vio): no se creó
 * nada. Trae la fecha que dice el servidor para mostrarla y pedir la confirmación.
 */
export class PreventaSinAceptar extends Error {
  constructor(
    mensaje: string,
    readonly fecha: string,
  ) {
    super(mensaje);
    this.name = "PreventaSinAceptar";
  }
}

export interface ItemDelPedido {
  producto_id: number;
  /** Las líneas de servicio (armado, sistema y drivers...) traen este id y no tienen producto. */
  servicio_id?: string | null;
  nombre: string;
  sku: string | null;
  cantidad: number;
  precio_final: number | null;
  slug: string | null;
  categoria_slug: string | null;
  imagen: string | null;
  /** La línea se vendió en preventa: desde cuándo se despacha. */
  preventa_fecha?: string | null;
}

export interface PedidoPublico {
  id: number;
  numero: string;
  estado: string;
  creado_en: string;
  pagado_en: string | null;
  /** Hasta cuándo se puede pagar, mientras la compra está pendiente de pago. Nulo: no vence. */
  vence_en?: string | null;
  total: number;
  subtotal: number | null;
  envio_costo: number | null;
  envio_demora_dias_min: number | null;
  envio_demora_dias_max: number | null;
  /** La compra lleva productos en preventa: se despacha completa desde este día ("2027-01-15"). */
  preventa_fecha?: string | null;
  descuento: number | null;
  medio_pago: string | null;
  seguimiento: string | null;
  seguimiento_url?: string | null;
  transporte: string | null;
  /** Las fechas de los pasos, tal como se cargan en el panel al cambiar el estado. */
  preparando_en?: string | null;
  enviado_en?: string | null;
  entregado_en?: string | null;
  /** Lo que se sabe de un envío de Andreani o de Entregar; nulo con los demás transportes. */
  envio?: EnvioConSeguimiento | null;
  /** "local": retiro en el local de Teqo; la compra no trae dirección de quien compra. */
  envio_opcion?: "domicilio" | "sucursal" | "local";
  /** La sucursal del transporte donde retira o, con retiro en el local, dónde y cuándo (un dato por renglón). */
  sucursal?: string | null;
  /** Hay factura en PDF para bajar. */
  factura?: boolean;
  /** Cupón para la próxima compra que generó esta compra al entregarse. */
  cupon?: CuponDeLaCompra | null;
  comprador: { nombre: string | null; email: string | null };
  direccion: DireccionDeEnvio | null;
  items: ItemDelPedido[];
}

/** Un movimiento del envío, sin el comentario del repartidor ni los trámites internos. */
export interface MovimientoDelEnvio {
  fecha: string | null;
  /** Con los nombres de Andreani ("Distribucion", "Visita"...); los de Entregar se guardan con el equivalente. */
  evento: string | null;
  /** En palabras: "Salió a distribución · Sucursal Centro". */
  texto: string;
  sucursal: string | null;
}

/** Los transportes que se consultan solos. */
export type TransporteConSeguimiento = "andreani" | "entregar";

export interface EnvioConSeguimiento {
  /** Falta solo en las compras que se leyeron antes de sumar Entregar: eran de Andreani. */
  transporte?: TransporteConSeguimiento;
  andreani: boolean;
  /** Cuándo se le preguntó al transporte por última vez. */
  consultado_en: string | null;
  /** El transporte informó que el envío vuelve al remitente. */
  vuelve: boolean;
  /** Del más nuevo al más viejo. */
  movimientos: MovimientoDelEnvio[];
}

export interface CuponDeLaCompra {
  codigo: string;
  tipo: "percentage" | "fixed";
  valor: number;
  minimo: number | null;
  tope: number | null;
  vence_en: string | null;
  activado: boolean;
}

export async function crearPedido(pedido: PedidoNuevo): Promise<PedidoCreado> {
  // Con la sesión abierta, el servidor reconoce la cuenta: la necesitan los cupones personales.
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const respuesta = await fetch("/api/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) },
    body: JSON.stringify(pedido),
  });
  const json = (await respuesta.json().catch(() => ({}))) as { ok?: boolean; data?: PedidoCreado; error?: string; details?: { preventa_fecha?: unknown } };
  if (!respuesta.ok || !json.data) {
    const fecha = json.details?.preventa_fecha;
    if (respuesta.status === 409 && esFecha(fecha)) throw new PreventaSinAceptar(json.error ?? "Este pedido tiene productos en preventa.", fecha);
    throw new Error(json.error ?? "No se pudo crear el pedido.");
  }
  return json.data;
}

export async function obtenerPedido(id: number, token: string): Promise<PedidoPublico | null> {
  const { data, error } = await supabase.rpc("tienda_pedido", { p_id: id, p_token: token });
  if (error) throw new Error(`No se pudo cargar la compra: ${error.message}`);
  return (data as PedidoPublico | null) ?? null;
}

export async function buscarPedido(email: string, numero: string): Promise<PedidoPublico | null> {
  const { data, error } = await supabase.rpc("tienda_pedido_por_email", { p_email: email.trim(), p_numero: numero.trim() });
  if (error) throw new Error(`No se pudo buscar la compra: ${error.message}`);
  return (data as PedidoPublico | null) ?? null;
}

export const ESTADOS: Record<string, string> = {
  pendiente_pago: "Pendiente de pago",
  pagado: "Pagado",
  preparando: "En preparación",
  enviado: "Enviado",
  entregado: "Entregado",
  cancelado: "Cancelado",
  reintegrado: "Reintegrado",
  vencido: "Vencido",
};

/** Con retiro en el local, dos pasos se llaman distinto: no hay envío, se avisa que está listo y se retira. */
const ESTADOS_CON_RETIRO: Record<string, string> = { enviado: "Listo para retirar", entregado: "Retirado" };

export const etiquetaDeEstado = (estado: string, opcion?: string | null): string =>
  (opcion === "local" ? ESTADOS_CON_RETIRO[estado] : undefined) ?? ESTADOS[estado] ?? estado;
