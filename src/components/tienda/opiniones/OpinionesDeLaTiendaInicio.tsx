import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Bloque, EncabezadoDeSeccion } from "@/components/tienda/Seccion";
import { Estrellas } from "@/components/tienda/opiniones/Estrellas";
import { TarjetaDeOpinion } from "@/components/tienda/opiniones/TarjetaDeOpinion";
import {
  MINIMO_DE_LA_TIENDA,
  formatearPromedio,
  leerOpinionesDeLaTienda,
  todasVerificadas,
  type OpinionPublica,
  type OpinionesDeLaTienda,
} from "@/lib/tienda/opiniones";

/** Cuántas opiniones, de las más nuevas, trae el carrusel. */
const EN_EL_CARRUSEL = 10;

/** Margen en píxeles para dar por llegado un borde: el desplazamiento suave a veces se queda a uno del final. */
const TOLERANCIA = 4;

/** La nota de la tienda, al costado del carrusel en la computadora y arriba en el celular. */
function NotaDeLaTienda({ promedio, cantidad }: { promedio: number; cantidad: number }) {
  return (
    <div className="flex flex-col gap-2.5">
      <EncabezadoDeSeccion titulo="Opiniones de la tienda" />
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 md:flex-col md:items-start md:gap-2.5">
        {/* Las estrellas ya dicen el promedio a los lectores de pantalla. */}
        <span aria-hidden className="text-4xl font-bold leading-none tabular-nums md:text-[56px]">
          {formatearPromedio(promedio)}
        </span>
        <Estrellas valor={promedio} className="text-xl tracking-[2px] md:text-[22px]" />
        <span className="text-sm text-muted-foreground">{todasVerificadas(cantidad)}</span>
      </div>
      <Link to="/opiniones" className="-my-3 self-start py-3 text-sm font-bold hover:underline">
        Ver todas →
      </Link>
    </div>
  );
}

/**
 * Las opiniones en una fila que se desliza, como el carrusel de productos: flechas en la computadora y arrastre con el
 * dedo en el celular. Cada flecha se esconde cuando no hay nada más de ese lado, así la de la izquierda no tapa el
 * texto de la primera tarjeta al empezar.
 */
function CarruselDeOpiniones({ opiniones }: { opiniones: OpinionPublica[] }) {
  const pista = useRef<HTMLUListElement>(null);
  const [alPrincipio, setAlPrincipio] = useState(true);
  const [alFinal, setAlFinal] = useState(true);

  const medir = useCallback(() => {
    const el = pista.current;
    if (!el) return;
    setAlPrincipio(el.scrollLeft <= TOLERANCIA);
    setAlFinal(el.scrollLeft + el.clientWidth >= el.scrollWidth - TOLERANCIA);
  }, []);

  useEffect(() => {
    medir();
    window.addEventListener("resize", medir);
    return () => window.removeEventListener("resize", medir);
  }, [medir, opiniones.length]);

  const mover = (sentido: -1 | 1) => pista.current?.scrollBy({ left: sentido * pista.current.clientWidth * 0.9, behavior: "smooth" });
  const flecha = "absolute top-1/2 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card shadow-md hover:bg-secondary md:flex";

  return (
    <div className="relative min-w-0">
      <ul
        ref={pista}
        onScroll={medir}
        aria-label="Últimas opiniones"
        className="flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {opiniones.map((opinion) => (
          <li key={opinion.id} className="flex w-[82%] shrink-0 snap-start sm:w-[300px]">
            <TarjetaDeOpinion opinion={opinion} mostrarCompro variante="carrusel" className="flex-1" />
          </li>
        ))}
      </ul>
      {!alPrincipio && (
        <button type="button" onClick={() => mover(-1)} aria-label="Ver las opiniones anteriores" className={`${flecha} -left-3`}>
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </button>
      )}
      {!alFinal && (
        <button type="button" onClick={() => mover(1)} aria-label="Ver más opiniones" className={`${flecha} -right-3`}>
          <ChevronRight className="h-5 w-5" aria-hidden />
        </button>
      )}
    </div>
  );
}

/**
 * Las opiniones de la tienda en el inicio, en un carrusel (la opción 1, elegida por Nico el 14/12/2026):
 * la nota a la izquierda y las opiniones más nuevas a la derecha. Se carga sola y no ocupa lugar mientras carga, si
 * falla o si todavía no hay `MINIMO_DE_LA_TIENDA` opiniones publicadas. No muestra la provincia de quien opinó: el
 * formulario no pide permiso para publicarla.
 */
export function OpinionesDeLaTiendaInicio() {
  const [datos, setDatos] = useState<OpinionesDeLaTienda | null>(null);

  useEffect(() => {
    let cancelado = false;
    leerOpinionesDeLaTienda(EN_EL_CARRUSEL)
      .then((d) => {
        if (!cancelado) setDatos(d);
      })
      .catch(() => {
        // Es un agregado del inicio: si no se pudo leer, el inicio sigue sin las opiniones.
        if (!cancelado) setDatos(null);
      });
    return () => {
      cancelado = true;
    };
  }, []);

  if (!datos) return null;
  const { tienda, opiniones } = datos;
  const promedio = tienda.promedio;
  if (tienda.cantidad < MINIMO_DE_LA_TIENDA || promedio === null || opiniones.length === 0) return null;

  return (
    <Bloque etiqueta="Opiniones de la tienda">
      <div className="grid grid-cols-1 items-center gap-5 md:grid-cols-[250px_minmax(0,1fr)] md:gap-8">
        <NotaDeLaTienda promedio={promedio} cantidad={tienda.cantidad} />
        <CarruselDeOpiniones opiniones={opiniones} />
      </div>
    </Bloque>
  );
}
