import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { ComprobanteDeTransferencia } from "@/components/tienda/ComprobanteDeTransferencia";
import { Tienda } from "@/components/tienda/Tienda";
import { NoEncontrado } from "@/components/tienda/NoEncontrado";
import { EstadoDelEnvio } from "@/components/tienda/EstadoDelEnvio";
import { ExtrasDeLaCompra } from "@/components/tienda/ExtrasDeLaCompra";
import { ResumenDeCompra } from "@/components/tienda/ResumenDeCompra";
import { reponerEnElCarrito } from "@/lib/tienda/carrito";
import { formatearPesos } from "@/lib/tienda/dinero";
import { crearPreferencia, datosDeTransferencia, nombreDelNumeroDeCuenta, type DatosDeTransferencia } from "@/lib/tienda/pagos";
import { obtenerPedido, type PedidoPublico } from "@/lib/tienda/pedidos";
import { esFecha, fechaLarga } from "@/lib/tienda/preventa";
import { medirCompra } from "@/lib/tienda/medicion";
import { CUOTAS_SIN_INTERES, esCobroEnLinea, proveedorEnLinea } from "@/lib/tienda/precios";
import { usarSeo } from "@/lib/tienda/seo";
import { tokenGuardado } from "@/lib/tienda/tokenDeCompra";

const formatoFechaHora = new Intl.DateTimeFormat("es-AR", { dateStyle: "long", timeStyle: "short" });

/** El título acompaña al estado: una compra cancelada, reintegrada o vencida no se agradece como si siguiera en pie. */
const TITULO_DEL_ESTADO: Record<string, string> = {
  pagado: "Pago acreditado",
  cancelado: "Compra cancelada",
  reintegrado: "Compra cancelada",
  vencido: "Compra vencida",
};

const CAJA_DE_AVISO = "rounded-2xl border border-border bg-secondary p-6 text-sm text-muted-foreground";

/** Mercado Pago, Mobbex u Openpay: el comprador paga en la página del proveedor y vuelve a la compra. */
function PagarEnLinea({ pedido, token, vuelta }: { pedido: PedidoPublico; token: string; vuelta: string | null }) {
  const proveedor = proveedorEnLinea(pedido.medio_pago) ?? "Mercado Pago";
  const [yendo, setYendo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pagar() {
    setYendo(true);
    setError(null);
    try {
      window.location.href = await crearPreferencia(pedido.id, token);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : `No se pudo abrir ${proveedor}.`);
      setYendo(false);
    }
  }

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-secondary p-6">
      <p className="font-bold">Falta pagar {formatearPesos(pedido.total)}</p>
      {vuelta === "exito" || vuelta === "pendiente" ? (
        <p className="text-sm text-muted-foreground">
          Estamos confirmando el pago con {proveedor}. Cuando se acredite, esta página y tu email lo van a mostrar. Si ya pagaste, no vuelvas a pagar.
        </p>
      ) : vuelta === "fallo" ? (
        <p className="text-sm text-muted-foreground">El pago no se completó. Podés intentar de nuevo con otra tarjeta o medio.</p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {pedido.medio_pago === "mercadopago_cuotas"
            ? `Pagás en Mercado Pago con tarjeta de crédito, en ${CUOTAS_SIN_INTERES} cuotas sin interés, y volvés a la tienda.`
            : pedido.medio_pago === "mercadopago"
              ? "Pagás en Mercado Pago con débito, crédito en 1 pago o dinero en cuenta, y volvés a la tienda."
              : `Pagás en ${proveedor} con tarjeta de débito o crédito y volvés a la tienda.`}
        </p>
      )}
      {pedido.vence_en && vuelta !== "exito" && vuelta !== "pendiente" && (
        <p className="text-sm text-muted-foreground">
          Tenés tiempo para pagar hasta el {formatoFechaHora.format(new Date(pedido.vence_en))}; después la compra vence y liberamos el stock.
        </p>
      )}
      {vuelta !== "exito" && (
        <Button size="lg" onClick={pagar} disabled={yendo}>
          {yendo ? `Abriendo ${proveedor}` : `Pagar con ${proveedor}`}
        </Button>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

function PagarPorTransferencia({ pedido, token }: { pedido: PedidoPublico; token: string }) {
  const [datos, setDatos] = useState<DatosDeTransferencia | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    datosDeTransferencia(pedido.id, token)
      .then(setDatos)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "No se pudieron cargar los datos."));
  }, [pedido.id, token]);

  const cuenta = datos?.cuenta;
  const sinDatos = !cuenta || !cuenta.cbu;

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-secondary p-6">
      <p className="font-bold">Transferí {formatearPesos(pedido.total)}</p>
      {error ? (
        <p className="text-sm text-danger">{error}</p>
      ) : !datos ? (
        <p className="text-sm text-muted-foreground">Cargando los datos de la cuenta</p>
      ) : sinDatos ? (
        <p className="text-sm text-muted-foreground">Los datos de la cuenta están a confirmar: te los mandamos por email apenas estén.</p>
      ) : (
        <dl className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-6">
          <dt className="text-muted-foreground">Titular</dt>
          <dd>{cuenta.titular ?? "[A CONFIRMAR]"}</dd>
          <dt className="text-muted-foreground">CUIT</dt>
          <dd className="tabular-nums">{cuenta.cuit ?? "[A CONFIRMAR]"}</dd>
          <dt className="text-muted-foreground">Banco</dt>
          <dd>{cuenta.banco ?? "[A CONFIRMAR]"}</dd>
          <dt className="text-muted-foreground">{nombreDelNumeroDeCuenta(cuenta.cbu)}</dt>
          <dd className="font-mono tabular-nums">{cuenta.cbu}</dd>
          {cuenta.alias && (
            <>
              <dt className="text-muted-foreground">Alias</dt>
              <dd className="font-mono">{cuenta.alias}</dd>
            </>
          )}
        </dl>
      )}
      <p className="text-sm text-muted-foreground">
        Poné el número {pedido.numero} como referencia. Cuando se acredite te avisamos por email
        {esFecha(pedido.preventa_fecha) ? `: es una compra en preventa y se ${pedido.envio_opcion === "local" ? "prepara" : "despacha"} desde el ${fechaLarga(pedido.preventa_fecha)}.` : " y empezamos a preparar el pedido."}
        {/* La hora termina en "p. m.": sin el punto final propio, para que no queden dos seguidos. */}
        {datos?.vence_en ? ` Tenés tiempo hasta el ${formatoFechaHora.format(new Date(datos.vence_en)).replace(/\.$/, "")}.` : ""}
      </p>
    </div>
  );
}

/** Una compra que venció o se canceló sin pagar: vuelve a poner sus productos en el carrito, con los precios de hoy. */
function ArmarDeNuevo({ pedido }: { pedido: PedidoPublico }) {
  const navegar = useNavigate();
  const lineas = pedido.items.flatMap((i) => (i.producto_id && i.slug ? [{ productoId: i.producto_id, slug: i.slug, cantidad: i.cantidad }] : []));
  const servicios = pedido.items.flatMap((i) => (i.servicio_id ? [i.servicio_id] : []));
  if (lineas.length === 0) return null;
  return (
    <div className="mt-4 space-y-2">
      <Button
        size="lg"
        onClick={() => {
          reponerEnElCarrito(lineas, servicios);
          navegar("/carrito");
        }}
      >
        Armar la compra de nuevo
      </Button>
      <p>Los productos vuelven a tu carrito con el precio y el stock de este momento.</p>
    </div>
  );
}

export default function Compra() {
  const { id = "" } = useParams<{ id: string }>();
  const [parametros] = useSearchParams();
  const token = parametros.get("t") ?? tokenGuardado(id) ?? "";
  // Mercado Pago y Openpay vuelven con ?pago=exito|pendiente|fallo; Mobbex suma su propio status (200 es aprobado,
  // 0 es que el comprador volvió sin pagar).
  const estadoDeMobbex = parametros.get("status");
  const vuelta = parametros.get("pago") ?? (estadoDeMobbex === null ? null : estadoDeMobbex === "200" ? "exito" : estadoDeMobbex === "0" || Number(estadoDeMobbex) >= 400 ? "fallo" : "pendiente");
  const [pedido, setPedido] = useState<PedidoPublico | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  usarSeo(pedido ? `Compra ${pedido.numero}` : "Tu compra");

  const acceso = useMemo(() => ({ id: Number(id), token }), [id, token]);
  // El transporte informó algo nuevo: se vuelve a cargar la compra.
  const recargar = useCallback(() => {
    obtenerPedido(acceso.id, acceso.token)
      .then((p) => p && setPedido(p))
      .catch(() => undefined);
  }, [acceso]);

  useEffect(() => {
    if (pedido) medirCompra(pedido, acceso.token);
  }, [pedido, acceso.token]);

  // Al volver con "atrás" (por ejemplo desde Mercado Pago) el navegador puede restaurar la página tal como quedó:
  // se recarga para mostrar el estado real de la compra.
  useEffect(() => {
    const alMostrar = (evento: PageTransitionEvent) => {
      if (evento.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", alMostrar);
    return () => window.removeEventListener("pageshow", alMostrar);
  }, []);

  useEffect(() => {
    const numero = Number(id);
    if (!Number.isInteger(numero) || !token) {
      setCargando(false);
      return;
    }
    let cancelado = false;
    let intentos = 0;
    let reloj: ReturnType<typeof setTimeout> | undefined;

    const cargar = () => {
      obtenerPedido(numero, token)
        .then((p) => {
          if (cancelado) return;
          setPedido(p);
          // Al volver de Mercado Pago, el aviso puede tardar unos segundos: se vuelve a mirar hasta un minuto.
          if (p && p.estado === "pendiente_pago" && (vuelta === "exito" || vuelta === "pendiente") && intentos < 12) {
            intentos += 1;
            reloj = setTimeout(cargar, 5_000);
          }
        })
        .catch((e: unknown) => {
          if (!cancelado) setError(e instanceof Error ? e.message : "No se pudo cargar la compra.");
        })
        .finally(() => {
          if (!cancelado) setCargando(false);
        });
    };
    cargar();
    return () => {
      cancelado = true;
      if (reloj) clearTimeout(reloj);
    };
  }, [id, token, vuelta]);

  if (cargando) {
    return (
      <Tienda>
        <p className="container mx-auto px-4 py-24 text-muted-foreground">Cargando tu compra</p>
      </Tienda>
    );
  }

  if (error || !pedido) {
    return (
      <Tienda>
        <NoEncontrado titulo="No encontramos esta compra" detalle={error ?? "El enlace puede estar incompleto. Probá buscarla con tu email y el número de pedido."} />
        <div className="container mx-auto px-4 pb-16">
          <Button asChild variant="outline">
            <Link to="/seguimiento">Buscar mi compra</Link>
          </Button>
        </div>
      </Tienda>
    );
  }

  return (
    <Tienda>
      <div className="container mx-auto space-y-6 px-4 py-8">
        <div className="space-y-2">
          <h1 className="text-[40px] font-bold leading-[44px] tracking-[-1px]">{TITULO_DEL_ESTADO[pedido.estado] ?? "Gracias por tu compra"}</h1>
          <p className="text-muted-foreground">
            Te mandamos el detalle a {pedido.comprador.email}. Guardá este enlace o entrá a{" "}
            <Link to="/cuenta" className="underline">
              Mi cuenta
            </Link>{" "}
            con ese email para volver a verla.
          </p>
        </div>
        {pedido.estado === "pendiente_pago" && esCobroEnLinea(pedido.medio_pago) && <PagarEnLinea pedido={pedido} token={token} vuelta={vuelta} />}
        {pedido.estado === "pendiente_pago" && pedido.medio_pago === "transferencia" && <PagarPorTransferencia pedido={pedido} token={token} />}
        {pedido.estado === "vencido" && (
          <div className={CAJA_DE_AVISO}>
            {esCobroEnLinea(pedido.medio_pago)
              ? "Venció el plazo para pagar y liberamos el stock. Si lo seguís queriendo, hacé la compra de nuevo. Si ya pagaste, no vuelvas a pagar: respondé el email de la compra y lo revisamos."
              : "Venció el plazo para pagar y liberamos el stock. Si ya transferiste, cargá el comprobante acá abajo y lo revisamos."}
            <ArmarDeNuevo pedido={pedido} />
          </div>
        )}
        {/* El comprobante de la transferencia. Aparte del resto: si esto falla, los datos para transferir se siguen viendo. */}
        {pedido.medio_pago === "transferencia" && (pedido.estado === "pendiente_pago" || pedido.estado === "vencido") && (
          <ErrorBoundary fallback={<></>}>
            <ComprobanteDeTransferencia pedidoId={pedido.id} token={token} />
          </ErrorBoundary>
        )}
        {/* Reintegrada: la compra no llegó a salir, se canceló y la plata ya volvió (por ejemplo, el proveedor se quedó sin stock). */}
        {pedido.estado === "reintegrado" && (
          <div className={CAJA_DE_AVISO}>
            {esCobroEnLinea(pedido.medio_pago)
              ? `Cancelamos esta compra y te devolvimos la plata por ${proveedorEnLinea(pedido.medio_pago)}, al mismo medio con el que pagaste. Cuándo la ves acreditada depende de ${proveedorEnLinea(pedido.medio_pago)} y de tu banco o tarjeta. El detalle está en el email del reintegro; si tenés dudas, respondelo.`
              : "Cancelamos esta compra y te devolvimos la plata por transferencia bancaria. El detalle está en el email del reintegro; si tenés dudas, respondelo."}
          </div>
        )}
        {pedido.estado === "cancelado" && (
          <div className={CAJA_DE_AVISO}>
            {pedido.pagado_en
              ? "Esta compra quedó cancelada. Como ya estaba paga, te devolvemos el dinero por el mismo medio con el que pagaste. Te avisamos cuando esté hecho."
              : "Esta compra quedó cancelada. Si la seguís queriendo, hacé la compra de nuevo. Si ya habías pagado, respondé el email de la compra y lo revisamos."}
            {!pedido.pagado_en && <ArmarDeNuevo pedido={pedido} />}
          </div>
        )}
        <EstadoDelEnvio pedido={pedido} acceso={acceso} alActualizar={recargar} />
        <ExtrasDeLaCompra pedido={pedido} token={token} />
        <ResumenDeCompra pedido={pedido} />
      </div>
    </Tienda>
  );
}
