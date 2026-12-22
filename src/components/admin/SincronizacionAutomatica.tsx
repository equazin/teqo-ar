import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SurfaceCard } from "@/components/ui/surface-card";
import { cn } from "@/lib/utils";
import {
  guardarSincronizacion,
  obtenerSincronizacion,
  sincronizarAhora,
  textoDeFotosDeAir,
  type CorridaDeSincronizacion,
  type EstadoDeSincronizacion,
  type PruebaDeMetadatosDeAir,
  type ResultadoDeMayorista,
  type TipoDeDolar,
} from "@/lib/api/precios";
import { DEPOSITOS_DE_AIR, type DepositoDeAir } from "@/lib/suppliers/air/reglas";

const formatoPesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 2 });
const formatoFecha = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short" });

const TIPOS: Array<{ valor: TipoDeDolar; nombre: string }> = [
  { valor: "billete", nombre: "Billete" },
  { valor: "divisa", nombre: "Divisa" },
];

function textoDelDolar(corrida: CorridaDeSincronizacion): string {
  const d = corrida.dolar;
  if (d.estado === "apagado") return "Dólar: apagado.";
  if (d.estado === "error") return `Dólar: ${d.error ?? "no se pudo leer"}${d.valor ? ` (leído ${formatoPesos.format(d.valor)})` : ""}.`;
  const valor = d.valor ? formatoPesos.format(d.valor) : "";
  if (d.estado === "sin_cambios") return `Dólar: ${valor}, sin cambios.`;
  return `Dólar: ${valor}${d.anterior ? ` (antes ${formatoPesos.format(d.anterior)})` : ""}.`;
}

function textoDeMayorista(nombre: string, e: ResultadoDeMayorista | undefined): string | null {
  if (!e) return null;
  if (e.estado === "apagada") return `${nombre}: apagada.`;
  if (e.estado === "sin_credenciales" || e.estado === "error") return `${nombre}: ${e.error ?? "no se pudo consultar"}.`;
  if (e.vinculados === 0) return `${nombre}: todavía no hay productos vinculados.${e.nota ? ` ${e.nota}` : ""}`;
  const partes = [`${e.revisados} de ${e.vinculados} productos revisados`, `${e.productos_cambiados} con costo o stock nuevo`];
  if (e.no_encontrados > 0) partes.push(`${e.no_encontrados} que ${nombre} ya no devuelve`);
  if (e.omitidos && e.omitidos > 0) partes.push(`${e.omitidos} con un precio que no se pudo leer`);
  // La nota del mayorista ya dice por qué quedó a medias; sin nota, fue por tiempo.
  const cierre = e.nota ? ` ${e.nota}` : e.estado === "parcial" ? " Faltó tiempo: sigue en la próxima corrida." : "";
  return `${nombre}: ${partes.join(", ")}.${cierre}`;
}

/** Qué se sabe de las fichas de AIR (su consulta de metadatos no está documentada). */
function textoDeMetadatos(m: PruebaDeMetadatosDeAir): string {
  const conQue = m.con_codigo_vinculado ? "un producto vinculado" : "el código de ejemplo de su documentación";
  if (m.estado === "error") return `Fichas de AIR: no se pudo consultar. ${m.error ?? ""}`.trim();
  if (m.estado === "sin_datos") return `Fichas de AIR: la prueba con ${conQue} no devolvió datos${m.error ? ` (${m.error.replace(/\.$/, "")})` : ""}.`;
  const campos = m.campos.slice(0, 8).join(", ");
  if (m.imagenes > 0) return `Fichas de AIR: traen fotos (${m.imagenes} en la prueba con ${conQue}; servidor ${m.servidores.join(", ") || "sin dato"}).`;
  return `Fichas de AIR: no traen fotos en la prueba con ${conQue}. Campos: ${campos || "ninguno"}${m.campos.length > 8 ? " y otros" : ""}.`;
}

/**
 * Precios › Dólar: el dólar del BNA y los costos y el stock de ELIT, New Bytes y AIR. Corre sola a las 9 y a las 18
 * (hora de Argentina) y, de lunes a viernes, también cada hora entre las 10 y las 17 (vercel.json).
 */
export function SincronizacionAutomatica({ alTerminar }: { alTerminar: () => void }) {
  const [estado, setEstado] = useState<EstadoDeSincronizacion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    let cancelado = false;
    obtenerSincronizacion()
      .then((nuevo) => !cancelado && setEstado(nuevo))
      .catch((e: unknown) => !cancelado && setError(e instanceof Error ? e.message : "No se pudo leer la sincronización."));
    return () => {
      cancelado = true;
    };
  }, []);

  async function guardar(cambios: Parameters<typeof guardarSincronizacion>[0]) {
    setOcupado(true);
    try {
      setEstado(await guardarSincronizacion(cambios));
      toast.success("Sincronización guardada");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setOcupado(false);
    }
  }

  async function correr() {
    setOcupado(true);
    try {
      const corrida = await sincronizarAhora();
      setEstado((previo) => (previo ? { ...previo, ultima: corrida } : previo));
      toast.success("Sincronización terminada", { description: `${corrida.recalculados ?? 0} precios recalculados.` });
      alTerminar();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo sincronizar.");
    } finally {
      setOcupado(false);
    }
  }

  function cambiarDeposito(clave: DepositoDeAir) {
    if (!estado) return;
    const actuales = estado.configuracion.air.depositos;
    const nuevos = actuales.includes(clave) ? actuales.filter((d) => d !== clave) : [...actuales, clave];
    if (nuevos.length === 0) {
      toast.error("Dejá marcado al menos un depósito de AIR.");
      return;
    }
    void guardar({ air: { depositos: nuevos } });
  }

  if (error) return <SurfaceCard className="text-sm text-danger lg:col-span-2">{error}</SurfaceCard>;
  if (!estado) return <SurfaceCard className="text-sm text-muted-foreground lg:col-span-2">Cargando la sincronización</SurfaceCard>;

  const { configuracion, ultima } = estado;
  return (
    <SurfaceCard className="space-y-4 lg:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Sincronización automática</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Todos los días a las 9 y a las 18 (hora de Argentina), y de lunes a viernes también cada hora entre las 10 y las 17, se toma
            el dólar del Banco Nación, se traen los costos y el stock de ELIT, de New Bytes y de AIR y se recalculan los precios.
          </p>
        </div>
        <Button type="button" variant="outline" disabled={ocupado} onClick={correr} className="gap-2">
          <RefreshCw className={cn("h-4 w-4", ocupado && "animate-spin")} aria-hidden />
          Sincronizar ahora
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="space-y-3 rounded-xl border border-border p-3">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium">Dólar del BNA automático</span>
            <Switch checked={configuracion.dolar.activo} disabled={ocupado} onCheckedChange={(activo) => guardar({ dolar: { activo } })} />
          </label>
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Cotización de venta:</span>
            {TIPOS.map((tipo) => (
              <button
                key={tipo.valor}
                type="button"
                disabled={ocupado || !configuracion.dolar.activo}
                onClick={() => guardar({ dolar: { tipo: tipo.valor } })}
                aria-pressed={configuracion.dolar.tipo === tipo.valor}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium disabled:opacity-50",
                  configuracion.dolar.tipo === tipo.valor ? "border-foreground bg-foreground text-background" : "border-input hover:bg-secondary",
                )}
              >
                {tipo.nombre}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Con el automático prendido, un dólar cargado a mano dura hasta la próxima corrida.</p>
        </div>

        <div className="space-y-3 rounded-xl border border-border p-3">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium">Costos y stock de ELIT</span>
            <Switch checked={configuracion.elit.activa} disabled={ocupado} onCheckedChange={(activa) => guardar({ elit: { activa } })} />
          </label>
          <p className="text-xs text-muted-foreground">
            {estado.credenciales_elit
              ? "Actualiza los productos que ya están vinculados a ELIT."
              : "Faltan las credenciales de ELIT en Vercel (ELIT_API_USER_ID y ELIT_API_TOKEN)."}
          </p>
        </div>

        <div className="space-y-3 rounded-xl border border-border p-3">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium">Costos y stock de New Bytes</span>
            <Switch checked={configuracion.newbytes.activa} disabled={ocupado} onCheckedChange={(activa) => guardar({ newbytes: { activa } })} />
          </label>
          <p className="text-xs text-muted-foreground">
            {estado.credenciales_newbytes
              ? "Actualiza los productos vinculados a New Bytes; el que sale de su catálogo queda sin stock."
              : "Faltan las credenciales de New Bytes en Vercel (NB_API_USER y NB_API_PASSWORD)."}
          </p>
        </div>

        <div className="space-y-3 rounded-xl border border-border p-3">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium">Costos y stock de AIR</span>
            <Switch checked={configuracion.air.activa} disabled={ocupado} onCheckedChange={(activa) => guardar({ air: { activa } })} />
          </label>
          <div className="space-y-1.5 text-sm">
            <span className="text-muted-foreground">Depósitos que cuentan como stock:</span>
            <div className="flex flex-wrap gap-1.5">
              {DEPOSITOS_DE_AIR.map((deposito) => {
                const marcado = configuracion.air.depositos.includes(deposito.clave);
                return (
                  <button
                    key={deposito.clave}
                    type="button"
                    disabled={ocupado || !configuracion.air.activa}
                    onClick={() => cambiarDeposito(deposito.clave)}
                    aria-pressed={marcado}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium disabled:opacity-50",
                      marcado ? "border-foreground bg-foreground text-background" : "border-input hover:bg-secondary",
                    )}
                  >
                    {deposito.nombre}
                  </button>
                );
              })}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {estado.credenciales_air
              ? "Actualiza los productos vinculados a AIR; el que AIR deja de informar queda sin stock. A los que no tienen foto les trae las que publica AIR. Un cambio de depósitos vale desde la próxima corrida."
              : "Faltan las credenciales de AIR en Vercel (AIR_API_USER y AIR_API_PASS)."}
          </p>
        </div>
      </div>

      <div className="rounded-xl bg-secondary/60 p-3 text-sm">
        {ultima ? (
          <>
            <p className="font-medium">
              Última corrida: {formatoFecha.format(new Date(ultima.empezo))} ({ultima.disparada_por === "cron" ? "automática" : "desde el panel"})
            </p>
            <p className="mt-1 text-muted-foreground">{textoDelDolar(ultima)}</p>
            <p className="text-muted-foreground">{textoDeMayorista("ELIT", ultima.elit)}</p>
            {ultima.newbytes && <p className="text-muted-foreground">{textoDeMayorista("New Bytes", ultima.newbytes)}</p>}
            {ultima.air && <p className="text-muted-foreground">{textoDeMayorista("AIR", ultima.air)}</p>}
            {ultima.air_metadatos && <p className="text-muted-foreground">{textoDeMetadatos(ultima.air_metadatos)}</p>}
            {ultima.air_fotos && <p className="text-muted-foreground">{textoDeFotosDeAir(ultima.air_fotos, formatoFecha.format(new Date(ultima.air_fotos.revisado_en)))}</p>}
            <p className="text-muted-foreground">
              {ultima.error_recalculo ? `Recálculo: ${ultima.error_recalculo}.` : `${ultima.recalculados ?? 0} precios recalculados.`}
            </p>
          </>
        ) : (
          <p className="text-muted-foreground">Todavía no corrió. Podés correrla ahora con el botón o esperar a la próxima corrida automática.</p>
        )}
      </div>
    </SurfaceCard>
  );
}
