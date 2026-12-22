import { FotoDeProducto } from "@/components/tienda/FotoDeProducto";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { Cpu } from "lucide-react";
import { EsperaDePagina, hayVistaPrevia } from "@/components/RouteLoading";
import { Tienda } from "@/components/tienda/Tienda";
import { MigasDePan } from "@/components/tienda/MigasDePan";
import { NoEncontrado } from "@/components/tienda/NoEncontrado";
import { ListadoFiltrable } from "@/components/tienda/ListadoFiltrable";
import { FranjaDeListado } from "@/components/tienda/FranjaDeListado";
import { BotonDeAsesoramiento } from "@/components/tienda/AsesoramientoGamer";
import { PreguntasFrecuentes } from "@/components/tienda/PreguntasFrecuentes";
import {
  categoriasConocidas,
  encontrarCategoria,
  fotoDeCategoria,
  fotosPorCategoria,
  idsConDescendientes,
  listarCategorias,
  listarProductos,
  rutaDeCategoria,
  type CategoriaPublica,
  type ProductoPublico,
} from "@/lib/tienda/catalogo";
import { usarSeo } from "@/lib/tienda/seo";
import { tipoParaCadena } from "@/lib/tienda/asesoramiento";
import { cn } from "@/lib/utils";

/** Las subcategorías para elegir arriba: las hijas, o las hermanas si la categoría no tiene hijas. */
function accesosDe(nodo: CategoriaPublica, migas: CategoriaPublica[]): { lista: CategoriaPublica[]; madre: CategoriaPublica | null } {
  const hijas = nodo.hijas.filter((h) => h.cantidad > 0);
  if (hijas.length > 0) return { lista: hijas, madre: null };
  const madre = migas.length >= 2 ? migas[migas.length - 2] : null;
  return { lista: madre ? madre.hijas.filter((h) => h.cantidad > 0) : [], madre };
}

export default function Categoria() {
  const { categoria: slug = "" } = useParams<{ categoria: string }>();
  const { pathname } = useLocation();
  // Las categorías vienen escritas en la página (o ya se leyeron en esta visita): el título, la descripción y las
  // subcategorías se dibujan de entrada y el listado no se corre cuando responde la base.
  // Si las conocidas no traen esta categoría (se creó después del último despliegue), se espera a la base.
  const [raices, setRaices] = useState<CategoriaPublica[] | null>(() => {
    const conocidas = categoriasConocidas();
    return conocidas && encontrarCategoria(conocidas, slug) ? conocidas : null;
  });
  const [fotos, setFotos] = useState<Map<number, string>>(new Map());
  const [productos, setProductos] = useState<ProductoPublico[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelado = false;
    listarCategorias()
      .then((lista) => {
        if (!cancelado) setRaices(lista);
      })
      .catch(() => {
        if (!cancelado) setRaices([]);
      });
    fotosPorCategoria().then((mapa) => {
      if (!cancelado) setFotos(mapa);
    });
    return () => {
      cancelado = true;
    };
  }, []);

  const nodo = useMemo(() => (raices ? encontrarCategoria(raices, slug) : null), [raices, slug]);
  const ids = useMemo(() => (nodo ? idsConDescendientes(nodo) : []), [nodo]);
  const migas = useMemo(() => (raices && nodo ? rutaDeCategoria(raices, nodo.id) : []), [raices, nodo]);
  // En las categorías gamer, la franja ofrece el asesoramiento con el tipo ya elegido si se puede saber.
  const tipoDeAsesoramiento = useMemo(() => (migas.length > 0 ? tipoParaCadena(migas.map((m) => m.slug)) : undefined), [migas]);
  const claveIds = ids.join(",");

  usarSeo(nodo ? nodo.nombre : null, nodo ? (nodo.descripcion ?? `${nodo.nombre} con envío a domicilio y precios finales con IVA incluido.`) : null);

  useEffect(() => {
    if (!nodo) return;
    let cancelado = false;
    setCargando(true);
    setError(null);
    setProductos([]);
    listarProductos({ categoriaIds: ids, orden: "destacados", porPagina: 1000 })
      .then((resultado) => {
        if (!cancelado) setProductos(resultado.productos);
      })
      .catch((e: unknown) => {
        if (!cancelado) setError(e instanceof Error ? e.message : "No se pudo cargar el catálogo.");
      })
      .finally(() => {
        if (!cancelado) setCargando(false);
      });
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodo?.id, claveIds]);

  if (raices && !nodo) {
    return (
      <Tienda>
        <NoEncontrado titulo="No encontramos esta categoría" />
      </Tienda>
    );
  }

  // En la página por la que se entró ya está a la vista la vista previa del servidor, con los productos y sus
  // precios: se queda hasta que llega el listado, en vez de cambiarla por tarjetas grises.
  if (cargando && !error && hayVistaPrevia(pathname)) return <EsperaDePagina />;

  const accesos = nodo ? accesosDe(nodo, migas) : { lista: [], madre: null };
  // La categoría ya sabe cuántos productos tiene: se muestra de entrada y después vale la cantidad cargada.
  const cantidadEsperada = nodo?.cantidad;
  const cantidad = cargando ? cantidadEsperada : productos.length;

  return (
    <Tienda>
      <div className="container mx-auto flex flex-col gap-3 px-4 pb-6 pt-5 md:gap-5">
        {/* En el celular, una categoría principal no lleva migas: dirían "Inicio > Notebooks" arriba del título "Notebooks". */}
        <div className={cn(migas.length <= 1 && "hidden md:block")}>
          <MigasDePan migas={migas.map((m, i) => (i === migas.length - 1 ? { nombre: m.nombre } : { nombre: m.nombre, ruta: `/${m.slug}` }))} />
        </div>

        {/* Mientras cargan los productos dice la cantidad que trae la categoría; sin ese dato ocupa su lugar sin verse. */}
        <FranjaDeListado
          titulo={nodo?.nombre ?? "Categoría"}
          bajada={nodo?.descripcion}
          cantidad={cantidad}
          accion={
            nodo && tipoDeAsesoramiento !== undefined ? (
              <>
                <BotonDeAsesoramiento tipo={tipoDeAsesoramiento} origen={{ nombre: nodo.nombre, ruta: `/${nodo.slug}` }} variante="claro" />
                <span className="hidden text-sm text-background/75 md:inline">4 preguntas y te respondemos por WhatsApp</span>
              </>
            ) : null
          }
        />

        {/* En el celular las subcategorías se deslizan de costado en un renglón; desde 640 px bajan en varios. */}
        {accesos.lista.length > 0 && (
          <ul className="-mx-4 flex gap-2.5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" aria-label="Subcategorías">
            {accesos.madre && (
              <li className="shrink-0">
                <Link
                  to={`/${accesos.madre.slug}`}
                  className="flex h-11 items-center whitespace-nowrap rounded-chip border border-border bg-card px-[18px] text-[15px] font-bold hover:border-input sm:h-[52px]"
                >
                  Todo {accesos.madre.nombre.toLowerCase()}
                </Link>
              </li>
            )}
            {accesos.lista.map((c) => {
              const activa = c.id === nodo?.id;
              const foto = fotoDeCategoria(c, fotos);
              return (
                <li key={c.id} className="shrink-0">
                  <Link
                    to={`/${c.slug}`}
                    aria-current={activa ? "page" : undefined}
                    className={cn(
                      "flex h-11 items-center gap-2.5 whitespace-nowrap rounded-chip border pl-1.5 pr-4 text-[15px] font-bold transition-colors sm:h-[52px] sm:pl-2 sm:pr-[18px]",
                      activa ? "border-foreground bg-foreground text-background" : "border-border bg-card hover:border-input",
                    )}
                  >
                    <span className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full bg-placa-foto sm:h-[38px] sm:w-[38px]">
                      {foto && <FotoDeProducto src={foto} loading="lazy" className="h-6 w-6 object-contain mix-blend-multiply sm:h-[30px] sm:w-[30px]" />}
                    </span>
                    {c.nombre}
                    <span className="font-medium tabular-nums opacity-75">{c.cantidad}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {migas[0]?.slug === "pc-y-componentes" && (
          <Link
            to="/arma-tu-pc"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-4 transition-colors hover:border-input"
          >
            <span className="flex items-center gap-3">
              <Cpu className="h-7 w-7 shrink-0 text-primary" aria-hidden />
              <span className="flex flex-col">
                <span className="font-display text-lg font-bold uppercase leading-tight">¿Estás armando una PC?</span>
                <span className="text-sm text-muted-foreground">En Armá tu PC elegís pieza por pieza y te mostramos solo lo compatible.</span>
              </span>
            </span>
            <span className="text-sm font-bold">Ir al armador →</span>
          </Link>
        )}

        <ListadoFiltrable productos={productos} cargando={cargando} error={error} textoVacio="Todavía no hay productos en esta categoría." cantidadEsperada={cantidadEsperada} />
      </div>
      <PreguntasFrecuentes />
    </Tienda>
  );
}
