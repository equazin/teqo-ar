import { AlertTriangle, Banknote, CalendarClock, FileText, FlaskConical, Package, PackageCheck, RotateCcw, ShoppingCart, Star, Tag, Truck, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Tab } from "@/components/admin/layout/adminNavConfig";
import { listaEnPalabras, mayoristasPorEstado, type ResumenDelTablero } from "@/lib/api/tablero";
import { contar, pesos } from "@/lib/panel/formatos";
import { haceCuanto } from "@/lib/panel/periodos";
import { DIAS_PARA_RECUPERAR_UNA_COMPRA, DIAS_PARA_REVISAR_LA_ENTREGA, type PedidosEnCurso } from "@/lib/panel/ventas";
import { Tarjeta, Vacio } from "./piezas";

interface Pendiente {
  clave: string;
  icono: LucideIcon;
  titulo: string;
  detalle: string;
  destino: Tab;
  boton: string;
  /** Algo que anda mal, no solo trabajo por hacer. */
  alerta?: boolean;
}

/** La sincronización corre como mínimo a las 9 y a las 18: pasado este tiempo sin terminar, se perdió más de una corrida. */
const HORAS_SIN_SINCRONIZAR = 26;

/** "La más vieja se pagó hace 3 h." Sin fecha no dice nada. */
function desdeCuando(inicio: string, fecha: string | null, ahora: Date): string {
  const hace = haceCuanto(fecha, ahora);
  return hace ? `${inicio} ${hace}.` : "";
}

function armarPendientes(enCurso: PedidosEnCurso, resumen: ResumenDelTablero | null, ahora: Date, opinionesParaRevisar = 0, preventasAtrasadas = 0): Pendiente[] {
  const pendientes: Pendiente[] = [];
  // Primero lo que ya se le prometió a alguien y no se cumplió. Tampoco viene del resumen del tablero.
  if (preventasAtrasadas > 0) {
    pendientes.push({
      clave: "preventas-atrasadas",
      icono: CalendarClock,
      titulo: contar(preventasAtrasadas, "compra en preventa pasó la fecha prometida", "compras en preventa pasaron la fecha prometida"),
      detalle: "Siguen sin despachar. Conviene avisarle a quien compró.",
      destino: "preventa",
      boton: "Ir a Preventa",
      alerta: true,
    });
  }
  const { esperandoTransferencia, pagados, enPreparacion, enCaminoSinAviso, vencidasHacePoco, sinFactura } = enCurso;

  if (esperandoTransferencia.cantidad > 0) {
    pendientes.push({
      clave: "transferencias",
      icono: Banknote,
      titulo: contar(esperandoTransferencia.cantidad, "transferencia por confirmar", "transferencias por confirmar"),
      detalle: `${pesos(esperandoTransferencia.total)} en espera. ${desdeCuando("El pedido más viejo se hizo", esperandoTransferencia.masViejo, ahora)}`.trim(),
      destino: "pagos",
      boton: "Ir a Pagos",
    });
  }
  if (pagados.cantidad > 0) {
    pendientes.push({
      clave: "pagados",
      icono: Package,
      titulo: contar(pagados.cantidad, "compra pagada para preparar", "compras pagadas para preparar"),
      detalle: desdeCuando("La más vieja se pagó", pagados.masViejo, ahora) || "Ya están cobradas.",
      destino: "orders",
      boton: "Ir a Pedidos",
    });
  }
  if (enPreparacion.cantidad > 0) {
    pendientes.push({
      clave: "preparacion",
      icono: Truck,
      titulo: contar(enPreparacion.cantidad, "compra en preparación sin despachar", "compras en preparación sin despachar"),
      detalle: desdeCuando("La más vieja pasó a preparación", enPreparacion.masViejo, ahora) || "Todavía no se despacharon.",
      destino: "orders",
      boton: "Ir a Pedidos",
    });
  }
  if (enCaminoSinAviso.cantidad > 0) {
    const transportes = listaEnPalabras(enCaminoSinAviso.transportes);
    pendientes.push({
      clave: "entregas-sin-aviso",
      icono: PackageCheck,
      titulo: contar(
        enCaminoSinAviso.cantidad,
        `compra despachada hace más de ${DIAS_PARA_REVISAR_LA_ENTREGA} días, sin aviso de entrega`,
        `compras despachadas hace más de ${DIAS_PARA_REVISAR_LA_ENTREGA} días, sin aviso de entrega`,
      ),
      detalle: [
        `${transportes ? `Van con ${transportes} y nada` : "Nada"} avisa cuando llegan: mirá el seguimiento y, si ya llegaron, marcalas entregadas en el pedido.`,
        desdeCuando("La más vieja salió", enCaminoSinAviso.masViejo, ahora),
      ]
        .filter(Boolean)
        .join(" "),
      destino: "orders",
      boton: "Ir a Pedidos",
    });
  }
  if (vencidasHacePoco.cantidad > 0) {
    pendientes.push({
      clave: "vencidas",
      icono: ShoppingCart,
      titulo: contar(vencidasHacePoco.cantidad, "compra venció sin pagar", "compras vencieron sin pagar"),
      detalle: `${pesos(vencidasHacePoco.total)} en los últimos ${DIAS_PARA_RECUPERAR_UNA_COMPRA} días. Desde ahí les mandás un recordatorio o les escribís por WhatsApp.`,
      destino: "sin_terminar",
      boton: "Ver",
    });
  }
  if (sinFactura.cantidad > 0) {
    pendientes.push({
      clave: "facturas",
      icono: FileText,
      titulo: contar(sinFactura.cantidad, "compra pagada sin factura", "compras pagadas sin factura"),
      detalle: "El PDF de la factura se sube en Pagos, en Facturas de la tienda.",
      destino: "pagos",
      boton: "Ir a Pagos",
    });
  }
  // Las opiniones no vienen del resumen del tablero: el número lo lee el tablero aparte, así que va antes del corte.
  if (opinionesParaRevisar > 0) {
    pendientes.push({
      clave: "opiniones",
      icono: Star,
      titulo: contar(opinionesParaRevisar, "opinión para revisar", "opiniones para revisar"),
      detalle: "Esperan que las publiques u ocultes.",
      destino: "opiniones",
      boton: "Ver",
    });
  }
  if (!resumen) return pendientes;

  if (resumen.arrepentimientosAbiertos > 0) {
    pendientes.push({
      clave: "arrepentimientos",
      icono: RotateCcw,
      titulo: contar(resumen.arrepentimientosAbiertos, "pedido de arrepentimiento sin cerrar", "pedidos de arrepentimiento sin cerrar"),
      detalle: "Esperan una respuesta.",
      destino: "arrepentimientos",
      boton: "Ver",
    });
  }

  const sincronizacion = resumen.sincronizacion;
  const { conFalla, sinCredenciales } = mayoristasPorEstado(sincronizacion);
  const horasSinCorrer = sincronizacion?.termino ? (ahora.getTime() - new Date(sincronizacion.termino).getTime()) / 3_600_000 : null;
  if (conFalla.length > 0) {
    pendientes.push({
      clave: "sincronizacion-falla",
      icono: AlertTriangle,
      titulo: `La última sincronización con ${listaEnPalabras(conFalla)} no terminó bien`,
      detalle: conFalla.length === 1 ? "Los costos y el stock de ese mayorista pueden estar desactualizados." : "Los costos y el stock de esos mayoristas pueden estar desactualizados.",
      destino: "dolar",
      boton: "Revisar",
      alerta: true,
    });
  }
  if (sinCredenciales.length > 0) {
    pendientes.push({
      clave: "sincronizacion-sin-credenciales",
      icono: AlertTriangle,
      titulo: `Faltan las credenciales de ${listaEnPalabras(sinCredenciales)} en Vercel`,
      detalle: "Sin ellas no se actualizan sus costos ni su stock. Si no vas a usarlo, apagalo en Dólar y margen.",
      destino: "dolar",
      boton: "Revisar",
      alerta: true,
    });
  }
  if (conFalla.length === 0 && sinCredenciales.length === 0 && horasSinCorrer !== null && horasSinCorrer > HORAS_SIN_SINCRONIZAR) {
    pendientes.push({
      clave: "sincronizacion-vieja",
      icono: AlertTriangle,
      titulo: `Los costos y el stock no se sincronizan ${haceCuanto(sincronizacion?.termino, ahora)}`,
      detalle: "La sincronización con los mayoristas corre sola varias veces por día.",
      destino: "dolar",
      boton: "Revisar",
      alerta: true,
    });
  }

  if (resumen.catalogo.sinPrecio > 0) {
    pendientes.push({
      clave: "sin-precio",
      icono: Tag,
      titulo: contar(resumen.catalogo.sinPrecio, "producto publicado sin precio", "productos publicados sin precio"),
      detalle: "Sin precio no se pueden comprar.",
      destino: "products",
      boton: "Ir a Productos",
      alerta: true,
    });
  }
  if (resumen.catalogo.dePrueba > 0) {
    pendientes.push({
      clave: "producto-de-prueba",
      icono: FlaskConical,
      titulo: resumen.catalogo.dePrueba === 1 ? "Hay un producto de prueba publicado" : `Hay ${resumen.catalogo.dePrueba} productos de prueba publicados`,
      detalle: "No sale en los buscadores, pero cualquiera con el enlace lo puede comprar. Despublicalo cuando termines de probar.",
      destino: "products",
      boton: "Ir a Productos",
    });
  }
  return pendientes;
}

/** Lo que está esperando una acción ahora, sin importar el período elegido. */
export function ParaHacer({
  enCurso,
  resumen,
  ahora,
  onIr,
  className,
  opinionesParaRevisar = 0,
  preventasAtrasadas = 0,
}: {
  enCurso: PedidosEnCurso;
  resumen: ResumenDelTablero | null;
  ahora: Date;
  onIr: (tab: Tab) => void;
  className?: string;
  /** Opiniones de compras que esperan que se publiquen u oculten. */
  opinionesParaRevisar?: number;
  /** Compras en preventa que pasaron la fecha de despacho prometida y siguen sin despachar. */
  preventasAtrasadas?: number;
}) {
  const pendientes = armarPendientes(enCurso, resumen, ahora, opinionesParaRevisar, preventasAtrasadas);
  return (
    <Tarjeta titulo="Para hacer" detalle={pendientes.length > 0 ? "Lo que está esperando una acción." : undefined} className={className}>
      {pendientes.length === 0 ? (
        <Vacio>No hay nada pendiente.</Vacio>
      ) : (
        <ul className="divide-y divide-border/70">
          {pendientes.map(({ clave, icono: Icono, titulo, detalle, destino, boton, alerta }) => (
            <li key={clave} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
              <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", alerta ? "bg-danger-soft text-danger" : "bg-secondary text-foreground")}>
                <Icono size={16} aria-hidden />
              </span>
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-sm font-bold text-foreground">{titulo}</p>
                <p className="text-xs text-muted-foreground">{detalle}</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => onIr(destino)}>
                {boton}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}
