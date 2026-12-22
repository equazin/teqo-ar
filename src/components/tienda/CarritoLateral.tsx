import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import * as Dialogo from "@radix-ui/react-dialog";
import { Check, X } from "lucide-react";
import { FotoDeProducto } from "@/components/tienda/FotoDeProducto";
import { agregarSinAviso } from "@/components/tienda/TarjetaProducto";
import { cerrarAvisoDelCarrito, useAvisoDelCarrito, type AvisoDelCarrito } from "@/lib/tienda/avisoDelCarrito";
import { imagenPrincipal, rutaDelProducto, type ProductoPublico } from "@/lib/tienda/catalogo";
import { useCarritoDetallado } from "@/lib/tienda/carritoDetallado";
import { formatearPesos } from "@/lib/tienda/dinero";
import { cotizarEnvio, resumenDelEnvio, type CotizacionDeEnvio } from "@/lib/tienda/envios";
import { fechaLarga } from "@/lib/tienda/preventa";
import { CUOTAS_SIN_INTERES, MEDIO_CON_CUOTAS, medioEnFrase, preciosDe, valorDeLaCuota } from "@/lib/tienda/precios";
import { useEsCelular } from "@/lib/tienda/pantalla";
import { complementosDe } from "@/lib/tienda/sugerencias";
import { cn } from "@/lib/utils";

const SUGERIDOS = 3;

function Sugerido({ producto, enElCarrito }: { producto: ProductoPublico; enElCarrito: boolean }) {
  const foto = imagenPrincipal(producto);
  const principal = preciosDe(producto)[0];
  return (
    <li className="flex items-center gap-3 border-t border-border py-3">
      <Link to={rutaDelProducto(producto)} className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-placa-foto">
        {foto && <FotoDeProducto src={foto} alt="" loading="lazy" className="h-12 w-12 object-contain mix-blend-multiply" />}
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Link to={rutaDelProducto(producto)} className="line-clamp-2 text-[13px] leading-snug hover:underline">
          {producto.nombre}
        </Link>
        {principal?.precio !== null && principal?.precio !== undefined && (
          <p className="text-[13px]">
            <span className="font-bold tabular-nums">{formatearPesos(principal.precio)}</span>{" "}
            <span className="text-xs text-muted-foreground">con {medioEnFrase(principal)}</span>
          </p>
        )}
      </div>
      <button
        type="button"
        disabled={enElCarrito}
        onClick={() => agregarSinAviso(producto)}
        aria-label={enElCarrito ? `${producto.nombre}, en el carrito` : `Agregar ${producto.nombre} al carrito`}
        className={cn(
          "flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[13px] font-bold transition-colors",
          enElCarrito ? "border-success text-success" : "border-input hover:bg-secondary",
        )}
      >
        {enElCarrito && <Check className="h-4 w-4" aria-hidden />}
        {enElCarrito ? "Agregado" : "Agregar"}
      </button>
    </li>
  );
}

/** Lo de adentro del panel: se arma recién al abrirlo, así el carrito y el envío no se leen en cada página. */
function Contenido({ aviso }: { aviso: AvisoDelCarrito }) {
  const { lineas, unidades, subtotal, medios, subtotalPorMedio, itemsDeEnvio, claveDeEnvio, cargando, listoParaComprar, preventaFecha } = useCarritoDetallado();
  const [envio, setEnvio] = useState<CotizacionDeEnvio | null>(null);
  const [sugeridos, setSugeridos] = useState<ProductoPublico[] | null>(null);
  const { producto, cantidad } = aviso;

  useEffect(() => {
    if (lineas.length === 0 || cargando) return;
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

  // Lo que va bien con el producto agregado ("Completá el setup"), sin lo que ya está en el carrito.
  useEffect(() => {
    let cancelado = false;
    setSugeridos(null);
    complementosDe([{ id: producto.id, categoria_slug: producto.categoria_slug ?? null }], SUGERIDOS + 2)
      .then((lista) => {
        if (!cancelado) setSugeridos(lista);
      })
      .catch(() => {
        if (!cancelado) setSugeridos([]);
      });
    return () => {
      cancelado = true;
    };
  }, [producto.id, producto.categoria_slug]);

  const enElCarrito = useMemo(() => new Set(lineas.map(({ linea }) => linea.productoId)), [lineas]);
  // Los sugeridos se eligen una vez: si se agrega uno, queda en la lista marcado como agregado en vez de desaparecer.
  const [yaEstaban] = useState(() => enElCarrito);
  const aMostrar = (sugeridos ?? []).filter((s) => !yaEstaban.has(s.id)).slice(0, SUGERIDOS);

  const foto = imagenPrincipal({ imagen: producto.imagen ?? null, imagenes: producto.imagenes ?? [] });
  const principal = medios[0];
  const subtotalPrincipal = principal ? (subtotalPorMedio[principal.id] ?? subtotal) : subtotal;
  const subtotalEnCuotas = subtotalPorMedio[MEDIO_CON_CUOTAS];
  const resumen = resumenDelEnvio(envio, preventaFecha !== null);
  // El total suma el envío solo si su costo ya se sabe; si depende del destino, se muestra el subtotal y se dice.
  const costoEnvio = envio?.disponible && resumen.costoFirme ? (envio.precio ?? 0) : null;
  const conEnvio = costoEnvio !== null;
  const total = subtotalPrincipal + (costoEnvio ?? 0);
  const totalEnCuotas = subtotalEnCuotas !== undefined ? subtotalEnCuotas + (costoEnvio ?? 0) : null;
  const leyendo = cargando || subtotal === 0;

  return (
    <div className="flex flex-col gap-4 overflow-y-auto overscroll-contain px-5 pb-5">
      <div className="flex items-center gap-3.5">
        <span className="flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-placa-foto">
          {foto && <FotoDeProducto src={foto} alt="" className="h-16 w-16 object-contain mix-blend-multiply" />}
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="line-clamp-3 text-sm leading-snug">{producto.nombre}</p>
          <p className="text-[13px] text-muted-foreground">{cantidad === 1 ? "1 unidad" : `${cantidad} unidades`}</p>
        </div>
      </div>

      <div className="flex flex-col gap-2 rounded-2xl border border-border p-4">
        <p className="text-[13px] text-muted-foreground">{unidades === 1 ? "1 producto en tu carrito" : `${unidades} productos en tu carrito`}</p>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm">
            {conEnvio ? "Total" : "Subtotal"}
            {principal && medios.length > 1 ? ` con ${medioEnFrase(principal)}` : ""}
          </span>
          <span className={cn("text-xl font-bold tabular-nums", leyendo && "text-muted-foreground")}>{leyendo ? "Calculando" : formatearPesos(total)}</span>
        </div>
        {!leyendo && totalEnCuotas !== null && (
          <p className="text-[13px] font-semibold text-success">
            o {CUOTAS_SIN_INTERES} × <span className="tabular-nums">{formatearPesos(valorDeLaCuota(totalEnCuotas))}</span> sin interés
          </p>
        )}
        <div className="mt-1 flex flex-col gap-0.5 border-t border-border pt-2.5 text-[13px]">
          <p className="flex justify-between gap-3">
            <span>Envío a domicilio</span>
            <span className="font-bold tabular-nums">{resumen.costo}</span>
          </p>
          <p className="text-muted-foreground">{resumen.plazo}</p>
          {preventaFecha && <p className="font-semibold">Lleva productos en preventa: se despacha desde el {fechaLarga(preventaFecha)}.</p>}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {listoParaComprar && principal ? (
          <Link
            to={`/checkout?medio=${principal.id}`}
            className="flex h-12 items-center justify-center rounded-xl bg-primary text-[15px] font-bold text-primary-foreground hover:bg-primary/90"
          >
            Ir a pagar
          </Link>
        ) : (
          <Link to="/carrito" className="flex h-12 items-center justify-center rounded-xl bg-primary text-[15px] font-bold text-primary-foreground hover:bg-primary/90">
            Ir a pagar
          </Link>
        )}
        <Link to="/carrito" className="flex h-11 items-center justify-center rounded-xl border border-foreground text-sm font-bold hover:bg-secondary">
          Ver el carrito
        </Link>
        <Dialogo.Close className="flex h-10 items-center justify-center text-sm font-bold underline-offset-4 hover:underline">Seguir comprando</Dialogo.Close>
      </div>

      {aMostrar.length > 0 && (
        <section aria-label="Completá el setup" className="flex flex-col">
          <h3 className="pb-2 font-display text-[15px] font-bold uppercase tracking-[0.04em]">Completá el setup</h3>
          <ul className="flex flex-col">
            {aMostrar.map((s) => (
              <Sugerido key={s.id} producto={s} enElCarrito={enElCarrito.has(s.id)} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * El carrito lateral (maqueta 3, elegida por Nico el 14/12/2026): al agregar un producto se abre a la derecha en la
 * compu y desde abajo en el celular, con lo que se agregó, el total con el medio más barato y las cuotas, el envío, los
 * botones para pagar o ver el carrito y tres productos de "Completá el setup" para sumar con un toque. Reemplaza el
 * aviso chico. Se cierra con la X, con Escape, tocando afuera, con "Seguir comprando" o al cambiar de página.
 */
export function CarritoLateral() {
  const aviso = useAvisoDelCarrito();
  const celular = useEsCelular();
  const { pathname } = useLocation();

  useEffect(() => {
    cerrarAvisoDelCarrito();
  }, [pathname]);

  return (
    <Dialogo.Root open={aviso !== null} onOpenChange={(abierto) => !abierto && cerrarAvisoDelCarrito()}>
      <Dialogo.Portal>
        <Dialogo.Overlay className="fixed inset-0 z-50 bg-foreground/40 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialogo.Content
          aria-describedby={undefined}
          className={cn(
            "fixed z-50 flex flex-col bg-card text-foreground shadow-[0_24px_64px_rgba(0,0,0,0.3)] focus:outline-none data-[state=open]:animate-in data-[state=open]:duration-300",
            celular
              ? "inset-x-0 bottom-0 max-h-[88dvh] rounded-t-2xl data-[state=open]:slide-in-from-bottom"
              : "inset-y-0 right-0 w-full max-w-[420px] border-l border-border data-[state=open]:slide-in-from-right",
          )}
        >
          {celular && <span aria-hidden className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-input" />}
          <div className="flex items-center justify-between gap-3 px-5 pb-4 pt-4">
            <Dialogo.Title className="flex items-center gap-2.5 text-lg font-bold">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-success text-success-foreground">
                <Check className="h-4 w-4" aria-hidden />
              </span>
              Agregado al carrito
            </Dialogo.Title>
            <Dialogo.Close className="flex h-10 w-10 items-center justify-center rounded-xl border border-border hover:bg-secondary" aria-label="Cerrar">
              <X className="h-5 w-5" aria-hidden />
            </Dialogo.Close>
          </div>
          {aviso && <Contenido key={aviso.vez} aviso={aviso} />}
        </Dialogo.Content>
      </Dialogo.Portal>
    </Dialogo.Root>
  );
}
