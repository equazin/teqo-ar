/**
 * Retiro en el local: quien compra pasa a buscar su pedido por el local de Teqo en vez de recibirlo por un transporte.
 * Lo pidió Nico el 28/12/2026. Se enciende en el panel (Configuración › Envíos) y queda apagado hasta que estén
 * cargados la dirección y el horario: esos datos no se inventan.
 *
 * Es una forma de entrega más ("local"): sin costo, sin transporte y sin destino, así que no se cotiza ni pide la
 * dirección de quien compra. Se pasa a retirar recién cuando llega el aviso de que el pedido está preparado y listo:
 * para una compra con retiro, el paso "enviado" del pedido quiere decir "lista para retirar" y "entregado", "retirada".
 */

/** El id de la opción y el nombre de la forma de entrega. */
export const ID_DE_RETIRO = "local";

/** Dónde y cuándo se retira. */
export interface DatosDelRetiro {
  direccion: string;
  horario: string;
  /** Qué llevar o por dónde entrar. Puede venir vacío. */
  indicaciones: string;
}

export interface ConfiguracionDeRetiro extends DatosDelRetiro {
  activo: boolean;
}

/** La clave de tienda_configuracion donde el panel guarda el retiro. */
export const CLAVE_DE_RETIRO = "retiro_en_local";

/** Lo que se le dice a quien eligió retirar cuando ya no se puede: la compra vuelve a ofrecer el envío. */
export const MENSAJE_SIN_RETIRO = "El retiro en el local no está disponible para esta compra: elegí un envío.";

/** La aclaración que acompaña al retiro en los mails, hasta que el pedido está listo. */
export const ACLARACION_DEL_RETIRO =
  "Te avisamos por email cuando tu pedido esté preparado y listo: pasá a retirarlo recién cuando te llegue ese aviso.";

const LARGO = { direccion: 160, horario: 160, indicaciones: 300 } as const;

const texto = (valor: unknown, largo: number): string => (typeof valor === "string" ? valor.replace(/\s+/g, " ").trim().slice(0, largo) : "");

const objeto = (crudo: unknown): Record<string, unknown> => (crudo && typeof crudo === "object" ? (crudo as Record<string, unknown>) : {});

/** Los datos del retiro tal como estén guardados (en la configuración o en el detalle de un pedido), limpios. */
export function leerDatosDelRetiro(crudo: unknown): DatosDelRetiro {
  const r = objeto(crudo);
  return { direccion: texto(r.direccion, LARGO.direccion), horario: texto(r.horario, LARGO.horario), indicaciones: texto(r.indicaciones, LARGO.indicaciones) };
}

export function leerConfiguracionDeRetiro(crudo: unknown): ConfiguracionDeRetiro {
  return { activo: objeto(crudo).activo === true, ...leerDatosDelRetiro(crudo) };
}

/** Hay dónde y cuándo retirar. */
export const retiroCompleto = (r: DatosDelRetiro): boolean => r.direccion !== "" && r.horario !== "";

/** Se ofrece: está encendido y tiene la dirección y el horario. */
export const retiroListo = (r: ConfiguracionDeRetiro): boolean => r.activo && retiroCompleto(r);

/**
 * Un dato por renglón (dirección, horario, indicaciones): lo que el pedido guarda en envio_detalle.sucursal, que es
 * lo que lee la página de la compra.
 */
export const textoDelRetiro = (r: DatosDelRetiro): string => [r.direccion, r.horario, r.indicaciones].filter(Boolean).join("\n");

/** Lo que el pedido guarda como texto de la entrega (orders.shipping_address), en lugar de una dirección de envío. */
export const textoDeDondeSeRetira = (r: DatosDelRetiro): string => `Retiro en el local: ${r.direccion}`;

/** Lo que dice el panel cuando se quiere avisar un retiro y faltan la dirección o el horario del local. */
export const MENSAJE_FALTAN_DATOS_DEL_RETIRO = "Para avisar que se puede retirar, cargá la dirección y el horario del local en Configuración › Envíos.";

/** Lo que dice el panel cuando se le quiere cargar un transporte a una compra que se hizo con retiro en el local. */
export const MENSAJE_SE_COMPRO_CON_RETIRO = "Esta compra se hizo con retiro en el local: no lleva transporte ni seguimiento.";

/** Si el pedido es con retiro en el local: los datos que quedaron guardados en su detalle. Nulo si es un envío. */
export function retiroDelPedido(detalle: unknown): DatosDelRetiro | null {
  const d = objeto(detalle);
  return d.opcion === ID_DE_RETIRO ? leerDatosDelRetiro(d.retiro) : null;
}

/**
 * El detalle de un pedido con retiro, con la dirección y el horario que el panel tiene cargados hoy: la compra queda
 * lista para retirar con los datos de ese momento, aunque hayan cambiado desde que se compró. Nulo si el pedido no es
 * con retiro o si el panel ya no tiene los datos completos (vale lo que quedó guardado).
 */
export function detalleConRetiroAlDia(detalle: unknown, configuracion: unknown): Record<string, unknown> | null {
  if (!retiroDelPedido(detalle)) return null;
  const alDia = leerDatosDelRetiro(configuracion);
  if (!retiroCompleto(alDia)) return null;
  return { ...objeto(detalle), retiro: alDia, sucursal: textoDelRetiro(alDia) };
}

/** Lo que tenía como envío una compra que el panel pasó a retiro en el local. */
export interface EnvioAntesDelRetiro {
  shipping_address: string | null;
  shipping_transport: string | null;
  shipping_provider: string | null;
  tracking_number: string | null;
}

/**
 * El detalle de una compra que el panel deja para retirar en el local (Logística y envío › Retiro en el local). Si se
 * compró con envío, deja de ser un envío: sin transporte ni envío por crear, y lo que tenía queda guardado en
 * `antes_del_retiro`, por si hay que volver atrás. Si ya era con retiro, solo se ponen al día la dirección y el horario.
 */
export function detalleQuePasaARetiro(detalle: unknown, datos: DatosDelRetiro, envio: EnvioAntesDelRetiro): Record<string, unknown> {
  const actual = objeto(detalle);
  const delRetiro = { retiro: datos, sucursal: textoDelRetiro(datos) };
  if (actual.opcion === ID_DE_RETIRO) return { ...actual, ...delRetiro };
  return { ...actual, opcion: ID_DE_RETIRO, sucursal_id: null, transporte: null, zipnova: null, ...delRetiro, antes_del_retiro: { detalle: actual, ...envio } };
}

/**
 * Lo contrario: a una compra que el panel había pasado a retiro se le carga un transporte, así que vuelve a ser el
 * envío que era. Nulo si el pedido no es con retiro o se compró con retiro (no hay envío al que volver).
 */
export function envioAntesDelRetiro(detalle: unknown): { envio_detalle: Record<string, unknown>; shipping_address: string | null; shipping_transport: string | null } | null {
  const actual = objeto(detalle);
  if (actual.opcion !== ID_DE_RETIRO || !actual.antes_del_retiro || typeof actual.antes_del_retiro !== "object") return null;
  const antes = objeto(actual.antes_del_retiro);
  const texto = (valor: unknown): string | null => (typeof valor === "string" && valor !== "" ? valor : null);
  return { envio_detalle: objeto(antes.detalle), shipping_address: texto(antes.shipping_address), shipping_transport: texto(antes.shipping_transport) };
}
