import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowDownUp, SlidersHorizontal, X } from "lucide-react";
import { GrillaProductos } from "@/components/tienda/TarjetaProducto";
import { ORDENES, POR_PAGINA, type OrdenDelCatalogo, type ProductoPublico } from "@/lib/tienda/catalogo";
import { formatearPesos } from "@/lib/tienda/dinero";
import { guardarValorDeLaPagina, valorDeLaPagina } from "@/lib/tienda/posicion";
import {
  SIN_FILTROS,
  aplicarFiltros,
  cantidadDeFiltros,
  escribirSeleccion,
  estaRebajado,
  facetasDe,
  leerSeleccion,
  marcasDe,
  ordenarProductos,
  quedanPocas,
  type Faceta,
  type OpcionDeFiltro,
  type SeleccionDeFiltros,
} from "@/lib/tienda/filtros";
import { cn } from "@/lib/utils";

function esOrden(valor: string | null): valor is OrdenDelCatalogo {
  return ORDENES.some((o) => o.valor === valor);
}

function alternar(lista: string[], valor: string): string[] {
  return lista.includes(valor) ? lista.filter((v) => v !== valor) : [...lista, valor];
}

function GrupoDeOpciones({ titulo, opciones, elegidas, onAlternar }: { titulo: string; opciones: OpcionDeFiltro[]; elegidas: string[]; onAlternar: (valor: string) => void }) {
  return (
    <fieldset className="flex flex-col gap-1 border-b border-border py-3.5">
      <legend className="float-left w-full pb-2 pt-3.5 font-display text-sm font-bold uppercase tracking-[0.08em]">{titulo}</legend>
      {opciones.map((o) => (
        <label key={o.valor} className="flex min-h-[34px] cursor-pointer items-center gap-2.5 text-sm">
          <input type="checkbox" checked={elegidas.includes(o.valor)} onChange={() => onAlternar(o.valor)} className="h-[18px] w-[18px] accent-primary" />
          <span className="flex-1">{o.valor}</span>
          <span className="text-[13px] tabular-nums text-muted-foreground">{o.cantidad}</span>
        </label>
      ))}
    </fieldset>
  );
}

function FiltroDePrecio({ seleccion, onCambiar }: { seleccion: SeleccionDeFiltros; onCambiar: (s: SeleccionDeFiltros) => void }) {
  const [desde, setDesde] = useState(seleccion.min ? String(seleccion.min) : "");
  const [hasta, setHasta] = useState(seleccion.max ? String(seleccion.max) : "");

  useEffect(() => {
    setDesde(seleccion.min ? String(seleccion.min) : "");
    setHasta(seleccion.max ? String(seleccion.max) : "");
  }, [seleccion.min, seleccion.max]);

  function aplicar(evento: FormEvent) {
    evento.preventDefault();
    const leer = (texto: string) => {
      const n = Number(texto.replace(/\D/g, ""));
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    onCambiar({ ...seleccion, min: leer(desde), max: leer(hasta) });
  }

  // Los campos ocupan su mitad sin pasarse del recuadro (un input tiene un ancho mínimo propio si no se lo limita).
  const campo = "h-10 w-full min-w-0 rounded-xl border border-input bg-background px-2.5 text-sm text-foreground";
  return (
    <form onSubmit={aplicar} className="flex flex-col gap-2.5 pt-3.5">
      <p className="font-display text-sm font-bold uppercase tracking-[0.08em]">Precio</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
          Desde
          <input inputMode="numeric" value={desde} onChange={(e) => setDesde(e.target.value)} placeholder="$" className={campo} />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
          Hasta
          <input inputMode="numeric" value={hasta} onChange={(e) => setHasta(e.target.value)} placeholder="$" className={campo} />
        </label>
      </div>
      <button type="submit" className="h-11 rounded-xl border border-foreground text-sm font-bold hover:bg-secondary">
        Aplicar
      </button>
    </form>
  );
}

interface PropsDePanel {
  seleccion: SeleccionDeFiltros;
  marcas: OpcionDeFiltro[];
  facetas: Faceta[];
  onCambiar: (s: SeleccionDeFiltros) => void;
}

function PanelDeFiltros({ seleccion, marcas, facetas, onCambiar }: PropsDePanel) {
  return (
    <div className="flex flex-col rounded-2xl border border-border bg-card px-[18px] pb-[18px] pt-1">
      {marcas.length > 1 && (
        <GrupoDeOpciones titulo="Marca" opciones={marcas} elegidas={seleccion.marcas} onAlternar={(v) => onCambiar({ ...seleccion, marcas: alternar(seleccion.marcas, v) })} />
      )}
      {facetas.map((f) => (
        <GrupoDeOpciones
          key={f.clave}
          titulo={f.clave}
          opciones={f.opciones}
          elegidas={seleccion.facetas[f.clave] ?? []}
          onAlternar={(v) => onCambiar({ ...seleccion, facetas: { ...seleccion.facetas, [f.clave]: alternar(seleccion.facetas[f.clave] ?? [], v) } })}
        />
      ))}
      <fieldset className="flex flex-col border-b border-border py-3.5">
        <legend className="float-left w-full pb-2 pt-3.5 font-display text-sm font-bold uppercase tracking-[0.08em]">Disponibilidad</legend>
        <label className="flex min-h-[34px] cursor-pointer items-center gap-2.5 text-sm">
          <input type="checkbox" checked={seleccion.soloStock} onChange={() => onCambiar({ ...seleccion, soloStock: !seleccion.soloStock })} className="h-[18px] w-[18px] accent-primary" />
          Solo con stock
        </label>
      </fieldset>
      <FiltroDePrecio seleccion={seleccion} onCambiar={onCambiar} />
    </div>
  );
}

function ChipsActivos({ seleccion, onCambiar }: { seleccion: SeleccionDeFiltros; onCambiar: (s: SeleccionDeFiltros) => void }) {
  const chips: Array<{ clave: string; texto: string; quitar: () => SeleccionDeFiltros }> = [
    ...seleccion.marcas.map((m) => ({ clave: `m-${m}`, texto: m, quitar: () => ({ ...seleccion, marcas: seleccion.marcas.filter((x) => x !== m) }) })),
    ...Object.entries(seleccion.facetas).flatMap(([clave, valores]) =>
      valores.map((v) => ({
        clave: `f-${clave}-${v}`,
        texto: `${clave}: ${v}`,
        quitar: () => ({ ...seleccion, facetas: { ...seleccion.facetas, [clave]: valores.filter((x) => x !== v) } }),
      })),
    ),
    ...(seleccion.min !== null ? [{ clave: "min", texto: `Desde ${formatearPesos(seleccion.min)}`, quitar: () => ({ ...seleccion, min: null }) }] : []),
    ...(seleccion.max !== null ? [{ clave: "max", texto: `Hasta ${formatearPesos(seleccion.max)}`, quitar: () => ({ ...seleccion, max: null }) }] : []),
    ...(seleccion.soloStock ? [{ clave: "stock", texto: "Solo con stock", quitar: () => ({ ...seleccion, soloStock: false }) }] : []),
    ...(seleccion.soloOferta ? [{ clave: "oferta", texto: "En oferta", quitar: () => ({ ...seleccion, soloOferta: false }) }] : []),
    ...(seleccion.soloUltimas ? [{ clave: "ultimas", texto: "Últimas unidades", quitar: () => ({ ...seleccion, soloUltimas: false }) }] : []),
  ];
  if (chips.length === 0) return null;
  return (
    <>
      {chips.map((c) => (
        <button
          key={c.clave}
          type="button"
          onClick={() => onCambiar(c.quitar())}
          className="flex h-8 items-center gap-2 rounded-chip border border-input bg-secondary px-3 text-[13px] hover:bg-accent"
        >
          {c.texto}
          <X className="h-3.5 w-3.5" aria-hidden />
          <span className="sr-only">Quitar filtro</span>
        </button>
      ))}
      <button type="button" onClick={() => onCambiar(SIN_FILTROS)} className="h-8 px-2 text-[13px] font-bold underline">
        Limpiar filtros
      </button>
    </>
  );
}

const MARCAS_RAPIDAS = 5;

function ChipRapido({ activo, onClick, children, rojo = false }: { activo: boolean; onClick: () => void; children: ReactNode; rojo?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={activo}
      onClick={onClick}
      className={cn(
        "flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-chip border px-3.5 text-sm font-bold transition-colors",
        activo ? "border-foreground bg-foreground text-background" : rojo ? "border-primary bg-card text-primary hover:bg-secondary" : "border-border bg-card hover:border-input",
      )}
    >
      {children}
    </button>
  );
}

/**
 * Filtros rápidos arriba del listado (maqueta 5, elegida por Nico el 14/12/2026): lo rebajado, las últimas unidades y
 * las marcas con más productos, cada uno con su cantidad, que se aplican y se sacan con un toque. Son los mismos filtros
 * del panel (viven en la URL): el panel completo sigue al costado. Un filtro que dejaría el listado igual no aparece.
 * En el celular van en un renglón que se desliza de costado.
 */
function FiltrosRapidos({ productos, marcas, seleccion, onCambiar }: { productos: ProductoPublico[]; marcas: OpcionDeFiltro[]; seleccion: SeleccionDeFiltros; onCambiar: (s: SeleccionDeFiltros) => void }) {
  const rebajados = productos.filter(estaRebajado).length;
  const ultimas = productos.filter(quedanPocas).length;
  const conOferta = seleccion.soloOferta || (rebajados > 0 && rebajados < productos.length);
  const conUltimas = seleccion.soloUltimas || (ultimas > 0 && ultimas < productos.length);
  const deMarca = marcas.length > 1 ? marcas.slice(0, MARCAS_RAPIDAS) : [];
  if (!conOferta && !conUltimas && deMarca.length === 0) return null;

  return (
    <div role="group" aria-label="Filtros rápidos" className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
      <span className="mr-1 hidden shrink-0 font-display text-xs font-bold uppercase tracking-[0.1em] text-muted-foreground sm:inline">Filtros rápidos</span>
      {conOferta && (
        <ChipRapido rojo activo={seleccion.soloOferta} onClick={() => onCambiar({ ...seleccion, soloOferta: !seleccion.soloOferta })}>
          En oferta <span className="font-medium tabular-nums opacity-75">{rebajados}</span>
        </ChipRapido>
      )}
      {conUltimas && (
        <ChipRapido activo={seleccion.soloUltimas} onClick={() => onCambiar({ ...seleccion, soloUltimas: !seleccion.soloUltimas })}>
          Últimas unidades <span className="font-medium tabular-nums opacity-75">{ultimas}</span>
        </ChipRapido>
      )}
      {(conOferta || conUltimas) && deMarca.length > 0 && <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-border" />}
      {deMarca.map((m) => (
        <ChipRapido key={m.valor} activo={seleccion.marcas.includes(m.valor)} onClick={() => onCambiar({ ...seleccion, marcas: alternar(seleccion.marcas, m.valor) })}>
          {m.valor} <span className="font-medium tabular-nums opacity-75">{m.cantidad}</span>
        </ChipRapido>
      ))}
    </div>
  );
}

interface Props {
  productos: ProductoPublico[];
  cargando: boolean;
  error?: string | null;
  textoVacio?: string;
  /** El orden cuando la URL no dice otro: "nuevos" en Nuevos ingresos, "destacados" en el resto. */
  ordenInicial?: OrdenDelCatalogo;
  /**
   * Cuántos productos se esperan, si se sabe antes de cargarlos (una categoría lo sabe). Con el dato, la barra dice
   * la cantidad de entrada y no cambia de ancho al llegar los productos: en el celular ese cambio corría la grilla.
   */
  cantidadEsperada?: number;
}

const textoDeCantidad = (cantidad: number): string => (cantidad === 1 ? "1 producto" : `${cantidad} productos`);

/** Filtros a la izquierda, barra con orden y filtros activos, grilla con comparador y "Ver más". */
export function ListadoFiltrable({ productos, cargando, error, textoVacio = "Todavía no hay productos acá.", ordenInicial = "destacados", cantidadEsperada }: Props) {
  const [parametros, setParametros] = useSearchParams();
  const seleccion = useMemo(() => leerSeleccion(parametros), [parametros]);
  const ordenParametro = parametros.get("orden");
  const orden: OrdenDelCatalogo = esOrden(ordenParametro) ? ordenParametro : ordenInicial;
  const marcas = useMemo(() => marcasDe(productos), [productos]);
  const facetas = useMemo(() => facetasDe(productos), [productos]);
  const filtrados = useMemo(() => ordenarProductos(aplicarFiltros(productos, seleccion), orden), [productos, seleccion, orden]);
  // Cuántos se muestran se recuerda por página del historial: al volver de una ficha con el botón Atrás siguen a la
  // vista los que ya se habían pedido con "Ver más", y la página puede volver al mismo producto.
  const [visibles, setVisibles] = useState(() => valorDeLaPagina("visibles") ?? POR_PAGINA);
  const [verFiltros, setVerFiltros] = useState(false);
  const activos = cantidadDeFiltros(seleccion);
  const parametrosAnteriores = useRef(parametros);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    if (parametrosAnteriores.current === parametros) return;
    parametrosAnteriores.current = parametros;
    setVisibles(POR_PAGINA);
  }, [parametros]);

  useEffect(() => {
    guardarValorDeLaPagina("visibles", visibles);
  }, [visibles, parametros]);

  function cambiar(nueva: SeleccionDeFiltros) {
    setParametros(escribirSeleccion(parametros, nueva), { replace: true });
  }

  function cambiarOrden(valor: string) {
    const siguiente = new URLSearchParams(parametros);
    if (valor && valor !== ordenInicial) siguiente.set("orden", valor);
    else siguiente.delete("orden");
    setParametros(siguiente, { replace: true });
  }

  if (error) return <p className="rounded-xl bg-error-fondo p-4 text-sm text-danger">{error}</p>;
  if (!cargando && productos.length === 0) return <p className="py-12 text-muted-foreground">{textoVacio}</p>;

  const cantidadALaVista = cargando ? (cantidadEsperada === undefined ? "Cargando" : textoDeCantidad(cantidadEsperada)) : textoDeCantidad(filtrados.length);
  const opcionesDeOrden = ORDENES.filter((o) => o.valor !== "descuento" || orden === "descuento" || productos.some((p) => p.oferta)).map((o) => (
    <option key={o.valor} value={o.valor}>
      {o.etiqueta}
    </option>
  ));

  // En el celular el panel se abre debajo del botón, casi fuera de la pantalla: se lo lleva a la vista.
  function alternarFiltros() {
    const abrir = !verFiltros;
    setVerFiltros(abrir);
    if (abrir) window.requestAnimationFrame(() => panel.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  return (
    <div className="flex flex-col gap-3 md:gap-4">
      {/* Mientras cargan, el renglón de los filtros rápidos guarda su lugar: la grilla no baja cuando aparecen. */}
      {cargando ? <div aria-hidden className="h-9" /> : <FiltrosRapidos productos={productos} marcas={marcas} seleccion={seleccion} onCambiar={cambiar} />}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:gap-6">
        {/* En el celular y la tablet, los filtros y el orden van lado a lado en un solo renglón, arriba de los productos. */}
        <div className="flex gap-2 lg:hidden">
          <button
            type="button"
            onClick={alternarFiltros}
            aria-expanded={verFiltros}
            className={cn("flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl border text-sm font-bold", verFiltros || activos > 0 ? "border-foreground" : "border-input")}
          >
            <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden />
            <span className="truncate">{verFiltros ? "Ocultar filtros" : activos > 0 ? `Filtros (${activos})` : "Filtros"}</span>
          </button>
          <label className="relative flex h-11 min-w-0 flex-1 items-center rounded-xl border border-input focus-within:ring-2 focus-within:ring-ring">
            <span className="sr-only">Ordenar por</span>
            <ArrowDownUp className="pointer-events-none absolute left-3 h-4 w-4" aria-hidden />
            <select value={orden} onChange={(e) => cambiarOrden(e.target.value)} className="h-full w-full min-w-0 rounded-xl bg-transparent pl-9 pr-2 text-sm font-bold text-foreground focus-visible:outline-none">
              {opcionesDeOrden}
            </select>
          </label>
        </div>
        <aside ref={panel} aria-label="Filtros" className={cn("w-full scroll-mt-20 lg:block lg:w-[260px] lg:shrink-0", verFiltros ? "block" : "hidden")}>
          <PanelDeFiltros seleccion={seleccion} marcas={marcas} facetas={facetas} onCambiar={cambiar} />
        </aside>

        <section aria-label="Resultados" className="flex min-w-0 flex-1 flex-col gap-3 md:gap-4">
          {/* En el celular, un renglón liviano con la cantidad y los filtros puestos; si la franja de arriba ya dice la
              cantidad y no hay filtros, no ocupa lugar. En la compu, la barra completa con el orden a la derecha. */}
          <div className={cn("flex flex-wrap items-center gap-2 lg:hidden", activos === 0 && cantidadEsperada !== undefined && "hidden")}>
            <span className="text-sm font-bold">{cantidadALaVista}</span>
            <ChipsActivos seleccion={seleccion} onCambiar={cambiar} />
          </div>
          <div className="hidden flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-3.5 py-2.5 lg:flex">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold">{cantidadALaVista}</span>
              <ChipsActivos seleccion={seleccion} onCambiar={cambiar} />
            </div>
            <label className="flex items-center gap-2.5 text-sm text-muted-foreground">
              Ordenar por
              <select
                value={orden}
                onChange={(e) => cambiarOrden(e.target.value)}
                className="h-10 rounded-xl border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {opcionesDeOrden}
              </select>
            </label>
          </div>

          {!cargando && filtrados.length === 0 ? (
            <div className="flex flex-col items-start gap-3 rounded-2xl border border-border bg-card p-8">
              <p className="text-lg font-bold">No encontramos esa combinación</p>
              <p className="text-sm text-muted-foreground">Probá quitar un filtro o ampliar el rango de precio.</p>
              <button type="button" onClick={() => cambiar(SIN_FILTROS)} className="h-11 rounded-xl border border-foreground px-5 text-sm font-bold hover:bg-secondary">
                Quitar los filtros
              </button>
            </div>
          ) : (
            <GrillaProductos productos={filtrados.slice(0, visibles)} cargando={cargando} cantidadEsqueletos={8} columnas="con-filtros" conComparar />
          )}

          {filtrados.length > visibles && (
            <div className="flex flex-col items-center gap-2 pt-2">
              <span className="text-sm text-muted-foreground">
                Mostrando {visibles} de {filtrados.length}
              </span>
              <button type="button" onClick={() => setVisibles((v) => v + POR_PAGINA)} className="h-11 rounded-xl border border-foreground px-6 text-sm font-bold hover:bg-secondary">
                Ver más productos
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
