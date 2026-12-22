import { useEffect, useMemo, useState } from "react";
import { listarProductosPorIds, preventaDe, seVende, type PrecioPorMedio, type ProductoPublico } from "./catalogo";
import { fechaDelPedido } from "./preventa";
import { precioConMedio, preciosDe } from "./precios";
import { useCarrito, type LineaDelCarrito } from "./carrito";
import { esPcCompleta, servicioDisponible, useServicios, type ServicioPublico } from "./servicios";

export interface LineaDetallada {
  linea: LineaDelCarrito;
  producto: ProductoPublico | null;
}

/** El carrito con sus productos y servicios cargados desde la vista pública: subtotal y peso para cotizar el envío. */
export function useCarritoDetallado() {
  const { carrito, unidades } = useCarrito();
  const servicios = useServicios();
  const [productos, setProductos] = useState<Map<number, ProductoPublico>>(new Map());
  const [cargando, setCargando] = useState(false);
  const ids = carrito.lineas.map((l) => l.productoId);
  const claveIds = ids.join(",");

  useEffect(() => {
    const faltan = ids.filter((id) => !productos.has(id));
    if (faltan.length === 0) return;
    let cancelado = false;
    setCargando(true);
    listarProductosPorIds(faltan)
      .then((lista) => {
        if (cancelado) return;
        setProductos((previos) => {
          const siguiente = new Map(previos);
          for (const p of lista) siguiente.set(p.id, p);
          for (const id of faltan) if (!siguiente.has(id)) siguiente.set(id, null as unknown as ProductoPublico);
          return siguiente;
        });
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelado) setCargando(false);
      });
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveIds]);

  const lineas = useMemo<LineaDetallada[]>(
    () => carrito.lineas.map((linea) => ({ linea, producto: productos.get(linea.productoId) ?? null })),
    [carrito.lineas, productos],
  );

  const pcCompleta = useMemo(() => esPcCompleta(lineas.map(({ producto }) => producto?.categoria_slug)), [lineas]);
  /** Los servicios que se pueden sumar a este carrito: los "solo con PC" piden una PC completa. */
  const serviciosOfrecidos = useMemo<ServicioPublico[]>(() => servicios.filter((s) => servicioDisponible(s, pcCompleta)), [servicios, pcCompleta]);
  const serviciosElegidos = useMemo<ServicioPublico[]>(
    () => serviciosOfrecidos.filter((s) => carrito.servicios.includes(s.id)),
    [serviciosOfrecidos, carrito.servicios],
  );

  const subtotal = useMemo(
    () =>
      lineas.reduce((suma, { linea, producto }) => suma + (producto?.precio_final_ars ?? 0) * linea.cantidad, 0) +
      serviciosElegidos.reduce((suma, s) => suma + (s.precio_final_ars ?? 0), 0),
    [lineas, serviciosElegidos],
  );

  /** Los medios activos según los productos cargados, del más barato al más caro. */
  const medios = useMemo<PrecioPorMedio[]>(() => {
    const conMedios = lineas.find(({ producto }) => producto && (producto.precios_por_medio ?? []).length > 0)?.producto;
    return conMedios ? preciosDe(conMedios) : [];
  }, [lineas]);

  /** El subtotal de los productos pagando con cada medio (cada uno con su recargo). */
  const subtotalPorMedio = useMemo<Record<string, number>>(() => {
    const totales: Record<string, number> = {};
    for (const medio of medios) {
      totales[medio.id] =
        lineas.reduce((suma, { linea, producto }) => suma + (producto ? (precioConMedio(producto, medio.id) ?? 0) : 0) * linea.cantidad, 0) +
        serviciosElegidos.reduce((suma, s) => suma + (precioConMedio(s, medio.id) ?? 0), 0);
    }
    return totales;
  }, [lineas, medios, serviciosElegidos]);

  const pesoKg = useMemo(() => lineas.reduce((suma, { linea, producto }) => suma + (producto?.peso_kg ?? 1) * linea.cantidad, 0), [lineas]);
  const itemsDeEnvio = useMemo(
    () => lineas.filter(({ producto }) => Boolean(producto)).map(({ linea }) => ({ product_id: linea.productoId, cantidad: linea.cantidad })),
    [lineas],
  );
  const claveDeEnvio = itemsDeEnvio.map((i) => `${i.product_id}x${i.cantidad}`).join(",");

  /** Los productos del carrito que ya se leyeron de la tienda (estén o no publicados). */
  const todoLeido = lineas.every(({ linea }) => productos.has(linea.productoId));

  const problemas = useMemo(
    () =>
      lineas.flatMap(({ linea, producto }) => {
        // Sin leer todavía: está cargando, no es que el producto ya no esté.
        if (!producto && !productos.has(linea.productoId)) return [];
        if (!producto) return [`Un producto del carrito ya no está en la tienda.`];
        if (!seVende(producto)) return [`"${producto.nombre}" se quedó sin stock.`];
        if (producto.precio_final_ars === null) return [`"${producto.nombre}" no tiene precio todavía.`];
        return linea.cantidad > 0 ? [] : [];
      }),
    [lineas, productos],
  );

  /**
   * Si el carrito lleva productos en preventa: desde qué día se despacha la compra entera (el más lejano). Es lo que
   * sabe el navegador; al confirmar decide el servidor, con el stock del momento.
   */
  const preventaFecha = useMemo(() => fechaDelPedido(lineas.map(({ producto }) => (producto ? preventaDe(producto) : null))), [lineas]);

  return {
    carrito,
    lineas,
    unidades,
    subtotal,
    preventaFecha,
    medios,
    subtotalPorMedio,
    pcCompleta,
    serviciosOfrecidos,
    serviciosElegidos,
    pesoKg,
    itemsDeEnvio,
    claveDeEnvio,
    cargando,
    /** Si ya se leyeron de la tienda todos los productos del carrito (estén o no publicados). */
    todoLeido,
    problemas,
    listoParaComprar: lineas.length > 0 && todoLeido && problemas.length === 0 && !cargando,
  };
}
