import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { leerCostosDelPedido } from "@/lib/api/costosDelPedido";
import { supabase } from "@/lib/supabase";
import { esFecha, fechaLarga, hoyEnArgentina } from "@/lib/tienda/preventa";
import { IVA_GENERAL, costoDeLaLinea, costoDelEnvio, cuentasDelPedido, esDeMercadoPago, type CostosReales, type DetalleDelEnvio, type LineaDeLaTienda } from "@/lib/panel/cuentasDelPedido";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import type { MailAlComprador } from "@/lib/api/mailsDelPanel";
import { ComprobanteDelPedido } from "./ComprobanteDelPedido";
import { EditarCostosDelPedido } from "./EditarCostosDelPedido";
import { OpinionDelPedido } from "./OpinionDelPedido";

/**
 * El detalle de una compra de la tienda en el panel, en pesos: qué se vendió y a qué proveedor se le compra, el costo
 * de cada producto, el costo del envío, la comisión de Mercado Pago y la ganancia bruta que queda. Solo para el panel:
 * el costo y el margen nunca salen por la API pública. Las cuentas son las mismas que usa el tablero
 * (src/lib/panel/cuentasDelPedido.ts). El administrador puede cargar lo que pagó de verdad por el envío y los productos.
 */

export interface PedidoDeLaTiendaFila {
  id: string | number;
  order_number?: string | null;
  status: string;
  total: number;
  subtotal?: number | null;
  shipping_cost?: number | null;
  discount_amount?: number | null;
  payment_method?: string | null;
  comprador_nombre?: string | null;
  comprador_email?: string | null;
  comprador_telefono?: string | null;
  comprador_documento?: string | null;
  shipping_address?: string | null;
  envio_detalle?: DetalleDelEnvio | null;
  /** Compra en preventa: desde qué día se despacha, la fecha que aceptó quien compró. */
  preventa_fecha?: string | null;
  products: LineaDeLaTienda[];
}

interface PagoDelPedido {
  proveedor: string;
  estado: string;
  cuotas: number | null;
  detalle: { comision?: number | null; neto_recibido?: number | null } | null;
}

const MEDIOS: Record<string, string> = {
  mercadopago: "Mercado Pago en 1 pago",
  mercadopago_cuotas: "Mercado Pago en cuotas sin interés",
  transferencia: "Transferencia",
  mobbex: "Mobbex",
  openpay: "Openpay",
};
const ESTADOS_DE_PAGO: Record<string, string> = {
  pendiente: "pendiente",
  aprobado: "acreditado",
  rechazado: "rechazado",
  cancelado: "cancelado",
  reintegrado: "reintegrado",
  vencido: "vencido",
};

const pesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const fmt = (n: number) => pesos.format(Math.round(n));
const porcentaje = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });

export function PedidoDeLaTienda({
  pedido,
  alAcreditarElPago,
}: {
  pedido: PedidoDeLaTiendaFila;
  /** Se confirmó la transferencia desde el resumen: la compra quedó pagada. Lleva el mail que le está saliendo al comprador. */
  alAcreditarElPago?: (mail?: MailAlComprador) => void;
}) {
  const [pago, setPago] = useState<PagoDelPedido | null>(null);
  const [proveedores, setProveedores] = useState<Map<number, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [costos, setCostos] = useState<CostosReales | null>(null);
  /** Hasta leer los costos cargados no se deja editar: guardar encima los borraría. */
  const [costosLeidos, setCostosLeidos] = useState(false);
  const [editando, setEditando] = useState(false);
  const { isAdmin } = useAuth();

  const lineas = useMemo(() => (Array.isArray(pedido.products) ? pedido.products : []), [pedido.products]);

  useEffect(() => {
    let cancelado = false;
    setError(null);
    setPago(null);
    const ids = lineas.filter((l) => typeof l.product_id === "number" && !l.proveedor).map((l) => l.product_id as number);
    Promise.all([
      supabase.from("pagos").select("proveedor, estado, cuotas, detalle").eq("order_id", Number(pedido.id)).order("id", { ascending: false }).limit(1),
      ids.length
        ? supabase.from("product_suppliers").select("product_id, is_preferred, active, cost_price, suppliers(name)").in("product_id", ids)
        : Promise.resolve({ data: [], error: null }),
    ])
      .then(([pagos, sup]) => {
        if (cancelado) return;
        if (pagos.error) throw new Error(pagos.error.message);
        if (sup.error) throw new Error(sup.error.message);
        setPago(((pagos.data ?? [])[0] as PagoDelPedido | undefined) ?? null);
        // El preferido; si ninguno está marcado, el activo más barato (muchos productos tienen un solo mayorista).
        type Fila = { product_id: number; is_preferred: boolean | null; active: boolean | null; cost_price: number | null; suppliers: { name: string } | Array<{ name: string }> | null };
        const puntaje = (f: Fila) => (f.is_preferred ? 0 : f.active !== false ? 1 : 2);
        const mejor = new Map<number, Fila>();
        for (const f of (sup.data ?? []) as Fila[]) {
          const actual = mejor.get(f.product_id);
          if (!actual || puntaje(f) < puntaje(actual) || (puntaje(f) === puntaje(actual) && Number(f.cost_price ?? Infinity) < Number(actual.cost_price ?? Infinity))) {
            mejor.set(f.product_id, f);
          }
        }
        const mapa = new Map<number, string>();
        for (const [productoId, f] of mejor) {
          const s = Array.isArray(f.suppliers) ? f.suppliers[0] : f.suppliers;
          if (s?.name) mapa.set(productoId, s.name);
        }
        setProveedores(mapa);
      })
      .catch((e: unknown) => {
        if (!cancelado) setError(e instanceof Error ? e.message : "No se pudieron leer el pago y los proveedores.");
      });
    return () => {
      cancelado = true;
    };
  }, [pedido.id, pedido.status, lineas]);

  useEffect(() => {
    let cancelado = false;
    setCostos(null);
    setCostosLeidos(false);
    setEditando(false);
    if (!isAdmin) return;
    leerCostosDelPedido(Number(pedido.id))
      .then((leidos) => {
        if (cancelado) return;
        setCostos(leidos);
        setCostosLeidos(true);
      })
      .catch((e: unknown) => {
        if (!cancelado) setError(e instanceof Error ? e.message : "No se pudieron leer los costos cargados.");
      });
    return () => {
      cancelado = true;
    };
  }, [pedido.id, isAdmin]);

  const paraCuentas = useMemo(() => ({ ...pedido, products: lineas }), [pedido, lineas]);
  const cuentas = useMemo(() => cuentasDelPedido(paraCuentas, pago?.detalle?.comision, costos), [paraCuentas, pago, costos]);
  const envioAlVender = costoDelEnvio(pedido);

  const medio = MEDIOS[pedido.payment_method ?? ""] ?? pedido.payment_method ?? "Sin dato";
  const estadoDelPago = pago ? (ESTADOS_DE_PAGO[pago.estado] ?? pago.estado) : null;
  const esMercadoPago = esDeMercadoPago(pedido.payment_method);
  const preventa = esFecha(pedido.preventa_fecha) ? pedido.preventa_fecha : null;
  const preventaAtrasada = preventa !== null && preventa < hoyEnArgentina() && ["pagado", "preparando"].includes(pedido.status);
  // Con retiro en el local, el detalle trae en "sucursal" dónde y cuándo se retira, un dato por renglón.
  const retira = pedido.envio_detalle?.opcion === "local";
  const dondeRetira = retira
    ? (pedido.envio_detalle?.sucursal ?? "")
        .split("\n")
        .map((renglon) => renglon.trim())
        .filter(Boolean)
    : [];

  return (
    <div className="mb-5 space-y-4 text-sm">
      {preventa && (
        <p className="rounded-xl border border-border bg-secondary/40 p-3 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">Compra en preventa.</span> {retira ? "Se prepara" : "Se despacha"} completa desde el {fechaLarga(preventa)}: es la fecha que aceptó quien compró.
          {preventaAtrasada && <span className="font-semibold text-danger"> Esa fecha ya pasó y la compra sigue sin {retira ? "estar lista para retirar" : "despachar"}.</span>}
        </p>
      )}
      <div className="grid gap-3 rounded-xl border border-border bg-secondary/40 p-3 text-xs sm:grid-cols-2">
        <div className="space-y-0.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Comprador</p>
          <p className="font-semibold text-foreground">{pedido.comprador_nombre ?? "Sin nombre"}</p>
          <p className="text-muted-foreground">{[pedido.comprador_email, pedido.comprador_telefono].filter(Boolean).join(" · ")}</p>
          {pedido.comprador_documento && <p className="text-muted-foreground">DNI/CUIT {pedido.comprador_documento}</p>}
        </div>
        <div className="space-y-0.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{retira ? "Pago y retiro" : "Pago y envío"}</p>
          <p className="font-semibold text-foreground">
            {medio}
            {estadoDelPago ? ` · ${estadoDelPago}` : ""}
            {pago?.cuotas && pago.cuotas > 1 ? ` · ${pago.cuotas} cuotas` : ""}
          </p>
          <p className="text-muted-foreground">
            {retira
              ? `Retira en el local: ${dondeRetira[0] ?? "sin dato"}`
              : pedido.envio_detalle?.opcion === "sucursal"
                ? `Retira en sucursal: ${pedido.envio_detalle.sucursal ?? "sin dato"}`
                : (pedido.shipping_address ?? "Sin dirección")}
          </p>
          {dondeRetira.slice(1).map((renglon) => (
            <p key={renglon} className="text-muted-foreground">
              {renglon}
            </p>
          ))}
          {pedido.envio_detalle?.transporte && <p className="text-muted-foreground">Transporte: {pedido.envio_detalle.transporte}</p>}
        </div>
      </div>

      {/* El comprobante de la transferencia y el botón para dejarla pagada. Aparte del resto: si esto falla, el resumen se sigue viendo. */}
      <ErrorBoundary key={String(pedido.id)} fallback={<></>}>
        <ComprobanteDelPedido pedido={pedido} alAcreditar={alAcreditarElPago} />
      </ErrorBoundary>

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="pb-2 font-medium">Producto</th>
              <th className="pb-2 font-medium">Proveedor</th>
              <th className="pb-2 text-center font-medium">Cant.</th>
              <th className="pb-2 text-right font-medium">Costo c/IVA</th>
              <th className="pb-2 text-right font-medium">Precio c/IVA</th>
            </tr>
          </thead>
          <tbody>
            {lineas.map((l, i) => {
              const iva = Number(l.iva_rate ?? 21) / 100;
              const costo = costoDeLaLinea(l, costos);
              const precio = (l.precio_final ?? Number(l.unit_price) * (1 + iva)) * l.quantity;
              const proveedor = l.servicio_id ? "Servicio de Teqo" : (l.proveedor ?? (l.product_id ? proveedores.get(l.product_id) : undefined) ?? "Sin proveedor");
              return (
                <tr key={`${l.product_id ?? l.servicio_id ?? "l"}-${i}`} className="border-b border-border/60 align-top">
                  <td className="py-2 pr-2 text-foreground">
                    {l.name}
                    {l.sku ? <span className="block text-[10px] text-muted-foreground">SKU {l.sku}</span> : null}
                  </td>
                  <td className="py-2 pr-2 text-muted-foreground">{proveedor}</td>
                  <td className="py-2 text-center text-muted-foreground">{l.quantity}</td>
                  <td className="py-2 text-right tabular-nums text-foreground">
                    {costo.unitarioConIva === null ? "Sin costo" : fmt(costo.unitarioConIva * l.quantity)}
                    {costo.esReal && (
                      <span className="block text-[10px] text-muted-foreground">al vender {costo.originalConIva === null ? "sin dato" : fmt(costo.originalConIva * l.quantity)}</span>
                    )}
                  </td>
                  <td className="py-2 text-right font-semibold tabular-nums text-foreground">{fmt(precio)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editando && (
        <EditarCostosDelPedido
          orderId={Number(pedido.id)}
          pedido={paraCuentas}
          comision={pago?.detalle?.comision}
          costos={costos}
          onGuardado={setCostos}
          onCerrar={() => setEditando(false)}
        />
      )}

      <div className="rounded-xl border border-border">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <th className="px-3 py-2 text-left font-medium">Cuentas de la compra</th>
              <th className="px-3 py-2 text-right font-medium">Con IVA</th>
              <th className="px-3 py-2 text-right font-medium">Sin IVA</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            <tr className="border-b border-border/60">
              <td className="px-3 py-2 text-foreground">
                Cobrado al cliente
                {Number(pedido.shipping_cost ?? 0) > 0 || Number(pedido.discount_amount ?? 0) > 0 ? (
                  <span className="block text-[10px] text-muted-foreground">
                    {[
                      Number(pedido.shipping_cost ?? 0) > 0 ? `envío ${fmt(Number(pedido.shipping_cost))}` : null,
                      Number(pedido.discount_amount ?? 0) > 0 ? `descuento ${fmt(Number(pedido.discount_amount))}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                ) : null}
              </td>
              <td className="px-3 py-2 text-right font-semibold text-foreground">{fmt(cuentas.cobrado)}</td>
              <td className="px-3 py-2 text-right text-muted-foreground">{fmt(cuentas.cobradoNeto)}</td>
            </tr>
            <tr className="border-b border-border/60">
              <td className="px-3 py-2 text-foreground">
                Costo de los productos
                {cuentas.sinCosto > 0 && <span className="block text-[10px] text-muted-foreground">{cuentas.sinCosto} línea(s) sin costo cargado</span>}
              </td>
              <td className="px-3 py-2 text-right text-foreground">−{fmt(cuentas.costoConIva)}</td>
              <td className="px-3 py-2 text-right text-muted-foreground">−{fmt(cuentas.costoNeto)}</td>
            </tr>
            <tr className="border-b border-border/60">
              <td className="px-3 py-2 text-foreground">
                Costo del envío
                <span className="block text-[10px] text-muted-foreground">
                  {cuentas.envio.origen}
                  {costos && costos.envioConIva !== null && envioAlVender.monto !== null ? ` · al vender ${fmt(envioAlVender.monto)}` : ""}
                </span>
              </td>
              <td className="px-3 py-2 text-right text-foreground">{cuentas.envio.monto === null ? "Sin dato" : `−${fmt(cuentas.envio.monto)}`}</td>
              <td className="px-3 py-2 text-right text-muted-foreground">{cuentas.envio.monto === null ? "" : `−${fmt(cuentas.envio.monto / (1 + IVA_GENERAL))}`}</td>
            </tr>
            {esMercadoPago && (
              <tr className="border-b border-border/60">
                <td className="px-3 py-2 text-foreground">
                  Comisión de Mercado Pago
                  <span className="block text-[10px] text-muted-foreground">
                    {cuentas.comision === null ? "Se ve cuando se acredita el pago" : "la que informó Mercado Pago, con las cuotas sin interés"}
                  </span>
                </td>
                <td className="px-3 py-2 text-right text-foreground">{cuentas.comision === null ? "Pendiente" : `−${fmt(cuentas.comision)}`}</td>
                <td className="px-3 py-2 text-right text-muted-foreground">{cuentas.comision === null ? "" : `−${fmt(cuentas.comision / (1 + IVA_GENERAL))}`}</td>
              </tr>
            )}
            <tr>
              <td className="px-3 py-2.5 font-bold text-foreground">
                Ganancia bruta
                {cuentas.margen !== null && <span className="block text-[10px] font-normal text-muted-foreground">{porcentaje.format(cuentas.margen)} % de lo cobrado sin IVA</span>}
                {esMercadoPago && cuentas.comision === null && <span className="block text-[10px] font-normal text-muted-foreground">antes de la comisión de Mercado Pago</span>}
              </td>
              <td className={`px-3 py-2.5 text-right font-bold ${cuentas.gananciaConIva < 0 ? "text-danger" : "text-foreground"}`}>{fmt(cuentas.gananciaConIva)}</td>
              <td className={`px-3 py-2.5 text-right font-bold ${cuentas.gananciaNeta < 0 ? "text-danger" : "text-foreground"}`}>{fmt(cuentas.gananciaNeta)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {isAdmin && !editando && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button type="button" size="sm" variant="outline" disabled={!costosLeidos} onClick={() => setEditando(true)}>
            Editar costos
          </Button>
          {costos?.nota && <p className="text-xs text-muted-foreground">Nota de los costos: {costos.nota}</p>}
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        La ganancia sin IVA es la que queda después de pagar el IVA de la diferencia. No descuenta Ingresos Brutos ni Ganancias. El costo de cada producto
        se guardó con el dólar del día de la compra{lineas[0]?.dolar ? ` ($ ${Number(lineas[0].dolar).toLocaleString("es-AR")})` : ""}.
      </p>
      {error && <p className="text-xs text-danger">{error}</p>}

      {/* El enlace para opinar, para mandarlo sin esperar el mail de los 10 días. Aparte del resto: si esto falla, el resumen se sigue viendo. */}
      <ErrorBoundary key={`opinion-${String(pedido.id)}`} fallback={<></>}>
        <OpinionDelPedido pedido={pedido} />
      </ErrorBoundary>
    </div>
  );
}
