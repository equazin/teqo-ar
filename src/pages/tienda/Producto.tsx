import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { CalendarClock, CreditCard, Cpu, Minus, Plus, RotateCcw, ShieldCheck, Truck } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { EsperaDePagina, hayVistaPrevia } from "@/components/RouteLoading";
import { Tienda } from "@/components/tienda/Tienda";
import { MigasDePan, type Miga } from "@/components/tienda/MigasDePan";
import { NoEncontrado } from "@/components/tienda/NoEncontrado";
import { Galeria } from "@/components/tienda/Galeria";
import { FichaTecnica, parrafos } from "@/components/tienda/FichaTecnica";
import { CuotasBreves, PreciosDelProducto } from "@/components/tienda/Precio";
import { FotoDeProducto } from "@/components/tienda/FotoDeProducto";
import { SumasPuntos } from "@/components/tienda/SumasPuntos";
import { Bloque, EncabezadoDeSeccion } from "@/components/tienda/Seccion";
import { EstadoDeStock, GrillaProductos, agregarSinAviso, agregarYAvisar, compararYAvisar } from "@/components/tienda/TarjetaProducto";
import { CalificacionDelProducto } from "@/components/tienda/opiniones/CalificacionDelProducto";
import { CalificacionDeLaTienda } from "@/components/tienda/opiniones/CalificacionDeLaTienda";
import { OpinionesDelProducto } from "@/components/tienda/opiniones/OpinionesDelProducto";
import { TarjetaDeAsesoramiento } from "@/components/tienda/AsesoramientoGamer";
import { AvisoDeLlegada } from "@/components/tienda/AvisoDeLlegada";
import { encontrarCategoria, imagenPrincipal, imagenesDe, listarCategorias, obtenerProducto, preventaDe, rutaDeCategoria, rutaDelProducto, seVende, type ProductoPublico } from "@/lib/tienda/catalogo";
import { cancelarAvisoDeLlegada, tomarBajaDelAviso } from "@/lib/tienda/llegadas";
import { fechaCorta, fechaLarga } from "@/lib/tienda/preventa";
import { tipoParaCadena } from "@/lib/tienda/asesoramiento";
import { marcarBarraDeCompra } from "@/lib/tienda/barrasFijas";
import { formatearPesos } from "@/lib/tienda/dinero";
import { useEsCelular, useLugarEnPantalla } from "@/lib/tienda/pantalla";
import { MEDIO_CON_CUOTAS, medioEnFrase, preciosDe } from "@/lib/tienda/precios";
import { useComparador } from "@/lib/tienda/comparador";
import { cotizarEnvio, resumenDelEnvio, type CotizacionDeEnvio } from "@/lib/tienda/envios";
import { datosClaveConEtiqueta, esNotebook, paresDeFicha, valorDe } from "@/lib/tienda/ficha";
import { complementosDe, parecidosA } from "@/lib/tienda/sugerencias";
import { pasoDeCategoria } from "@/lib/tienda/armador";
import { medirProductoVisto } from "@/lib/tienda/medicion";
import { leerOpinionesDelProducto, type OpinionesDelProducto as DatosDeOpiniones } from "@/lib/tienda/opiniones";
import { ETIQUETA_DE_PRUEBA, datosDelProducto, usarDatosEstructurados, usarNoIndexar, usarSeo } from "@/lib/tienda/seo";
import { cn } from "@/lib/utils";

interface PropsDeBarra {
  producto: ProductoPublico;
  cantidad: number;
  visible: boolean;
  alAgregar: () => void;
  alComprar: () => void;
}

/**
 * La barra de compra fija (maqueta 2, elegida por Nico el 14/12/2026). En la compu aparece cuando la caja de compra
 * queda arriba, fuera de la pantalla, y se va al volver a ella: va arriba, en el lugar del encabezado compacto, con la
 * foto, el nombre, el precio y los dos botones. En el celular va abajo, con el precio, las cuotas y "Agregar", y está
 * siempre que la caja de compra no se ve, también al entrar: quien llega a la ficha tiene el precio y el botón a la
 * vista sin bajar. Si está abierto el aviso de cookies, se apoya encima de él. En el celular no aparece con la
 * bandeja del comparador abierta, que ocupa ese lugar. Usa la cantidad elegida en la caja.
 */
function BarraDeCompra({ producto, cantidad, visible, alAgregar, alComprar }: PropsDeBarra) {
  const celular = useEsCelular();
  const hayComparacion = useComparador().length > 0;
  const mostrar = visible && !(celular && hayComparacion);

  useEffect(() => {
    marcarBarraDeCompra(mostrar);
  }, [mostrar]);
  useEffect(() => () => marcarBarraDeCompra(false), []);

  const precios = preciosDe(producto);
  const principal = precios[0];
  if (!principal || principal.precio === null) return null;
  const enCuotas = precios.find((m) => m.id === MEDIO_CON_CUOTAS && m.precio !== null);
  const conMedio = precios.length > 1 ? `con ${medioEnFrase(principal)}` : "precio final con IVA";
  const foto = imagenPrincipal(producto);
  const agregar = cantidad > 1 ? `Agregar ${cantidad}` : "Agregar";
  const preventa = preventaDe(producto);

  return (
    <div
      role="region"
      aria-label="Compra rápida"
      aria-hidden={!mostrar || undefined}
      className={cn(
        "fixed inset-x-0 z-40 border-border bg-card transition-[transform,visibility] duration-200",
        celular ? "bottom-[var(--alto-del-aviso-de-cookies,0px)] border-t pb-[env(safe-area-inset-bottom)] shadow-[0_-12px_32px_rgba(0,0,0,0.12)]" : "top-0 border-b shadow-[0_12px_32px_rgba(0,0,0,0.12)]",
        mostrar ? "visible translate-y-0" : celular ? "invisible translate-y-full" : "invisible -translate-y-full",
      )}
    >
      {celular ? (
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            {preventa && <p className="text-xs font-bold">Preventa · se despacha desde el {fechaCorta(preventa)}</p>}
            <p className="flex flex-wrap items-baseline gap-x-1.5">
              <span className="text-xl font-bold leading-tight tabular-nums">{formatearPesos(principal.precio)}</span>
              <span className="text-xs text-muted-foreground">{conMedio}</span>
            </p>
            {enCuotas?.precio && <CuotasBreves monto={enCuotas.precio} />}
          </div>
          <button type="button" onClick={alAgregar} className="h-12 shrink-0 rounded-xl bg-primary px-6 font-bold text-primary-foreground hover:bg-primary/90">
            {agregar}
          </button>
        </div>
      ) : (
        <div className="container mx-auto flex items-center gap-4 px-4 py-2.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-placa-foto">
            {foto && <FotoDeProducto src={foto} alt="" className="h-10 w-10 object-contain mix-blend-multiply" />}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="truncate text-[15px] font-bold">{producto.nombre}</p>
            <EstadoDeStock producto={producto} />
          </div>
          {enCuotas?.precio && (
            <span className="hidden shrink-0 xl:block">
              <CuotasBreves monto={enCuotas.precio} />
            </span>
          )}
          <p className="flex shrink-0 items-baseline gap-2 rounded-xl bg-foreground px-3.5 py-2.5 text-background">
            <span className="text-[22px] font-bold leading-none tabular-nums">{formatearPesos(principal.precio)}</span>
            <span className="text-xs font-semibold text-background/80">{conMedio}</span>
          </p>
          <button type="button" onClick={alComprar} className="hidden h-11 shrink-0 rounded-xl border border-foreground px-5 text-sm font-bold hover:bg-secondary lg:block">
            Comprar ahora
          </button>
          <button type="button" onClick={alAgregar} className="h-11 shrink-0 rounded-xl bg-primary px-5 text-sm font-bold text-primary-foreground hover:bg-primary/90">
            {agregar} al carrito
          </button>
        </div>
      )}
    </div>
  );
}

function CajaDeCompra({ producto }: { producto: ProductoPublico }) {
  const navigate = useNavigate();
  const [cantidad, setCantidad] = useState(1);
  const comparando = useComparador().some((p) => p.id === producto.id);
  const disponible = seVende(producto) && producto.precio_final_ars !== null;
  const preventa = preventaDe(producto);
  const caja = useRef<HTMLDivElement>(null);
  const celular = useEsCelular();
  const { pasado, fueraDeVista } = useLugarEnPantalla(caja);
  const conBarra = celular ? fueraDeVista : pasado;
  const comprarAhora = () => {
    agregarSinAviso(producto, cantidad);
    navigate("/carrito");
  };

  return (
    <div ref={caja} className="flex flex-col gap-3.5 rounded-2xl border border-border bg-card p-5">
      {disponible && <BarraDeCompra producto={producto} cantidad={cantidad} visible={conBarra} alAgregar={() => agregarYAvisar(producto, cantidad)} alComprar={comprarAhora} />}
      <PreciosDelProducto producto={producto} tamano="ficha" />
      {producto.precio_final_ars !== null && <SumasPuntos monto={producto.precio_final_ars * cantidad} prefijo="Sumás desde" />}
      {preventa ? (
        <div className="flex items-start gap-3 rounded-xl border border-foreground bg-secondary px-4 py-3.5">
          <CalendarClock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <div className="flex flex-col gap-1 text-sm">
            <p className="text-[15px] font-bold">Preventa: se despacha desde el {fechaLarga(preventa)}</p>
            <p className="text-muted-foreground">
              Todavía no tiene stock: lo comprás ahora y sale cuando ingresa. Si lo comprás junto con otros productos, el pedido se despacha completo en esa fecha.
            </p>
          </div>
        </div>
      ) : (
        <EstadoDeStock producto={producto} className="text-sm" />
      )}
      <div className="flex flex-wrap gap-2.5">
        <div className="flex h-12 items-center overflow-hidden rounded-xl border border-input">
          <button
            type="button"
            aria-label="Una unidad menos"
            onClick={() => setCantidad((c) => Math.max(1, c - 1))}
            className="flex h-12 w-11 items-center justify-center hover:bg-secondary"
          >
            <Minus className="h-4 w-4" aria-hidden />
          </button>
          <span aria-live="polite" className="w-9 text-center font-bold tabular-nums">
            {cantidad}
          </span>
          <button
            type="button"
            aria-label="Una unidad más"
            onClick={() => setCantidad((c) => Math.min(9, c + 1))}
            className="flex h-12 w-11 items-center justify-center hover:bg-secondary"
          >
            <Plus className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <button
          type="button"
          disabled={!disponible}
          onClick={() => agregarYAvisar(producto, cantidad)}
          className="h-12 flex-[1_1_180px] rounded-xl bg-primary font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-secondary disabled:text-muted-foreground"
        >
          Agregar al carrito
        </button>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          disabled={!disponible}
          onClick={comprarAhora}
          className="h-11 flex-[1_1_160px] rounded-xl border border-foreground text-sm font-bold hover:bg-secondary disabled:cursor-not-allowed disabled:border-border disabled:text-muted-foreground"
        >
          Comprar ahora
        </button>
        <button
          type="button"
          aria-pressed={comparando}
          onClick={() => compararYAvisar(producto)}
          className={cn("h-11 flex-[1_1_160px] rounded-xl border border-input text-sm font-bold", comparando ? "bg-accent" : "hover:bg-secondary")}
        >
          {comparando ? "En el comparador" : "Sumar al comparador"}
        </button>
      </div>
      {/* Sin stock: el aviso es el camino. En preventa: una línea para quien prefiere esperar a que haya stock. */}
      {!producto.hay_stock && <AvisoDeLlegada key={producto.id} productoId={producto.id} variante={preventa ? "preventa" : "sin-stock"} enCamino={producto.en_camino === true} />}
    </div>
  );
}

/** El enlace "cancelalo acá" del correo de preventa: borra el pedido de aviso y lo confirma arriba de la ficha. */
function useBajaDelAviso(): string | null {
  const [aviso, setAviso] = useState<string | null>(null);
  useEffect(() => {
    const token = tomarBajaDelAviso();
    if (!token) return;
    cancelarAvisoDeLlegada(token)
      .then((habia) => setAviso(habia ? "Listo: cancelamos el aviso y borramos tu email de este producto." : "No hay ningún aviso pendiente con ese enlace: puede que ya lo hayamos borrado."))
      .catch(() => setAviso("No pudimos cancelar el aviso. Probá de nuevo desde el enlace del correo."));
  }, []);
  return aviso;
}

function Envio({ producto }: { producto: ProductoPublico }) {
  const [cotizacion, setCotizacion] = useState<CotizacionDeEnvio | null>(null);
  useEffect(() => {
    let cancelado = false;
    cotizarEnvio([{ product_id: producto.id, cantidad: 1 }], producto.precio_final_ars ?? 0)
      .then((c) => {
        if (!cancelado) setCotizacion(c);
      })
      .catch(() => {
        if (!cancelado) setCotizacion(null);
      });
    return () => {
      cancelado = true;
    };
  }, [producto.id, producto.peso_kg, producto.precio_final_ars]);

  const envio = resumenDelEnvio(cotizacion, preventaDe(producto) !== null);
  // Solo se dice "el mismo precio y el mismo plazo" cuando es cierto: con tarifa fija. Lo que se cotiza según el
  // destino lo avisa, en vez de mostrar un costo o un plazo que no se conocen todavía.
  const nota = !cotizacion
    ? "A domicilio, a todo el país salvo Tierra del Fuego."
    : !envio.costoFirme
      ? "El costo y el plazo dependen del destino. Los ves al cargar tu dirección, antes de pagar."
      : envio.igualEnTodoElPais
        ? "El mismo precio y el mismo plazo para todos los destinos."
        : `${cotizacion.gratis ? "Sin cargo para todos los destinos" : "El mismo precio para todos los destinos"}. El plazo lo ves al cargar tu dirección, antes de pagar.`;

  return (
    <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card px-5 py-[18px]">
      <div className="flex items-center gap-2.5">
        <Truck className="h-5 w-5" aria-hidden />
        <p className="text-[15px] font-bold">Envío a domicilio</p>
      </div>
      <div className="flex items-center justify-between gap-3 rounded-xl bg-background px-3.5 py-3 text-sm">
        <span>{envio.plazo}</span>
        <strong className="whitespace-nowrap tabular-nums">{envio.costo}</strong>
      </div>
      <p className="text-[13px] text-muted-foreground">{nota}</p>
    </div>
  );
}

function useLista(cargar: () => Promise<ProductoPublico[]>, clave: string): ProductoPublico[] | null {
  const [lista, setLista] = useState<ProductoPublico[] | null>(null);
  useEffect(() => {
    let cancelado = false;
    setLista(null);
    cargar()
      .then((l) => {
        if (!cancelado) setLista(l);
      })
      .catch(() => {
        if (!cancelado) setLista([]);
      });
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);
  return lista;
}

function Sugerencias({ producto }: { producto: ProductoPublico }) {
  const complementos = useLista(() => complementosDe([producto], 4), `c-${producto.id}`);
  const parecidos = useLista(() => parecidosA(producto, 5), `p-${producto.id}`);
  return (
    <>
      {complementos && complementos.length > 0 && (
        <Bloque etiqueta="Completá el setup" className="px-0">
          <EncabezadoDeSeccion titulo="Completá el setup" bajada="Van bien con este producto." />
          <GrillaProductos productos={complementos} columnas="cuatro" />
        </Bloque>
      )}
      {parecidos && parecidos.length > 0 && (
        <Bloque etiqueta="También podés mirar" className="px-0">
          <EncabezadoDeSeccion titulo="También podés mirar" bajada="De la misma categoría y con un precio parecido." />
          <GrillaProductos productos={parecidos} columnas="cinco" />
        </Bloque>
      )}
    </>
  );
}

export default function Producto() {
  const { producto: slug = "" } = useParams<{ producto: string }>();
  const [producto, setProducto] = useState<ProductoPublico | null>(null);
  const [migas, setMigas] = useState<Miga[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelado = false;
    setCargando(true);
    setError(null);
    obtenerProducto(slug)
      .then((p) => {
        if (cancelado) return;
        setProducto(p);
        if (p) medirProductoVisto(p);
      })
      .catch((e: unknown) => {
        if (!cancelado) setError(e instanceof Error ? e.message : "No se pudo cargar el producto.");
      })
      .finally(() => {
        if (!cancelado) setCargando(false);
      });
    return () => {
      cancelado = true;
    };
  }, [slug]);

  useEffect(() => {
    if (!producto?.categoria_slug) {
      setMigas(producto ? [{ nombre: producto.nombre }] : []);
      return;
    }
    let cancelado = false;
    listarCategorias()
      .then((raices) => {
        if (cancelado) return;
        const nodo = encontrarCategoria(raices, producto.categoria_slug ?? "");
        const cadena = nodo ? rutaDeCategoria(raices, nodo.id) : [];
        setMigas([...cadena.map((c) => ({ nombre: c.nombre, ruta: `/${c.slug}` })), { nombre: producto.nombre }]);
      })
      .catch(() => {
        if (!cancelado) setMigas([{ nombre: producto.nombre }]);
      });
    return () => {
      cancelado = true;
    };
  }, [producto]);

  // Las opiniones publicadas llegan aparte: si no se pueden leer, la ficha se muestra igual, sin opiniones. Se guardan
  // con el id del producto para que, al pasar de una ficha a otra, no se vean un instante las del producto anterior.
  const [opinionesLeidas, setOpinionesLeidas] = useState<{ productoId: number; datos: DatosDeOpiniones } | null>(null);
  const productoId = producto?.id ?? null;
  useEffect(() => {
    if (productoId === null) return;
    let cancelado = false;
    leerOpinionesDelProducto(productoId)
      .then((leidas) => {
        if (!cancelado) setOpinionesLeidas({ productoId, datos: leidas });
      })
      .catch(() => {
        if (!cancelado) setOpinionesLeidas(null);
      });
    return () => {
      cancelado = true;
    };
  }, [productoId]);
  const opiniones = opinionesLeidas !== null && opinionesLeidas.productoId === productoId ? opinionesLeidas.datos : null;
  // Con opiniones publicadas del producto: su calificación bajo el título y la sección Opiniones. Sin ninguna, la de la
  // tienda en una línea debajo de las garantías (si la tienda ya tiene las suficientes).
  const conOpiniones = opiniones !== null && opiniones.producto.cantidad > 0 && opiniones.opiniones.length > 0 ? opiniones : null;

  // El mail «Ver tu opinión publicada» (api/_shared/avisos.ts) abre la ficha en #opiniones. Esa sección aparece recién
  // cuando llegan las opiniones, después que el producto: Tienda ya buscó esa parte de la página al entrar y no la
  // encontró. Se la lleva a la vista cuando aparece.
  const { hash, pathname } = useLocation();
  const bajaDelAviso = useBajaDelAviso();
  const haySeccionDeOpiniones = conOpiniones !== null;
  useEffect(() => {
    if (haySeccionDeOpiniones && hash === "#opiniones") document.getElementById("opiniones")?.scrollIntoView({ behavior: "instant" });
  }, [haySeccionDeOpiniones, hash]);

  usarSeo(producto?.nombre ?? null, producto?.descripcion_corta ?? (producto ? `${producto.nombre} con envío a domicilio y precio final con IVA incluido.` : null));
  // Precio, stock y opiniones del momento para Google: los del prerender son los del último despliegue.
  usarDatosEstructurados("producto", producto ? datosDelProducto(producto, opiniones) : null);
  usarNoIndexar(Boolean(producto?.tags?.includes(ETIQUETA_DE_PRUEBA)));

  // En la página por la que se entró ya está a la vista la vista previa del servidor, con el nombre, la foto y el
  // precio: se queda hasta que llega el producto, en vez de cambiarla por bloques grises.
  if (cargando && hayVistaPrevia(pathname)) return <EsperaDePagina />;

  if (cargando) {
    return (
      <Tienda>
        <div className="container mx-auto flex flex-wrap gap-8 px-4 py-8">
          <Skeleton className="h-[clamp(320px,42vw,540px)] min-w-0 flex-[1.15_1_480px] rounded-2xl" />
          <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-4">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-10 w-3/4" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-56 w-full rounded-2xl" />
          </div>
        </div>
      </Tienda>
    );
  }

  if (error) {
    return (
      <Tienda>
        <NoEncontrado titulo="No pudimos cargar el producto" detalle={error} />
      </Tienda>
    );
  }

  if (!producto) {
    return (
      <Tienda>
        <NoEncontrado titulo="No encontramos este producto" />
      </Tienda>
    );
  }

  const datos = datosClaveConEtiqueta(producto, 4);
  const garantia = valorDe(paresDeFicha(producto), "Garantía");
  // Los productos gamer ofrecen el asesoramiento debajo de la caja de compra (las migas traen la ruta de categorías).
  const cadena = migas.flatMap((m) => (m.ruta ? [m.ruta.slice(1)] : []));
  const tipoDeAsesoramiento = cadena.length > 0 ? tipoParaCadena(cadena, producto.nombre) : undefined;
  const descripcion = parrafos(producto.descripcion);
  const secciones = [
    { id: "especificaciones", nombre: "Especificaciones", hay: paresDeFicha(producto).length > 0 },
    { id: "descripcion", nombre: "Descripción", hay: descripcion.length > 0 },
    { id: "opiniones", nombre: "Opiniones", hay: conOpiniones !== null },
    { id: "envio-y-garantia", nombre: "Envío y garantía", hay: true },
  ].filter((s) => s.hay);

  return (
    <Tienda>
      <div className="container mx-auto flex flex-col gap-10 px-4 pb-6 pt-5">
        {/* En el celular las migas no van: la categoría ya está en el renglón de la marca, justo abajo, y ese lugar
            se lo queda la foto. */}
        <div className="hidden md:block">
          <MigasDePan migas={migas.length > 0 ? migas : [{ nombre: producto.nombre }]} />
        </div>
        {bajaDelAviso && (
          <p role="status" className="-mt-6 rounded-2xl border border-border bg-secondary p-4 text-sm">
            {bajaDelAviso}
          </p>
        )}

        {/* En el celular: el nombre, la foto y después el resto, con el precio y "Agregar" fijos abajo. En la compu,
            la foto a la izquierda y todo lo demás en una columna a la derecha. */}
        <section className="grid grid-cols-1 items-start gap-x-8 gap-y-3.5 md:-mt-4 md:gap-y-[18px] lg:grid-cols-[1.15fr_1fr] lg:grid-rows-[auto_1fr]">
          <div className="flex min-w-0 flex-col gap-2.5 md:gap-[18px] lg:col-start-2 lg:row-start-1">
            <div className="flex flex-wrap items-center gap-2.5">
              {producto.marca && (
                <Link
                  to={`/buscar?q=${encodeURIComponent(producto.marca)}`}
                  className="rounded-chip bg-foreground px-3 py-1 font-display text-[13px] font-bold uppercase tracking-[0.08em] text-background"
                >
                  {producto.marca}
                </Link>
              )}
              {producto.categoria_nombre && producto.categoria_slug && (
                <Link to={`/${producto.categoria_slug}`} className="-my-2.5 py-2.5 text-sm text-muted-foreground hover:underline">
                  {producto.categoria_nombre}
                </Link>
              )}
              {producto.oferta && <span className="rounded-chip bg-primary px-2.5 py-1 text-xs font-bold text-primary-foreground">Oferta</span>}
            </div>
            <div className="flex flex-col gap-1">
              <h1 className="text-[22px] font-bold leading-tight md:text-[30px]">{producto.nombre}</h1>
              {producto.sku && <p className="text-[13px] text-muted-foreground">Código {producto.sku}</p>}
              {conOpiniones && <CalificacionDelProducto resumen={conOpiniones.producto} />}
            </div>
          </div>

          <div className="min-w-0 lg:col-start-1 lg:row-span-2 lg:row-start-1">
            <Galeria imagenes={imagenesDe(producto)} nombre={producto.nombre} />
          </div>

          <div className="flex min-w-0 flex-col gap-[18px] lg:col-start-2 lg:row-start-2">
            {producto.descripcion_corta && <p className="text-base leading-relaxed text-muted-foreground">{producto.descripcion_corta}</p>}

            {datos.length > 0 && (
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {datos.map((d) => (
                  <li key={d.etiqueta} className="flex flex-col gap-0.5 rounded-xl border border-border bg-card px-2.5 py-3">
                    <span className="truncate text-lg font-bold">{d.valor}</span>
                    <span className="truncate text-xs text-muted-foreground">{d.etiqueta}</span>
                  </li>
                ))}
              </ul>
            )}

            <CajaDeCompra producto={producto} />
            {tipoDeAsesoramiento !== undefined && <TarjetaDeAsesoramiento tipo={tipoDeAsesoramiento} origen={{ nombre: producto.nombre, ruta: rutaDelProducto(producto) }} />}
            {pasoDeCategoria(producto.categoria_slug) && (
              <Link
                to={`/arma-tu-pc?agregar=${producto.id}`}
                className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-4 transition-colors hover:border-input"
              >
                <span className="flex items-center gap-3">
                  <Cpu className="h-6 w-6 shrink-0 text-primary" aria-hidden />
                  <span className="flex flex-col">
                    <span className="text-[15px] font-bold">Sumalo a Armá tu PC</span>
                    <span className="text-[13px] text-muted-foreground">Elegí el resto de las piezas y te mostramos solo las compatibles.</span>
                  </span>
                </span>
                <span className="text-sm font-bold">→</span>
              </Link>
            )}
            <Envio producto={producto} />

            <ul className="flex flex-col gap-2.5 text-sm text-muted-foreground">
              <li className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 shrink-0 text-foreground" aria-hidden />
                {garantia ? `${garantia} de garantía.` : "Garantía oficial del fabricante."}
              </li>
              <li className="flex items-center gap-2.5">
                <RotateCcw className="h-5 w-5 shrink-0 text-foreground" aria-hidden />
                10 días para arrepentirte desde que lo recibís.
              </li>
              <li className="flex items-center gap-2.5">
                <CreditCard className="h-5 w-5 shrink-0 text-foreground" aria-hidden />
                No vemos ni guardamos los datos de tu tarjeta.
              </li>
              {esNotebook(producto.categoria_slug) && <li className="pl-[30px]">Configuración de fábrica: sin ampliaciones de memoria ni de disco.</li>}
            </ul>
            {opiniones && opiniones.producto.cantidad === 0 && <CalificacionDeLaTienda resumen={opiniones.tienda} />}
          </div>
        </section>

        {secciones.length > 1 && (
          <nav aria-label="Secciones del producto" className="flex flex-wrap gap-1 border-b border-border">
            {secciones.map((s) => (
              <a key={s.id} href={`#${s.id}`} className="flex h-12 items-center px-4 text-[15px] text-muted-foreground hover:text-foreground">
                {s.nombre}
              </a>
            ))}
          </nav>
        )}

        <FichaTecnica producto={producto} />

        {descripcion.length > 0 && (
          <section id="descripcion" className="flex scroll-mt-24 flex-col gap-3">
            <h2 className="font-display text-[26px] font-bold uppercase">Descripción</h2>
            <div className="flex max-w-3xl flex-col gap-3 text-base leading-relaxed text-muted-foreground">
              {descripcion.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          </section>
        )}

        {conOpiniones && <OpinionesDelProducto key={producto.id} opiniones={conOpiniones} />}

        <section id="envio-y-garantia" className="grid grid-cols-1 scroll-mt-24 gap-4 md:grid-cols-3">
          <div className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5">
            <p className="font-display text-[15px] font-bold uppercase tracking-[0.08em]">Envío a domicilio</p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Llega a tu domicilio en todo el país, salvo Tierra del Fuego. El costo y el plazo los ves antes de pagar, y te mandamos el seguimiento por mail.
            </p>
          </div>
          <div className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5">
            <p className="font-display text-[15px] font-bold uppercase tracking-[0.08em]">{garantia ? `Garantía de ${garantia}` : "Garantía"}</p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Desde la entrega. Si falla, te acompañamos en el trámite.{" "}
              <Link to="/garantias" className="text-foreground underline">
                Cómo funciona
              </Link>
              .
            </p>
          </div>
          <div className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5">
            <p className="font-display text-[15px] font-bold uppercase tracking-[0.08em]">Arrepentimiento</p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Diez días corridos desde que lo recibís, sin registrarte, desde el{" "}
              <Link to="/arrepentimiento" className="text-foreground underline">
                botón de arrepentimiento
              </Link>
              .
            </p>
          </div>
        </section>

        <Sugerencias producto={producto} />
      </div>
    </Tienda>
  );
}
