import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Gift } from "lucide-react";
import { Tienda } from "@/components/tienda/Tienda";
import { MigasDePan } from "@/components/tienda/MigasDePan";
import { FranjaDeListado } from "@/components/tienda/FranjaDeListado";
import { ListadoFiltrable } from "@/components/tienda/ListadoFiltrable";
import { PreguntasFrecuentes } from "@/components/tienda/PreguntasFrecuentes";
import { TarjetaEsqueleto, TarjetaProducto } from "@/components/tienda/TarjetaProducto";
import { EtiquetaDeRango, rutaDeRegalos, useRegalosPorRango } from "@/components/tienda/Fiestas";
import { listarCategorias, listarProductos, type ProductoPublico } from "@/lib/tienda/catalogo";
import { formatearPesos } from "@/lib/tienda/dinero";
import { useFiestas } from "@/lib/tienda/fiestas";
import { CUOTAS_SIN_INTERES } from "@/lib/tienda/precios";
import { PERFILES_DE_REGALO, RANGOS_DE_REGALO, categoriasDelPerfil, perfilPorId, rangoPorId, type PerfilDeRegalo, type RangoDeRegalo } from "@/lib/tienda/regalos";
import { usarSeo } from "@/lib/tienda/seo";
import { cn } from "@/lib/utils";

const TITULO = "Guía de regalos";
/** La misma descripción que deja scripts/prerender.mjs en la página: si cambia una, cambiar la otra. */
const BAJADA = `Ideas con precio final, ordenadas por presupuesto. Elegí cuánto querés gastar y regalá en ${CUOTAS_SIN_INTERES} cuotas sin interés.`;
const MUESTRAS_POR_RANGO = 4;
/** Hasta cuántos productos trae un rango o un perfil abierto: los mismos que la página de ofertas. */
const TOPE_DEL_LISTADO = 1000;

const nombreDelRango = (rango: RangoDeRegalo): string => `${rango.antes} ${formatearPesos(rango.monto)}`;

const FICHA = "flex h-11 items-center gap-2 whitespace-nowrap rounded-chip border px-4 text-[15px] font-bold transition-colors";
const fichaSegun = (activa: boolean): string => cn(FICHA, activa ? "border-foreground bg-foreground text-background" : "border-border bg-card hover:border-input");

/** Los productos de un rango o de un perfil abierto, con stock. */
function useListado(rango: RangoDeRegalo | null, perfil: PerfilDeRegalo | null) {
  const [productos, setProductos] = useState<ProductoPublico[]>([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clave = rango?.id ?? perfil?.id ?? null;

  useEffect(() => {
    if (!rango && !perfil) return;
    let cancelado = false;
    setCargando(true);
    setError(null);
    setProductos([]);
    const pedido = rango
      ? listarProductos({ soloConStock: true, precioMayorQue: rango.desde, precioHasta: rango.hasta, porPagina: TOPE_DEL_LISTADO })
      : listarCategorias().then((raices) => {
          const ids = categoriasDelPerfil(raices, perfil as PerfilDeRegalo);
          return ids.length > 0 ? listarProductos({ categoriaIds: ids, soloConStock: true, porPagina: TOPE_DEL_LISTADO }) : { productos: [], total: 0 };
        });
    pedido
      .then((respuesta) => {
        if (!cancelado) setProductos(respuesta.productos);
      })
      .catch((e: unknown) => {
        if (!cancelado) setError(e instanceof Error ? e.message : "No se pudo cargar la guía de regalos.");
      })
      .finally(() => {
        if (!cancelado) setCargando(false);
      });
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);

  return { productos, cargando, error };
}

/** El acceso al rango entero, al final de sus muestras: una barra a lo ancho y, en pantalla grande, una tarjeta más. */
function VerTodoElRango({ rango, total }: { rango: RangoDeRegalo; total: number }) {
  return (
    <Link
      to={rutaDeRegalos(rango)}
      className="col-span-full flex items-center justify-between gap-4 rounded-2xl bg-foreground px-5 py-4 text-background transition-colors hover:bg-foreground/90 xl:col-span-1 xl:flex-col xl:items-start xl:justify-between xl:px-5 xl:pb-5 xl:pt-0 xl:[grid-row:span_9]"
    >
      <EtiquetaDeRango rango={rango} className="hidden xl:flex" />
      <p className="text-sm leading-snug text-background/80 xl:text-[15px]">
        <b className="block font-display text-2xl font-bold uppercase leading-none text-background xl:mb-1.5 xl:text-[30px]">
          {total} {total === 1 ? "idea" : "ideas"}
        </b>
        en stock, con precio final y envío a domicilio.
      </p>
      <span className="whitespace-nowrap text-sm font-bold">Ver todas →</span>
    </Link>
  );
}

/**
 * La guía de regalos (maqueta elegida por Nico el 16/12/2026): el catálogo con stock por presupuesto y por perfil.
 * Sin elegir nada muestra cuatro ideas de cada rango; con un rango o un perfil abierto, el listado entero con los
 * filtros de siempre. Durante las fiestas se llega desde la franja, la barra de categorías y el inicio; el resto del
 * año la dirección sigue funcionando.
 */
export default function Regalos() {
  usarSeo(TITULO, BAJADA);
  const [parametros] = useSearchParams();
  const rango = rangoPorId(parametros.get("presupuesto"));
  const perfil = rango ? null : perfilPorId(parametros.get("para"));
  const abierto = rango ? nombreDelRango(rango) : (perfil?.nombre ?? null);
  const { datos } = useFiestas();
  const regalos = useRegalosPorRango(MUESTRAS_POR_RANGO, datos.ideas_de_regalo);
  const { productos, cargando, error } = useListado(rango, perfil);
  const conIdeas = regalos?.resumen.filter((x) => x.total > 0) ?? null;

  return (
    <Tienda>
      <div className="container mx-auto flex flex-col gap-5 px-4 pb-6 pt-5">
        <MigasDePan migas={abierto ? [{ nombre: TITULO, ruta: "/regalos" }, { nombre: abierto }] : [{ nombre: TITULO }]} />
        <FranjaDeListado
          titulo={TITULO}
          bajada={BAJADA}
          cantidad={abierto ? (cargando || error ? undefined : productos.length) : regalos?.total}
          unidad={abierto ? ["idea", "ideas"] : ["idea en stock", "ideas en stock"]}
        />

        {/* En el celular los presupuestos se deslizan de costado en un renglón; desde 640 px bajan en varios. */}
        <ul className="-mx-4 flex gap-2.5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" aria-label="Presupuestos">
          {abierto && (
            <li className="shrink-0">
              <Link to="/regalos" className={fichaSegun(false)}>
                Toda la guía
              </Link>
            </li>
          )}
          {RANGOS_DE_REGALO.map((r) => {
            const total = regalos?.resumen.find((x) => x.rango.id === r.id)?.total;
            // Con la guía cargada, un rango sin productos no se ofrece.
            if (total === 0) return null;
            const activa = rango?.id === r.id;
            return (
              <li key={r.id} className="shrink-0">
                <Link to={rutaDeRegalos(r)} aria-current={activa ? "page" : undefined} className={fichaSegun(activa)}>
                  <Gift className={cn("h-4 w-4", !activa && "text-primary")} aria-hidden />
                  {nombreDelRango(r)}
                  {total !== undefined && <span className="font-medium tabular-nums opacity-75">{total}</span>}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
          <span className="shrink-0 pr-1 font-display text-sm font-bold uppercase tracking-[0.08em] text-muted-foreground">Para quién</span>
          {PERFILES_DE_REGALO.map((p) => {
            const activa = perfil?.id === p.id;
            return (
              <Link
                key={p.id}
                to={`/regalos?para=${p.id}`}
                aria-current={activa ? "page" : undefined}
                className={cn(
                  "flex h-9 shrink-0 items-center whitespace-nowrap rounded-chip border px-3.5 text-sm font-medium transition-colors",
                  activa ? "border-foreground bg-foreground text-background" : "border-border bg-card hover:border-input",
                )}
              >
                {p.nombre}
              </Link>
            );
          })}
        </div>

        {abierto ? (
          <>
            <h2 className="font-display text-[26px] font-bold uppercase leading-tight md:text-[28px]">
              {rango ? (
                <>
                  Regalos {rango.antes.toLowerCase()} <span className="text-primary">{formatearPesos(rango.monto)}</span>
                </>
              ) : (
                abierto
              )}
            </h2>
            <ListadoFiltrable productos={productos} cargando={cargando} error={error} textoVacio="Hoy no hay productos con stock para mostrar acá. Mirá el resto de la guía." />
          </>
        ) : (
          <div className="flex flex-col gap-10 pt-2">
            {conIdeas === null
              ? RANGOS_DE_REGALO.slice(0, 2).map((r) => (
                  <div key={r.id} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-hidden>
                    {Array.from({ length: MUESTRAS_POR_RANGO }).map((_, i) => (
                      <TarjetaEsqueleto key={i} />
                    ))}
                  </div>
                ))
              : conIdeas.map(({ rango: r, total, muestras }) => (
                  <section key={r.id} className="flex flex-col gap-4" aria-label={`Regalos ${nombreDelRango(r).toLowerCase()}`}>
                    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
                      <h2 className="font-display text-[26px] font-bold uppercase leading-tight md:text-[28px]">
                        Regalos {r.antes.toLowerCase()} <span className="text-primary">{formatearPesos(r.monto)}</span>
                      </h2>
                      <Link to={rutaDeRegalos(r)} className="-my-3 py-3 text-sm font-bold hover:underline">
                        {total === 1 ? "Ver la idea" : `Ver las ${total} ideas`} →
                      </Link>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                      {muestras.map((id) => {
                        const producto = regalos?.productos.get(id);
                        return producto ? <TarjetaProducto key={id} producto={producto} /> : null;
                      })}
                      <VerTodoElRango rango={r} total={total} />
                    </div>
                  </section>
                ))}
            {conIdeas !== null && conIdeas.length === 0 && <p className="py-12 text-muted-foreground">Hoy no hay productos con stock para mostrar en la guía.</p>}
          </div>
        )}
      </div>
      <PreguntasFrecuentes />
    </Tienda>
  );
}
