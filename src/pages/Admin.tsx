import { logger } from "@/lib/logger";
import { startTransition, useState, useEffect, useRef, useMemo, lazy } from "react";
import { supabase } from "@/lib/supabase";
import { CLIENT_TYPE_MARGINS, ClientType } from "@/lib/supabase";
import { preloadCommonAdminTabs } from "@/lib/preloadAdminTabs";
import { AdminCommercialTabs } from "@/components/admin/layout/AdminCommercialTabs";
import { useAdminRealtimeAlerts } from "@/hooks/useAdminRealtimeAlerts";
import { AdminMobileQuickPanel } from "@/components/admin/AdminMobileQuickPanel";
import { Product } from "@/models/products";
import { OrderProduct } from "@/models/order";
import ProductForm from "@/components/admin/ProductForm";
import ProductImport from "@/components/admin/ProductImport";
import ProductTable from "@/components/admin/ProductTable";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { useCurrency } from "@/context/CurrencyContext";
import { OrderStatusBadge as StatusBadge } from "@/components/OrderStatusBadge";
import { toggleSetValue } from "@/lib/toggleSet";
import { calculateOrderProfitability } from "@/lib/commercialOps";
import {
  CheckCircle2, XCircle, Clock, Trash2, RefreshCw, Save, Sparkles,
  Users, Package, ClipboardList, LogOut, UserPlus, X, Plus,
  DollarSign, Pencil, Check, LayoutDashboard, Sun, Moon, Phone,
  Truck, Download, Building2, Tag, BarChart2, Activity, Wifi, Bookmark, Flame,
  Layers, FileText, History, CreditCard, MessageSquare, ShoppingBag, Image, LifeBuoy, Ticket, Globe, RotateCcw, Handshake, ShieldCheck, Bell, PackageCheck, type LucideIcon,
} from "lucide-react";
import { exportOrdersCSV, exportCatalogCSV, exportReportsCSV } from "@/lib/exportCsv";
import { plantillaCsv } from "@/lib/catalogoCsv";
import { backend, BackendError, hasBackendUrl, type BackendProduct } from "@/lib/api/backend";
import { exportCatalogPdf, exportRemitoPdf } from "@/lib/exportPdf";
import { useOrdersRealtime } from "@/hooks/useOrdersRealtime";
import { SupplierPriceImport } from "@/components/admin/SupplierPriceImport";
import { BulkDeleteProducts } from "@/components/admin/BulkDeleteProducts";
import { ErrorBoundary } from "@/components/admin/ErrorBoundary";
import { CreateOrderModal } from "@/components/admin/CreateOrderModal";
import { NotificationBell } from "@/components/admin/NotificationBell";
import { PedidoDeLaTienda, type PedidoDeLaTiendaFila } from "@/components/admin/PedidoDeLaTienda";
import { SeguimientoAndreani } from "@/components/admin/SeguimientoAndreani";
import { SeguimientoEntregar } from "@/components/admin/SeguimientoEntregar";
import { AdminSearch } from "@/components/admin/AdminSearch";
import { logActivity } from "@/lib/api/activityLog";
import { whatsappNotifications } from "@/lib/api/whatsappNotifications";
import type { KanbanStatus, KanbanOrder } from "../components/admin/OrderKanban";
import { MarketingTab } from "@/components/admin/MarketingTab";
import { B2BInsights } from "@/components/admin/B2BInsights";
import { AdminLayout } from "@/components/admin/layout/AdminLayout";
import { KeepAliveTab } from "@/components/admin/layout/KeepAliveTab";
import { MODO_TIENDA, TAB_TO_MODULE, type Tab, type ModuleId, type NavItem } from "@/components/admin/layout/adminNavConfig";
import type { PedidoDelTablero } from "@/lib/panel/ventas";
import { useAppTheme } from "@/hooks/useAppTheme";
import { EmailNotificationService } from "@/lib/api/emailNotifications";
import { patchOrder } from "@/lib/api/ordersApi";
import { obtenerEnvios } from "@/lib/api/envios";
import { seguirMail } from "@/lib/api/mailsDelPanel";
import { comprasConComprobante } from "@/lib/api/pagos";
import { contarOpinionesParaRevisar } from "@/lib/api/opiniones";

// Lazy loaded tabs
const SalesDashboard = lazy(() => import("@/components/admin/SalesDashboard").then(m => ({ default: m.SalesDashboard })));
const TableroDeLaTienda = lazy(() => import("@/components/admin/tablero/TableroDeLaTienda").then(m => ({ default: m.TableroDeLaTienda })));
const ClientCRM = lazy(() => import("@/components/admin/ClientCRM").then(m => ({ default: m.ClientCRM })));
const CompradoresTab = lazy(() => import("@/components/admin/CompradoresTab").then(m => ({ default: m.CompradoresTab })));
const SellerCRM = lazy(() => import("@/components/admin/SellerCRM").then(m => ({ default: m.SellerCRM })));
const SellerManagementTab = lazy(() => import("@/components/admin/SellerManagementTab").then(m => ({ default: m.SellerManagementTab })));
const AdminManagementTab = lazy(() => import("@/components/admin/AdminManagementTab").then(m => ({ default: m.AdminManagementTab })));
const OrderKanban = lazy(() => import("@/components/admin/OrderKanban"));
// Commercial / stock / catalog-management tabs moved to AdminCommercialTabs.tsx
const UsersPermissionsTab = lazy(() => import("@/components/admin/UsersPermissionsTab").then(m => ({ default: m.UsersPermissionsTab })));
const RegistrationRequestsTab = lazy(() => import("@/components/admin/RegistrationRequestsTab").then(m => ({ default: m.RegistrationRequestsTab })));
const ExceptionInboxTab = lazy(() => import("@/components/admin/ExceptionInboxTab").then(m => ({ default: m.ExceptionInboxTab })));
const ApprovalsTab = lazy(() => import("@/components/admin/ApprovalsTab").then(m => ({ default: m.ApprovalsTab })));
const OpportunitiesTab = lazy(() => import("@/components/admin/OpportunitiesTab").then(m => ({ default: m.OpportunitiesTab })));
const PosManagementTab = lazy(() => import("@/components/admin/PosManagementTab").then(m => ({ default: m.PosManagementTab })));
const ImageManagerTab = lazy(() => import("@/components/admin/ImageManagerTab").then(m => ({ default: m.ImageManagerTab })));
import {
  fetchProductsForContent,
  processProductContent,
  type ContentMode,
  type ContentProcessProgress,
} from "@/lib/api/contentEnricher";

interface SupabaseOrder {
  id: string;
  /** Nulo en las compras de la tienda (origen = 'tienda'): el comprador va en comprador_nombre. */
  client_id: string;
  products: OrderProduct[];
  total: number;
  status: string;
  order_number?: string;
  numero_remito?: string;
  shipping_provider?: string;
  tracking_number?: string;
  created_at: string;
  origen?: string | null;
  comprador_nombre?: string | null;
  /** Link de seguimiento del transporte (con Andreani lo arma el servidor al guardar el número). */
  envio_seguimiento_url?: string | null;
  /** Lo último que informó Andreani del envío, en palabras, y cuándo pasó. Lo escribe solo el servidor. */
  envio_estado?: string | null;
  envio_estado_en?: string | null;
  /** jsonb con los movimientos del envío, del más viejo al más nuevo: se valida antes de mostrarlo. */
  envio_movimientos?: unknown;
  envio_consultado_en?: string | null;
  /** Qué falló en la última consulta, o el aviso de que el envío vuelve al remitente. */
  envio_consulta_error?: string | null;
  entregado_en?: string | null;
  /** jsonb con la forma de entrega: con retiro en el local, opcion = "local" y dónde y cuándo se retira. */
  envio_detalle?: unknown;
  shipping_address?: string | null;
}

/** Los campos del envío que el servidor devuelve al guardar o consultar una compra: se copian sin tocar el resto. */
const CAMPOS_DEL_ENVIO = [
  "shipping_provider",
  "tracking_number",
  "envio_seguimiento_url",
  "envio_estado",
  "envio_estado_en",
  "envio_movimientos",
  "envio_consultado_en",
  "envio_consulta_error",
] as const;

function camposDelEnvio(fila: unknown): Partial<SupabaseOrder> {
  if (!fila || typeof fila !== "object") return {};
  const datos = fila as Record<string, unknown>;
  return Object.fromEntries(CAMPOS_DEL_ENVIO.filter((campo) => campo in datos).map((campo) => [campo, datos[campo]])) as Partial<SupabaseOrder>;
}

/** Lo que cambia en una compra cuando pasa a retirarse en el local, o cuando vuelve a ser un envío. */
const CAMPOS_DE_LA_ENTREGA = ["status", "envio_detalle", "shipping_address"] as const;

function camposDeLaEntrega(fila: unknown): Partial<SupabaseOrder> {
  if (!fila || typeof fila !== "object") return {};
  const datos = fila as Record<string, unknown>;
  return Object.fromEntries(CAMPOS_DE_LA_ENTREGA.filter((campo) => campo in datos).map((campo) => [campo, datos[campo]])) as Partial<SupabaseOrder>;
}

/**
 * Los pasos que el detalle de una compra de la tienda ofrece según su estado. "Pagado" no está: lo pone solo el
 * pago. De pagado se puede marcar enviada sin pasar por preparación (lo que despacha directo el mayorista).
 */
interface PasoDeLaCompra {
  estado: "preparando" | "enviado" | "entregado";
  texto: string;
  pregunta: string;
  /** El paso le manda un mail al comprador (si "Notificar al cliente" está tildado). */
  avisa: boolean;
}
const PASO_PREPARANDO: PasoDeLaCompra = { estado: "preparando", texto: "Marcar en preparación", pregunta: "¿Pasar la compra a En preparación?", avisa: false };
const PASO_ENVIADO: PasoDeLaCompra = { estado: "enviado", texto: "Marcar como enviada", pregunta: "¿Marcar la compra como enviada?", avisa: true };
const PASO_ENTREGADO: PasoDeLaCompra = { estado: "entregado", texto: "Marcar como entregada", pregunta: "¿Marcar la compra como entregada?", avisa: true };
const PASOS_DE_LA_TIENDA: Record<string, PasoDeLaCompra[]> = {
  pagado: [PASO_PREPARANDO, PASO_ENVIADO],
  preparando: [PASO_ENVIADO],
  enviado: [PASO_ENTREGADO],
};
const NOMBRE_DEL_PASO: Record<PasoDeLaCompra["estado"], string> = { preparando: "en preparación", enviado: "enviada", entregado: "entregada" };

/**
 * Con retiro en el local (api/_shared/retiro.ts) los mismos pasos se llaman distinto: "enviado" es lista para retirar,
 * que es cuando le llega al comprador el aviso para pasar a buscarla, y "entregado", retirada.
 */
const PASO_LISTA_PARA_RETIRAR: PasoDeLaCompra = {
  estado: "enviado",
  texto: "Marcar como lista para retirar",
  pregunta: "¿Marcar la compra como lista para retirar? Es el aviso para que pasen a buscarla por el local.",
  avisa: true,
};
const PASO_RETIRADA: PasoDeLaCompra = { estado: "entregado", texto: "Marcar como retirada", pregunta: "¿Marcar la compra como retirada?", avisa: true };
const PASOS_CON_RETIRO: Record<string, PasoDeLaCompra[]> = {
  pagado: [PASO_PREPARANDO, PASO_LISTA_PARA_RETIRAR],
  preparando: [PASO_LISTA_PARA_RETIRAR],
  enviado: [PASO_RETIRADA],
};
const NOMBRE_DEL_PASO_CON_RETIRO: Record<PasoDeLaCompra["estado"], string> = { preparando: "en preparación", enviado: "lista para retirar", entregado: "retirada" };

/** La compra es con retiro en el local: no lleva transporte ni número de seguimiento. */
const esConRetiro = (pedido: unknown): boolean => (pedido as { envio_detalle?: { opcion?: string } | null } | null)?.envio_detalle?.opcion === "local";

/**
 * La compra se hizo con envío y el panel la pasó a retiro (Logística y envío › Retiro en el local): cargándole un
 * transporte vuelve a ser un envío. Una que se compró con retiro no tiene a dónde mandarse.
 */
const pasoARetiroDesdeElPanel = (pedido: unknown): boolean =>
  Boolean((pedido as { envio_detalle?: { antes_del_retiro?: unknown } | null } | null)?.envio_detalle?.antes_del_retiro);

/** En el formulario de Logística y envío, "Retiro en el local" va como un transporte más. No se guarda como transporte. */
const TRANSPORTE_RETIRO = "retiro_local";

/** La dirección y el horario del local que van en el correo: los que están cargados en Configuración › Envíos. */
type DatosDelRetiroDelPanel = { direccion: string; horario: string; indicaciones: string } | "leyendo" | "incompleto" | "sin_dato";

/** Por qué no se puede avisar el retiro de una compra, según su estado. Sin texto, se puede. */
function sinAvisoDeRetiro(estado: string, conRetiro: boolean): string {
  if (estado === "pagado" || estado === "preparando" || estado === "enviado") return "";
  if (estado === "pendiente_pago") return "La compra todavía no está paga: se puede avisar cuando el pago esté acreditado.";
  if (estado === "entregado") return conRetiro ? "Esta compra ya figura retirada." : "Esta compra ya figura entregada.";
  return "Esta compra no se puede dejar lista para retirar.";
}

/** Las compras de la tienda se guardan en pesos: se muestran en pesos, sin pasar por el dólar del panel. */
const formatPesosDeLaTienda = (monto: number) =>
  new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(Number(monto));

interface ClientProfile {
  id: string;
  company_name: string;
  contact_name: string;
  client_type: ClientType;
  default_margin: number;
  role: string;
  phone?: string;
  active?: boolean;
  email?: string;
  partner_level?: "cliente" | "silver" | "gold" | "platinum";
  assigned_seller_id?: string;
  monthly_target?: number;
  last_contact_at?: string;
  last_contact_type?: "nota" | "llamada" | "reunion" | "seguimiento" | "alerta" | "pedido" | "cotizacion" | "ticket";
}

function slugifyCategoryName(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

type CategoryItem = { id: number; name: string; parent_id: number | null };
const POS_CATEGORY_NAME = "Punto de Venta";
const POS_CATEGORY_SLUG = "pos";

const COMPONENTS_TEMPLATE: Array<{ name: string; children: string[] }> = [
  { name: "Placa de Video", children: ["AMD", "NVIDIA", "Intel ARC"] },
  { name: "Procesadores", children: ["AMD", "Intel"] },
  { name: "Memoria Ram", children: ["DDR4", "DDR5"] },
  { name: "Motherboard", children: ["AMD (AM4 / AM5)", "Intel (LGA 1700 / LGA1851)"] },
];

const ADMIN_ACTIVE_TAB_KEY = "teqo_admin_active_tab";

function getInitialAdminTab(): Tab {
  try {
    const saved = localStorage.getItem(ADMIN_ACTIVE_TAB_KEY);
    if (saved && saved in TAB_TO_MODULE) return saved as Tab;
  } catch {
    // localStorage can be unavailable in private or restricted browser contexts.
  }
  return "dashboard";
}

function normalizeCategoryKey(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function buildCategoryScopedSlug(
  name: string,
  parentId: number | null,
  categories: CategoryItem[]
) {
  const ownSlug = slugifyCategoryName(name);
  if (!ownSlug) return "";
  if (!parentId) return ownSlug;

  const byId = new Map(categories.map((category) => [category.id, category]));
  const parts: string[] = [ownSlug];
  let cursor: number | null = parentId;
  let guard = 0;

  while (cursor && guard < 20) {
    const parent = byId.get(cursor);
    if (!parent) break;
    parts.unshift(slugifyCategoryName(parent.name) || String(parent.id));
    cursor = parent.parent_id ?? null;
    guard += 1;
  }

  return parts.join("-");
}

const CLIENT_TYPE_LABELS: Record<ClientType, string> = {
  mayorista: "Mayorista",
  reseller:  "Revendedor",
  empresa:   "Empresa",
};

function detectApiProviderLabel(name: string | null | undefined): "AIR" | "ELIT" | null {
  const normalized = String(name ?? "").trim().toLowerCase();
  if (!normalized) return null;
  if (normalized.includes("air") || normalized.includes("intranet")) return "AIR";
  if (normalized.includes("elit") || normalized.includes("elite")) return "ELIT";
  return null;
}

function normalizePhoneForSupabase(rawPhone: string): string {
  const digits = rawPhone.replace(/\D+/g, "");
  if (!digits) return "";
  if (digits.startsWith("549")) return digits;
  if (digits.startsWith("54")) return `549${digits.slice(2)}`;
  if (digits.length >= 10 && digits.length <= 11) return `549${digits}`;
  return digits;
}

function normalizeBackendSpecs(
  specs: unknown,
): Record<string, string> | undefined {
  if (!specs || typeof specs !== "object" || Array.isArray(specs)) return undefined;
  const normalized: Record<string, string> = {};
  Object.entries(specs as Record<string, unknown>).forEach(([key, rawValue]) => {
    if (!key) return;
    if (rawValue === null || rawValue === undefined) return;
    normalized[key] = String(rawValue);
  });
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function backendProductToProduct(row: BackendProduct): Product {
  return {
    id: row.id,
    name: row.name,
    name_original: row.name_original ?? undefined,
    name_custom: row.name_custom ?? undefined,
    description: row.description ?? "",
    image: row.image ?? row.images?.[0] ?? "/placeholder.png",
    unit_price: row.price,
    cost_price: row.cost ?? undefined,
    category: row.category ?? "General",
    stock: row.stock,
    sku: row.sku ?? undefined,
    stock_min: row.stock_min ?? undefined,
    stock_reserved: row.stock_reserved ?? undefined,
    active: row.active,
    iva_rate: row.iva_rate ?? undefined,
    special_price: row.special_price,
    min_order_qty: row.min_order_qty ?? undefined,
    supplier_id: row.supplier_id ?? undefined,
    primary_supplier_id: row.primary_supplier_id ?? undefined,
    supplier_name: row.supplier_name ?? undefined,
    brand_id: row.brand_id ?? undefined,
    brand_name: row.brand ?? undefined,
    specs: normalizeBackendSpecs(row.specs),
  };
}

const PRODUCTS_PAGE_SIZE = 100;

const Admin = () => {
  const { signOut, session, isAdmin, canManageProducts, canManageOrders } = useAuth();
  const navigate = useNavigate();
  const { exchangeRate, setExchangeRate, fetchExchangeRate, isFetchingRate, formatPrice, formatARS, formatUSD, currency, setCurrency } = useCurrency();
  const { isDark, toggleTheme } = useAppTheme();
  const dk = (d: string, l: string) => isDark ? d : l;

  const [editingRate, setEditingRate] = useState(false);
  const [rateInput, setRateInput] = useState(String(exchangeRate.rate));
  const [fetchingRate, setFetchingRate] = useState(false);
  const [fetchRateError, setFetchRateError] = useState("");

  async function handleFetchRate() {
    setFetchingRate(true);
    setFetchRateError("");
    try {
      await fetchExchangeRate();
    } catch {
      setFetchRateError("No se pudo obtener la cotización. Intentá de nuevo.");
    } finally {
      setFetchingRate(false);
    }
  }

  const [products, setProducts] = useState<Product[]>([]);
  const [productsTotal, setProductsTotal] = useState(0);
  const [productApiSources, setProductApiSources] = useState<Record<number, Array<"AIR" | "ELIT">>>({});
  const [orders, setOrders] = useState<SupabaseOrder[]>([]);
  /** Las compras de la tienda con un comprobante de transferencia cargado: se marcan en la lista mientras esperan el pago. */
  const [conComprobante, setConComprobante] = useState<Set<number>>(new Set());
  const [clients, setClients] = useState<ClientProfile[]>([]);
  const [invoiceSearchItems, setInvoiceSearchItems] = useState<Array<{
    id: string;
    invoice_number: string;
    client_id: string;
    status: string;
    subtotal: number;
    iva_total: number;
    total: number;
    currency: "USD" | "ARS";
    exchange_rate?: number | null;
    created_at: string;
    due_date?: string;
  }>>([]);
  const [quoteSearchItems, setQuoteSearchItems] = useState<Array<{
    id: number;
    client_id: string;
    status: string;
    total: number;
  }>>([]);
  const [paymentSearchItems, setPaymentSearchItems] = useState<Array<{
    id: string;
    client_id: string;
    descripcion?: string;
    reference_id?: string;
    monto: number;
    tipo: string;
  }>>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [brands, setBrandsState] = useState<{ id: string; name: string }[]>([]);
  const [newCatName, setNewCatName] = useState("");
  const [newCatParent, setNewCatParent] = useState("");
  const [savingCat, setSavingCat] = useState(false);
  const [categoryError, setCategoryError] = useState("");
  const [categorySuccess, setCategorySuccess] = useState("");
  const [dragCategoryId, setDragCategoryId] = useState<number | null>(null);
  const [dropParentPreview, setDropParentPreview] = useState<number | "root" | null>(null);
  const [movingCategoryId, setMovingCategoryId] = useState<number | null>(null);
  const [collapsedCategoryIds, setCollapsedCategoryIds] = useState<Set<number>>(new Set());
  const [editingClients, setEditingClients] = useState<Record<string, Partial<ClientProfile>>>({});
  const [savingClient, setSavingClient] = useState<string | null>(null);
  const [showNewClient, setShowNewClient] = useState(false);
  const [showNewSeller, setShowNewSeller] = useState(false);
  const [showCreateOrder, setShowCreateOrder] = useState(false);
  const [confirmZeroStock, setConfirmZeroStock] = useState(false);
  const [deletingZeroStock, setDeletingZeroStock] = useState(false);
  const [zeroStockCount, setZeroStockCount] = useState(0);
  const [newClient, setNewClient] = useState({ email: "", password: "", phone: "", company_name: "", contact_name: "", client_type: "reseller" as ClientType, default_margin: 20, role: "client" as "client" | "cliente" | "admin" | "vendedor" });
  const [creatingClient, setCreatingClient] = useState(false);
  const [createError, setCreateError] = useState("");
  const [newSeller, setNewSeller] = useState({ email: "", password: "", phone: "", company_name: "", contact_name: "" });
  const [creatingSeller, setCreatingSeller] = useState(false);
  const [sellerCreateError, setSellerCreateError] = useState("");

  function generatePassword() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$";
    const pwd = Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
    setNewClient((p) => ({ ...p, password: pwd }));
  }

  function generateSellerPassword() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$";
    const pwd = Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
    setNewSeller((p) => ({ ...p, password: pwd }));
  }

  function downloadSampleCSV() {
    const blob = new Blob(["\uFEFF" + plantillaCsv()], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "plantilla-catalogo-teqo.csv";
    a.click();
    URL.revokeObjectURL(url);
  }
  const [selectedOrder, setSelectedOrder] = useState<SupabaseOrder | null>(null);
  const [remitoInput, setRemitoInput] = useState("");
  const [dispatchingOrder, setDispatchingOrder] = useState(false);
  const [importResult, setImportResult] = useState<{ imported: number; errors: string[] } | null>(null);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [loadingClients, setLoadingClients] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>(getInitialAdminTab);
  const [activeModule, setActiveModule] = useState<ModuleId>(() => TAB_TO_MODULE[getInitialAdminTab()] ?? "top");
  const [crmSelectedClientId, setCrmSelectedClientId] = useState<string | null>(null);

  /** Desde Compradores, Sin terminar y Opiniones: abre la compra en Pedidos. Si la lista de pedidos todavía no la trae, queda en Pedidos. */
  function verCompraEnPedidos(idDeLaCompra: number) {
    const compra = orders.find((o) => String(o.id) === String(idDeLaCompra));
    if (compra) setSelectedOrder(compra);
    navigateTab("orders");
  }

  function navigateTab(tab: Tab) {
    try {
      localStorage.setItem(ADMIN_ACTIVE_TAB_KEY, tab);
    } catch {
      // Non-critical: tab persistence is a convenience, not a blocker.
    }

    startTransition(() => {
      setActiveTab(tab);
      setActiveModule(TAB_TO_MODULE[tab] ?? "top");
    });
    // Pedidos se relee al entrar: un pago confirmado en Pagos (o acreditado por Mercado Pago) cambia el estado, y el
    // detalle ofrece los pasos según ese estado.
    if (tab === "orders") void fetchOrders();
  }

  const adminJourneySteps: Array<{ id: Tab; label: string; helper: string; icon: LucideIcon }> = [
    { id: "quotes_admin", label: "Cotizacion", helper: "Abrir propuestas y moverlas a pedido", icon: MessageSquare },
    { id: "orders", label: "Pedido", helper: "Control operativo y estado comercial", icon: ClipboardList },
    { id: "clients", label: "Cliente 360", helper: "Contexto comercial, credito e historial", icon: Users },
    { id: "documents", label: "Documentos", helper: "Remito, factura y soporte documental", icon: FileText },
    { id: "credit", label: "Cobro", helper: "Credito, deuda y seguimiento financiero", icon: CreditCard },
  ];

  // El flujo de cotización, cliente y cobro es del portal mayorista: la tienda no tiene cotizaciones ni cuenta corriente.
  const showCommercialJourney =
    MODO_TIENDA === "mayorista" && ["dashboard", "quotes_admin", "orders", "kanban", "clients", "documents", "invoices", "credit"].includes(activeTab);

  const customerProfiles = useMemo(
    () => clients.filter((client) => !["admin", "vendedor", "sales"].includes(client.role)),
    [clients],
  );
  const sellerProfiles = useMemo(
    () => clients.filter((client) => ["vendedor", "sales"].includes(client.role)),
    [clients],
  );

  const adminProfiles = useMemo(
    () => clients.filter((client) => client.role === "admin"),
    [clients],
  );
  function navigateModule(moduleId: ModuleId) {
    setActiveModule(moduleId);
  }

  const [productFilterCategory, setProductFilterCategory] = useState("all");
  const [productFilterBrand, setProductFilterBrand] = useState("all");
  const [productFilterStatus, setProductFilterStatus] = useState("all");
  const [productFilterSupplier, setProductFilterSupplier] = useState("all");
  const [productFilterFeatured, setProductFilterFeatured] = useState("all");
  const productFormRef = useRef<HTMLDivElement | null>(null);

  // Logistics state
  const [shippingProvider, setShippingProvider] = useState("");
  const [trackingNumber,   setTrackingNumber]   = useState("");
  const [notifyByEmail,    setNotifyByEmail]    = useState(true);
  const [datosDelRetiro,   setDatosDelRetiro]   = useState<DatosDelRetiroDelPanel>("leyendo");
  const [savingLogistics,  setSavingLogistics]  = useState(false);
  const [cambiandoPaso,    setCambiandoPaso]    = useState(false);
  /** Hay una consulta a Andreani en curso: mientras tanto no se guarda el envío, para que no se crucen. */
  const [consultandoAndreani, setConsultandoAndreani] = useState(false);

  // Realtime orders for kanban
  const { orders: rtOrders, updateStatus: rtUpdateStatus, updateLogistics: rtUpdateLogistics } = useOrdersRealtime();

  // Order tab filters + pagination
  const [filterOrderStatus, setFilterOrderStatus] = useState("all");
  const [filterOrderClient, setFilterOrderClient] = useState("all");
  const [ordersPage,        setOrdersPage]        = useState(1);
  const ORDERS_PER_PAGE = 25;

  const [contentMode, setContentMode] = useState<ContentMode>("both");
  const [contentRunning, setContentRunning] = useState(false);
  const [contentProgress, setContentProgress] = useState<ContentProcessProgress | null>(null);
  const [contentError, setContentError] = useState<string | null>(null);

  // Single-product AI generator
  const [showSingleGen, setShowSingleGen] = useState(false);
  const [singleGenSearch, setSingleGenSearch] = useState("");
  const [singleGenResults, setSingleGenResults] = useState<{ id: number; name: string; sku: string; brand_name: string | null }[]>([]);
  const [singleGenSelected, setSingleGenSelected] = useState<{ id: number; name: string; sku: string; brand_name: string | null } | null>(null);
  const [singleGenMode, setSingleGenMode] = useState<ContentMode>("both");
  const [singleGenRunning, setSingleGenRunning] = useState(false);
  const [singleGenResult, setSingleGenResult] = useState<{ description_short?: string; description_full?: string; specs?: Record<string, string> } | null>(null);
  const [singleGenError, setSingleGenError] = useState<string | null>(null);

  function chunkNumbers(values: number[], chunkSize = 500): number[][] {
    const chunks: number[][] = [];
    for (let index = 0; index < values.length; index += chunkSize) {
      chunks.push(values.slice(index, index + chunkSize));
    }
    return chunks;
  }

  async function refreshZeroStockCount() {
    const { count, error } = await supabase
      .from("products")
      .select("id", { count: "exact", head: true })
      .eq("stock", 0);

    if (error) {
      throw new Error(error.message);
    }

    setZeroStockCount(count ?? 0);
  }

  async function fetchZeroStockProductIds(): Promise<number[]> {
    const pageSize = 1000;
    const ids: number[] = [];
    let from = 0;

    while (true) {
      const { data, error } = await supabase
        .from("products")
        .select("id")
        .eq("stock", 0)
        .order("id", { ascending: true })
        .range(from, from + pageSize - 1);

      if (error) {
        throw new Error(error.message);
      }

      const batch = ((data ?? []) as Array<{ id: number }>).map((row) => row.id);
      ids.push(...batch);
      if (batch.length < pageSize) {
        break;
      }
      from += pageSize;
    }

    return ids;
  }

  async function fetchProtectedProductIds(productIds: number[]): Promise<Set<number>> {
    const protectedIds = new Set<number>();

    for (const chunk of chunkNumbers(productIds)) {
      const [
        orderItemsResult,
        bundleOptionsResult,
        configurationsResult,
      ] = await Promise.all([
        supabase.from("order_items").select("product_id").in("product_id", chunk),
        supabase.from("bundle_slot_options").select("product_id").in("product_id", chunk),
        supabase.from("product_configurations").select("base_product_id").in("base_product_id", chunk),
      ]);

      if (orderItemsResult.error) throw new Error(orderItemsResult.error.message);
      if (bundleOptionsResult.error) throw new Error(bundleOptionsResult.error.message);
      if (configurationsResult.error) throw new Error(configurationsResult.error.message);

      ((orderItemsResult.data ?? []) as Array<{ product_id: number | null }>).forEach((row) => {
        if (typeof row.product_id === "number") protectedIds.add(row.product_id);
      });
      ((bundleOptionsResult.data ?? []) as Array<{ product_id: number | null }>).forEach((row) => {
        if (typeof row.product_id === "number") protectedIds.add(row.product_id);
      });
      ((configurationsResult.data ?? []) as Array<{ base_product_id: number | null }>).forEach((row) => {
        if (typeof row.base_product_id === "number") protectedIds.add(row.base_product_id);
      });
    }

    return protectedIds;
  }

  async function deleteZeroStockProducts() {
    setDeletingZeroStock(true);
    try {
      const zeroStockIds = await fetchZeroStockProductIds();
      if (zeroStockIds.length === 0) {
        setConfirmZeroStock(false);
        await refreshZeroStockCount();
        toast.success("No hay productos con stock 0 para eliminar.");
        return;
      }

      const protectedIds = await fetchProtectedProductIds(zeroStockIds);
      const deletableIds = zeroStockIds.filter((id) => !protectedIds.has(id));

      if (deletableIds.length === 0) {
        toast.error("No se pudo eliminar ningún producto sin stock porque están vinculados a pedidos, bundles o configuraciones.");
        return;
      }

      for (const chunk of chunkNumbers(deletableIds)) {
        const { error } = await supabase.from("products").delete().in("id", chunk);
        if (error) {
          throw new Error(error.message);
        }
      }

      const skippedCount = zeroStockIds.length - deletableIds.length;
      setConfirmZeroStock(false);
      await fetchProducts();
      await refreshZeroStockCount();
      toast.success(
        skippedCount > 0
          ? `Se eliminaron ${deletableIds.length} productos sin stock. ${skippedCount} quedaron protegidos por referencias.`
          : `Se eliminaron ${deletableIds.length} productos sin stock.`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudieron eliminar los productos sin stock.";
      toast.error(message);
    } finally {
      setDeletingZeroStock(false);
    }
  }

  async function fetchProducts() {
    setLoadingProducts(true);
    if (hasBackendUrl) {
      try {
        const { items, meta } = await backend.products.list({ limit: PRODUCTS_PAGE_SIZE, offset: 0 });
        setProducts(items.map(backendProductToProduct));
        setProductsTotal(meta.count);
      } catch {
        setProducts([]);
      }
      await fetchProductApiSources();
      try {
        await refreshZeroStockCount();
      } catch {
        setZeroStockCount(0);
      }
      setLoadingProducts(false);
      return;
    }
    // Fallback: Supabase con loop de paginación
    const PAGE = 1000;
    const all: Product[] = [];
    let from = 0;
    while (true) {
      const { data, error } = await supabase
        .from("products")
        .select("*")
        .order("name")
        .range(from, from + PAGE - 1);
      if (error || !data || data.length === 0) break;
      all.push(...(data as Product[]));
      if (data.length < PAGE) break;
      from += PAGE;
    }
    if (all.length > 0) setProducts(all);
    else setProducts([]);
    setProductsTotal(all.length);
    await fetchProductApiSources();
    try {
      await refreshZeroStockCount();
    } catch {
      setZeroStockCount(0);
    }
    setLoadingProducts(false);
  }



  async function fetchProductApiSources() {
    const [{ data: links, error: linksError }, { data: suppliers, error: suppliersError }] = await Promise.all([
      supabase.from("product_suppliers").select("product_id, supplier_id, active"),
      supabase.from("suppliers").select("id, name"),
    ]);

    if (linksError || suppliersError || !links || !suppliers) {
      setProductApiSources({});
      return;
    }

    const providerBySupplierId = new Map<string, "AIR" | "ELIT">();
    for (const supplier of suppliers as Array<{ id: string; name: string | null }>) {
      const provider = detectApiProviderLabel(supplier.name);
      if (!provider) continue;
      providerBySupplierId.set(String(supplier.id), provider);
    }

    const grouped = new Map<number, Set<"AIR" | "ELIT">>();
    for (const link of links as Array<{ product_id: number; supplier_id: string | null; active?: boolean | null }>) {
      const supplierId = String(link.supplier_id ?? "");
      const provider = providerBySupplierId.get(supplierId) ?? detectApiProviderLabel(supplierId);
      if (!provider) continue;
      const productId = Number(link.product_id);
      if (!Number.isFinite(productId)) continue;
      const current = grouped.get(productId) ?? new Set<"AIR" | "ELIT">();
      current.add(provider);
      grouped.set(productId, current);
    }

    const next: Record<number, Array<"AIR" | "ELIT">> = {};
    for (const [productId, providers] of grouped.entries()) {
      next[productId] = Array.from(providers).sort();
    }
    setProductApiSources(next);
  }



  async function handleRunContentCompletion() {
    if (contentRunning) return;
    setContentRunning(true);
    setContentError(null);
    setContentProgress(null);
    try {
      const candidates = await fetchProductsForContent(contentMode);
      if (candidates.length === 0) {
        setContentProgress({
          done: 0,
          total: 0,
          summary: { total: 0, generated: 0, review_required: 0, skipped: 0 },
        });
        return;
      }
      const controller = new AbortController();
      const summary = await processProductContent(
        candidates,
        contentMode,
        (p) => setContentProgress(p),
        controller.signal
      );
      setContentProgress({ done: candidates.length, total: candidates.length, summary });
      await fetchProducts();
    } catch (error) {
      setContentError(error instanceof Error ? error.message : String(error));
    } finally {
      setContentRunning(false);
    }
  }

  async function searchProductsForSingleGen(q: string) {
    if (q.trim().length < 2) { setSingleGenResults([]); return; }
    const { data } = await supabase
      .from("products")
      .select("id, name, sku, brand_name")
      .or(`name.ilike.%${q}%,sku.ilike.%${q}%`)
      .eq("active", true)
      .limit(8);
    setSingleGenResults((data ?? []) as { id: number; name: string; sku: string; brand_name: string | null }[]);
  }

  async function handleSingleProductGenerate() {
    if (!singleGenSelected) return;
    setSingleGenRunning(true);
    setSingleGenError(null);
    setSingleGenResult(null);
    try {
      const base = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
      const res = await fetch(`${base}/api/ai`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "enrich_content",
          products: [{ id: singleGenSelected.id, name: singleGenSelected.name, brand: singleGenSelected.brand_name, sku: singleGenSelected.sku }],
          mode: singleGenMode,
          preview: true,
        }),
      });
      if (!res.ok) throw new Error(`Error ${res.status}: ${await res.text()}`);
      const data = await res.json() as { ok: boolean; previews?: { id: number; description_short?: string; description_full?: string; specs?: Record<string, string> }[] };
      if (data.previews?.[0]) setSingleGenResult(data.previews[0]);
      else throw new Error("Sin respuesta del generador");
    } catch (e) {
      setSingleGenError(e instanceof Error ? e.message : String(e));
    }
    setSingleGenRunning(false);
  }

  async function applySingleGenResult() {
    if (!singleGenSelected || !singleGenResult) return;
    const update: Record<string, unknown> = {};
    if (singleGenResult.description_short) update.description_short = singleGenResult.description_short;
    if (singleGenResult.description_full)  update.description_full  = singleGenResult.description_full;
    if (singleGenResult.specs)             update.specs             = singleGenResult.specs;
    await supabase.from("products").update(update).eq("id", singleGenSelected.id);
    setProducts(prev => prev.map(p => p.id === singleGenSelected.id ? { ...p, ...update } : p));
    setSingleGenResult(null);
    setSingleGenSelected(null);
    setSingleGenSearch("");
    setSingleGenResults([]);
    setShowSingleGen(false);
  }

  async function fetchOrders() {
    setLoadingOrders(true);
    const { data } = await supabase.from("orders").select("*").order("created_at", { ascending: false });
    if (data) setOrders(data as SupabaseOrder[]);
    setLoadingOrders(false);
    // Aparte y sin frenar la lista: si no se puede leer, simplemente no se marca ninguna.
    comprasConComprobante()
      .then((leido) => setConComprobante(new Set(Array.isArray(leido?.compras) ? leido.compras : [])))
      .catch(() => undefined);
  }

  async function fetchClients() {
    setLoadingClients(true);
    const baseSelect = "id, company_name, contact_name, client_type, default_margin, role, phone, active, email, partner_level, assigned_seller_id, last_contact_at, last_contact_type";

    try {
      const primary = await supabase
        .from("profiles")
        .select(`${baseSelect}, monthly_target`)
        .order("company_name");

      let rows: ClientProfile[] | null = primary.data as ClientProfile[] | null;
      let error = primary.error;

      if (error?.message?.includes("monthly_target")) {
        const fallback = await supabase
          .from("profiles")
          .select(baseSelect)
          .order("company_name");

        rows = (fallback.data as ClientProfile[] | null)?.map((profile) => ({
          ...profile,
          monthly_target: undefined,
        })) ?? null;
        error = fallback.error;
      }

      if (error) {
        logger.error("No se pudieron cargar los perfiles:", error.message);
        return;
      }

      if (rows) {
        setClients(rows);
      }
    } finally {
      setLoadingClients(false);
    }
  }

  async function fetchCategories() {
    await supabase
      .from("categories")
      .upsert(
        { name: POS_CATEGORY_NAME, slug: POS_CATEGORY_SLUG, active: true, parent_id: null },
        { onConflict: "slug", ignoreDuplicates: false }
      );
    const { data } = await supabase.from("categories").select("*").order("parent_id", { ascending: true }).order("name");
    if (data) setCategories(data as CategoryItem[]);
  }

  async function fetchBrandsState() {
    const { data } = await supabase.from("brands").select("id, name").eq("active", true).order("name");
    if (data) setBrandsState(data as { id: string; name: string }[]);
  }

  async function fetchInvoiceSearchItems() {
    const { data } = await supabase
      .from("invoices")
      .select("id, invoice_number, client_id, status, subtotal, iva_total, total, currency, exchange_rate, created_at, due_date")
      .order("created_at", { ascending: false })
      .limit(100);
    if (data) {
      setInvoiceSearchItems(data as Array<{
        id: string;
        invoice_number: string;
        client_id: string;
        status: string;
        subtotal: number;
        iva_total: number;
        total: number;
        currency: "USD" | "ARS";
        exchange_rate?: number | null;
        created_at: string;
        due_date?: string;
      }>);
    }
  }

  async function fetchQuoteSearchItems() {
    const { data } = await supabase
      .from("quotes")
      .select("id, client_id, status, total")
      .order("created_at", { ascending: false })
      .limit(100);
    if (data) {
      setQuoteSearchItems(data as Array<{
        id: number;
        client_id: string;
        status: string;
        total: number;
      }>);
    }
  }

  async function fetchPaymentSearchItems() {
    const { data } = await supabase
      .from("account_movements")
      .select("id, client_id, descripcion, reference_id, monto, tipo")
      .eq("tipo", "pago")
      .order("fecha", { ascending: false })
      .limit(100);
    if (data) {
      setPaymentSearchItems(data as Array<{
        id: string;
        client_id: string;
        descripcion?: string;
        reference_id?: string;
        monto: number;
        tipo: string;
      }>);
    }
  }

  useEffect(() => {
    fetchProducts();
    fetchOrders();
    fetchClients();
    fetchCategories();
    fetchBrandsState();
    fetchInvoiceSearchItems();
    fetchQuoteSearchItems();
    fetchPaymentSearchItems();
    preloadCommonAdminTabs();
  }, []);

  // El número de Ventas › Opiniones en el menú: se lee al entrar, al volver a la pestaña del navegador y cuando la
  // pantalla de opiniones publica u oculta una. El portal mayorista no tiene opiniones.
  const [opinionesParaRevisar, setOpinionesParaRevisar] = useState(0);
  function actualizarOpinionesParaRevisar() {
    if (MODO_TIENDA === "consumidor") void contarOpinionesParaRevisar().then(setOpinionesParaRevisar);
  }
  useEffect(() => {
    if (MODO_TIENDA !== "consumidor") return;
    let vigente = true;
    const leer = () => {
      void contarOpinionesParaRevisar().then((cantidad) => {
        if (vigente) setOpinionesParaRevisar(cantidad);
      });
    };
    const alVolver = () => {
      if (document.visibilityState === "visible") leer();
    };
    leer();
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      vigente = false;
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, []);

  useAdminRealtimeAlerts({
    enabled: !!isAdmin,
    onNewOrder: () => { void fetchOrders(); },
    onNewQuote: () => { void fetchQuoteSearchItems(); },
    onOpenOrder: () => navigateTab("orders"),
    onOpenQuote: () => navigateTab("quotes_admin"),
  });

  // El detalle abierto sigue a la lista: si el pedido cambió de estado o de envío en otro lado (un pago que se
  // acreditó, otra pestaña, una consulta automática a Andreani), se actualiza solo. Sin cambios queda el mismo objeto.
  useEffect(() => {
    setSelectedOrder((actual) => {
      if (!actual) return actual;
      const fresco = orders.find((o) => String(o.id) === String(actual.id));
      if (!fresco) return actual;
      const cambio =
        fresco.status !== actual.status ||
        (fresco.tracking_number ?? "") !== (actual.tracking_number ?? "") ||
        (fresco.shipping_provider ?? "") !== (actual.shipping_provider ?? "") ||
        (fresco.envio_consultado_en ?? "") !== (actual.envio_consultado_en ?? "");
      return cambio ? fresco : actual;
    });
  }, [orders]);

  // El formulario de envío se llena con lo guardado al abrir otra compra o cuando cambia el transporte o el
  // seguimiento guardados. Un cambio de estado o del seguimiento de Andreani no lo toca: así no se pisa lo que se
  // esté escribiendo.
  const idDelDetalle = selectedOrder ? String(selectedOrder.id) : null;
  const transporteGuardado = selectedOrder?.origen === "tienda" && esConRetiro(selectedOrder) ? TRANSPORTE_RETIRO : selectedOrder?.shipping_provider || "";
  const seguimientoGuardado = selectedOrder?.tracking_number || "";
  useEffect(() => {
    if (idDelDetalle === null) return;
    setShippingProvider(transporteGuardado);
    setTrackingNumber(seguimientoGuardado);
  }, [idDelDetalle, transporteGuardado, seguimientoGuardado]);

  /** Mezcla cambios en una compra, en el detalle abierto y en la lista, sin reemplazar el resto de la compra. */
  function mezclarEnLaCompra(idDelPedido: string | number, cambios: Partial<SupabaseOrder>) {
    setSelectedOrder((prev) => (prev && String(prev.id) === String(idDelPedido) ? { ...prev, ...cambios } : prev));
    setOrders((prev) => prev.map((o) => (String(o.id) === String(idDelPedido) ? { ...o, ...cambios } : o)));
  }

  // Compra de la tienda todavía sin despachar y con un número de seguimiento escrito: guardar el envío la deja
  // como enviada. El mail que recibe el comprador es el de "en camino", que ya trae el seguimiento.
  const conRetiro = selectedOrder?.origen === "tienda" && esConRetiro(selectedOrder);
  const pasosDeLaCompra = selectedOrder?.origen === "tienda" ? ((conRetiro ? PASOS_CON_RETIRO : PASOS_DE_LA_TIENDA)[selectedOrder.status] ?? []) : [];
  // En el formulario está elegido "Retiro en el local": el botón avisa que ya se puede pasar a retirar.
  const eligeRetiro = selectedOrder?.origen === "tienda" && shippingProvider === TRANSPORTE_RETIRO;
  // Una compra que se hizo con retiro no tiene dirección a la que mandarla: el transporte no se cambia.
  const compradaConRetiro = conRetiro && !pasoARetiroDesdeElPanel(selectedOrder);
  const motivoSinAvisoDeRetiro = eligeRetiro && selectedOrder ? sinAvisoDeRetiro(selectedOrder.status, Boolean(conRetiro)) : "";
  const seMarcaEnviadaAlGuardar = !eligeRetiro && pasosDeLaCompra.includes(PASO_ENVIADO) && trackingNumber.trim() !== "";
  // Los pasos que se ofrecen como botón. Con un seguimiento escrito, "enviada" ya la marca el botón de guardar; con
  // "Retiro en el local" elegido, ese botón es el que avisa que ya se puede pasar a retirar.
  const pasosQueSeOfrecen = pasosDeLaCompra.filter((paso) => !(paso === PASO_ENVIADO && seMarcaEnviadaAlGuardar) && !(eligeRetiro && paso.estado === "enviado"));

  // Con "Retiro en el local" elegido se leen la dirección y el horario del local, para mostrar lo que va en el correo.
  useEffect(() => {
    if (!eligeRetiro) return;
    let vigente = true;
    setDatosDelRetiro("leyendo");
    obtenerEnvios()
      .then((envios) => {
        if (!vigente) return;
        const direccion = envios.retiro?.direccion?.trim() ?? "";
        const horario = envios.retiro?.horario?.trim() ?? "";
        setDatosDelRetiro(direccion && horario ? { direccion, horario, indicaciones: envios.retiro?.indicaciones?.trim() ?? "" } : "incompleto");
      })
      // Sin poder leerlos (otro rol, sin conexión) el aviso se puede pedir igual: el servidor los vuelve a mirar.
      .catch(() => {
        if (vigente) setDatosDelRetiro("sin_dato");
      });
    return () => {
      vigente = false;
    };
  }, [eligeRetiro, idDelDetalle]);

  /**
   * Compras de la tienda: pasa la compra al paso que se pide. El servidor valida el paso, descuenta el stock al
   * enviar y le manda el mail al comprador. Al enviar viajan también el transporte y el seguimiento del formulario.
   */
  async function pasarLaCompraA(estado: PasoDeLaCompra["estado"]): Promise<void> {
    if (!selectedOrder) return;
    const idDelPedido = selectedOrder.id;
    const envio =
      estado === "enviado" && !conRetiro
        ? {
            ...(shippingProvider && shippingProvider !== TRANSPORTE_RETIRO ? { shipping_provider: shippingProvider } : {}),
            ...(trackingNumber.trim() ? { tracking_number: trackingNumber.trim() } : {}),
          }
        : {};
    const guardado = await patchOrder({ id: idDelPedido, status: estado, ...envio, sin_aviso: !notifyByEmail });
    // Con Andreani el servidor guarda el número limpio (si se pegó el link) y el link de seguimiento: vale lo guardado.
    mezclarEnLaCompra(idDelPedido, { status: estado, ...envio, ...camposDelEnvio(guardado) });
    const nombre = (conRetiro ? NOMBRE_DEL_PASO_CON_RETIRO : NOMBRE_DEL_PASO)[estado];
    // El mail del paso sale después de responder: el panel no espera al servidor de correo y avisa cómo terminó.
    const mail = guardado.mail_saliendo;
    toast.success(mail ? `La compra quedó ${nombre}. El mail al comprador está saliendo.` : `La compra quedó ${nombre}.`);
    if (mail) void seguirMail(idDelPedido, mail, selectedOrder.order_number ?? `#${String(idDelPedido).slice(-8)}`);
  }

  async function handlePasoDeLaCompra(paso: PasoDeLaCompra) {
    if (!selectedOrder || cambiandoPaso) return;
    const sobreElMail = !paso.avisa ? "" : notifyByEmail ? " El comprador recibe el mail." : " No se le manda mail al comprador.";
    if (!confirm(`${paso.pregunta}${sobreElMail}`)) return;
    setCambiandoPaso(true);
    try {
      await pasarLaCompraA(paso.estado);
    } catch (err) {
      logger.error("Error al cambiar el estado de la compra:", err);
      alert("No se pudo cambiar el estado: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setCambiandoPaso(false);
    }
  }

  /**
   * Logística y envío › Retiro en el local: deja la compra lista para retirar y le avisa al comprador por correo, con
   * la dirección y el horario del local. Sirve también para una compra que se hizo con envío y se acordó retirar.
   */
  async function handleAvisarRetiro() {
    if (!selectedOrder || savingLogistics) return;
    const idDelPedido = selectedOrder.id;
    const yaEstabaLista = selectedOrder.status === "enviado" && conRetiro;
    const pregunta = !conRetiro
      ? "Esta compra se hizo con envío. ¿La dejás para retirar en el local? Deja de llevar transporte y seguimiento."
      : yaEstabaLista
        ? "Esta compra ya está lista para retirar. ¿Guardás en ella la dirección y el horario de hoy?"
        : "¿Marcar la compra como lista para retirar?";
    const sobreElCorreo = notifyByEmail ? " El comprador recibe el correo para pasar a retirar, con la dirección y el horario del local." : " No se le manda correo al comprador.";
    if (!confirm(`${pregunta}${sobreElCorreo}`)) return;
    setSavingLogistics(true);
    try {
      const guardado = await patchOrder({ id: idDelPedido, retiro_en_local: true, sin_aviso: !notifyByEmail });
      mezclarEnLaCompra(idDelPedido, { shipping_provider: "", tracking_number: "", ...camposDelEnvio(guardado), ...camposDeLaEntrega(guardado) });
      if (guardado.mail_saliendo) {
        // El correo sale después de responder: el panel no espera al servidor de correo y avisa cómo terminó.
        toast.success("La compra quedó lista para retirar. El correo al comprador está saliendo.");
        void seguirMail(idDelPedido, guardado.mail_saliendo, selectedOrder.order_number ?? `#${String(idDelPedido).slice(-8)}`);
      } else if (guardado.aviso) {
        if ("motivo" in guardado.aviso) alert(`Guardado, pero el correo no salió: ${guardado.aviso.motivo}`);
        else toast.success("Le mandamos al comprador el correo para pasar a retirar.");
      } else {
        toast.success(yaEstabaLista ? "Quedaron guardados los datos del retiro." : "La compra quedó lista para retirar.");
      }
    } catch (err) {
      logger.error("Error al avisar el retiro en el local:", err);
      alert("No se pudo avisar el retiro: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setSavingLogistics(false);
    }
  }

  async function handleSaveLogistics() {
    if (!selectedOrder) return;
    if (eligeRetiro) return handleAvisarRetiro();
    setSavingLogistics(true);
    try {
      if (seMarcaEnviadaAlGuardar) {
        await pasarLaCompraA("enviado");
        return;
      }
      const esDeLaTienda = selectedOrder.origen === "tienda";
      // En las compras de la tienda el mail lo arma y lo manda el servidor, con el seguimiento recién guardado.
      const guardado = await rtUpdateLogistics(selectedOrder.id, shippingProvider, trackingNumber, esDeLaTienda && notifyByEmail);

      if (esDeLaTienda) {
        if (notifyByEmail) {
          const aviso = guardado.aviso;
          alert(
            aviso?.enviado
              ? "Guardado. Le mandamos al comprador el mail con el seguimiento."
              : `Guardado, pero el mail no salió: ${aviso?.enviado === false ? aviso.motivo : "no hubo respuesta del servidor."}`,
          );
        }
      } else if (notifyByEmail) {
        const client = clients.find(c => c.id === selectedOrder.client_id);
        if (client?.email) {
          await fetch("/api/email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              type: "order_shipped",
              orderId: selectedOrder.id,
              orderNumber: selectedOrder.order_number || `#${String(selectedOrder.id).slice(-8)}`,
              clientId: selectedOrder.client_id,
              clientEmail: client.email,
              clientName: client.company_name || client.contact_name,
              products: selectedOrder.products,
              total: selectedOrder.total,
              shippingProvider,
              trackingNumber,
            }),
          });
        }
      }

      // El detalle y la lista toman lo que guardó el servidor: con Andreani, el número limpio, el link y el
      // seguimiento anterior borrado si cambió el número.
      mezclarEnLaCompra(selectedOrder.id, { shipping_provider: shippingProvider, tracking_number: trackingNumber, ...camposDelEnvio(guardado), ...camposDeLaEntrega(guardado) });
    } catch (err) {
       logger.error("Error saving logistics:", err);
       alert("No se pudo guardar el envío: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setSavingLogistics(false);
    }
  }

  useEffect(() => {
    const validIds = new Set(categories.map((category) => category.id));
    setCollapsedCategoryIds((prev) => {
      const next = new Set(Array.from(prev).filter((id) => validIds.has(id)));
      if (next.size === prev.size) return prev;
      return next;
    });
  }, [categories]);

  const categoryChildrenByParent = categories.reduce<Map<number | null, CategoryItem[]>>((acc, category) => {
    const key = category.parent_id ?? null;
    const list = acc.get(key) ?? [];
    list.push(category);
    acc.set(key, list);
    return acc;
  }, new Map<number | null, CategoryItem[]>());

  for (const list of categoryChildrenByParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name, "es"));
  }

  const categoryParentOptions: Array<{ id: number; label: string; depth: number }> = [];
  const walkCategoryOptions = (parentId: number | null, depth: number) => {
    const nodes = categoryChildrenByParent.get(parentId) ?? [];
    nodes.forEach((node) => {
      categoryParentOptions.push({
        id: node.id,
        depth,
        label: `${"  ".repeat(depth)}${depth > 0 ? "↳ " : ""}${node.name}`,
      });
      walkCategoryOptions(node.id, depth + 1);
    });
  };
  walkCategoryOptions(null, 0);

  const rootCategoryNodes = categoryChildrenByParent.get(null) ?? [];
  const rootCategoryWithChildrenIds = rootCategoryNodes
    .filter((node) => (categoryChildrenByParent.get(node.id)?.length ?? 0) > 0)
    .map((node) => node.id);
  const showLegacyCategoryBlock = false;
  const collapsedRootCount = rootCategoryWithChildrenIds.filter((id) => collapsedCategoryIds.has(id)).length;

  function toggleCategoryCollapsed(id: number) {
    setCollapsedCategoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function collapseRootCategories() {
    setCollapsedCategoryIds((prev) => {
      const next = new Set(prev);
      rootCategoryWithChildrenIds.forEach((id) => next.add(id));
      return next;
    });
  }

  function expandRootCategories() {
    setCollapsedCategoryIds((prev) => {
      const next = new Set(prev);
      rootCategoryWithChildrenIds.forEach((id) => next.delete(id));
      return next;
    });
  }

  function findCategoryByNameAndParent(
    list: CategoryItem[],
    name: string,
    parentId: number | null
  ): CategoryItem | null {
    const target = normalizeCategoryKey(name);
    return list.find((category) =>
      category.parent_id === parentId &&
      normalizeCategoryKey(category.name) === target
    ) ?? null;
  }

  async function ensureCategoryNode(
    list: CategoryItem[],
    name: string,
    parentId: number | null
  ): Promise<{ node: CategoryItem; created: boolean }> {
    const existing = findCategoryByNameAndParent(list, name, parentId);
    if (existing) {
      return { node: existing, created: false };
    }

    const slug = buildCategoryScopedSlug(name, parentId, list);
    if (!slug) {
      throw new Error(`Nombre de categoria invalido: ${name}`);
    }

    const { data, error } = await supabase
      .from("categories")
      .insert({
        name: name.trim(),
        slug,
        active: true,
        parent_id: parentId,
      })
      .select("id, name, parent_id")
      .single();

    if (error || !data) {
      throw new Error(error?.message || `No se pudo crear la categoria ${name}`);
    }

    const createdNode = data as CategoryItem;
    list.push(createdNode);
    return { node: createdNode, created: true };
  }

  async function addCategory() {
    const trimmedName = newCatName.trim();
    if (!trimmedName) return;

    const parentId = newCatParent ? Number(newCatParent) : null;
    const slug = buildCategoryScopedSlug(trimmedName, parentId, categories);
    if (!slug) {
      setCategoryError("Ingresá un nombre de categoría válido.");
      setCategorySuccess("");
      return;
    }

    setSavingCat(true);
    setCategoryError("");
    setCategorySuccess("");

    const { error } = await supabase
      .from("categories")
      .insert({
        name: trimmedName,
        slug,
        active: true,
        parent_id: parentId,
      });

    if (error) {
      const duplicateError = error.code === "23505";
      setCategoryError(
        duplicateError
          ? "Ya existe una categoría con ese nombre o slug."
          : `No se pudo crear la categoría: ${error.message}`
      );
      setSavingCat(false);
      return;
    }

    setNewCatName("");
    setNewCatParent("");
    setCategorySuccess("Categoría creada correctamente.");
    setSavingCat(false);
    fetchCategories();
  }

  async function addComponentsTemplate() {
    setSavingCat(true);
    setCategoryError("");
    setCategorySuccess("");

    try {
      const working = [...categories];
      let createdCount = 0;

      const rootResult = await ensureCategoryNode(working, "Componentes", null);
      if (rootResult.created) createdCount += 1;
      const rootId = rootResult.node.id;

      for (const branch of COMPONENTS_TEMPLATE) {
        const branchResult = await ensureCategoryNode(working, branch.name, rootId);
        if (branchResult.created) createdCount += 1;
        const branchId = branchResult.node.id;

        for (const childName of branch.children) {
          const leafResult = await ensureCategoryNode(working, childName, branchId);
          if (leafResult.created) createdCount += 1;
        }
      }

      await fetchCategories();
      setCategorySuccess(
        createdCount > 0
          ? `Plantilla Componentes aplicada (${createdCount} categorias nuevas).`
          : "La plantilla Componentes ya estaba cargada."
      );
    } catch (error) {
      setCategoryError(error instanceof Error ? error.message : String(error));
    } finally {
      setSavingCat(false);
    }
  }

  async function deleteCategory(id: number) {
    if (!confirm("¿Eliminar esta categoría?")) return;
    await supabase.from("categories").delete().eq("id", id);
    fetchCategories();
  }

  function collectDescendantIds(categoryId: number): Set<number> {
    const out = new Set<number>();
    const stack = [categoryId];
    while (stack.length > 0) {
      const current = stack.pop()!;
      const children = categoryChildrenByParent.get(current) ?? [];
      for (const child of children) {
        if (!out.has(child.id)) {
          out.add(child.id);
          stack.push(child.id);
        }
      }
    }
    return out;
  }

  function canDropCategory(dragId: number, targetParentId: number | null): boolean {
    if (dragId === targetParentId) return false;
    if (targetParentId === null) return true;
    const descendants = collectDescendantIds(dragId);
    return !descendants.has(targetParentId);
  }

  async function moveCategory(dragId: number, targetParentId: number | null) {
    if (!canDropCategory(dragId, targetParentId)) {
      setCategoryError("Movimiento no valido: no podes mover una categoria dentro de si misma.");
      setCategorySuccess("");
      return;
    }

    const current = categories.find((category) => category.id === dragId);
    if (!current) return;
    if ((current.parent_id ?? null) === targetParentId) return;

    setMovingCategoryId(dragId);
    setCategoryError("");
    setCategorySuccess("");

    const { error } = await supabase
      .from("categories")
      .update({ parent_id: targetParentId })
      .eq("id", dragId);

    setMovingCategoryId(null);
    setDropParentPreview(null);
    setDragCategoryId(null);

    if (error) {
      setCategoryError(`No se pudo mover la categoria: ${error.message}`);
      return;
    }

    setCategorySuccess("Categoria movida correctamente.");
    await fetchCategories();
  }

  function renderCategoryNode(node: CategoryItem, depth = 0): JSX.Element {
    const children = categoryChildrenByParent.get(node.id) ?? [];
    const hasChildren = children.length > 0;
    const isCollapsed = collapsedCategoryIds.has(node.id);
    const isDragging = dragCategoryId === node.id;
    const isDropTarget = dropParentPreview === node.id && dragCategoryId !== null;
    const canDropHere = dragCategoryId !== null && canDropCategory(dragCategoryId, node.id);
    const isMoving = movingCategoryId === node.id;
    return (
      <div
        key={node.id}
        draggable
        onDragStart={(event) => {
          event.stopPropagation();
          setDragCategoryId(node.id);
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", String(node.id));
        }}
        onDragEnd={(event) => {
          event.stopPropagation();
          setDragCategoryId(null);
          setDropParentPreview(null);
        }}
        onDragOver={(event) => {
          event.stopPropagation();
          if (!canDropHere) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setDropParentPreview(node.id);
        }}
        onDragLeave={(event) => {
          event.stopPropagation();
          if (dropParentPreview === node.id) {
            setDropParentPreview(null);
          }
        }}
        onDrop={(event) => {
          event.stopPropagation();
          event.preventDefault();
          const incoming = Number(event.dataTransfer.getData("text/plain") || dragCategoryId);
          if (!Number.isFinite(incoming) || !canDropCategory(incoming, node.id)) return;
          void moveCategory(incoming, node.id);
        }}
        className={`border rounded-lg p-3 transition ${
          isDropTarget
            ? "border-[#2D9F6A] ring-1 ring-[#2D9F6A]/40"
            : dk("bg-[#0d0d0d] border-[#1f1f1f]", "bg-[#f5f5f5] border-[#e5e5e5]")
        } ${isDragging ? "opacity-50" : ""}`}
        style={{ marginLeft: `${depth * 14}px` }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {hasChildren ? (
              <button
                type="button"
                draggable={false}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  toggleCategoryCollapsed(node.id);
                }}
                className={`h-5 w-5 rounded border text-[11px] font-bold leading-none grid place-items-center transition ${
                  dk(
                    "border-[#2a2a2a] text-gray-300 hover:bg-[#1a1a1a]",
                    "border-[#d4d4d4] text-[#525252] hover:bg-[#f0f0f0]"
                  )
                }`}
                title={isCollapsed ? "Expandir subcategorias" : "Comprimir subcategorias"}
              >
                {isCollapsed ? "+" : "-"}
              </button>
            ) : (
              <span className="h-5 w-5" />
            )}
            <span className={`text-sm font-semibold cursor-grab active:cursor-grabbing truncate ${dk("text-white", "text-[#171717]")}`}>
            {depth > 0 ? `↳ ${node.name}` : node.name}
            </span>
          </div>
          <button
            onClick={() => deleteCategory(node.id)}
            className="text-gray-500 hover:text-red-400 transition"
            title="Eliminar categoria"
          >
            <Trash2 size={12} />
          </button>
        </div>
        {isDropTarget && (
          <p className={`mt-1 text-[11px] ${dk("text-[#9edfbf]", "text-[#1f7a53]")}`}>
            Solta aca para convertirla en subcategoria de {node.name}.
          </p>
        )}
        {isMoving && (
          <p className={`mt-1 text-[11px] ${dk("text-blue-300", "text-blue-600")}`}>
            Moviendo...
          </p>
        )}
        {hasChildren && isCollapsed && (
          <p className={`mt-1 text-[11px] ${dk("text-gray-500", "text-[#737373]")}`}>
            {children.length} subcategoria{children.length !== 1 ? "s" : ""} comprimida{children.length !== 1 ? "s" : ""}.
          </p>
        )}
        {hasChildren && !isCollapsed && (
          <div className="mt-2 space-y-2">
            {children.map((child) => renderCategoryNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  }

  const pendingOrders = orders.filter((o) => o.status === "pending").length;

// -- Crear cliente --
// Uses a server-side API endpoint (service role key) so the admin's session
// is never replaced by the newly created user's session.
async function handleCreateClient() {
  try {
    setCreateError("");

    const email = newClient.email.trim().toLowerCase();
    const password = newClient.password;
    const phone = normalizePhoneForSupabase(newClient.phone.trim());

    if (!email || !password) {
      setCreateError("Email y contraseña son obligatorios.");
      return;
    }

    if (phone && phone.replace(/\D/g, "").length < 10) {
      setCreateError("Si se ingresa un celular, debe incluir código de área y número (ej: 3411234567).");
      return;
    }

    setCreatingClient(true);

    await backend.admin.createUser({
      email,
      password,
      company_name: newClient.company_name,
      contact_name: newClient.contact_name,
      client_type: newClient.client_type,
      default_margin: Number(newClient.default_margin) || 20,
      role: "client",
      phone,
    });

    // Reset UI
    setShowNewClient(false);
    setNewClient({
      email: "",
      password: "",
      phone: "",
      company_name: "",
      contact_name: "",
      client_type: "reseller",
      default_margin: 20,
      role: "client",
    });

    fetchClients();

  } catch (err: unknown) {
    if (err instanceof BackendError && err.statusCode === 409) {
      setCreateError("El email ya está registrado.");
    } else {
      setCreateError(err instanceof Error ? err.message : "Error inesperado al crear el cliente.");
    }
  } finally {
    setCreatingClient(false);
  }
}

async function handleCreateSeller() {
  try {
    setSellerCreateError("");

    const email = newSeller.email.trim().toLowerCase();
    const password = newSeller.password;
    const phone = normalizePhoneForSupabase(newSeller.phone.trim());

    if (!email || !password || !newSeller.contact_name.trim()) {
      setSellerCreateError("Nombre, email y contraseña son obligatorios.");
      return;
    }

    if (phone && phone.replace(/\D/g, "").length < 10) {
      setSellerCreateError("Si se ingresa un celular, debe incluir código de área y número.");
      return;
    }

    setCreatingSeller(true);

    await backend.admin.createUser({
      email,
      password,
      company_name: newSeller.company_name || newSeller.contact_name,
      contact_name: newSeller.contact_name,
      client_type: "reseller",
      default_margin: 0,
      role: "sales",
      phone,
    });

    setShowNewSeller(false);
    setNewSeller({
      email: "",
      password: "",
      phone: "",
      company_name: "",
      contact_name: "",
    });

    fetchClients();
  } catch (err: unknown) {
    if (err instanceof BackendError && err.statusCode === 409) {
      setSellerCreateError("El email ya está registrado.");
    } else {
      setSellerCreateError(err instanceof Error ? err.message : "Error inesperado al crear el vendedor.");
    }
  } finally {
    setCreatingSeller(false);
  }
}
  // -- Clientes --
  function startEdit(client: ClientProfile) {
    setEditingClients((prev) => ({
      ...prev,
      [client.id]: { client_type: client.client_type, default_margin: client.default_margin },
    }));
  }

  function updateEdit<K extends keyof ClientProfile>(id: string, field: K, value: ClientProfile[K]) {
    setEditingClients((prev) => ({ ...prev, [id]: { ...prev[id], [field]: value } }));
  }

  function applyTypeMargin(id: string, type: ClientType) {
    setEditingClients((prev) => ({
      ...prev,
      [id]: { ...prev[id], client_type: type, default_margin: CLIENT_TYPE_MARGINS[type] },
    }));
  }

  async function saveClient(id: string) {
    const edits = editingClients[id];
    if (!edits) return;
    setSavingClient(id);
    try {
      await backend.admin.patchProfile(id, edits);
      setClients((prev) => prev.map((c) => (c.id === id ? { ...c, ...edits } : c)));
      setEditingClients((prev) => { const { [id]: _, ...rest } = prev; return rest; });
    } finally {
      setSavingClient(null);
    }
  }

  async function saveClientFields(id: string, changes: { client_type?: ClientType; default_margin?: number }) {
    await backend.admin.patchProfile(id, changes);
    setClients((prev) => prev.map((c) => (c.id === id ? { ...c, ...changes } : c)));
  }

  // -- Productos --
  async function deleteProduct(id: number) {
    if (!confirm("¿Eliminar este producto?")) return;
    const { error } = await supabase.from("products").delete().eq("id", id);
    if (!error) setProducts((prev) => prev.filter((p) => p.id !== id));
  }

  async function toggleActive(product: Product) {
    if (hasBackendUrl) {
      await backend.products.update(product.id, { active: !product.active });
      void fetchProducts();
      return;
    }
    const { error } = await supabase
      .from("products")
      .update({ active: !product.active })
      .eq("id", product.id);
    if (!error) fetchProducts();
  }

  // -- Órdenes --
  async function updateOrderStatus(
    orderId: string,
    status: "approved" | "rejected",
    opts?: { note?: string; approverLabel?: string; ruleReasons?: string[]; requiresException?: boolean }
  ) {
    const previous = orders.find((order) => String(order.id) === String(orderId));
    const { error } = await supabase
      .from("orders")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", orderId);
    if (!error) {
      setOrders((prev) => prev.map((o) => o.id === orderId ? { ...o, status } : o));
      if (selectedOrder?.id === orderId) setSelectedOrder((o) => o ? { ...o, status } : o);
      
      // Fire background email notification
      void EmailNotificationService.notifyOrderStatus(orderId, status);

      logActivity({
        user_id: userId,
        action: "order_status_change",
        entity_type: "order",
        entity_id: orderId,
        metadata: {
          previous_status: previous?.status,
          status,
          approver: opts?.approverLabel ?? session?.user.email ?? "admin",
          note: opts?.note ?? null,
          approval_reasons: opts?.ruleReasons ?? [],
          requires_exception: opts?.requiresException ?? false,
        },
      });
    }
  }

  async function dispatchOrder(orderId: string, numeroRemito: string) {
    if (!numeroRemito.trim()) return;
    setDispatchingOrder(true);
    const { error } = await supabase
      .from("orders")
      .update({ status: "dispatched", numero_remito: numeroRemito.trim(), updated_at: new Date().toISOString() })
      .eq("id", orderId);
    setDispatchingOrder(false);
    if (!error) {
      const updated = { status: "dispatched", numero_remito: numeroRemito.trim() };
      setOrders((prev) => prev.map((o) => o.id === orderId ? { ...o, ...updated } : o));
      if (selectedOrder?.id === orderId) setSelectedOrder((o) => o ? { ...o, ...updated } : o);
      setRemitoInput("");
      void EmailNotificationService.notifyOrderStatus(orderId, "shipped");
    }
  }

  async function updateOrderStatusKanban(orderId: string, newStatus: KanbanStatus) {
    const { error } = await supabase
      .from("orders")
      .update({ status: newStatus, updated_at: new Date().toISOString() })
      .eq("id", orderId);
    if (!error) {
      setOrders((prev) => prev.map((o) => o.id === orderId ? { ...o, status: newStatus } : o));
      if (selectedOrder?.id === orderId) setSelectedOrder((o) => o ? { ...o, status: newStatus } : o);
      logActivity({ user_id: userId, action: "order_status_change", entity_type: "order", entity_id: orderId, metadata: { status: newStatus } });
      void EmailNotificationService.notifyOrderStatus(orderId, newStatus);
    }
  }

  const handleLogout = async () => { await signOut(); navigate("/login"); };

  const userId = session?.user?.id;
  const categoryNames = categories.map((c) => c.name);

  // Kanban uses realtime hook; wrap to also log activity
  async function handleKanbanStatus(orderId: string, newStatus: KanbanStatus) {
    await rtUpdateStatus(orderId, newStatus);
    logActivity({ user_id: userId, action: "order_status_change", entity_type: "order", entity_id: orderId, metadata: { status: newStatus } });
    if (newStatus === "shipped" || newStatus === "dispatched" || newStatus === "enviado") {
      const order = rtOrders.find((o) => o.id === orderId);
      // client_name holds the raw client_id value (see useOrdersRealtime rowToKanban mapper)
      const client = order ? clients.find((c) => c.id === order.client_name) : undefined;
      if (order && client) {
        void whatsappNotifications.notifyOrderShipped(order, client);
      }
    }
    // rtUpdateStatus already triggers EmailNotificationService.notifyOrderStatus
  }

  const lowStockCount = products.filter((p) => p.stock <= 3 && p.active !== false).length;
  const groupedPendingSuggestions = []; // Cleaned up logic results in empty group

  const selectedOrderProfitability = useMemo(() => {
    if (!selectedOrder || !canManageOrders) return null;

    const profitability = calculateOrderProfitability({
      ...selectedOrder,
      products: (selectedOrder.products ?? []).map((product) => ({
        quantity: product.quantity,
        total_price: product.total_price ?? product.total ?? 0,
        cost_price: typeof product.cost_price === "number" ? product.cost_price : 0,
      })),
    });

    return profitability.cost > 0 ? profitability : null;
  }, [canManageOrders, selectedOrder]);



  // -- Sidebar state -----------------------------------------------------------
  const SIDEBAR_COLLAPSE_KEY = "admin_sidebar_collapsed";

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "true"
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  function toggleSidebar() {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    localStorage.setItem(SIDEBAR_COLLAPSE_KEY, String(next));
  }

  function canSeeItem(item: NavItem) {
    if (item.adminOnly) return isAdmin;
    if (item.manageProducts) return canManageProducts;
    if (item.manageOrders) return canManageOrders;
    return true;
  }

  const exceptionQueueCount = orders.filter(
    (order) => order.status === "pending" || order.status === "pending_approval",
  ).length;

  const navBadges: Partial<Record<Tab, number>> = {
    products:  (hasBackendUrl ? productsTotal : products.length) || undefined,
    orders:    pendingOrders   || undefined,
    exception_inbox: exceptionQueueCount || undefined,
    clients:   customerProfiles.length || undefined,
    reports:   lowStockCount   || undefined,
    opiniones: opinionesParaRevisar || undefined,
  };

  async function handleExportAdminCatalogPdf() {
    await exportCatalogPdf(products, formatPrice, currency);
  }
  async function handleExportRemitoPdf() {
    if (!selectedOrder) return;
    const client = clients.find((c) => c.id === selectedOrder.client_id);
    const clientName = client ? (client.company_name || client.contact_name || client.id) : "";
    await exportRemitoPdf(selectedOrder, clientName, formatPrice);
  }

  async function handleManualRateUpdate() {
    const newVal = prompt("Ingresá el nuevo valor del dólar oficial (ARS):", String(exchangeRate.rate));
    if (newVal === null) return;
    const num = parseFloat(newVal);
    if (isNaN(num) || num <= 0) {
      toast.error("Por favor ingresá un número válido mayor a 0.");
      return;
    }
    setExchangeRate({
      rate: num,
      source: "manual",
      updatedAt: new Date().toISOString(),
    });
    toast.success(`Dólar actualizado a $ ${num.toLocaleString("es-AR")}`);
  }

  async function handleRefreshRate() {
    try {
      await fetchExchangeRate();
      toast.success("Cotización oficial actualizada correctamente.");
    } catch {
      toast.error("Error al obtener la cotización oficial.");
    }
  }

  return (
    <AdminLayout
      activeTab={activeTab}
      activeModule={activeModule}
      badges={navBadges}
      sidebarCollapsed={sidebarCollapsed}
      mobileSidebarOpen={mobileSidebarOpen}
      isDark={isDark}
      currency={currency}
      currentUserLabel={session?.user?.email ?? "Administrador"}
      exchangeRate={exchangeRate}
      isFetchingRate={isFetchingRate}
      onRefreshRate={handleRefreshRate}
      onManualRateUpdate={handleManualRateUpdate}
      searchData={{
        products,
        clients: customerProfiles,
        orders,
        invoices: invoiceSearchItems,
        quotes:   quoteSearchItems,
        payments: paymentSearchItems,
      }}
      canSeeItem={canSeeItem}
      onNavigateTab={navigateTab}
      onNavigateModule={navigateModule}
      onToggleSidebar={toggleSidebar}
      onToggleMobileSidebar={() => setMobileSidebarOpen((o) => !o)}
      onToggleTheme={toggleTheme}
      onRefresh={() => {
        fetchProducts();
        fetchOrders();
        fetchClients();
        fetchInvoiceSearchItems();
        fetchQuoteSearchItems();
        fetchPaymentSearchItems();
      }}
      onLogout={handleLogout}
      onSetCurrency={setCurrency}
    >
      <ErrorBoundary section={activeTab}>
        {showCommercialJourney && (
          <div className={`mb-5 rounded-2xl border px-3 py-3 ${dk("border-[#1f1f1f] bg-[#0d0d0d]", "border-[#e5e5e5] bg-white")}`}>
            <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#2D9F6A]/12 text-[#2D9F6A]">
                  <Handshake size={16} />
                </div>
                <div className="min-w-0">
                  <p className={`text-[10px] font-bold uppercase tracking-[0.22em] ${dk("text-gray-500", "text-[#737373]")}`}>
                    Flujo comercial
                  </p>
                  <h2 className={`truncate text-sm font-bold ${dk("text-white", "text-[#171717]")}`}>
                    Cotizacion, pedido, cliente, documentos y cobro
                  </h2>
                </div>
              </div>

              <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto xl:justify-center">
                {adminJourneySteps.map(({ id, label, helper, icon: Icon }) => {
                  const isActive = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => navigateTab(id)}
                      title={helper}
                      className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border px-3 text-left text-xs font-semibold transition ${
                        isActive
                          ? dk("border-[#2D9F6A]/50 bg-[#0d1f17] text-white", "border-[#bde5d0] bg-green-50 text-[#145235]")
                          : dk("border-[#1f1f1f] bg-[#111] text-gray-300 hover:border-[#2D9F6A]/30 hover:text-white", "border-[#e5e5e5] bg-[#fafafa] text-[#525252] hover:border-[#bde5d0] hover:text-[#171717]")
                      }`}
                    >
                      <Icon size={14} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => navigateTab("quotes_admin")}
                className="h-10 shrink-0 rounded-xl bg-[#2D9F6A] px-3 text-xs font-semibold text-white transition hover:bg-[#25835A]"
              >
                Ir a cotizaciones
              </button>
            </div>
          </div>
        )}

        {/* -- DASHBOARD -- */}
        <KeepAliveTab active={activeTab === "dashboard"} id="dashboard">
          {MODO_TIENDA === "consumidor" ? (
            // Las compras llegan enteras de la base (select *): el tablero lee de ahí los campos de la tienda.
            <TableroDeLaTienda
              orders={orders as unknown as PedidoDelTablero[]}
              activo={activeTab === "dashboard"}
              onNavigateTab={navigateTab}
              onRefreshOrders={fetchOrders}
            />
          ) : (
          <div className="space-y-6">
            <AdminMobileQuickPanel
              orders={orders}
              clients={clients}
              pendingApprovals={orders.filter((o) => o.status === "pending").length}
              pendingQuotes={quoteSearchItems.filter((q) => q.status === "draft" || q.status === "sent").length}
              onNavigateTab={navigateTab}
              formatPrice={formatPrice}
            />
            <B2BInsights
              clients={clients.map(c => ({
                ...c,
                total_orders: orders.filter(o => o.client_id === c.id).length,
                last_order_date: orders.filter(o => o.client_id === c.id).sort((a,b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0]?.created_at
              }))}
              orders={orders.filter((o) => o.client_id)}
              isDark={isDark}
              onNavigate={(tab) => navigateTab(tab as Tab)}
            />
            <SalesDashboard orders={orders} clients={clients} isDark={isDark} onRefreshOrders={fetchOrders} />
          </div>
          )}
        </KeepAliveTab>

        {/* -- PRODUCTOS -- */}
        <KeepAliveTab active={activeTab === "products"} id="products">
          <div className="space-y-4 w-full max-w-none">
            {/* Header: stats + actions */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-4 flex-wrap">
                <span className={`text-xs ${dk("text-gray-400", "text-[#737373]")}`}>
                  📦 <strong className={dk("text-white", "text-[#171717]")}>{products.length}</strong> productos
                </span>
                {lowStockCount > 0 && (
                  <span className="text-xs font-semibold text-amber-400">
                    ⚠️ {lowStockCount} bajo stock
                  </span>
                )}
                <span className={`text-xs ${dk("text-gray-400", "text-[#737373]")}`}>
                  🔥 <strong className={dk("text-white", "text-[#171717]")}>{products.filter((p) => p.featured).length}</strong> destacados
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => navigateTab("imports")}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-[#2D9F6A] hover:bg-[#25835A] text-white font-semibold transition"
                >
                  <Plus size={12} /> Agregar / Importar
                </button>
                {products.length > 0 && (
                  <>
                    <button
                      onClick={() => exportCatalogCSV(products, categories)}
                      className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border transition ${dk("text-[#737373] hover:text-white border-[#262626] hover:border-[#333] bg-[#111] hover:bg-[#1c1c1c]", "text-[#737373] hover:text-[#171717] border-[#e5e5e5] hover:border-[#d4d4d4] bg-white hover:bg-[#f5f5f5]")}`}
                    >
                      <Download size={11} /> CSV
                    </button>
                    <button
                      onClick={() => { void handleExportAdminCatalogPdf(); }}
                      className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border transition ${dk("text-[#737373] hover:text-white border-[#262626] hover:border-[#333] bg-[#111] hover:bg-[#1c1c1c]", "text-[#737373] hover:text-[#171717] border-[#e5e5e5] hover:border-[#d4d4d4] bg-white hover:bg-[#f5f5f5]")}`}
                    >
                      <Download size={11} /> PDF
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Product table */}
            {loadingProducts ? (
              <div className="space-y-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className={`h-10 ${dk("bg-[#111]", "bg-[#e8e8e8]")} rounded-lg animate-pulse`} />
                ))}
              </div>
            ) : (
              <ProductTable
                isDark={isDark}
                products={products}
                categories={categories}
                brands={brands}
                apiSourcesByProductId={productApiSources}
                onRefresh={fetchProducts}
              />
            )}
          </div>
        </KeepAliveTab>

        {/* -- IMÁGENES -- */}
        <KeepAliveTab active={activeTab === "images"} id="images">
          <ImageManagerTab
            isDark={isDark}
            products={products}
            onRefreshProducts={fetchProducts}
          />
        </KeepAliveTab>

        {/* -- MARKETING -- */}
        <KeepAliveTab active={activeTab === "marketing"} id="marketing">
          <MarketingTab isDark={isDark} />
        </KeepAliveTab>

        {/* -- IMPORTACIONES -- */}
        <KeepAliveTab active={activeTab === "imports"} id="imports">
          <div className="space-y-6 w-full max-w-none">

            {/* Cotización del dólar */}
            <div className={`${dk("bg-[#111] border-[#1f1f1f]", "bg-white border-[#e5e5e5]")} border rounded-xl px-5 py-4 flex flex-wrap items-center gap-4`}>
              <div className="flex items-center gap-2 shrink-0">
                <div className="h-8 w-8 rounded-lg bg-[#2D9F6A]/10 border border-[#2D9F6A]/20 flex items-center justify-center">
                  <DollarSign size={14} className="text-[#2D9F6A]" />
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">Cotización USD</p>
                  <p className="text-[10px] text-gray-500">
                    {exchangeRate.source === "api" ? "API" : "Manual"} ·{" "}
                    {new Date(exchangeRate.updatedAt).toLocaleDateString("es-AR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                  </p>
                </div>
              </div>

              {editingRate ? (
                <div className="flex items-center gap-2">
                  <span className="text-gray-500 text-sm">1 USD =</span>
                  <input
                    type="number"
                    value={rateInput}
                    onChange={(e) => setRateInput(e.target.value)}
                    className={`w-28 border border-[#2D9F6A]/40 rounded-lg px-2 py-1 text-sm font-mono outline-none focus:border-[#2D9F6A] ${dk("bg-[#0d0d0d] text-white", "bg-white text-[#171717]")}`}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        const r = Number(rateInput);
                        if (r > 0) { setExchangeRate({ rate: r, source: "manual", updatedAt: new Date().toISOString() }); }
                        setEditingRate(false);
                      }
                      if (e.key === "Escape") setEditingRate(false);
                    }}
                  />
                  <span className="text-gray-500 text-sm">ARS</span>
                  <button
                    onClick={() => {
                      const r = Number(rateInput);
                      if (r > 0) { setExchangeRate({ rate: r, source: "manual", updatedAt: new Date().toISOString() }); }
                      setEditingRate(false);
                    }}
                    className="h-7 w-7 bg-green-600 hover:bg-green-500 text-white rounded-lg flex items-center justify-center transition"
                  >
                    <Check size={13} />
                  </button>
                  <button onClick={() => setEditingRate(false)}
                    className={`h-7 w-7 rounded-lg flex items-center justify-center transition ${dk("bg-[#2a2a2a] hover:bg-[#333] text-gray-400", "bg-[#e8e8e8] hover:bg-[#d4d4d4] text-gray-600")}`}>
                    <X size={13} />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <div className="flex items-baseline gap-1.5">
                    <span className={`text-2xl font-extrabold tabular-nums ${dk("text-white", "text-[#171717]")}`}>
                      {exchangeRate.rate.toLocaleString("es-AR")}
                    </span>
                    <span className="text-sm text-gray-500">ARS / USD</span>
                  </div>
                  <button
                    onClick={() => { setRateInput(String(exchangeRate.rate)); setEditingRate(true); }}
                    className={`flex items-center gap-1.5 text-xs transition px-2.5 py-1.5 rounded-lg border ${dk("text-[#737373] hover:text-white border-[#262626] hover:border-[#333] bg-[#0d0d0d] hover:bg-[#1c1c1c]", "text-[#737373] hover:text-[#171717] border-[#e5e5e5] hover:border-[#d4d4d4] bg-white hover:bg-[#f5f5f5]")}`}
                  >
                    <Pencil size={11} /> Editar
                  </button>
                </div>
              )}

              <div className="ml-auto flex items-center gap-2.5">
                {fetchRateError && (
                  <span className="text-[11px] text-red-400">{fetchRateError}</span>
                )}
                <button
                  onClick={handleFetchRate}
                  disabled={fetchingRate}
                  className={`flex items-center gap-1.5 text-xs disabled:opacity-50 transition px-2.5 py-1.5 rounded-lg border border-transparent ${dk("text-[#737373] hover:text-white hover:bg-[#1c1c1c] hover:border-[#262626]", "text-[#737373] hover:text-[#171717] hover:bg-[#f5f5f5] hover:border-[#e5e5e5]")}`}
                >
                  <RefreshCw size={11} className={fetchingRate ? "animate-spin" : ""} />
                  {fetchingRate ? "Actualizando..." : "Cotización oficial"}
                </button>
                <div
                  className={`h-2 w-2 rounded-full ${exchangeRate.source === "api" ? "bg-green-400" : "bg-amber-400"}`}
                  title={exchangeRate.source === "api" ? "Cotización via API" : "Cotización manual"}
                />
              </div>
            </div>

            <div className={`${dk("bg-[#111] border-[#1f1f1f]", "bg-white border-[#e5e5e5]")} border rounded-xl p-5 space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className={`text-sm font-bold ${dk("text-white", "text-[#171717]")}`}>Contenido automático</h2>
                  <p className={`text-xs mt-0.5 ${dk("text-gray-500", "text-[#737373]")}`}>
                    Genera descripción resumida, descripción completa y especificaciones técnicas según nombre, marca y SKU.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowSingleGen(v => !v)}
                    className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border transition font-semibold ${dk("border-[#2a2a2a] text-[#a3a3a3] hover:text-white hover:border-[#2D9F6A]", "border-[#e5e5e5] text-[#525252] hover:border-[#2D9F6A] hover:text-[#2D9F6A]")}`}
                  >
                    <Sparkles size={12} /> Generar para un producto
                  </button>
                  <button
                    onClick={() => { void handleRunContentCompletion(); }}
                    disabled={contentRunning}
                    className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-[#2D9F6A] hover:bg-[#25835A] text-white font-semibold transition disabled:opacity-50"
                  >
                    <CheckCircle2 size={12} />
                    {contentRunning ? "Procesando..." : "Completar descripciones automáticamente"}
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-xs ${dk("text-gray-400", "text-[#525252]")}`}>Modo:</span>
                <select
                  value={contentMode}
                  onChange={(e) => setContentMode(e.target.value as ContentMode)}
                  className={`border rounded-lg px-2.5 py-1.5 text-xs outline-none ${dk("bg-[#141414] border-[#2a2a2a] text-white", "bg-white border-[#d4d4d4] text-[#171717]")}`}
                >
                  <option value="both">Ambos (descripciones + specs)</option>
                  <option value="only_descriptions">Solo sin descripción</option>
                  <option value="only_specs">Solo sin specs</option>
                </select>
              </div>
              {contentProgress && (
                <div className={`rounded-lg px-4 py-3 text-xs flex flex-wrap items-center gap-3 ${dk("bg-[#0b0b0b] border border-[#1f1f1f] text-gray-200", "bg-[#f9fafb] border border-[#e5e7eb] text-[#374151]")}`}>
                  <span className="font-semibold">Progreso:</span>
                  <span>{contentProgress.done} / {contentProgress.total}</span>
                  <span>Generados: <strong className="text-emerald-400">{contentProgress.summary.generated}</strong></span>
                  <span>Revisión: <strong className="text-amber-400">{contentProgress.summary.review_required}</strong></span>
                </div>
              )}
              {contentError && (
                <div className={`rounded-lg px-4 py-3 text-xs ${dk("bg-red-500/10 text-red-400 border border-red-500/30", "bg-red-50 text-red-700 border border-red-200")}`}>
                  {contentError}
                </div>
              )}

              {/* ── Single product AI generator ── */}
              {showSingleGen && (
                <div className={`rounded-xl border p-4 space-y-3 ${dk("border-[#2a2a2a] bg-[#0a0a0a]", "border-[#e5e5e5] bg-[#fafafa]")}`}>
                  <p className={`text-xs font-bold flex items-center gap-2 ${dk("text-white", "text-[#171717]")}`}>
                    <Sparkles size={13} className="text-[#2D9F6A]" /> Generar descripción con IA para un producto
                  </p>

                  {/* Search */}
                  <div className="relative">
                    <input
                      value={singleGenSearch}
                      onChange={e => { setSingleGenSearch(e.target.value); setSingleGenSelected(null); setSingleGenResult(null); void searchProductsForSingleGen(e.target.value); }}
                      placeholder="Buscar por nombre o SKU..."
                      className={`w-full text-xs px-3 py-2 rounded-lg border outline-none ${dk("bg-[#0d0d0d] border-[#2a2a2a] text-white placeholder:text-[#525252]", "bg-white border-[#e5e5e5] text-[#171717]")}`}
                    />
                    {singleGenResults.length > 0 && !singleGenSelected && (
                      <div className={`absolute z-10 w-full mt-1 rounded-lg border shadow-lg overflow-hidden ${dk("bg-[#111] border-[#2a2a2a]", "bg-white border-[#e5e5e5]")}`}>
                        {singleGenResults.map(p => (
                          <button key={p.id} onClick={() => { setSingleGenSelected(p); setSingleGenSearch(p.name); setSingleGenResults([]); }}
                            className={`w-full text-left px-3 py-2 text-xs border-b last:border-b-0 transition ${dk("border-[#1a1a1a] hover:bg-[#1a1a1a] text-[#d4d4d4]", "border-[#f0f0f0] hover:bg-[#f5f5f5] text-[#171717]")}`}>
                            <span className="font-semibold">{p.name}</span>
                            <span className="text-[#737373] ml-2">{p.sku}{p.brand_name ? ` · ${p.brand_name}` : ""}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {singleGenSelected && (
                    <div className="flex items-center gap-3 flex-wrap">
                      <div className={`flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg border ${dk("border-[#2D9F6A]/30 bg-[#2D9F6A]/5 text-[#2D9F6A]", "border-[#2D9F6A]/30 bg-[#2D9F6A]/5 text-[#2D9F6A]")}`}>
                        <CheckCircle2 size={11} /> {singleGenSelected.name}
                      </div>
                      <select value={singleGenMode} onChange={e => setSingleGenMode(e.target.value as ContentMode)}
                        className={`text-xs px-2.5 py-1.5 rounded-lg border outline-none ${dk("bg-[#141414] border-[#2a2a2a] text-white", "bg-white border-[#d4d4d4] text-[#171717]")}`}>
                        <option value="both">Descripciones + specs</option>
                        <option value="only_descriptions">Solo descripción</option>
                        <option value="only_specs">Solo specs</option>
                      </select>
                      <button onClick={() => { void handleSingleProductGenerate(); }} disabled={singleGenRunning}
                        className="flex items-center gap-1.5 text-xs px-4 py-1.5 rounded-lg bg-[#2D9F6A] text-white hover:bg-[#25885a] disabled:opacity-50 transition font-semibold">
                        {singleGenRunning ? <><RefreshCw size={11} className="animate-spin" /> Generando...</> : <><Sparkles size={11} /> Generar</>}
                      </button>
                    </div>
                  )}

                  {singleGenError && (
                    <p className="text-xs text-red-400 bg-red-500/5 border border-red-500/20 rounded px-3 py-2">{singleGenError}</p>
                  )}

                  {/* Preview */}
                  {singleGenResult && (
                    <div className={`rounded-lg border p-3 space-y-3 ${dk("border-[#2a2a2a] bg-[#111]", "border-[#e5e5e5] bg-white")}`}>
                      <p className={`text-xs font-bold ${dk("text-white", "text-[#171717]")}`}>Vista previa generada</p>
                      {singleGenResult.description_short && (
                        <div>
                          <p className="text-[10px] uppercase tracking-widest text-[#525252] mb-1">Descripción corta</p>
                          <p className={`text-xs ${dk("text-[#d4d4d4]", "text-[#525252]")}`}>{singleGenResult.description_short}</p>
                        </div>
                      )}
                      {singleGenResult.description_full && (
                        <div>
                          <p className="text-[10px] uppercase tracking-widest text-[#525252] mb-1">Descripción completa</p>
                          <p className={`text-xs ${dk("text-[#d4d4d4]", "text-[#525252]")} line-clamp-4`}>{singleGenResult.description_full}</p>
                        </div>
                      )}
                      {singleGenResult.specs && Object.keys(singleGenResult.specs).length > 0 && (
                        <div>
                          <p className="text-[10px] uppercase tracking-widest text-[#525252] mb-1">Specs ({Object.keys(singleGenResult.specs).length} campos)</p>
                          <div className="grid grid-cols-2 gap-1">
                            {Object.entries(singleGenResult.specs).slice(0, 6).map(([k, v]) => (
                              <span key={k} className={`text-[10px] px-2 py-0.5 rounded ${dk("bg-[#1a1a1a] text-[#a3a3a3]", "bg-[#f0f0f0] text-[#525252]")}`}>
                                <span className="font-semibold">{k}:</span> {String(v)}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="flex gap-2 pt-1">
                        <button onClick={() => { void applySingleGenResult(); }}
                          className="flex items-center gap-1.5 text-xs px-4 py-1.5 rounded-lg bg-[#2D9F6A] text-white hover:bg-[#25885a] transition font-semibold">
                          <CheckCircle2 size={11} /> Aplicar al producto
                        </button>
                        <button onClick={() => setSingleGenResult(null)}
                          className={`text-xs px-3 py-1.5 rounded-lg border transition ${dk("border-[#2a2a2a] text-[#737373]", "border-[#e5e5e5] text-[#525252]")}`}>
                          Descartar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="grid xl:grid-cols-2 gap-6 items-start">
              {/* Agregar producto manual */}
              <div className={`${dk("bg-[#111] border-[#1f1f1f]", "bg-white border-[#e5e5e5]")} border rounded-xl p-5`}>
                <h2 className={`text-sm font-bold mb-4 ${dk("text-white", "text-[#171717]")}`}>Agregar producto manual</h2>
                <ProductForm isDark={isDark} brands={brands} onAdd={(p) => setProducts((prev) => [p, ...prev])} />
              </div>

              {/* Importar CSV */}
              <div className={`${dk("bg-[#111] border-[#1f1f1f]", "bg-white border-[#e5e5e5]")} border rounded-xl p-5`}>
                <div className="flex items-center justify-between mb-4">
                  <h2 className={`text-sm font-bold ${dk("text-white", "text-[#171717]")}`}>Importar CSV</h2>
                  <button onClick={downloadSampleCSV}
                    className="text-xs text-gray-400 hover:text-[#2D9F6A] transition flex items-center gap-1">
                    Descargar plantilla
                  </button>
                </div>
                <ProductImport isDark={isDark} onImport={(r) => { setImportResult(r); fetchProducts(); }} />
                {importResult && (
                  <div className="mt-3 text-sm">
                    <span className="text-green-400 font-semibold">Importados: {importResult.imported}</span>
                    {importResult.errors.length > 0 && (
                      <ul className="text-red-400 mt-1 space-y-0.5 text-xs">
                        {importResult.errors.map((e, i) => <li key={i}>- {e}</li>)}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Herramientas de mantenimiento */}
            <div className="grid xl:grid-cols-3 gap-6">
              <div><SupplierPriceImport isDark={isDark} /></div>
              <div><BulkDeleteProducts isDark={isDark} onDone={fetchProducts} /></div>
              {(() => {
                const zeroCount = zeroStockCount;
                return (
                  <div className={`${dk("bg-[#111] border-[#1f1f1f]", "bg-white border-[#e5e5e5]")} border rounded-xl p-5 space-y-3`}>
                    <div>
                      <h3 className={`font-bold text-sm ${dk("text-white", "text-[#171717]")}`}>Eliminar sin stock</h3>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {zeroCount === 0
                          ? "No hay productos con stock 0."
                          : <><span className="text-red-400 font-semibold">{zeroCount} producto{zeroCount !== 1 ? "s" : ""}</span> con stock = 0</>
                        }
                      </p>
                    </div>
                    {zeroCount > 0 && (
                      <div className="space-y-2">
                        <label className="flex items-center gap-2 cursor-pointer text-xs text-red-400">
                          <input
                            type="checkbox"
                            checked={confirmZeroStock}
                            onChange={(e) => setConfirmZeroStock(e.target.checked)}
                            className="accent-red-500"
                          />
                          Confirmo eliminar {zeroCount} producto{zeroCount !== 1 ? "s" : ""} permanentemente.
                        </label>
                        <button
                          onClick={deleteZeroStockProducts}
                          disabled={!confirmZeroStock || deletingZeroStock}
                          className="flex items-center gap-1.5 text-xs bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white px-4 py-2 rounded-lg transition"
                        >
                          <Trash2 size={12} />
                          {deletingZeroStock ? "Eliminando…" : `Eliminar ${zeroCount} sin stock`}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </KeepAliveTab>



        {/* -- CATEGORÍAS -- */}
        <KeepAliveTab active={activeTab === "categories"} id="categories">
          <div className="space-y-6 w-full max-w-none">
            <div className={`${dk("bg-[#111] border-[#1f1f1f]", "bg-white border-[#e5e5e5]")} border rounded-xl p-5`}>
              <h2 className={`text-sm font-bold mb-4 ${dk("text-white", "text-[#171717]")}`}>Categorías y Subcategorías</h2>
              <div className="flex flex-wrap items-center gap-2 mb-4">
                <button
                  type="button"
                  onClick={collapseRootCategories}
                  disabled={rootCategoryWithChildrenIds.length === 0}
                  className={`text-xs font-semibold px-3 py-2 rounded-lg border transition disabled:opacity-40 ${
                    dk("bg-[#111] border-[#2a2a2a] text-gray-300 hover:bg-[#1b1b1b]", "bg-white border-[#d4d4d4] text-[#171717] hover:bg-[#f5f5f5]")
                  }`}
                >
                  Comprimir padres
                </button>
                <button
                  type="button"
                  onClick={expandRootCategories}
                  disabled={rootCategoryWithChildrenIds.length === 0}
                  className={`text-xs font-semibold px-3 py-2 rounded-lg border transition disabled:opacity-40 ${
                    dk("bg-[#111] border-[#2a2a2a] text-gray-300 hover:bg-[#1b1b1b]", "bg-white border-[#d4d4d4] text-[#171717] hover:bg-[#f5f5f5]")
                  }`}
                >
                  Expandir padres
                </button>
                <span className={`text-xs ${dk("text-gray-500", "text-[#737373]")}`}>
                  {collapsedRootCount}/{rootCategoryWithChildrenIds.length} padres comprimidos
                </span>
              </div>
              <div className="flex flex-wrap gap-2 mb-4">
                <input
                  value={newCatName} onChange={(e) => { setNewCatName(e.target.value); if (categoryError) setCategoryError(""); if (categorySuccess) setCategorySuccess(""); }}
                  placeholder="Nombre de categoría"
                  className={`flex-1 min-w-[220px] border rounded-lg px-3 py-2 text-sm outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040] placeholder:text-[#404040]", "bg-[#f9f9f9] border-[#d4d4d4] text-[#171717] focus:border-[#2D9F6A] placeholder:text-gray-400")}`}
                />
                <select value={newCatParent} onChange={(e) => { setNewCatParent(e.target.value); if (categoryError) setCategoryError(""); if (categorySuccess) setCategorySuccess(""); }}
                  className={`min-w-[240px] border rounded-lg px-3 py-2 text-sm outline-none ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040]", "bg-[#f9f9f9] border-[#d4d4d4] text-[#171717] focus:border-[#2D9F6A]")}`}>
                  <option value="">Categoría raíz</option>
                  {categoryParentOptions.map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
                <button onClick={addCategory} disabled={savingCat || !newCatName.trim()}
                  className="bg-[#2D9F6A] hover:bg-[#25835A] text-white text-sm font-bold px-4 rounded-lg transition disabled:opacity-40">
                  + Agregar
                </button>
                <button
                  onClick={addComponentsTemplate}
                  disabled={savingCat}
                  className={`text-sm font-semibold px-4 py-2 rounded-lg border transition disabled:opacity-40 ${
                    dk("bg-[#111] border-[#2a2a2a] text-gray-300 hover:bg-[#1b1b1b]", "bg-white border-[#d4d4d4] text-[#171717] hover:bg-[#f5f5f5]")
                  }`}
                >
                  Cargar plantilla Componentes
                </button>
              </div>
              {categoryError && (
                <p className="mb-4 text-sm text-red-400">{categoryError}</p>
              )}
              {categorySuccess && (
                <p className="mb-4 text-sm text-green-500">{categorySuccess}</p>
              )}
              <div
                onDragOver={(event) => {
                  if (dragCategoryId === null) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setDropParentPreview("root");
                }}
                onDragLeave={() => {
                  if (dropParentPreview === "root") {
                    setDropParentPreview(null);
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const incoming = Number(event.dataTransfer.getData("text/plain") || dragCategoryId);
                  if (!Number.isFinite(incoming) || !canDropCategory(incoming, null)) return;
                  void moveCategory(incoming, null);
                }}
                className={`mb-3 border rounded-lg px-3 py-2 text-xs transition ${
                  dropParentPreview === "root"
                    ? "border-[#2D9F6A] bg-[#2D9F6A]/10 text-[#2D9F6A]"
                    : dk("border-[#262626] text-gray-500", "border-[#d4d4d4] text-[#737373]")
                }`}
              >
                Solta aca para mover la categoria al nivel raiz.
              </div>
              <div className="space-y-2">
                {rootCategoryNodes.map((node) => renderCategoryNode(node))}
                {showLegacyCategoryBlock && categories.filter((c) => c.parent_id === null).map((parent) => (
                  <div key={parent.id} className={`${dk("bg-[#0d0d0d] border-[#1f1f1f]", "bg-[#f5f5f5] border-[#e5e5e5]")} border rounded-lg px-3 py-2 min-w-[140px]`}>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className={`text-sm font-semibold ${dk("text-white", "text-[#171717]")}`}>{parent.name}</span>
                      <button onClick={() => deleteCategory(parent.id)} className="text-gray-500 hover:text-red-400 transition"><Trash2 size={12} /></button>
                    </div>
                    {categories.filter((c) => c.parent_id === parent.id).map((sub) => (
                      <div key={sub.id} className={`flex items-center justify-between text-xs text-[#737373] pl-2 border-l mt-1 ${dk("border-[#262626]", "border-[#d4d4d4]")}`}>
                        <span>↳ {sub.name}</span>
                        <button onClick={() => deleteCategory(sub.id)} className="text-gray-500 hover:text-red-400 transition ml-2"><Trash2 size={11} /></button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </KeepAliveTab>

        <KeepAliveTab active={activeTab === "opportunities"} id="opportunities">
          <OpportunitiesTab
            products={products}
            categories={categories}
            brands={brands}
            onRefreshProducts={fetchProducts}
            isDark={isDark}
            canEdit={canManageProducts}
          />
        </KeepAliveTab>

        <KeepAliveTab active={activeTab === "pos"} id="pos">
          <PosManagementTab
            products={products}
            categories={categories}
            brands={brands}
            onRefreshProducts={fetchProducts}
            isDark={isDark}
            canEdit={canManageProducts}
          />
        </KeepAliveTab>

        {/* -- GESTION VENDEDORES -- */}
        <KeepAliveTab active={activeTab === "seller_management"} id="seller_management">
          <SellerManagementTab
            sellers={sellerProfiles}
            clients={customerProfiles}
            orders={orders}
            isDark={isDark}
            onRefreshClients={fetchClients}
          />
        </KeepAliveTab>

        {/* -- GESTION ADMINISTRADORES -- */}
        <KeepAliveTab active={activeTab === "admin_management"} id="admin_management">
          <AdminManagementTab
            admins={adminProfiles}
            isDark={isDark}
            onRefresh={fetchClients}
          />
        </KeepAliveTab>

        {/* -- VENDEDORES -- */}
        <KeepAliveTab
          active={activeTab === "seller_mode" || activeTab === "seller_portfolio" || activeTab === "seller_targets" || activeTab === "seller_activity"}
          id="seller_crm"
        >
          <SellerCRM
            sellers={sellerProfiles}
            clients={customerProfiles}
            orders={orders}
            products={products}
            isDark={isDark}
            view={
              activeTab === "seller_portfolio"
                ? "portfolio"
                : activeTab === "seller_targets"
                  ? "targets"
                  : activeTab === "seller_activity"
                    ? "activity"
                    : "overview"
            }
            onRefreshOrders={fetchOrders}
            onRefreshClients={fetchClients}
            onNewSeller={() => navigateTab("seller_management")}
            onOpenClient={(clientId) => {
              setCrmSelectedClientId(clientId);
              navigateTab("clients");
            }}
          />
        </KeepAliveTab>

        {/* -- PEDIDOS -- */}
        <KeepAliveTab active={activeTab === "orders"} id="orders">
          <div className="grid lg:grid-cols-2 gap-5 max-w-5xl">
            <div className="space-y-3">
              {/* Exportar y aviso de moneda. El aviso en dólares y el pedido cargado a mano son del portal mayorista:
                  las compras de la tienda se guardan y se muestran en pesos, y nacen en el checkout. */}
              <div className="flex items-center gap-2">
                {MODO_TIENDA === "mayorista" ? (
                  <>
                    <div className={`flex-1 flex items-start gap-2.5 rounded-xl px-4 py-3 border text-xs ${dk("bg-blue-500/8 border-blue-500/20 text-blue-300", "bg-blue-50 border-blue-200 text-blue-700")}`}>
                      <DollarSign size={13} className="mt-0.5 shrink-0" />
                      <span>
                        Mostrando importes en <strong>{currency}</strong>.
                        1 USD = <strong>{exchangeRate.rate.toLocaleString("es-AR")} ARS</strong>
                      </span>
                    </div>
                    <button
                      onClick={() => setShowCreateOrder(true)}
                      className="flex items-center gap-1.5 text-xs shrink-0 px-3 py-2 rounded-lg bg-[#2D9F6A] hover:bg-[#25835A] text-white font-semibold transition"
                    >
                      <UserPlus size={12} /> Nuevo pedido
                    </button>
                  </>
                ) : (
                  <p className={`flex-1 px-1 text-xs ${dk("text-gray-500", "text-[#737373]")}`}>Las compras se muestran en pesos, como se cobraron.</p>
                )}
                {orders.length > 0 && (
                  <button
                    onClick={() => exportOrdersCSV(orders)}
                    title="Exportar pedidos a CSV"
                    className={`flex items-center gap-1.5 text-xs shrink-0 px-3 py-2 rounded-lg border transition ${dk("text-[#737373] hover:text-white border-[#262626] hover:border-[#333] bg-[#111] hover:bg-[#1c1c1c]", "text-[#737373] hover:text-[#171717] border-[#e5e5e5] hover:border-[#d4d4d4] bg-white hover:bg-[#f5f5f5]")}`}
                  >
                    <Download size={12} /> CSV
                  </button>
                )}
              </div>

              {/* Filtros de pedidos */}
              <div className="flex gap-2 flex-wrap">
                <select
                  value={filterOrderStatus}
                  onChange={(e) => { setFilterOrderStatus(e.target.value); setOrdersPage(1); }}
                  className={`border rounded-lg px-2 py-1.5 text-xs outline-none flex-1 min-w-[120px] ${dk("bg-[#111] border-[#2a2a2a] text-gray-300", "bg-white border-[#d4d4d4] text-[#525252]")}`}
                >
                  <option value="all">Todos los estados</option>
                  <option value="pendiente_pago">Pendiente de pago</option>
                  <option value="pagado">Pagado</option>
                  <option value="preparando">Preparando</option>
                  <option value="enviado">Enviado</option>
                  <option value="entregado">Entregado</option>
                  <option value="cancelado">Cancelado</option>
                  <option value="reintegrado">Reintegrado</option>
                  <option value="vencido">Vencido</option>
                  {/* Los estados y el filtro por cliente del portal mayorista: en la tienda no hay pedidos así. */}
                  {MODO_TIENDA === "mayorista" && (
                    <>
                      <option value="pending">En revisión (mayorista)</option>
                      <option value="approved">Aprobado</option>
                      <option value="preparing">Preparando</option>
                      <option value="shipped">Enviado</option>
                      <option value="dispatched">Despachado</option>
                      <option value="delivered">Entregado</option>
                      <option value="rejected">Rechazado</option>
                    </>
                  )}
                </select>
                {MODO_TIENDA === "mayorista" && (
                  <select
                    value={filterOrderClient}
                    onChange={(e) => { setFilterOrderClient(e.target.value); setOrdersPage(1); }}
                    className={`border rounded-lg px-2 py-1.5 text-xs outline-none flex-1 min-w-[140px] ${dk("bg-[#111] border-[#2a2a2a] text-gray-300", "bg-white border-[#d4d4d4] text-[#525252]")}`}
                  >
                    <option value="all">Todos los clientes</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>{c.company_name || c.contact_name}</option>
                    ))}
                  </select>
                )}
                {(filterOrderStatus !== "all" || filterOrderClient !== "all") && (
                  <button
                    onClick={() => { setFilterOrderStatus("all"); setFilterOrderClient("all"); }}
                    className="text-xs text-gray-500 hover:text-red-400 transition px-2"
                  >
                    × Limpiar
                  </button>
                )}
              </div>

              {loadingOrders ? (
                <div className="space-y-2">
                  {Array.from({ length: 4 }).map((_, i) => <div key={i} className={`h-20 rounded-xl animate-pulse ${dk("bg-[#111]", "bg-white")}`} />)}
                </div>
              ) : orders.length === 0 ? (
                <div className="text-center py-20 text-gray-500 text-sm">No hay pedidos todavía.</div>
              ) : (() => {
                const allFiltered = orders.filter((o) => {
                  if (filterOrderStatus !== "all" && o.status !== filterOrderStatus) return false;
                  if (filterOrderClient !== "all" && o.client_id !== filterOrderClient) return false;
                  return true;
                });
                const totalPages = Math.ceil(allFiltered.length / ORDERS_PER_PAGE);
                const visibleOrders = allFiltered.slice((ordersPage - 1) * ORDERS_PER_PAGE, ordersPage * ORDERS_PER_PAGE);
                return allFiltered.length === 0 ? (
                  <div className="text-center py-12 text-gray-500 text-sm">Sin resultados para los filtros seleccionados.</div>
                ) : (
                <div className="space-y-2">
                  {visibleOrders.map((order) => (
                    <div
                      key={order.id}
                      onClick={() => setSelectedOrder(order)}
                      className={`border rounded-xl p-4 cursor-pointer transition ${
                        selectedOrder?.id === order.id
                          ? dk("border-[#333] bg-[#141414]", "border-[#2D9F6A]/30 bg-[#f0faf5]")
                          : dk("border-[#1f1f1f] bg-[#111] hover:border-[#2e2e2e] hover:bg-[#141414]", "border-[#e5e5e5] bg-white hover:border-[#d4d4d4] hover:bg-[#f9f9f9]")
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className={`text-xs font-mono font-bold ${dk("text-gray-300", "text-[#525252]")}`}>
                          {order.order_number ?? `#${String(order.id).slice(-8)}`}
                        </span>
                        <StatusBadge status={order.status} />
                      </div>
                      <p className={`text-xs ${dk("text-gray-600", "text-[#a3a3a3]")}`}>
                        {new Date(order.created_at).toLocaleDateString("es-AR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                      </p>
                      {order.origen === "tienda" && (order.status === "pendiente_pago" || order.status === "vencido") && conComprobante.has(Number(order.id)) && (
                        <p className="mt-1 text-[11px] font-bold text-[#2D9F6A]">Comprobante para revisar</p>
                      )}
                      <div className="flex justify-between items-center mt-2">
                        <span className={`text-xs ${dk("text-gray-500", "text-[#a3a3a3]")}`}>{order.products?.length} items</span>
                        {order.origen === "tienda" ? (
                          <div className="text-right">
                            <span className={`font-bold text-sm ${dk("text-white", "text-[#171717]")}`}>
                              {formatPesosDeLaTienda(order.total)}
                            </span>
                            <span className={`block text-[10px] ${dk("text-[#525252]", "text-[#a3a3a3]")}`}>
                              Tienda · {order.comprador_nombre ?? "comprador"}
                            </span>
                          </div>
                        ) : (
                        <div className="text-right">
                          <span className={`font-bold text-sm ${dk("text-white", "text-[#171717]")}`}>
                            {formatPrice(order.total)}
                          </span>
                          <span className={`block text-[10px] font-mono ${dk("text-[#525252]", "text-[#a3a3a3]")}`}>
                            ≈ {(order.total * exchangeRate.rate).toLocaleString("es-AR", { maximumFractionDigits: 0 })} ARS
                          </span>
                        </div>
                        )}
                      </div>
                    </div>
                  ))}
                  {/* Pagination */}
                  {totalPages > 1 && (
                    <div className="flex items-center justify-between pt-2">
                      <span className={`text-xs ${dk("text-[#525252]","text-[#a3a3a3]")}`}>
                        {allFiltered.length} pedidos · pág. {ordersPage} de {totalPages}
                      </span>
                      <div className="flex gap-1">
                        <button
                          disabled={ordersPage === 1}
                          onClick={() => setOrdersPage((p) => p - 1)}
                          className={`text-xs px-2.5 py-1 rounded-lg border transition disabled:opacity-30 ${dk("border-[#2a2a2a] text-[#737373] hover:text-white hover:bg-[#1c1c1c]","border-[#e5e5e5] text-[#737373] hover:bg-[#f5f5f5]")}`}
                        >
                          ← Ant.
                        </button>
                        <button
                          disabled={ordersPage === totalPages}
                          onClick={() => setOrdersPage((p) => p + 1)}
                          className={`text-xs px-2.5 py-1 rounded-lg border transition disabled:opacity-30 ${dk("border-[#2a2a2a] text-[#737373] hover:text-white hover:bg-[#1c1c1c]","border-[#e5e5e5] text-[#737373] hover:bg-[#f5f5f5]")}`}
                        >
                          Sig. →
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
            </div>

            {selectedOrder && (
              <div className={`border rounded-xl p-6 ${dk("bg-[#111] border-[#1f1f1f]", "bg-white border-[#e5e5e5]")}`}>
                <div className="flex items-center justify-between mb-1">
                  <h3 className={`font-bold font-mono ${dk("text-white", "text-[#171717]")}`}>
                    {selectedOrder.order_number ?? `#${String(selectedOrder.id).slice(-8)}`}
                  </h3>
                  <StatusBadge status={selectedOrder.status} />
                </div>
                {selectedOrder.numero_remito && (
                  <div className="flex items-center gap-3 mb-3">
                    <div className={`flex items-center gap-1.5 text-xs ${dk("text-blue-400", "text-blue-600")}`}>
                      <Truck size={11} />
                      Remito: <span className="font-mono font-bold">{selectedOrder.numero_remito}</span>
                    </div>
                    <button
                      onClick={() => {
                        void handleExportRemitoPdf();
                      }}
                      className="flex items-center gap-1 text-[10px] text-[#2D9F6A] hover:underline font-medium"
                    >
                      <Download size={11} /> Descargar PDF
                    </button>
                  </div>
                )}

                <p className={`text-xs mb-4 ${dk("text-gray-500", "text-[#737373]")}`}>
                  {new Date(selectedOrder.created_at).toLocaleDateString("es-AR", { dateStyle: "full" })}
                </p>

                {selectedOrder.origen === "tienda" ? (
                  <PedidoDeLaTienda
                    pedido={selectedOrder as unknown as PedidoDeLaTiendaFila}
                    alAcreditarElPago={(mail) => {
                      const idDelPedido = selectedOrder.id;
                      mezclarEnLaCompra(idDelPedido, { status: "pagado" });
                      if (mail) void seguirMail(idDelPedido, mail, selectedOrder.order_number ?? `#${String(idDelPedido).slice(-8)}`);
                    }}
                  />
                ) : (
                <>
                <table className="w-full text-sm mb-4">
                  <thead>
                    <tr className={`border-b ${dk("border-[#333]", "border-[#e5e5e5]")}`}>
                      <th className={`pb-2 text-left text-xs font-medium ${dk("text-gray-500", "text-[#a3a3a3]")}`}>Producto</th>
                      <th className={`pb-2 text-center text-xs font-medium ${dk("text-gray-500", "text-[#a3a3a3]")}`}>Cant.</th>
                      <th className={`pb-2 text-right text-xs font-medium ${dk("text-gray-500", "text-[#a3a3a3]")}`}>{currency}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedOrder.products?.map((p, i) => (
                      <tr key={i} className={`border-b ${dk("border-[#2a2a2a]", "border-[#f0f0f0]")}`}>
                        <td className={`py-2 ${dk("text-gray-300", "text-[#525252]")}`}>{p.name}</td>
                        <td className={`py-2 text-center ${dk("text-gray-500", "text-[#a3a3a3]")}`}>{p.quantity}</td>
                        <td className={`py-2 text-right font-semibold ${dk("text-white", "text-[#171717]")}`}>
                          {p.total_price?.toLocaleString("en-US", { minimumFractionDigits: 0 })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {selectedOrderProfitability && (
                  <div className={`mb-4 rounded-lg border px-3 py-2 ${dk("border-[#2a2a2a] bg-[#0d0d0d]", "border-[#ececec] bg-[#fafafa]")}`}>
                    <div className={`grid grid-cols-3 gap-3 text-xs ${dk("text-[#a3a3a3]", "text-[#737373]")}`}>
                      <div>
                        <p className="text-[10px] uppercase tracking-wide">Subtotal</p>
                        <p className={`mt-1 font-semibold tabular-nums ${dk("text-[#d4d4d4]", "text-[#404040]")}`}>
                          {formatPrice(selectedOrderProfitability.revenue)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wide">Margen bruto</p>
                        <p className={`mt-1 font-semibold tabular-nums ${dk("text-[#d4d4d4]", "text-[#404040]")}`}>
                          {formatPrice(selectedOrderProfitability.grossProfit)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wide">Margen %</p>
                        <p className={`mt-1 font-semibold tabular-nums ${dk("text-[#d4d4d4]", "text-[#404040]")}`}>
                          {selectedOrderProfitability.marginPct.toFixed(1)}%
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                <div className={`mb-5 pt-3 border-t ${dk("border-[#333]", "border-[#e5e5e5]")}`}>
                  <div className="flex justify-between font-bold text-base">
                    <span className={dk("text-gray-400", "text-[#737373]")}>Total</span>
                    <div className="text-right">
                      <span className="text-[#2D9F6A] font-bold text-lg">{formatPrice(selectedOrder.total)}</span>
                      {currency === "USD" && (
                        <p className={`text-[11px] font-normal font-mono mt-0.5 ${dk("text-[#525252]", "text-[#a3a3a3]")}`}>
                          ≈ {formatARS(selectedOrder.total)}
                          <span className={`ml-1.5 ${dk("text-[#3a3a3a]", "text-[#c4c4c4]")}`}>@ {exchangeRate.rate.toLocaleString("es-AR")} ARS/USD</span>
                        </p>
                      )}
                      {currency === "ARS" && (
                        <p className={`text-[11px] font-normal font-mono mt-0.5 ${dk("text-[#525252]", "text-[#a3a3a3]")}`}>
                          (Base: {formatUSD(selectedOrder.total)})
                        </p>
                      )}
                    </div>
                  </div>
                </div>
                </>
                )}

                <div className={`mb-5 p-4 rounded-xl border ${dk("bg-[#0d0d0d] border-[#1a1a1a]", "bg-[#f9f9f9] border-[#e5e5e5]")}`}>
                  <div className="flex items-center gap-2 mb-3">
                    <Truck size={14} className="text-[#2D9F6A]" />
                    <h4 className={`text-xs font-bold uppercase tracking-widest ${dk("text-gray-300", "text-[#171717]")}`}>Logística y Envío</h4>
                  </div>
                  <div className="grid grid-cols-2 gap-3 mb-3">
                    <div>
                      <label className="block text-[10px] text-gray-500 uppercase font-bold mb-1 ml-1">Transporte</label>
                      <select 
                        value={shippingProvider}
                        onChange={(e) => setShippingProvider(e.target.value)}
                        disabled={Boolean(compradaConRetiro)}
                        className={`w-full rounded-lg border px-3 py-2 text-xs outline-none disabled:opacity-70 ${dk("bg-[#111] border-[#2a2a2a] text-white", "bg-white border-[#d4d4d4] text-[#171717]")}`}
                      >
                        {/* Los valores son los que acepta la base (orders_shipping_provider_check): con otros, guardar fallaba. */}
                        <option value="">Seleccionar...</option>
                        <option value="andreani">Andreani</option>
                        <option value="oca">OCA</option>
                        <option value="entregar">Entregar</option>
                        <option value="otro">Otro transporte</option>
                        <option value="propio">Logística propia</option>
                        {/* No es un transporte de la base: con esto elegido, el botón avisa que ya se puede pasar a retirar. */}
                        {selectedOrder.origen === "tienda" && <option value={TRANSPORTE_RETIRO}>Retiro en el local</option>}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] text-gray-500 uppercase font-bold mb-1 ml-1">Guía / Tracking</label>
                      <input 
                        value={eligeRetiro ? "" : trackingNumber}
                        onChange={(e) => setTrackingNumber(e.target.value)}
                        disabled={Boolean(eligeRetiro)}
                        placeholder={eligeRetiro ? "No lleva seguimiento" : "Nro de seguimiento"}
                        className={`w-full rounded-lg border px-3 py-2 text-xs outline-none disabled:opacity-70 ${dk("bg-[#111] border-[#2a2a2a] text-white", "bg-white border-[#d4d4d4] text-[#171717]")}`}
                      />
                    </div>
                  </div>

                  {/* Retiro en el local: lo que le llega por correo al comprador cuando ya puede pasar a retirar. */}
                  {eligeRetiro && (
                    <div className={`mb-3 space-y-1 rounded-lg border px-3 py-2 text-xs ${dk("border-[#2a2a2a] bg-[#111] text-gray-300", "border-[#d4d4d4] bg-white text-[#171717]")}`}>
                      <p className="font-bold">Correo para avisar que ya puede retirar</p>
                      {motivoSinAvisoDeRetiro ? (
                        <p className={dk("text-amber-400", "text-amber-700")}>{motivoSinAvisoDeRetiro}</p>
                      ) : datosDelRetiro === "leyendo" ? (
                        <p className={dk("text-gray-400", "text-gray-600")}>Leyendo la dirección y el horario del local...</p>
                      ) : datosDelRetiro === "incompleto" ? (
                        <p className={dk("text-amber-400", "text-amber-700")}>
                          Falta cargar la dirección y el horario del local en Configuración › Envíos, en la tarjeta Retiro en el local. Sin eso no se puede avisar.
                        </p>
                      ) : datosDelRetiro === "sin_dato" ? (
                        <p className={dk("text-gray-400", "text-gray-600")}>
                          Le dice que su pedido está preparado y listo, con la dirección y el horario del local cargados en Configuración › Envíos.
                        </p>
                      ) : (
                        <>
                          <p className={dk("text-gray-400", "text-gray-600")}>Le dice que su pedido está preparado y listo, y que ya puede pasar a retirarlo.</p>
                          <p>
                            <span className="font-bold">Dónde:</span> {datosDelRetiro.direccion}
                          </p>
                          <p>
                            <span className="font-bold">Cuándo:</span> {datosDelRetiro.horario}
                          </p>
                          {datosDelRetiro.indicaciones && <p>{datosDelRetiro.indicaciones}</p>}
                          <p className={dk("text-gray-500", "text-gray-500")}>La dirección y el horario se cambian en Configuración › Envíos.</p>
                        </>
                      )}
                      {!conRetiro && !motivoSinAvisoDeRetiro && (
                        <p className={dk("text-gray-500", "text-gray-500")}>
                          Esta compra se hizo con envío: al avisar, pasa a retirarse en el local y deja de llevar transporte y seguimiento.
                        </p>
                      )}
                    </div>
                  )}

                  {/* Compras de la tienda con Andreani y número guardados: lo que informa Andreani. Se ve solo con eso guardado. */}
                  <SeguimientoAndreani
                    key={String(selectedOrder.id)}
                    pedido={selectedOrder}
                    notificar={notifyByEmail}
                    bloqueado={savingLogistics || cambiandoPaso}
                    onConsultando={setConsultandoAndreani}
                    onActualizado={mezclarEnLaCompra}
                  />

                  {/* Compras de la tienda con Entregar y código guardados: lo que dice su página de seguimiento. */}
                  <SeguimientoEntregar
                    key={`entregar-${String(selectedOrder.id)}`}
                    pedido={selectedOrder}
                    bloqueado={savingLogistics || cambiandoPaso}
                    onConsultando={setConsultandoAndreani}
                    onActualizado={mezclarEnLaCompra}
                  />

                  <div className="flex items-center gap-2 mb-4 px-1">
                    <input 
                      type="checkbox"
                      id="notify-email"
                      checked={notifyByEmail}
                      onChange={(e) => setNotifyByEmail(e.target.checked)}
                      className="rounded border-gray-300 text-[#2D9F6A] focus:ring-[#2D9F6A]"
                    />
                    <label htmlFor="notify-email" className={`text-[10px] font-bold uppercase tracking-wider cursor-pointer ${dk("text-gray-400", "text-gray-600")}`}>
                      Notificar al cliente por email
                    </label>
                  </div>

                  <button 
                    onClick={handleSaveLogistics}
                    disabled={
                      savingLogistics ||
                      cambiandoPaso ||
                      consultandoAndreani ||
                      (Boolean(eligeRetiro) && (motivoSinAvisoDeRetiro !== "" || datosDelRetiro === "leyendo" || datosDelRetiro === "incompleto"))
                    }
                    className="w-full bg-[#2D9F6A] hover:bg-[#25835A] disabled:opacity-50 text-white rounded-lg py-2 text-[11px] font-bold uppercase tracking-widest transition shadow-lg shadow-[#2D9F6A]/10"
                  >
                    {savingLogistics
                      ? "Guardando..."
                      : eligeRetiro
                        ? notifyByEmail
                          ? "Avisar que ya puede retirar"
                          : conRetiro && selectedOrder.status === "enviado"
                            ? "Guardar los datos del retiro"
                            : "Marcar como lista para retirar"
                        : seMarcaEnviadaAlGuardar
                          ? "Guardar y marcar como enviada"
                          : "Actualizar Información de Envío"}
                  </button>

                  <button 
                    onClick={async () => {
                      if (!selectedOrder) return;
                      const ok = confirm("¿Querés reenviar el mail de este estado?");
                      if (!ok) return;
                      // Compras de la tienda: el servidor reenvía el mail que corresponde al estado (pago acreditado, en camino, entregada o cancelada).
                      if (selectedOrder.origen === "tienda") {
                        try {
                          await patchOrder({ id: selectedOrder.id, reenviar_aviso: true });
                          alert("Mail reenviado al comprador.");
                        } catch (err) {
                          alert("No se pudo reenviar el mail: " + (err instanceof Error ? err.message : String(err)));
                        }
                        return;
                      }
                      {
                        const res = await EmailNotificationService.notifyOrderStatus(selectedOrder.id, selectedOrder.status);
                        if (res.success) {
                          alert("Email reenviado con éxito");
                        } else {
                          alert("Error al reenviar email: " + (res.error || res.reason));
                        }
                      }
                    }}
                    className={`w-full mt-2 border rounded-lg py-2 text-[11px] font-bold uppercase tracking-widest transition ${dk("border-[#1a1a1a] text-gray-400 hover:bg-[#1a1a1a] hover:text-white", "border-[#e5e5e5] text-gray-500 hover:bg-[#f5f5f5] hover:text-[#171717]")}`}
                  >
                    Reenviar Email (Estado Actual)
                  </button>

                  {/* Compras de la tienda: los pasos que siguen. Con un seguimiento escrito o con "Retiro en el local" elegido, ese paso lo da el botón de arriba. */}
                  {pasosQueSeOfrecen.length > 0 && (
                    <div className={`mt-3 border-t pt-3 ${dk("border-[#1a1a1a]", "border-[#e5e5e5]")}`}>
                      <p className={`mb-2 px-1 text-[10px] font-bold uppercase tracking-wider ${dk("text-gray-400", "text-gray-600")}`}>Estado de la compra</p>
                      <div className="flex flex-wrap gap-2">
                        {pasosQueSeOfrecen.map((paso) => (
                          <button
                            key={paso.estado}
                            onClick={() => void handlePasoDeLaCompra(paso)}
                            disabled={cambiandoPaso || savingLogistics}
                            className={`flex-1 border rounded-lg px-3 py-2 text-[11px] font-bold uppercase tracking-widest transition disabled:opacity-50 ${dk("border-[#1a1a1a] text-gray-300 hover:bg-[#1a1a1a] hover:text-white", "border-[#e5e5e5] text-gray-600 hover:bg-[#f5f5f5] hover:text-[#171717]")}`}
                          >
                            {cambiandoPaso ? "Guardando..." : paso.texto}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {selectedOrder.status === "pending" && (() => {
                  const phone = clients.find((c) => c.id === selectedOrder.client_id)?.phone ?? "";
                  const waMsg = encodeURIComponent(
                    `Hola! Te escribimos de Teqo sobre tu pedido #${String(selectedOrder.id).slice(-8).toUpperCase()}. ¿Podemos coordinar la confirmación?`
                  );
                  const waUrl = phone ? `https://wa.me/${phone.replace(/\D/g, "")}?text=${waMsg}` : null;
                  return (
                    <div className="space-y-2">
                      {waUrl && (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full flex items-center justify-center gap-2 bg-[#25D366]/15 text-[#25D366] border border-[#25D366]/30 rounded-lg py-2 text-sm font-semibold hover:bg-[#25D366]/25 transition"
                        >
                          <Phone size={15} /> Contactar por WhatsApp
                        </a>
                      )}
                      <div className="flex gap-3">
                        <button
                          onClick={() => updateOrderStatus(selectedOrder.id, "approved")}
                          className="flex-1 flex items-center justify-center gap-2 bg-green-500/15 text-green-400 border border-green-500/30 rounded-lg py-2 text-sm font-semibold hover:bg-green-500/25 transition"
                        >
                          <CheckCircle2 size={15} /> Aprobar
                        </button>
                        <button
                          onClick={() => updateOrderStatus(selectedOrder.id, "rejected")}
                          className="flex-1 flex items-center justify-center gap-2 bg-red-500/15 text-red-400 border border-red-500/30 rounded-lg py-2 text-sm font-semibold hover:bg-red-500/25 transition"
                        >
                          <XCircle size={15} /> Rechazar
                        </button>
                      </div>
                      {!waUrl && (
                        <p className={`text-[11px] text-center ${dk("text-[#525252]", "text-[#a3a3a3]")}`}>
                          Sin celular registrado para este cliente — no se puede enviar WhatsApp
                        </p>
                      )}
                    </div>
                  );
                })()}

                {/* -- Despacho — available when approved -- */}
                {selectedOrder.status === "approved" && (
                  <div className={`mt-4 pt-4 border-t ${dk("border-[#1f1f1f]", "border-[#e5e5e5]")} space-y-2`}>
                    <p className={`text-xs font-semibold ${dk("text-gray-400", "text-[#737373]")} uppercase tracking-wide`}>Despacho</p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Número de remito"
                        value={remitoInput}
                        onChange={(e) => setRemitoInput(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter") dispatchOrder(selectedOrder.id, remitoInput); }}
                        className={`flex-1 border rounded-lg px-3 py-2 text-sm font-mono outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#2D9F6A]/50 placeholder:text-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#2D9F6A]/50 placeholder:text-gray-400")}`}
                      />
                      <button
                        onClick={() => dispatchOrder(selectedOrder.id, remitoInput)}
                        disabled={!remitoInput.trim() || dispatchingOrder}
                        className="flex items-center gap-1.5 bg-blue-600/80 hover:bg-blue-600 text-white text-sm font-semibold px-4 rounded-lg transition disabled:opacity-40 disabled:pointer-events-none"
                      >
                        <Truck size={14} /> {dispatchingOrder ? "..." : "Despachar"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </KeepAliveTab>

        {/* -- KANBAN -- */}
        <KeepAliveTab active={activeTab === "kanban"} id="kanban">
          {(() => {
            const clientMap: Record<string, string> = {};
            clients.forEach((c) => { clientMap[c.id] = c.company_name || c.contact_name; });
            const kanbanOrders: KanbanOrder[] = rtOrders.map((o) => ({
              ...o,
              client_name: clientMap[o.client_name ?? ""] ?? o.client_name?.slice(0, 8),
            }));
            return (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className={`text-sm font-bold ${dk("text-white", "text-[#171717]")}`}>
                    Kanban de pedidos
                  </h2>
                  <span className={`text-xs ${dk("text-gray-500", "text-[#737373]")}`}>
                    {rtOrders.length} pedidos · arrastrá para cambiar estado
                  </span>
                </div>
                <OrderKanban
                  orders={kanbanOrders}
                  onStatusChange={handleKanbanStatus}
                  formatPrice={formatPrice}
                  isDark={isDark}
                />
              </div>
            );
          })()}
        </KeepAliveTab>

        {/* -- CLIENTES -- */}
        <KeepAliveTab active={activeTab === "clients"} id="clients">
          {/* En la tienda no hay clientes mayoristas con ficha: la pestaña muestra a quienes compraron. */}
          {MODO_TIENDA === "consumidor" ? (
            <CompradoresTab onVerCompra={verCompraEnPedidos} />
          ) : (
            <ClientCRM
              clients={customerProfiles}
              orders={orders}
              products={products}
              loading={loadingClients}
              isDark={isDark}
              selectedClientId={crmSelectedClientId}
              onSave={saveClientFields}
              onNewClient={() => { setShowNewClient(true); setCreateError(""); }}
              onRefreshClients={fetchClients}
              onRefreshOrders={fetchOrders}
            />
          )}

            {/* Modal nuevo cliente */}
            {showNewClient && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                <div className={`border rounded-2xl w-full max-w-md shadow-2xl shadow-black/60 ${dk("bg-[#111] border-[#1f1f1f]", "bg-white border-[#e5e5e5]")}`}>
                  <div className={`flex items-center justify-between px-6 py-4 border-b ${dk("border-[#1a1a1a]", "border-[#e5e5e5]")}`}>
                    <h3 className={`font-bold ${dk("text-white", "text-[#171717]")}`}>Nuevo Cliente</h3>
                    <button onClick={() => setShowNewClient(false)} className={`transition ${dk("text-gray-500 hover:text-white", "text-[#a3a3a3] hover:text-[#171717]")}`}>
                      <X size={18} />
                    </button>
                  </div>
                  <div className="px-6 py-5 space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="col-span-2">
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>Email *</label>
                        <input type="email" value={newClient.email}
                          onChange={(e) => setNewClient((p) => ({ ...p, email: e.target.value }))}
                          className={`w-full border rounded-lg px-3 py-2 text-sm outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4]")}`}
                          placeholder="cliente@empresa.com" />
                      </div>
                      <div className="col-span-2">
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>Contraseña *</label>
                        <div className="flex gap-2">
                          <input type="text" value={newClient.password}
                            onChange={(e) => setNewClient((p) => ({ ...p, password: e.target.value }))}
                            className={`flex-1 border rounded-lg px-3 py-2 text-sm font-mono outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040] placeholder:text-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4] placeholder:text-[#c4c4c4]")}`}
                            placeholder="Mínimo 6 caracteres" />
                          <button type="button" onClick={generatePassword}
                            className={`shrink-0 text-[#2D9F6A] text-xs font-bold px-3 rounded-lg border transition ${dk("bg-[#2a2a2a] hover:bg-[#333] border-[#333]", "bg-[#f0f0f0] hover:bg-[#e8e8e8] border-[#e5e5e5]")}`}>
                            Generar
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>Empresa</label>
                        <input type="text" value={newClient.company_name}
                          onChange={(e) => setNewClient((p) => ({ ...p, company_name: e.target.value }))}
                          className={`w-full border rounded-lg px-3 py-2 text-sm outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4]")}`}
                          placeholder="Distribuidora XYZ" />
                      </div>
                      <div>
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>Contacto</label>
                        <input type="text" value={newClient.contact_name}
                          onChange={(e) => setNewClient((p) => ({ ...p, contact_name: e.target.value }))}
                          className={`w-full border rounded-lg px-3 py-2 text-sm outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4]")}`}
                          placeholder="Juan Pérez" />
                      </div>
                      <div className="col-span-2">
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>
                          Celular <span className="font-normal opacity-60">(cód. de área + número, ej: 3411234567 · 1145678901)</span>
                        </label>
                        <input
                          type="tel"
                          value={newClient.phone}
                          onChange={(e) => {
                            const value = e.target.value.replace(/\D/g, "");
                            setNewClient((p) => ({ ...p, phone: value }));
                          }}
                          placeholder="3411234567"
                          className={`w-full border rounded-lg px-3 py-2 text-sm outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4]")}`}
                        />
                      </div>

                      <div>
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>Tipo</label>
                        <select value={newClient.client_type}
                          onChange={(e) => {
                            const t = e.target.value as ClientType;
                            setNewClient((p) => ({ ...p, client_type: t, default_margin: CLIENT_TYPE_MARGINS[t] }));
                          }}
                          className={`w-full border rounded-lg px-3 py-2 text-sm outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4]")}`}>
                          <option value="reseller">Revendedor</option>
                          <option value="mayorista">Mayorista</option>
                          <option value="empresa">Empresa</option>
                        </select>
                      </div>
                      <div>
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>Margen %</label>
                        <input type="number" min="0" max="100" value={newClient.default_margin}
                          onChange={(e) => setNewClient((p) => ({ ...p, default_margin: Number(e.target.value) }))}
                          className={`w-full border rounded-lg px-3 py-2 text-sm text-center outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4]")}`} />
                      </div>
                    </div>

                    {createError && (
                      <p className="text-xs text-red-400 bg-red-500/10 rounded-lg px-3 py-2">{createError}</p>
                    )}

                    <button
                      onClick={handleCreateClient}
                      disabled={creatingClient}
                      className="w-full bg-[#2D9F6A] hover:bg-[#25835A] text-white font-bold py-2.5 rounded-lg text-sm transition disabled:opacity-50"
                    >
                      {creatingClient ? "Creando..." : "Crear Cliente"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {showNewSeller && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                <div className={`border rounded-2xl w-full max-w-md shadow-2xl shadow-black/60 ${dk("bg-[#111] border-[#1f1f1f]", "bg-white border-[#e5e5e5]")}`}>
                  <div className={`flex items-center justify-between px-6 py-4 border-b ${dk("border-[#1a1a1a]", "border-[#e5e5e5]")}`}>
                    <h3 className={`font-bold ${dk("text-white", "text-[#171717]")}`}>Nuevo Vendedor</h3>
                    <button onClick={() => setShowNewSeller(false)} className={`transition ${dk("text-gray-500 hover:text-white", "text-[#a3a3a3] hover:text-[#171717]")}`}>
                      <X size={18} />
                    </button>
                  </div>
                  <div className="px-6 py-5 space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="col-span-2">
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>Nombre completo *</label>
                        <input type="text" value={newSeller.contact_name}
                          onChange={(e) => setNewSeller((p) => ({ ...p, contact_name: e.target.value }))}
                          className={`w-full border rounded-lg px-3 py-2 text-sm outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4]")}`}
                          placeholder="Nico Benitez" />
                      </div>
                      <div className="col-span-2">
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>Email *</label>
                        <input type="email" value={newSeller.email}
                          onChange={(e) => setNewSeller((p) => ({ ...p, email: e.target.value }))}
                          className={`w-full border rounded-lg px-3 py-2 text-sm outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4]")}`}
                          placeholder="EMAIL-DE-TEQO-A-CONFIRMAR" />
                      </div>
                      <div className="col-span-2">
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>Contraseña *</label>
                        <div className="flex gap-2">
                          <input type="text" value={newSeller.password}
                            onChange={(e) => setNewSeller((p) => ({ ...p, password: e.target.value }))}
                            className={`flex-1 border rounded-lg px-3 py-2 text-sm font-mono outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040] placeholder:text-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4] placeholder:text-[#c4c4c4]")}`}
                            placeholder="Mínimo 6 caracteres" />
                          <button type="button" onClick={generateSellerPassword}
                            className={`shrink-0 text-[#2D9F6A] text-xs font-bold px-3 rounded-lg border transition ${dk("bg-[#2a2a2a] hover:bg-[#333] border-[#333]", "bg-[#f0f0f0] hover:bg-[#e8e8e8] border-[#e5e5e5]")}`}>
                            Generar
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>Área / alias</label>
                        <input type="text" value={newSeller.company_name}
                          onChange={(e) => setNewSeller((p) => ({ ...p, company_name: e.target.value }))}
                          className={`w-full border rounded-lg px-3 py-2 text-sm outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4]")}`}
                          placeholder="Equipo comercial" />
                      </div>
                      <div>
                        <label className={`text-xs mb-1 block ${dk("text-gray-400", "text-[#737373]")}`}>Celular</label>
                        <input
                          type="tel"
                          value={newSeller.phone}
                          onChange={(e) => {
                            const value = e.target.value.replace(/\D/g, "");
                            setNewSeller((p) => ({ ...p, phone: value }));
                          }}
                          placeholder="3411234567"
                          className={`w-full border rounded-lg px-3 py-2 text-sm outline-none transition ${dk("bg-[#0d0d0d] border-[#262626] text-white focus:border-[#404040]", "bg-[#f5f5f5] border-[#e5e5e5] text-[#171717] focus:border-[#d4d4d4]")}`}
                        />
                      </div>
                    </div>

                    {sellerCreateError && (
                      <p className="text-xs text-red-400 bg-red-500/10 rounded-lg px-3 py-2">{sellerCreateError}</p>
                    )}

                    <button
                      onClick={handleCreateSeller}
                      disabled={creatingSeller}
                      className="w-full bg-[#2D9F6A] hover:bg-[#25835A] text-white font-bold py-2.5 rounded-lg text-sm transition disabled:opacity-50"
                    >
                      {creatingSeller ? "Creando..." : "Crear Vendedor"}
                    </button>
                  </div>
                </div>
              </div>
            )}


        </KeepAliveTab>

        {/* -- PROVEEDORES -- */}
        <KeepAliveTab active={activeTab === "exception_inbox"} id="exception_inbox">
          <ExceptionInboxTab
            isDark={isDark}
            orders={orders}
            clients={clients}
            onOpenTab={(tab) => navigateTab(tab as Tab)}
          />
        </KeepAliveTab>

        <KeepAliveTab active={activeTab === "registration_requests"} id="registration_requests">
          <RegistrationRequestsTab />
        </KeepAliveTab>

        <KeepAliveTab active={activeTab === "users_permissions"} id="users_permissions">
          <UsersPermissionsTab
            isDark={isDark}
            clients={clients}
            onRefresh={fetchClients}
          />
        </KeepAliveTab>

        <KeepAliveTab active={activeTab === "approvals"} id="approvals">
          <ApprovalsTab
            isDark={isDark}
            orders={orders}
            clients={clients}
            approverLabel={session?.user.email ?? "Admin"}
            onApproveOrder={(orderId, payload) => updateOrderStatus(orderId, "approved", payload)}
            onRejectOrder={(orderId, payload) => updateOrderStatus(orderId, "rejected", payload)}
            onOpenTab={(tab) => navigateTab(tab as Tab)}
          />
        </KeepAliveTab>

        <AdminCommercialTabs
          activeTab={activeTab}
          isDark={isDark}
          userId={userId}
          products={products}
          orders={orders}
          clients={clients}
          categoryNames={categoryNames}
          invoiceSearchItems={invoiceSearchItems}
          formatPrice={formatPrice}
          onNavigateTab={navigateTab}
          onProductsRefresh={fetchProducts}
          isAdmin={Boolean(isAdmin)}
          onVerCompra={verCompraEnPedidos}
          onOpinionesCambiaron={actualizarOpinionesParaRevisar}
        />
      </ErrorBoundary>

      {/* -- Create order modal -- */}
      {showCreateOrder && (
        <CreateOrderModal
          clients={clients}
          products={products}
          isDark={isDark}
          onClose={() => setShowCreateOrder(false)}
          onCreated={fetchOrders}
        />
      )}
    </AdminLayout>
  );
};

export default Admin;










