import { FotoDeProducto } from "@/components/tienda/FotoDeProducto";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Minus, Plus } from "lucide-react";
import { SumasPuntos } from "@/components/tienda/SumasPuntos";
import { Tienda } from "@/components/tienda/Tienda";
import { Cuotas } from "@/components/tienda/Precio";
import { Bloque, EncabezadoDeSeccion } from "@/components/tienda/Seccion";
import { ChipsDeDatos, EstadoDeStock, GrillaProductos } from "@/components/tienda/TarjetaProducto";
import { FilaDeServicio } from "@/components/tienda/ArmadorPartes";
import { alternarServicio, cambiarCantidad, quitarDelCarrito, reponerEnElCarrito } from "@/lib/tienda/carrito";
import { useCarritoDetallado } from "@/lib/tienda/carritoDetallado";
import { imagenPrincipal, rutaDelProducto, seVende, type ProductoPublico } from "@/lib/tienda/catalogo";
import { fechaLarga } from "@/lib/tienda/preventa";
import { marcarBarraDeCompra } from "@/lib/tienda/barrasFijas";
import { formatearPesos } from "@/lib/tienda/dinero";
import { useEsCelular, useLugarEnPantalla } from "@/lib/tienda/pantalla";
import { cotizarEnvio, resumenDelEnvio, type CotizacionDeEnvio } from "@/lib/tienda/envios";
import { datosClave } from "@/lib/tienda/ficha";
import { MEDIO_CON_CUOTAS, nombreCortoDeMedio, precioConMedio } from "@/lib/tienda/precios";
import { olvidarRecordatorio, retomarCarrito } from "@/lib/tienda/recordatorio";
import { complementosDe } from "@/lib/tienda/sugerencias";
import { tomarEnlaceDelCarrito } from "@/lib/tienda/tokenDeCompra";
import { usarSeo } from "@/lib/tienda/seo";
import { cn } from "@/lib/utils";

const PASOS = ["Carrito", "Tus datos", "Envío", "Pago"];

function Pasos() {
  return (
    // En el celular los cuatro nombres no entran en una fila y quedaban cortados ("Car…", "Tus …"): el paso actual
    // muestra su nombre y los demás solo el número (el nombre sigue estando para quien usa lector de pantalla).
    <ol aria-label="Pasos de la compra" className="flex gap-1.5 sm:grid sm:grid-cols-4 sm:gap-2">
      {PASOS.map((paso, i) => {
        const actual = i === 0;
        return (
          <li
            key={paso}
            aria-current={actual ? "step" : undefined}
            className={cn(
              "flex h-10 min-w-0 items-center gap-1.5 rounded-xl border bg-card px-2 text-xs sm:h-[52px] sm:gap-2.5 sm:px-3.5 sm:text-[15px]",
              actual ? "flex-1 border-foreground font-bold" : "border-border text-muted-foreground",
            )}
          >
            <span
              className={cn(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs sm:h-7 sm:w-7 sm:text-sm",
                actual ? "bg-primary text-primary-foreground" : "border border-input",
              )}
            >
              {i + 1}
            </span>
            <span className={cn(actual ? "truncate" : "sr-only sm:not-sr-only sm:truncate")}>{paso}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Los enlaces del recordatorio por email: retomar el carrito guardado o borrarlo. Devuelve qué decirle a la persona. */
function useEnlaceDelEmail(): string | null {
  const [aviso, setAviso] = useState<string | null>(null);
  useEffect(() => {
    const enlace = tomarEnlaceDelCarrito();
    if (!enlace) return;
    if (enlace.accion === "olvidar") {
      olvidarRecordatorio(enlace.token)
        .then((habia) =>
          setAviso(
            habia
              ? "Borramos tu email y el carrito que teníamos guardado. Por 90 días no te mandamos recordatorios de carritos, aunque marques la casilla."
              : "No hay ningún carrito guardado con ese enlace: puede que ya lo hayamos borrado.",
          ),
        )
        .catch(() => setAviso("No pudimos borrar el carrito guardado. Probá de nuevo desde el enlace del email."));
      return;
    }
    retomarCarrito(enlace.token)
      .then(({ productos, servicios, sin_stock }) => {
        reponerEnElCarrito(productos.map((p) => ({ productoId: p.producto_id, slug: p.slug, cantidad: p.cantidad })), servicios);
        if (sin_stock > 0) setAviso(sin_stock === 1 ? "Un producto de tu carrito ya no está disponible." : `${sin_stock} productos de tu carrito ya no están disponibles.`);
      })
      .catch(() => setAviso("Ese carrito ya no está guardado. Si lo armaste en otro dispositivo, buscá los productos de nuevo."));
  }, []);
  return aviso;
}

function AvisoDelEmail({ texto }: { texto: string | null }) {
  return texto ? (
    <p role="status" className="rounded-2xl border border-border bg-secondary p-4 text-sm">
      {texto}
    </p>
  ) : null;
}

export default function Carrito() {
  usarSeo("Carrito");
  const avisoDelEmail = useEnlaceDelEmail();
  const { lineas, unidades, subtotal, medios, subtotalPorMedio, pcCompleta, serviciosOfrecidos, serviciosElegidos, itemsDeEnvio, claveDeEnvio, cargando, problemas, listoParaComprar, preventaFecha } =
    useCarritoDetallado();
  const [envio, setEnvio] = useState<CotizacionDeEnvio | null>(null);
  const [medio, setMedio] = useState<string>("transferencia");
  const [sugeridos, setSugeridos] = useState<ProductoPublico[]>([]);
  // En el celular el botón del resumen queda más de dos pantallas abajo: mientras no se ve, el total y el botón van
  // fijos al pie. Se avisa como barra de compra para que el botón de WhatsApp suba y no la tape.
  const celular = useEsCelular();
  const botonDelResumen = useRef<HTMLAnchorElement>(null);
  const { fueraDeVista } = useLugarEnPantalla(botonDelResumen);
  const conBarra = celular && fueraDeVista && lineas.length > 0 && !cargando;

  useEffect(() => {
    marcarBarraDeCompra(conBarra);
  }, [conBarra]);
  useEffect(() => () => marcarBarraDeCompra(false), []);

  useEffect(() => {
    if (lineas.length === 0 || cargando) {
      setEnvio(null);
      return;
    }
    let cancelado = false;
    cotizarEnvio(itemsDeEnvio, subtotal)
      .then((c) => {
        if (!cancelado) setEnvio(c);
      })
      .catch(() => {
        if (!cancelado) setEnvio(null);
      });
    return () => {
      cancelado = true;
    };
  }, [lineas.length, cargando, claveDeEnvio, subtotal]); // eslint-disable-line react-hooks/exhaustive-deps

  const productosDelCarrito = useMemo(() => lineas.map((l) => l.producto).filter((p): p is ProductoPublico => Boolean(p)), [lineas]);
  const claveProductos = productosDelCarrito.map((p) => p.id).join(",");

  useEffect(() => {
    if (productosDelCarrito.length === 0) {
      setSugeridos([]);
      return;
    }
    let cancelado = false;
    complementosDe(productosDelCarrito, 4)
      .then((lista) => {
        if (!cancelado) setSugeridos(lista);
      })
      .catch(() => {
        if (!cancelado) setSugeridos([]);
      });
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveProductos]);

  if (lineas.length === 0) {
    return (
      <Tienda>
        <div className="container mx-auto flex flex-col gap-6 px-4 py-10">
          <Pasos />
          <AvisoDelEmail texto={avisoDelEmail} />
          <div className="flex flex-col items-center gap-3.5 rounded-2xl border border-border bg-card p-10 text-center">
            <h1 className="text-xl font-bold">Tu carrito está vacío</h1>
            <p className="text-[15px] text-muted-foreground">Mirá los destacados de la semana o buscá por modelo.</p>
            <Link to="/" className="flex h-12 items-center rounded-xl bg-primary px-6 font-bold text-primary-foreground hover:bg-primary/90">
              Ver destacados
            </Link>
          </div>
        </div>
      </Tienda>
    );
  }

  const costoEnvio = envio?.disponible ? (envio.precio ?? 0) : null;
  // Cada medio tiene su precio (transferencia y Mercado Pago llevan recargos distintos); el envío es el mismo.
  const medioActual = medios.some((m) => m.id === medio) ? medio : (medios[0]?.id ?? medio);
  const medioElegido = medios.find((m) => m.id === medioActual) ?? null;
  const subtotalDelMedio = subtotalPorMedio[medioActual] ?? subtotal;
  const total = subtotalDelMedio + (costoEnvio ?? 0);
  const resumenEnvio = resumenDelEnvio(envio, preventaFecha !== null);
  const textoEnvio = resumenEnvio.costo;
  // Lo que se cotiza según el destino todavía no está en el total: el carrito lo dice en vez de prometer que "el
  // total que ves acá es el que vas a pagar".
  const faltaElEnvio = envio !== null && !resumenEnvio.costoFirme;
  const notaDelEnvio =
    envio === null
      ? "A domicilio, a todo el país salvo Tierra del Fuego."
      : faltaElEnvio
        ? "El costo y el plazo dependen del destino: los ves en el paso del envío, antes de pagar. El total de acá todavía no lo incluye."
        : resumenEnvio.igualEnTodoElPais
          ? "Un solo servicio, el mismo para todos los destinos. El total que ves acá es el que vas a pagar."
          : "El total que ves acá es el que vas a pagar. El plazo lo ves en el paso del envío.";

  return (
    <Tienda>
      <div className="container mx-auto flex flex-col gap-7 px-4 pb-6 pt-6">
        <Pasos />
        <AvisoDelEmail texto={avisoDelEmail} />
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
          <h1 className="font-display text-[36px] font-bold uppercase leading-none md:text-[40px]">Carrito</h1>
          <span className="text-[15px] text-muted-foreground">{unidades === 1 ? "1 producto" : `${unidades} productos`}</span>
        </div>

        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          <section aria-label="Productos del carrito" className="flex min-w-0 flex-1 flex-col gap-4">
            <ul className="overflow-hidden rounded-2xl border border-border bg-card">
              {lineas.map(({ linea, producto }) => {
                const foto = producto ? imagenPrincipal(producto) : null;
                return (
                  <li key={linea.productoId} className="flex flex-wrap items-center gap-4 border-b border-border px-5 py-[18px]">
                    <Link
                      to={producto ? rutaDelProducto(producto) : "#"}
                      className="flex h-[104px] w-[104px] shrink-0 items-center justify-center rounded-xl bg-placa-foto"
                    >
                      {foto && <FotoDeProducto src={foto} className="max-h-[88px] max-w-[88px] object-contain mix-blend-multiply" />}
                    </Link>
                    <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-1.5">
                      {producto ? (
                        <>
                          {producto.marca && <p className="font-display text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">{producto.marca}</p>}
                          <Link to={rutaDelProducto(producto)} className="text-[15px] font-medium leading-snug hover:underline">
                            {producto.nombre}
                          </Link>
                          <ChipsDeDatos datos={datosClave(producto, 3)} />
                          {seVende(producto) ? <EstadoDeStock producto={producto} /> : <p className="text-sm text-danger">Sin stock: sacalo del carrito para seguir.</p>}
                        </>
                      ) : (
                        <p className="font-medium text-muted-foreground">{cargando ? "Cargando" : "Este producto ya no está en la tienda"}</p>
                      )}
                      <button
                        type="button"
                        onClick={() => quitarDelCarrito(linea.productoId)}
                        className="self-start py-1.5 text-[13px] text-muted-foreground underline hover:text-foreground"
                      >
                        Quitar
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-5">
                      <div className="flex h-11 items-center overflow-hidden rounded-xl border border-input">
                        <button
                          type="button"
                          aria-label="Una unidad menos"
                          onClick={() => cambiarCantidad(linea.productoId, linea.cantidad - 1)}
                          className="flex h-11 w-10 items-center justify-center hover:bg-secondary"
                        >
                          <Minus className="h-4 w-4" aria-hidden />
                        </button>
                        <span aria-live="polite" className="w-8 text-center font-bold tabular-nums">
                          {linea.cantidad}
                        </span>
                        <button
                          type="button"
                          aria-label="Una unidad más"
                          onClick={() => cambiarCantidad(linea.productoId, linea.cantidad + 1)}
                          className="flex h-11 w-10 items-center justify-center hover:bg-secondary"
                        >
                          <Plus className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                      {producto && precioConMedio(producto, medioActual) !== null && (
                        <div className="flex min-w-[120px] flex-col items-end">
                          <span className="text-xl font-bold tabular-nums">{formatearPesos((precioConMedio(producto, medioActual) ?? 0) * linea.cantidad)}</span>
                          <span className="text-xs text-muted-foreground">
                            {linea.cantidad > 1 ? `${formatearPesos(precioConMedio(producto, medioActual) ?? 0)} c/u` : "Precio final"}
                          </span>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
              <li className="flex flex-wrap justify-between gap-2 px-5 py-3.5 text-sm">
                <Link to="/" className="font-bold hover:underline">
                  ← Seguir comprando
                </Link>
                <span className="text-muted-foreground">Precios finales con IVA incluido.</span>
              </li>
            </ul>

            {serviciosOfrecidos.length > 0 && (
              <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card px-5 py-[18px]">
                <div>
                  <p className="text-[15px] font-bold">Servicios</p>
                  <p className="text-[13px] text-muted-foreground">
                    {pcCompleta ? "Tenés una PC completa en el carrito: te la podemos armar y dejar lista para usar." : "Sumalos a tu compra."}
                  </p>
                </div>
                <ul className="flex flex-col gap-2">
                  {serviciosOfrecidos.map((s) => (
                    <FilaDeServicio key={s.id} servicio={s} elegido={serviciosElegidos.some((e) => e.id === s.id)} onAlternar={() => alternarServicio(s.id)} />
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-col gap-2 rounded-2xl border border-border bg-card px-5 py-[18px]">
              <p className="text-[15px] font-bold">Envío a domicilio</p>
              <div className="flex items-center justify-between gap-3 rounded-xl bg-background px-3.5 py-3 text-sm">
                <span>{resumenEnvio.plazo}</span>
                <strong className="whitespace-nowrap tabular-nums">{textoEnvio}</strong>
              </div>
              <p className="text-[13px] text-muted-foreground">{notaDelEnvio}</p>
            </div>
          </section>

          <aside aria-label="Resumen de la compra" className="flex w-full flex-col gap-3.5 rounded-2xl border border-border bg-card p-[22px] lg:sticky lg:top-6 lg:w-[360px] lg:shrink-0">
            <p className="font-display text-lg font-bold uppercase tracking-[0.06em]">Resumen</p>
            {medios.length > 1 && (
              <div role="radiogroup" aria-label="Cómo vas a pagar" className={cn("grid gap-1.5 rounded-xl bg-background p-1", medios.length >= 3 ? "grid-cols-3" : "grid-cols-2")}>
                {medios.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={medioActual === m.id}
                    onClick={() => setMedio(m.id)}
                    className={cn(
                      "flex flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 py-2 text-center transition-colors",
                      medioActual === m.id ? "bg-foreground text-background" : "hover:bg-secondary",
                    )}
                  >
                    {/* En el celular va un punto más chico: "Transferencia" no entraba en su casillero. */}
                    <span className="text-xs font-bold leading-tight sm:text-sm">{nombreCortoDeMedio(m)}</span>
                    <span className={cn("text-xs tabular-nums", medioActual === m.id ? "text-background/80" : "text-muted-foreground")}>
                      {formatearPesos((subtotalPorMedio[m.id] ?? subtotal) + (costoEnvio ?? 0))}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-col gap-2.5 text-[15px]">
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground">Productos ({unidades})</span>
                <span className="tabular-nums">{formatearPesos(subtotalDelMedio)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground">Envío</span>
                <span className="tabular-nums">{textoEnvio}</span>
              </div>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3.5">
              <span className="font-bold">{faltaElEnvio ? "Total sin envío" : "Total"}</span>
              <span className="text-[30px] font-bold tracking-[-0.02em] tabular-nums">{formatearPesos(total)}</span>
            </div>
            {medioActual === MEDIO_CON_CUOTAS ? (
              <Cuotas monto={total} />
            ) : medioActual === "mercadopago" ? (
              <p className="text-[13px] leading-relaxed text-muted-foreground">Pagás en Mercado Pago con débito, crédito en 1 pago o dinero en cuenta.</p>
            ) : (
              <p className="text-[13px] leading-relaxed text-muted-foreground">Al confirmar te damos los datos de la cuenta. El pedido se prepara cuando se acredita la transferencia.</p>
            )}
            <SumasPuntos monto={subtotalDelMedio} />
            {preventaFecha && (
              <p className="rounded-xl border border-foreground bg-secondary p-3 text-sm">
                <strong className="font-bold">Tu carrito lleva productos en preventa.</strong> El pedido se despacha completo desde el {fechaLarga(preventaFecha)}.
              </p>
            )}
            {problemas.length > 0 && (
              <ul className="flex flex-col gap-1 rounded-xl bg-error-fondo p-3 text-sm text-danger">
                {problemas.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
            <Link
              ref={botonDelResumen}
              to={listoParaComprar ? `/checkout?medio=${medioActual}` : "#"}
              aria-disabled={!listoParaComprar}
              className={cn(
                "flex h-[52px] items-center justify-center rounded-xl text-base font-bold",
                listoParaComprar ? "bg-primary text-primary-foreground hover:bg-primary/90" : "pointer-events-none bg-secondary text-muted-foreground",
              )}
            >
              Iniciar la compra
            </Link>
            <ul className="flex flex-col gap-2 text-[13px] text-muted-foreground">
              <li>Sin registro: comprás como invitado y seguís el pedido con tu mail.</li>
              <li>No vemos ni guardamos los datos de tu tarjeta.</li>
              <li>10 días para arrepentirte desde que lo recibís.</li>
            </ul>
          </aside>
        </div>

        {celular && (
          <div
            role="region"
            aria-label="Iniciar la compra"
            aria-hidden={!conBarra || undefined}
            className={cn(
              "fixed inset-x-0 bottom-[var(--alto-del-aviso-de-cookies,0px)] z-40 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] shadow-[0_-12px_32px_rgba(0,0,0,0.12)] transition-[transform,visibility] duration-200",
              conBarra ? "visible translate-y-0" : "invisible translate-y-full",
            )}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <p className="flex min-w-0 flex-col">
                <span className="truncate text-xs text-muted-foreground">
                  {faltaElEnvio ? "Total sin envío" : "Total"}
                  {medioElegido ? ` · ${nombreCortoDeMedio(medioElegido)}` : ""}
                </span>
                <span className="text-xl font-bold leading-tight tabular-nums">{formatearPesos(total)}</span>
              </p>
              <Link
                to={listoParaComprar ? `/checkout?medio=${medioActual}` : "#"}
                aria-disabled={!listoParaComprar}
                tabIndex={conBarra ? undefined : -1}
                className={cn(
                  "flex h-12 shrink-0 items-center rounded-xl px-5 font-bold",
                  listoParaComprar ? "bg-primary text-primary-foreground hover:bg-primary/90" : "pointer-events-none bg-secondary text-muted-foreground",
                )}
              >
                Iniciar la compra
              </Link>
            </div>
          </div>
        )}

        {sugeridos.length > 0 && (
          <Bloque etiqueta="Completá el setup" className="px-0 pt-3">
            <EncabezadoDeSeccion titulo="Completá el setup" bajada="Van bien con lo que tenés en el carrito." />
            <GrillaProductos productos={sugeridos} columnas="cuatro" />
          </Bloque>
        )}
      </div>
    </Tienda>
  );
}
