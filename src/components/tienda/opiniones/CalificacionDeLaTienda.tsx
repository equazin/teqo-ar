import { Link } from "react-router-dom";
import { Estrellas } from "@/components/tienda/opiniones/Estrellas";
import { MINIMO_DE_LA_TIENDA, formatearPromedio, opinionesVerificadas, type ResumenDeCalificacion } from "@/lib/tienda/opiniones";

/**
 * La calificación de la tienda en una línea chica, para la ficha de un producto que todavía no tiene opiniones. Desde
 * `MINIMO_DE_LA_TIENDA` opiniones publicadas; con menos no se muestra.
 */
export function CalificacionDeLaTienda({ resumen }: { resumen: ResumenDeCalificacion }) {
  const promedio = resumen.promedio;
  if (resumen.cantidad < MINIMO_DE_LA_TIENDA || promedio === null) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-foreground">
      {/* El texto ya dice el promedio: las estrellas acompañan y no se leen dos veces. */}
      <span aria-hidden className="inline-flex">
        <Estrellas valor={promedio} className="text-[15px]" />
      </span>
      <span>
        Teqo tiene {formatearPromedio(promedio)} de 5 en {opinionesVerificadas(resumen.cantidad)}.
      </span>
      <Link to="/opiniones" className="-my-3 py-3 font-bold text-foreground hover:underline">
        Ver opiniones
      </Link>
    </p>
  );
}
