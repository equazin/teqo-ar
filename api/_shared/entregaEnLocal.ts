import type { DireccionDelPedido } from "./newBytesCompras.js";
import { ID_DE_RETIRO } from "./retiro.js";

/**
 * Dónde recibe Teqo lo que le pide a un mayorista que despacha directo, cuando la compra es con retiro en el local.
 * Lo carga el panel (Configuración › Envíos) y no se inventa: sin los datos completos, el pedido a New Bytes se hace
 * a mano. Va aparte del retiro (api/_shared/retiro.ts) porque no se le muestra a quien compra y el mayorista pide la
 * dirección por partes.
 */
export interface EntregaEnLocal {
  /** El nombre que va en el bulto. */
  recibe: string;
  /** El email que se le informa al mayorista. */
  email: string;
  telefono: string;
  calle: string;
  numero: string;
  /** Piso, departamento o local. Puede venir vacío. */
  piso: string;
  codigo_postal: string;
  localidad: string;
  provincia: string;
}

/** La clave de tienda_configuracion donde el panel guarda estos datos. */
export const CLAVE_DE_ENTREGA_EN_LOCAL = "entrega_en_local";

const LARGO: Record<keyof EntregaEnLocal, number> = {
  recibe: 120,
  email: 160,
  telefono: 30,
  calle: 100,
  numero: 12,
  piso: 40,
  codigo_postal: 4,
  localidad: 80,
  provincia: 60,
};

export function leerEntregaEnLocal(crudo: unknown): EntregaEnLocal {
  const datos = (crudo && typeof crudo === "object" ? crudo : {}) as Record<string, unknown>;
  const leer = (campo: keyof EntregaEnLocal): string => {
    const valor = datos[campo];
    return typeof valor === "string" ? valor.replace(/\s+/g, " ").trim().slice(0, LARGO[campo]) : "";
  };
  return {
    recibe: leer("recibe"),
    email: leer("email"),
    telefono: leer("telefono"),
    calle: leer("calle"),
    numero: leer("numero"),
    piso: leer("piso"),
    codigo_postal: leer("codigo_postal"),
    localidad: leer("localidad"),
    provincia: leer("provincia"),
  };
}

export const entregaSinCargar = (e: EntregaEnLocal): boolean => Object.values(e).every((valor) => valor === "");

/** Lo que falta o está mal para poder pedir con entrega en el local. Vacía si está completa. */
export function faltantesDeLaEntrega(e: EntregaEnLocal): string[] {
  const faltan: string[] = [];
  if (!e.recibe) faltan.push("quién recibe");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.email)) faltan.push("el email");
  if (e.telefono.replace(/\D/g, "").length < 8) faltan.push("el teléfono");
  if (!e.calle) faltan.push("la calle");
  if (!e.numero) faltan.push("el número");
  if (!/^\d{4}$/.test(e.codigo_postal)) faltan.push("el código postal de 4 números");
  if (!e.localidad) faltan.push("la localidad");
  if (!e.provincia) faltan.push("la provincia");
  return faltan;
}

/** A dónde y a nombre de quién despacha New Bytes un pedido. */
export interface DestinoDeLaCompra {
  /** Va al local, porque la compra es con retiro. */
  enElLocal: boolean;
  nombre: string;
  email: string;
  telefono: string;
  direccion: DireccionDelPedido;
  /** Lo que falta cargar en el panel para entregar en el local. Vacía si va al domicilio o está todo. */
  faltaCargar: string[];
}

export function destinoDeLaCompra(
  pedido: {
    comprador_nombre: string | null;
    comprador_email: string | null;
    comprador_telefono: string | null;
    direccion_envio: DireccionDelPedido | null;
    envio_detalle?: { opcion?: unknown } | null;
  },
  entrega: EntregaEnLocal,
): DestinoDeLaCompra {
  const enElLocal = pedido.direccion_envio?.opcion === ID_DE_RETIRO || pedido.envio_detalle?.opcion === ID_DE_RETIRO;
  if (!enElLocal) {
    return {
      enElLocal,
      nombre: pedido.comprador_nombre?.trim() ?? "",
      email: pedido.comprador_email?.trim() ?? "",
      telefono: pedido.comprador_telefono ?? "",
      direccion: pedido.direccion_envio ?? {},
      faltaCargar: [],
    };
  }
  const { recibe, email, telefono, calle, numero, piso, codigo_postal, localidad, provincia } = entrega;
  return { enElLocal, nombre: recibe, email, telefono, direccion: { calle, numero, piso, codigo_postal, localidad, provincia }, faltaCargar: faltantesDeLaEntrega(entrega) };
}
