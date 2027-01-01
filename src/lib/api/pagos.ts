import { supabase } from "@/lib/supabase";
import type { MailAlComprador } from "./mailsDelPanel";

export interface PedidoDeLaTienda {
  id: number;
  order_number: string;
  status: string;
  payment_method: string | null;
  total: number;
  comprador_nombre: string | null;
  comprador_email: string | null;
  created_at: string;
  pagado_en: string | null;
  notes: string | null;
  comprador_telefono?: string | null;
  comprador_documento?: string | null;
  direccion_envio?: Record<string, string | null> | null;
}

/** Una línea que despacha un mayorista directo (New Bytes): se le pide a mano en su sitio. */
export interface LineaDeDespachoDirecto {
  order_id: number;
  nombre: string;
  sku: string | null;
  cantidad: number;
  proveedor: string;
  id_del_mayorista: string | null;
}

export interface PagoDelPanel {
  id: number;
  order_id: number;
  proveedor: "mercadopago" | "transferencia" | "mobbex" | "openpay";
  estado: string;
  monto: number;
  id_externo: string | null;
  cuotas: number | null;
  nota: string | null;
  reintegrado_monto: number;
  aprobado_en: string | null;
  creado_en: string;
}

export interface ConfiguracionDePagos {
  transferencia: { titular?: string | null; cuit?: string | null; banco?: string | null; cbu?: string | null; alias?: string | null };
  pendiente_vence_horas: number | null;
  /** El plazo propio de Mercado Pago. Nulo: vale el general. */
  pendiente_vence_horas_mercadopago: number | null;
  medios: Array<{ id: "mercadopago" | "mercadopago_cuotas" | "transferencia" | "mobbex" | "openpay"; nombre: string; detalle: string; activo: boolean; orden: number; margen_porcentaje: number | string }>;
  mercadopago_configurado: boolean;
  webhook_configurado: boolean;
  /** Credenciales de Mobbex y de Openpay cargadas en el hosting. */
  mobbex_configurado?: boolean;
  openpay_configurado?: boolean;
}

/** Cómo se nombra cada medio de pago en el panel. */
export const NOMBRE_DEL_MEDIO: Record<string, string> = {
  mercadopago: "Mercado Pago",
  mercadopago_cuotas: "Mercado Pago en cuotas",
  transferencia: "Transferencia",
  mobbex: "Mobbex",
  openpay: "Openpay",
};

async function cabeceras(): Promise<Record<string, string>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return { "Content-Type": "application/json", ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) };
}

export async function llamarPagos<T>(
  recurso: string,
  init: { method?: "GET" | "POST" | "PATCH"; body?: unknown; consulta?: Record<string, string | number> } = {},
): Promise<T> {
  const consulta = new URLSearchParams({ recurso });
  for (const [clave, valor] of Object.entries(init.consulta ?? {})) consulta.set(clave, String(valor));
  const respuesta = await fetch(`/api/pagos?${consulta.toString()}`, {
    method: init.method ?? "GET",
    headers: await cabeceras(),
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const json = (await respuesta.json().catch(() => ({}))) as { ok?: boolean; data?: T; error?: string };
  if (!respuesta.ok || json.ok === false) throw new Error(json.error ?? `Error ${respuesta.status}`);
  return json.data as T;
}

export const listarPagos = () => llamarPagos<{ pedidos: PedidoDeLaTienda[]; pagos: PagoDelPanel[]; despachos?: LineaDeDespachoDirecto[] }>("lista");
/** `mail`: el aviso al comprador que quedó saliendo después de responder (ver seguirMail). */
export const validarTransferencia = (orderId: number) =>
  llamarPagos<{ resultado: string; mail?: MailAlComprador }>("validar", { method: "POST", body: { order_id: orderId } });
export const cancelarPedido = (orderId: number, motivo: string) =>
  llamarPagos<{ resultado: string; mail?: MailAlComprador }>("cancelar", { method: "POST", body: { order_id: orderId, motivo } });
export const reintegrarPago = (pagoId: number, monto: number | null, motivo: string) =>
  llamarPagos<{ resultado: string; monto: number; mail?: MailAlComprador }>("reintegrar", {
    method: "POST",
    body: { pago_id: pagoId, monto, motivo },
  });
export const leerConfiguracionDePagos = () => llamarPagos<ConfiguracionDePagos>("configuracion");
export const guardarConfiguracionDePagos = (cambios: {
  transferencia?: ConfiguracionDePagos["transferencia"];
  medios?: Record<string, boolean>;
  margenes?: Record<string, number>;
  pendiente_vence_horas?: number | null;
  pendiente_vence_horas_mercadopago?: number | null;
}) =>
  llamarPagos<ConfiguracionDePagos>("configuracion", { method: "PATCH", body: cambios });
export const vencerPendientes = () => llamarPagos<{ vencidos: number; aviso?: string }>("vencer", { method: "POST" });

// ── Compra a New Bytes con envío directo al comprador (solo administradores) ──

export interface OpcionDeEnvioNewBytes {
  id: number;
  nombre: string;
  costo: number | null;
  dias: number | null;
  estimado: string | null;
  dropshipping: boolean | null;
}

export interface MedioDePagoNewBytes {
  id: number;
  nombre: string;
  interes: number;
}

export interface CompraNewBytesPreparada {
  /** apagado: se ve pero no se compra; prueba: entorno de prueba de New Bytes; produccion: compra real. */
  modo: "apagado" | "prueba" | "produccion";
  puede_comprar: boolean;
  motivos: string[];
  avisos: string[];
  hay_que_revisar: boolean;
  pedido: {
    id: number;
    order_number: string;
    comprador: string | null;
    /** La compra es con retiro: New Bytes lo manda al local, a nombre de `recibe`. */
    en_el_local?: boolean;
    recibe?: string | null;
    direccion: string;
    envio_cobrado: number | null;
    /** El envío que New Bytes cotizó al vender, que es el que pagó el comprador. Los pedidos anteriores no lo tienen. */
    envio_cotizado?: { transporte_id: number; transporte: string; costo: number } | null;
  };
  lineas: Array<{ nombre: string; sku: string | null; cantidad: number; id_del_mayorista: string | null; cobrado: number | null; costo: number | null }>;
  envios: OpcionDeEnvioNewBytes[];
  /** Los que New Bytes cotizó sin habilitarlos para dropshipping: se muestran, no se pueden elegir. */
  envios_sin_dropshipping?: OpcionDeEnvioNewBytes[];
  /** Por qué no se puede elegir Entregar, cuando no está entre los envíos. */
  nota_de_envios?: string | null;
  medios: MedioDePagoNewBytes[];
}

export const prepararCompraNewBytes = (orderId: number) =>
  llamarPagos<CompraNewBytesPreparada>("nb-preparar", { method: "POST", body: { order_id: orderId } });

export const comprarANewBytes = (datos: { order_id: number; envio_id: number; medio_de_pago_id: number; revisado?: boolean }) =>
  llamarPagos<{ resultado: "pedido"; modo: "prueba" | "produccion"; envio: OpcionDeEnvioNewBytes; respuesta: unknown }>("nb-comprar", {
    method: "POST",
    body: datos,
  });

// ── Pedido cargado desde el panel (solo administradores) ──

/** Un producto que se vendió desde el panel sin stock suficiente en lo que informa el mayorista. */
export interface FaltanteDeStock {
  nombre: string;
  cantidad: number;
  disponible: number;
}

export interface PedidoParaCargar {
  items: Array<{ product_id: number; quantity: number }>;
  servicios?: string[];
  comprador: { nombre: string; email: string; telefono?: string; documento?: string };
  envio:
    | {
        calle: string;
        numero: string;
        piso?: string;
        codigo_postal: string;
        localidad: string;
        provincia: string;
        opcion: string;
        sucursal_id?: number;
        precio_visto?: number;
      }
    /** Retiro en el local: sin dirección ni cotización. */
    | { opcion: "local"; precio_visto?: number };
  /** Precio del envío a mano (0 = sin cargo). Sin esto vale la opción cotizada. */
  envio_a_mano?: number | null;
  medio_pago: "mercadopago" | "mercadopago_cuotas" | "transferencia" | "mobbex" | "openpay";
  descuento?: number;
  notas?: string;
  avisar_al_comprador?: boolean;
  /** Solo al editar: el envío queda como estaba. */
  mantener_envio?: boolean;
}

/** El pedido queda pendiente de pago, a nombre del email; `enlace` es la página de la compra para mandarle al comprador. */
export const cargarPedido = (pedido: PedidoParaCargar) =>
  llamarPagos<{ id: number; numero: string; enlace: string; mail: boolean; faltantes?: FaltanteDeStock[] }>("cargar", { method: "POST", body: pedido });

// ── Editar un pedido pendiente de pago (solo administradores) ──

export interface PedidoParaEditar {
  id: number;
  numero: string;
  medio_pago: PedidoParaCargar["medio_pago"];
  comprador: { nombre: string | null; email: string | null; telefono: string | null; documento: string | null };
  direccion: Record<string, string | number | null> | null;
  /** `retiro`: el pedido es con retiro en el local (no tiene dirección de envío). */
  envio: { costo: number; transporte: string | null; cotizado: boolean; retiro?: boolean };
  descuento: number;
  con_cupon: boolean;
  notas: string | null;
  total: number;
  lineas: Array<{ id: number; nombre: string; cantidad: number; precio_final_ars: number | null; disponible: number; publicado: boolean }>;
  servicios: string[];
}

export const leerPedidoParaEditar = (orderId: number) => llamarPagos<PedidoParaEditar>("pedido", { consulta: { order_id: orderId } });

/** Recalcula como el checkout, rehace la reserva de stock y cancela los enlaces de pago armados con el monto anterior. */
export const editarPedido = (orderId: number, pedido: Omit<PedidoParaCargar, "avisar_al_comprador">) =>
  llamarPagos<{ id: number; numero: string; total: number; pagos_cancelados: number; faltantes?: FaltanteDeStock[] }>("editar", { method: "POST", body: { order_id: orderId, ...pedido } });

/** Un comprobante de transferencia que cargó quien compró. `url` es un enlace privado que vence en una hora. */
export interface ComprobanteDeTransferencia {
  nombre: string;
  tipo: string;
  peso: number | null;
  cargado_en: string;
  url: string | null;
}

export const leerComprobantes = (orderId: number) => llamarPagos<{ comprobantes: ComprobanteDeTransferencia[] }>("revisar-comprobante", { consulta: { order_id: orderId } });
/** Las compras de la tienda que tienen algún comprobante cargado, para marcarlas en la lista de pedidos. */
export const comprasConComprobante = () => llamarPagos<{ compras: number[] }>("revisar-comprobante");
