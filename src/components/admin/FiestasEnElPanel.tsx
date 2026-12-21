import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SurfaceCard } from "@/components/ui/surface-card";
import { supabase } from "@/lib/supabase";
import { buscarProductos, imagenPrincipal, listarProductosPorIds, type ProductoPublico } from "@/lib/tienda/catalogo";
import { CALENDARIO_DE_FIESTAS, avisoDeEnvios, diaEnArgentina, etapaDelDia, mensajeDeLaFranja, normalizarFiestas, type DatosDeFiestas } from "@/lib/tienda/fiestas";

/**
 * Marketing › Portada del inicio › Fiestas: lo que la tienda necesita saber para el diseño de fiestas y no puede
 * inventar. Las fechas de los envíos (sin ellas, la tienda no nombra ningún plazo) y los productos que llevan la
 * etiqueta "Idea de regalo". Las etapas cambian solas por fecha; esta tarjeta se va cuando terminan las fiestas.
 */

const MAXIMO_DE_IDEAS = 60;
const ULTIMO_DIA = CALENDARIO_DE_FIESTAS[CALENDARIO_DE_FIESTAS.length - 1].hasta;

const FECHAS: Array<{ campo: "limite_navidad" | "despachos_desde" | "limite_reyes"; titulo: string; ayuda: string }> = [
  { campo: "limite_navidad", titulo: "Navidad: pagar hasta el", ayuda: "Los pedidos pagados hasta este día llegan antes de Navidad." },
  { campo: "despachos_desde", titulo: "Año Nuevo: desde el", ayuda: "Los pedidos pagados desde este día salen después de Año Nuevo." },
  { campo: "limite_reyes", titulo: "Reyes: pagar hasta el", ayuda: "Los pedidos pagados hasta este día llegan antes del 6 de enero." },
];

export function FiestasEnElPanel() {
  const [datos, setDatos] = useState<DatosDeFiestas | null>(null);
  const [ideas, setIdeas] = useState<ProductoPublico[]>([]);
  const [busqueda, setBusqueda] = useState("");
  const [resultados, setResultados] = useState<ProductoPublico[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hoy = diaEnArgentina();

  useEffect(() => {
    let cancelado = false;
    Promise.resolve(supabase.from("fiestas").select("limite_navidad, despachos_desde, limite_reyes, ideas_de_regalo").eq("id", 1).maybeSingle())
      .then(async ({ data, error: e }) => {
        if (e) throw new Error(e.message);
        const leidos = normalizarFiestas(data);
        const fichas = await listarProductosPorIds(leidos.ideas_de_regalo);
        if (cancelado) return;
        const porId = new Map(fichas.map((p) => [p.id, p]));
        setDatos(leidos);
        setIdeas(leidos.ideas_de_regalo.map((id) => porId.get(id)).filter((p): p is ProductoPublico => Boolean(p)));
      })
      .catch((e: unknown) => {
        if (!cancelado) setError(e instanceof Error ? e.message : "No se pudieron leer las fechas de las fiestas.");
      });
    return () => {
      cancelado = true;
    };
  }, []);

  useEffect(() => {
    const q = busqueda.trim();
    if (q.length < 2) return void setResultados([]);
    let cancelado = false;
    const espera = window.setTimeout(() => {
      buscarProductos(q, 6)
        .then((lista) => {
          if (!cancelado) setResultados(lista);
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      cancelado = true;
      window.clearTimeout(espera);
    };
  }, [busqueda]);

  // Pasadas las fiestas, la tarjeta no ocupa lugar en el panel.
  if (hoy > ULTIMO_DIA) return null;
  if (error) return <p className="max-w-6xl rounded-xl border border-border p-4 text-sm text-danger">{error}</p>;
  if (!datos) return null;

  async function guardar() {
    if (!datos) return;
    setGuardando(true);
    const fila = {
      limite_navidad: datos.limite_navidad,
      despachos_desde: datos.despachos_desde,
      limite_reyes: datos.limite_reyes,
      ideas_de_regalo: ideas.map((p) => p.id),
      actualizada_en: new Date().toISOString(),
    };
    const { error: e } = await supabase.from("fiestas").update(fila).eq("id", 1);
    setGuardando(false);
    if (e) return void toast.error(`No se pudo guardar: ${e.message}`);
    toast.success("Fiestas guardadas. La tienda lo muestra al recargar.");
  }

  function sumar(p: ProductoPublico) {
    if (ideas.some((x) => x.id === p.id)) return;
    if (ideas.length >= MAXIMO_DE_IDEAS) return void toast.error(`Hasta ${MAXIMO_DE_IDEAS} ideas de regalo.`);
    setIdeas((lista) => [...lista, p]);
    setBusqueda("");
  }

  const etapa = etapaDelDia(hoy);
  const vistaPrevia = etapa ? { franja: mensajeDeLaFranja(etapa, datos, hoy).largo, aviso: avisoDeEnvios(etapa, datos, hoy) } : null;

  return (
    <SurfaceCard className="flex max-w-6xl flex-col gap-5 p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold">Fiestas</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Del 16 de diciembre al 6 de enero la tienda lleva el diseño de fiestas y cambia sola de etapa: Navidad hasta el 24, fin de año hasta el 31 y Reyes hasta el 6. El 7 de enero
            vuelve al diseño de siempre.
          </p>
        </div>
        <Button type="button" onClick={guardar} disabled={guardando}>
          {guardando ? "Guardando" : "Guardar"}
        </Button>
      </div>

      <div className="flex flex-col gap-3">
        <div>
          <h3 className="text-base font-bold">Fechas de los envíos</h3>
          <p className="text-sm text-muted-foreground">Con una fecha cargada, la tienda la muestra en la franja de arriba y en el aviso del inicio. Sin fecha, no nombra ningún plazo.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {FECHAS.map(({ campo, titulo, ayuda }) => (
            <label key={campo} className="flex flex-col gap-1.5 rounded-lg border border-border p-3 text-sm">
              <span className="font-medium">{titulo}</span>
              <Input type="date" value={datos[campo] ?? ""} onChange={(e) => setDatos({ ...datos, [campo]: e.target.value || null })} className="w-[170px]" />
              <span className="text-[13px] text-muted-foreground">{ayuda}</span>
            </label>
          ))}
        </div>
        {vistaPrevia && (
          <p className="rounded-lg bg-secondary px-3 py-2.5 text-[13px]">
            <span className="font-medium">Hoy la franja dice:</span> {vistaPrevia.franja}. <span className="font-medium">Aviso del inicio:</span>{" "}
            {vistaPrevia.aviso ?? "no se muestra, falta la fecha de esta etapa."}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2 text-sm">
        <div>
          <h3 className="text-base font-bold">Ideas de regalo</h3>
          <p className="text-muted-foreground">
            Estos productos llevan la etiqueta "Idea de regalo" en la tienda y van primero en la guía de regalos, cada uno en su rango de precio. Hasta {MAXIMO_DE_IDEAS}.
          </p>
        </div>
        {ideas.length === 0 && <p className="text-[13px] text-muted-foreground">Todavía no elegiste ninguno: la guía arma sola sus muestras con los destacados y las ofertas.</p>}
        <div className="grid gap-2 md:grid-cols-2">
          {ideas.map((p) => {
            const foto = imagenPrincipal(p);
            return (
              <div key={p.id} className="flex items-center gap-2.5 rounded-lg border border-border px-2.5 py-2">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-placa-foto">{foto && <img src={foto} alt="" className="max-h-[30px] max-w-[30px] object-contain mix-blend-multiply" />}</span>
                <span className="min-w-0 flex-1 truncate text-[13px]">{p.nombre}</span>
                <button type="button" onClick={() => setIdeas((lista) => lista.filter((x) => x.id !== p.id))} aria-label={`Quitar ${p.nombre}`} className="rounded-md border border-border p-1">
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
        <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscá un producto para sumarlo" className="max-w-xl" />
        {resultados.map((p) => (
          <button key={p.id} type="button" onClick={() => sumar(p)} className="flex w-full max-w-xl items-center gap-2.5 rounded-lg border border-border px-2.5 py-2 text-left text-[13px] hover:border-input">
            <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate">{p.nombre}</span>
          </button>
        ))}
      </div>
    </SurfaceCard>
  );
}
