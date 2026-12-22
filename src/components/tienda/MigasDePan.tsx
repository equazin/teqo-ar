import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

export interface Miga {
  nombre: string;
  ruta?: string;
}

/**
 * Las migas. Los enlaces llevan relleno arriba y abajo, que no mueve nada de lugar (son texto en línea) pero agranda
 * la zona que se puede tocar con el dedo.
 */
export function MigasDePan({ migas }: { migas: Miga[] }) {
  return (
    <nav aria-label="Estás en" className="text-sm text-muted-foreground">
      <ol className="flex flex-wrap items-center gap-1">
        <li>
          <Link to="/" className="-my-2.5 py-2.5 hover:underline">
            Inicio
          </Link>
        </li>
        {migas.map((miga, i) => (
          <li key={`${miga.nombre}-${i}`} className="flex items-center gap-1">
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            {miga.ruta ? (
              <Link to={miga.ruta} className="-my-2.5 py-2.5 hover:underline">
                {miga.nombre}
              </Link>
            ) : (
              <span className="text-foreground" aria-current="page">
                {miga.nombre}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
