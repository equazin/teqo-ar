import { FotoDeProducto } from "@/components/tienda/FotoDeProducto";
import { medirAgregadoAlCarrito } from "@/lib/tienda/medicion";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { agregarAlCarrito } from "@/lib/tienda/carrito";
import { abrirAvisoDelCarrito, type ProductoAgregado } from "@/lib/tienda/avisoDelCarrito";
import { descuentoDe, imagenPrincipal, preventaDe, rutaDelProducto, seVende, type ProductoPublico } from "@/lib/tienda/catalogo";
import { fechaCorta } from "@/lib/tienda/preventa";
import { alternarComparacion, useComparador } from "@/lib/tienda/comparador";
import { datosClave } from "@/lib/tienda/ficha";
import { cn } from "@/lib/utils";
import { partesDelPrecioDeTarjeta } from "./Precio";
import { IdeaDeRegalo } from "./Fiestas";

type DatosDeStock = Pick<ProductoPublico, "hay_stock" | "pocas_unidades" | "preventa" | "preventa_fecha" | "en_camino">;

/**
 * El estado de un producto: en stock, últimas unidades, en preventa (con el día desde el que se despacha), sin stock
 * con ingreso próximo, o sin stock. La preventa puede ocupar dos renglones en una tarjeta angosta.
 */
export function EstadoDeStock({ producto, className }: { producto: DatosDeStock; className?: string }) {
  const preventa = preventaDe(producto);
  if (preventa)
    return (
      <span className={cn("inline-flex items-start gap-1.5 text-[13px] font-medium", className, "whitespace-normal")}>
        <span className="mt-[5px] h-2 w-2 shrink-0 rounded-full bg-foreground" aria-hidden />
        <span>Preventa · se despacha desde el {fechaCorta(preventa)}</span>
      </span>
    );
  if (!producto.hay_stock)
    return <span className={cn("text-[13px] text-muted-foreground", className)}>{producto.en_camino ? "Sin stock · próximo ingreso" : "Sin stock"}</span>;
  if (producto.pocas_unidades)
    return (
      <span className={cn("inline-flex items-center gap-1.5 text-[13px] font-medium", className)}>
        <span className="h-2 w-2 rounded-full bg-primary" aria-hidden />
        Últimas unidades
      </span>
    );
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[13px] font-medium text-success", className)}>
      <span className="h-2 w-2 rounded-full bg-success" aria-hidden />
      En stock
    </span>
  );
}

type ProductoParaAgregar = ProductoAgregado & Partial<Pick<ProductoPublico, "sku" | "categoria_nombre" | "precio_final_ars">>;

/** Suma el producto al carrito y lo mide, sin abrir nada: para "Comprar ahora", que va derecho al carrito. */
export function agregarSinAviso(producto: ProductoParaAgregar, cantidad = 1) {
  agregarAlCarrito(producto.id, producto.slug, cantidad);
  medirAgregadoAlCarrito(producto, cantidad);
}

/** Suma el producto al carrito y abre el carrito lateral con el total y lo que va bien con él. */
export function agregarYAvisar(producto: ProductoParaAgregar, cantidad = 1) {
  agregarSinAviso(producto, cantidad);
  abrirAvisoDelCarrito(producto, cantidad);
}

export function compararYAvisar(producto: ProductoPublico) {
  const resultado = alternarComparacion({
    id: producto.id,
    slug: producto.slug,
    nombre: producto.nombre,
    marca: producto.marca,
    imagen: imagenPrincipal(producto),
    categoria_slug: producto.categoria_slug,
  });
  if (resultado === "lleno") toast("Podés comparar hasta tres productos", { description: "Quitá uno de la bandeja de abajo para sumar este." });
}

export function ChipsDeDatos({ datos, className }: { datos: string[]; className?: string }) {
  if (datos.length === 0) return null;
  return (
    <ul className={cn("flex flex-wrap gap-1.5", className)} aria-label="Datos clave">
      {datos.map((dato) => (
        // Cada etiqueta ocupa un renglón: si el dato es largo ("Core 5 120U (10 núcleos, 12 hilos…)") se corta con
        // puntos suspensivos en vez de bajar en tres renglones dentro de la píldora. El dato entero queda en `title`.
        <li key={dato} title={dato} className="max-w-full truncate rounded-chip bg-secondary px-2 py-1 text-xs leading-none">
          {dato}
        </li>
      ))}
    </ul>
  );
}

interface PropsDeTarjeta {
  producto: ProductoPublico;
  /** Muestra el botón para sumarlo al comparador (listados de categoría y búsqueda). */
  conComparar?: boolean;
  className?: string;
}

/**
 * Una tarjeta de producto. Tiene nueve filas (foto, marca, nombre, datos, precio anterior, caja del precio, cuotas,
 * otros medios y botones) y ocupa nueve filas de la grilla que la contiene, compartidas con sus vecinas (`subgrid`):
 * cada fila mide lo que la más alta de la hilera, así las partes de todas las tarjetas quedan a la misma altura aunque
 * un nombre ocupe un renglón y otro dos, o un producto esté rebajado y otro no (pedido de Nico del 14/12/2026). La
 * grilla que la contiene no necesita nada especial; el carrusel del inicio fija sus nueve filas.
 */
export function TarjetaProducto({ producto, conComparar = false, className }: PropsDeTarjeta) {
  const imagen = imagenPrincipal(producto);
  const ruta = rutaDelProducto(producto);
  const comparando = useComparador().some((p) => p.id === producto.id);
  const datos = datosClave(producto, 4);
  const hayOferta = typeof producto.precio_lista_ars === "number" && producto.precio_final_ars !== null && producto.precio_lista_ars > producto.precio_final_ars;
  // Una rebaja de menos de 1 % se anuncia sin número.
  const descuento = descuentoDe(producto);

  return (
    <article
      className={cn(
        // Sin soporte de subgrid, la tarjeta sigue siendo una columna: las filas quedan una debajo de la otra. `relative`:
        // lo que va posicionado adentro (el texto para lectores de pantalla del precio) se recorta con el carrusel.
        // `grid-cols-1`: la única columna mide lo que la tarjeta; sin eso, un dato largo la ensancha y la tarjeta se sale.
        "relative grid min-w-0 grid-cols-1 gap-y-0 rounded-2xl border bg-card p-3 transition-colors [grid-row:span_9] [grid-template-rows:subgrid] hover:border-input",
        comparando ? "border-foreground" : "border-border",
        className,
      )}
    >
      <div className="relative">
        <Link
          to={ruta}
          className="flex h-[170px] items-center justify-center rounded-xl bg-placa-foto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--foco-placa))]"
        >
          {imagen ? (
            <FotoDeProducto src={imagen} alt={producto.nombre} loading="lazy" className="max-h-[146px] max-w-[86%] object-contain mix-blend-multiply" />
          ) : (
            <span className="text-sm text-texto-placa">Sin foto</span>
          )}
        </Link>
        {/* A lo ancho de la foto: "Idea de regalo" va a la derecha y, si no entra al lado de las otras, baja a su propio renglón. */}
        <div className="pointer-events-none absolute inset-x-2 top-2 flex flex-wrap gap-1.5">
          {hayOferta && (
            <span className="rounded-chip bg-primary px-2.5 py-1 text-xs font-bold tabular-nums text-primary-foreground">{descuento >= 1 ? `−${descuento} %` : "Oferta"}</span>
          )}
          {producto.pocas_unidades && producto.hay_stock && <span className="rounded-chip bg-background px-2 py-1 text-[11px] font-bold">Últimas unidades</span>}
          {preventaDe(producto) && <span className="rounded-chip bg-foreground px-2 py-1 text-[11px] font-bold text-background">Preventa</span>}
          <IdeaDeRegalo productoId={producto.id} />
        </div>
      </div>

      {/* Cada fila va siempre, aunque esté vacía: si faltara una, las de abajo se correrían a la fila de otra parte. */}
      <p className="mt-2.5 font-display text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">{producto.marca}</p>
      <h3 className="mt-1.5 min-h-[38px] text-sm font-medium leading-[1.35]">
        <Link to={ruta} className="line-clamp-2 hover:underline">
          {producto.nombre}
        </Link>
      </h3>
      {datos.length > 0 ? <ChipsDeDatos datos={datos} className="mt-2 self-start" /> : <span aria-hidden />}

      {partesDelPrecioDeTarjeta(producto)}

      {conComparar ? (
        <div className="mt-3 flex flex-col justify-end gap-2">
          <EstadoDeStock producto={producto} />
          {/* En una tarjeta angosta (dos por fila en el celular) los dos botones no entran lado a lado: pasan a ir uno
              debajo del otro, a todo el ancho, en vez de apretarse hasta cortar el texto. */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={comparando}
              onClick={() => compararYAvisar(producto)}
              className={cn(
                "flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-input px-2 text-[13px] font-bold transition-colors",
                comparando ? "bg-accent" : "hover:bg-secondary",
              )}
            >
              <span className={cn("h-3.5 w-3.5 rounded-[4px] border-[1.5px] border-foreground", comparando && "border-primary bg-primary")} aria-hidden />
              Comparar
            </button>
            <button
              type="button"
              disabled={!seVende(producto) || producto.precio_final_ars === null}
              onClick={() => agregarYAvisar(producto)}
              className="h-10 min-w-[4.75rem] flex-1 rounded-xl bg-primary px-3 text-[13px] font-bold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-secondary disabled:text-muted-foreground"
            >
              Agregar
            </button>
          </div>
        </div>
      ) : (
        // El stock arriba y el botón a todo el ancho: en tarjetas angostas no se aprietan uno contra el otro.
        <div className="mt-3 flex flex-col justify-end gap-2">
          <EstadoDeStock producto={producto} className="whitespace-nowrap" />
          <button
            type="button"
            disabled={!seVende(producto) || producto.precio_final_ars === null}
            onClick={() => agregarYAvisar(producto)}
            className="h-10 w-full rounded-xl bg-primary px-3.5 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-secondary disabled:text-muted-foreground"
          >
            Agregar
          </button>
        </div>
      )}
    </article>
  );
}

export function TarjetaEsqueleto() {
  return (
    <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-3">
      <Skeleton className="h-[170px] rounded-xl" />
      <Skeleton className="h-3 w-16" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-7 w-28" />
      <Skeleton className="h-10 w-full rounded-xl" />
    </div>
  );
}

const COLUMNAS = {
  seis: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6",
  cinco: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5",
  cuatro: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4",
  "con-filtros": "grid-cols-2 md:grid-cols-3 2xl:grid-cols-4",
} as const;

interface PropsDeGrilla {
  productos: ProductoPublico[];
  cargando?: boolean;
  cantidadEsqueletos?: number;
  columnas?: keyof typeof COLUMNAS;
  conComparar?: boolean;
}

export function GrillaProductos({ productos, cargando, cantidadEsqueletos = 8, columnas = "cuatro", conComparar = false }: PropsDeGrilla) {
  return (
    <div className={cn("grid gap-3", COLUMNAS[columnas])}>
      {cargando && productos.length === 0
        ? Array.from({ length: cantidadEsqueletos }).map((_, i) => <TarjetaEsqueleto key={i} />)
        : productos.map((producto) => <TarjetaProducto key={producto.id} producto={producto} conComparar={conComparar} />)}
    </div>
  );
}
