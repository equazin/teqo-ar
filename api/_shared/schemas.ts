import { z } from "zod";

import { esFecha } from "./preventa.js";
import { ID_DE_RETIRO } from "./retiro.js";

const optionalTrimmedString = (maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength)
    .optional()
    .transform((value) => (value && value.length > 0 ? value : undefined));

export const contactRequestSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(320),
  message: z.string().trim().min(10).max(5000),
  subject: optionalTrimmedString(160),
});

export const orderProductSchema = z.object({
  product_id: z.coerce.number().int().positive(),
  name: z.string().trim().min(1).max(200),
  sku: optionalTrimmedString(100),
  quantity: z.coerce.number().int().positive(),
  unit_price: z.coerce.number().nonnegative().optional(),
  total_price: z.coerce.number().nonnegative().optional(),
});

export const orderEmailSchema = z.object({
  type: z.enum(["order_confirmed", "new_order_admin", "order_approved", "order_preparing", "order_shipped", "order_delivered", "order_rejected", "quote_approved", "quote_rejected", "new_payment"]),
  orderId: z.coerce.number().int().positive().optional(),
  orderNumber: z.string().trim().min(0).max(64).optional(),
  clientId: z.string().trim().min(1).max(128),
  clientEmail: z.string().trim().email().max(320).optional(),
  clientName: optionalTrimmedString(120),
  products: z.array(orderProductSchema).max(200).optional().default([]),
  total: z.coerce.number().nonnegative().optional().default(0),
  shippingProvider: optionalTrimmedString(100),
  trackingNumber:   optionalTrimmedString(100),
  quoteId: z.coerce.number().int().positive().optional(),
  // New Payment fields
  method: z.string().trim().optional(),
  currency: z.string().trim().optional(),
  amount: z.coerce.number().optional(),
  date: z.string().trim().optional(),
  fileUrl: z.string().trim().url().optional(),
  notes: z.string().trim().optional(),
  invoiceNumber: z.string().trim().optional(),
  echeqDetails: z.object({
    count: z.number(),
    dates: z.array(z.string())
  }).optional().nullable(),
});

export const createOrderSchema = z.object({
  client_id: z.string().trim().min(1).max(128),
  products: z.array(orderProductSchema).min(1).max(500),
  total: z.coerce.number().nonnegative(),
  status: optionalTrimmedString(32),
  order_number: optionalTrimmedString(64),
  numero_remito: optionalTrimmedString(64),
});

export const createProductSchema = z.object({
  name: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(120),
  cost_price: z.coerce.number().positive(),
  stock: z.coerce.number().nonnegative(),
  description: optionalTrimmedString(4000),
  image: optionalTrimmedString(1000),
  sku: optionalTrimmedString(100),
  active: z.coerce.boolean().optional(),
  stock_min: z.coerce.number().nonnegative().optional(),
  supplier_id: z.coerce.number().positive().optional(),
  supplier_uuid: optionalTrimmedString(128),
});

export const updateStockSchema = z.object({
  sku: z.string().trim().min(1).max(100),
  stock: z.coerce.number().nonnegative(),
});

export const ORDER_STATUSES = [
  "pending",
  "pending_approval",
  "approved",
  "confirmed",
  "preparing",
  "picked",
  "shipped",
  "delivered",
  "rejected",
  "cancelled",
  // Tienda (consumidor final)
  "pendiente_pago",
  "pagado",
  "preparando",
  "enviado",
  "entregado",
  "cancelado",
  "reintegrado",
  "vencido",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const updateOrderSchema = z.object({
  id: z.coerce.number().int().positive(),
  status: z.enum(ORDER_STATUSES).optional(),
  shipping_provider: optionalTrimmedString(100),
  tracking_number: optionalTrimmedString(100),
  numero_remito: optionalTrimmedString(64),
  notes: optionalTrimmedString(300),
  // Solo compras de la tienda: mandar al comprador el mail con el seguimiento que se guarda en este mismo pedido...
  notificar: z.boolean().optional(),
  // ...o reenviarle el mail del estado en que está la compra. No cambian nada del pedido.
  reenviar_aviso: z.boolean().optional(),
  // Solo compras de la tienda: pasar la compra a enviada o entregada sin mandarle el mail al comprador.
  sin_aviso: z.boolean().optional(),
  // Solo compras de la tienda (Logística y envío › Retiro en el local): la compra se retira en el local y ya se
  // puede pasar a buscar. Queda lista para retirar y, salvo con sin_aviso, le llega el aviso al comprador.
  retiro_en_local: z.boolean().optional(),
});

// Fields an admin/vendedor can update on profiles
const PROFILE_UPDATABLE_FIELDS = z.object({
  active: z.boolean().optional(),
  estado: z.enum(["activo", "inactivo", "pendiente", "rechazado"]).optional(),
  credit_limit: z.coerce.number().nonnegative().optional(),
  client_type: z.enum(["mayorista", "reseller", "empresa"]).optional(),
  default_margin: z.coerce.number().nonnegative().optional(),
});

// role update is separate and admin-only
export const updateProfileSchema = PROFILE_UPDATABLE_FIELDS.extend({
  id: z.string().trim().min(1).max(128),
  role: z.enum(["client", "cliente", "vendedor", "sales", "admin"]).optional(),
});

// ── Coupons ───────────────────────────────────────────────────────────────────

export const createCouponSchema = z.object({
  code: z.string().trim().min(1).max(64).transform((v) => v.toUpperCase()),
  discount_type: z.enum(["percent", "fixed"]),
  discount_value: z.coerce.number().positive(),
  min_purchase: z.coerce.number().nonnegative().optional().default(0),
  max_uses: z.coerce.number().int().positive().nullable().optional(),
  expires_at: z.string().datetime({ offset: true }).nullable().optional(),
  is_active: z.boolean().optional().default(true),
});

export const updateCouponSchema = z.object({
  id: z.string().trim().min(1).max(128),
  is_active: z.boolean().optional(),
  expires_at: z.string().datetime({ offset: true }).nullable().optional(),
  max_uses: z.coerce.number().int().positive().nullable().optional(),
});

export const deleteCouponSchema = z.object({
  id: z.string().trim().min(1).max(128),
});

// ── Pricing Rules ─────────────────────────────────────────────────────────────

const PRICING_CONDITION_TYPES = [
  "product", "client", "category", "supplier", "tag", "sku_prefix",
] as const;

const quantityBreakSchema = z.object({
  min: z.coerce.number().int().nonnegative(),
  margin: z.coerce.number(),
});

export const createPricingRuleSchema = z.object({
  name: z.string().trim().min(1).max(200),
  condition_type: z.enum(PRICING_CONDITION_TYPES),
  condition_value: z.string().trim().min(1).max(500),
  min_margin: z.coerce.number(),
  max_margin: z.coerce.number().nullable().optional(),
  fixed_markup: z.coerce.number().nullable().optional(),
  priority: z.coerce.number().int().nonnegative(),
  active: z.boolean().optional().default(true),
  quantity_breaks: z.array(quantityBreakSchema).nullable().optional(),
});

export const updatePricingRuleSchema = createPricingRuleSchema.partial().extend({
  id: z.string().trim().min(1).max(128),
});

export const deletePricingRuleSchema = z.object({
  id: z.string().trim().min(1).max(128),
});

// ── Price Agreements ──────────────────────────────────────────────────────────

const MAX_DISCOUNT_PCT = 60; // business cap

const priceAgreementBaseSchema = z.object({
  client_id: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(200),
  margin_pct: z.coerce.number().nullable().optional(),
  discount_pct: z.coerce.number().min(0).max(MAX_DISCOUNT_PCT),
  price_list: z.enum(["mayorista", "distribuidor", "standard"]),
  valid_from: z.string().datetime({ offset: true }),
  valid_until: z.string().datetime({ offset: true }).nullable().optional(),
  active: z.boolean().optional().default(true),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const createPriceAgreementSchema = priceAgreementBaseSchema.refine(
  (data) => !data.valid_until || data.valid_until > data.valid_from,
  { message: "valid_until must be after valid_from", path: ["valid_until"] }
);

export const updatePriceAgreementSchema = priceAgreementBaseSchema
  .omit({ client_id: true })
  .partial()
  .extend({ id: z.coerce.number().int().positive() })
  .refine(
    (data) => !data.valid_until || !data.valid_from || data.valid_until > data.valid_from,
    { message: "valid_until must be after valid_from", path: ["valid_until"] }
  );

// ── RMA ───────────────────────────────────────────────────────────────────────

const RMA_REASONS = ["defective", "wrong_item", "damaged_in_transit", "not_as_described", "other"] as const;
const RMA_STATUSES = ["draft", "submitted", "reviewing", "approved", "rejected", "resolved"] as const;
const RMA_RESOLUTIONS = ["refund", "exchange", "credit_note", "repair"] as const;

const rmaItemSchema = z.object({
  product_id: z.coerce.number().int().positive(),
  name: z.string().trim().min(1).max(200),
  sku: z.string().trim().max(100).optional(),
  quantity: z.coerce.number().int().positive(),
  unit_price: z.coerce.number().nonnegative(),
});

export const createRmaSchema = z.object({
  client_id: z.string().trim().min(1).max(128),
  order_id: z.string().trim().min(1).max(128),
  reason: z.enum(RMA_REASONS),
  description: z.string().trim().max(2000).optional(),
  items: z.array(rmaItemSchema).min(1).max(100),
});

export const updateRmaSchema = z.object({
  id: z.coerce.number().int().positive(),
  status: z.enum(RMA_STATUSES),
  resolution_type: z.enum(RMA_RESOLUTIONS).optional(),
  resolution_notes: z.string().trim().max(2000).optional(),
});

// ── Quotes ────────────────────────────────────────────────────────────────────

const QUOTE_STATUSES = ["draft", "sent", "viewed", "approved", "rejected", "converted", "expired"] as const;

const quoteItemSchema = z.object({
  product_id: z.coerce.number().int().positive(),
  name: z.string().trim().min(1).max(200),
  quantity: z.coerce.number().int().positive(),
  cost: z.coerce.number().nonnegative(),
  margin: z.coerce.number(),
  unitPrice: z.coerce.number().nonnegative(),
  totalPrice: z.coerce.number().nonnegative(),
  ivaRate: z.coerce.number().nonnegative(),
  ivaAmount: z.coerce.number().nonnegative(),
  totalWithIVA: z.coerce.number().nonnegative(),
});

export const createQuoteSchema = z.object({
  client_id: z.string().trim().min(1).max(128),
  client_name: z.string().trim().min(1).max(200),
  items: z.array(quoteItemSchema).min(1).max(500),
  subtotal: z.coerce.number().nonnegative(),
  iva_total: z.coerce.number().nonnegative(),
  total: z.coerce.number().nonnegative(),
  currency: z.enum(["USD", "ARS"]),
  status: z.enum(QUOTE_STATUSES).optional().default("draft"),
  version: z.coerce.number().int().positive().optional().default(1),
  parent_id: z.coerce.number().int().positive().nullable().optional(),
  order_id: z.union([z.string(), z.number()]).nullable().optional(),
  valid_days: z.coerce.number().int().positive().nullable().optional(),
  expires_at: z.string().datetime({ offset: true }).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  created_at: z.string().datetime({ offset: true }).optional(),
  updated_at: z.string().datetime({ offset: true }).optional(),
});

export const updateQuoteSchema = z.object({
  id: z.coerce.number().int().positive(),
  client_name: z.string().trim().min(1).max(200).optional(),
  items: z.array(quoteItemSchema).min(1).max(500).optional(),
  subtotal: z.coerce.number().nonnegative().optional(),
  iva_total: z.coerce.number().nonnegative().optional(),
  total: z.coerce.number().nonnegative().optional(),
  currency: z.enum(["USD", "ARS"]).optional(),
  status: z.enum(QUOTE_STATUSES).optional(),
  version: z.coerce.number().int().positive().optional(),
  parent_id: z.coerce.number().int().positive().nullable().optional(),
  order_id: z.union([z.string(), z.number()]).nullable().optional(),
  valid_days: z.coerce.number().int().positive().nullable().optional(),
  expires_at: z.string().datetime({ offset: true }).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

export const deleteQuoteSchema = z.object({
  id: z.coerce.number().int().positive(),
});

// ── Pedido de la tienda (checkout de invitado) ───────────────────────────────
export const pedidoDeLaTiendaSchema = z.object({
  items: z
    .array(z.object({ product_id: z.coerce.number().int().positive(), quantity: z.coerce.number().int().min(1).max(99) }))
    .min(1)
    .max(50),
  servicios: z.array(z.string().uuid()).max(10).optional(),
  comprador: z.object({
    nombre: z.string().trim().min(3).max(120),
    email: z.string().trim().email().max(320),
    telefono: z.string().trim().min(8).max(40),
    // El transporte lo pide para entregar y es el dato de la factura.
    documento: z.string().trim().regex(/^[\d.\- ]{7,15}$/, "tiene que ser un DNI o CUIT"),
  }),
  envio: z
    .object({
      // La dirección hace falta para todo envío (lo exige la revisión de abajo). Con retiro en el local no se pide.
      calle: z.string().trim().min(2).max(120).optional(),
      numero: z.string().trim().min(1).max(20).optional(),
      piso: optionalTrimmedString(60),
      codigo_postal: z.string().trim().regex(/^\d{4}$/, "tiene que tener cuatro números").optional(),
      localidad: z.string().trim().min(2).max(120).optional(),
      provincia: z.string().trim().min(2).max(60).optional(),
      // La opción de envío elegida: el id que dio la cotización ("domicilio-203", "sucursal-233"...). "domicilio" y
      // "sucursal" solos (pestañas abiertas antes de que hubiera varias opciones) toman la más barata de esa forma.
      // "local" es el retiro en el local de Teqo (api/_shared/retiro.ts).
      opcion: z.string().trim().regex(/^[a-z]+(-\d{1,9})?$/, "no es una opción de envío").default("domicilio"),
      sucursal_id: z.coerce.number().int().positive().optional(),
      // El precio del envío que vio el comprador: si al confirmar es otro, se le pide que vuelva a elegir.
      precio_visto: z.coerce.number().min(0).max(100_000_000).optional(),
    })
    .superRefine((envio, contexto) => {
      if (envio.opcion === ID_DE_RETIRO) return;
      for (const campo of ["calle", "numero", "codigo_postal", "localidad", "provincia"] as const) {
        if (!envio[campo]) contexto.addIssue({ code: z.ZodIssueCode.custom, path: [campo], message: "falta ese dato del envío" });
      }
    }),
  medio_pago: z.enum(["mercadopago", "mercadopago_cuotas", "transferencia", "mobbex", "openpay"]),
  cupon: optionalTrimmedString(40),
  // El código de un creador (programa de creadores, migración 178): no descuenta nada al comprador. Los códigos
  // tienen hasta 20 caracteres; uno más largo no frena la compra acá: el checkout lo toma como un código que no existe.
  codigo_creador: optionalTrimmedString(100),
  notas: optionalTrimmedString(300),
  // Si el carrito lleva productos en preventa: la fecha de despacho que el comprador vio y aceptó. Si la real es
  // posterior, o no aceptó ninguna, el servidor no crea el pedido y le devuelve la fecha para que la confirme.
  preventa_aceptada: z.string().trim().refine(esFecha, "no es una fecha").optional(),
});

export type PedidoDeLaTienda = z.infer<typeof pedidoDeLaTiendaSchema>;

// ── Pedido cargado desde el panel (Ventas › Pagos › Cargar un pedido) ────────
// Un comprador sin cuenta que arregló la compra por otro lado: alcanza con su email y su nombre. El teléfono y el
// documento se piden si se tienen (el transporte y la factura los usan). La dirección sigue haciendo falta para enviar.
export const pedidoDelPanelSchema = pedidoDeLaTiendaSchema.omit({ cupon: true, codigo_creador: true, comprador: true }).extend({
  comprador: z.object({
    nombre: z.string().trim().min(3).max(120),
    email: z.string().trim().email().max(320),
    telefono: z.union([z.literal(""), z.string().trim().min(8).max(40)]).optional(),
    documento: z.union([z.literal(""), z.string().trim().regex(/^[\d.\- ]{7,15}$/, "tiene que ser un DNI o CUIT")]).optional(),
  }),
  // Precio del envío puesto a mano (0 = sin cargo). Sin este dato se usa la opción cotizada (envio.opcion).
  envio_a_mano: z.coerce.number().min(0).max(100_000_000).nullable().optional(),
  // Descuento en pesos sobre productos y servicios.
  descuento: z.coerce.number().min(0).max(100_000_000).optional(),
  // El mail de "compra recibida" (con el enlace para pagar) sale solo si se marca.
  avisar_al_comprador: z.boolean().optional(),
  // Solo al editar: el envío queda como estaba (precio, transporte, sucursal y datos para Zipnova).
  mantener_envio: z.boolean().optional(),
});

export type PedidoDelPanel = z.infer<typeof pedidoDelPanelSchema>;

// ── Aviso de llegada (lo pide quien mira un producto que todavía no se puede comprar) ──
/** El del enlace del mail, para dejar de recibir el aviso. */
export const tokenDeAvisoSchema = z.string().regex(/^[0-9a-f]{64}$/, "no es válido");

export const avisoDeLlegadaSchema = z.object({
  product_id: z.coerce.number().int().positive().max(2_147_483_647),
  email: z.string().trim().toLowerCase().email().max(320),
  /** Campo trampa: las personas no lo ven; si viene con algo, lo completó un programa. */
  sitio: z.string().max(200).optional(),
});

// ── Recordatorio de un carrito sin terminar (lo pide el comprador en el checkout) ──
/** El del navegador que guardó el carrito (para borrarlo) o el del enlace del email (para retomarlo o borrarlo). */
export const tokenDeCarritoSchema = z.string().regex(/^[0-9a-f]{48}$/, "no es válido");

export const carritoParaRecordarSchema = z.object({
  token: tokenDeCarritoSchema,
  email: z.string().trim().toLowerCase().email().max(320),
  nombre: z.string().trim().max(120).optional(),
  // El tope del id es el de la columna: un número más grande haría fallar las consultas.
  items: z
    .array(z.object({ product_id: z.coerce.number().int().positive().max(2_147_483_647), quantity: z.coerce.number().int().min(1).max(99) }))
    .min(1)
    .max(50),
  servicios: pedidoDeLaTiendaSchema.shape.servicios,
});
