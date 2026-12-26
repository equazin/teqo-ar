import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SurfaceCard } from "@/components/ui/surface-card";
import { guardarEnvios, obtenerEnvios } from "@/lib/api/envios";
import { supabase } from "@/lib/supabase";

interface MayoristaDirecto {
  id: string;
  name: string;
  envio_tarifa_plana: number | null;
  envio_demora_dias_min: number | null;
  envio_demora_dias_max: number | null;
}

interface Borrador {
  tarifa: string;
  min: string;
  max: string;
}

const aBorrador = (m: MayoristaDirecto): Borrador => ({
  tarifa: m.envio_tarifa_plana === null ? "" : String(m.envio_tarifa_plana),
  min: m.envio_demora_dias_min === null ? "" : String(m.envio_demora_dias_min),
  max: m.envio_demora_dias_max === null ? "" : String(m.envio_demora_dias_max),
});

/** El mismo criterio que el servidor (api/_tienda/envios.ts) para reconocer a New Bytes entre los mayoristas. */
const esNewBytes = (nombre: string): boolean => nombre.toLowerCase().replace(/\s+/g, "") === "newbytes";

/**
 * Configuración › Envíos: los mayoristas que despachan directo al cliente.
 * El envío de lo de New Bytes se cobra por cotización: la compra le pregunta a New Bytes cuánto sale mandar esos
 * productos a ese código postal. Su tarifa plana queda de respaldo, para cuando New Bytes no responde. Los demás
 * mayoristas directos pagan su tarifa plana por pedido. Si el carrito mezcla con lo que despacha Teqo, se cobra solo
 * el envío más alto.
 */
export function EnvioDeMayoristas() {
  const [mayoristas, setMayoristas] = useState<MayoristaDirecto[]>([]);
  const [borradores, setBorradores] = useState<Record<string, Borrador>>({});
  const [guardando, setGuardando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // El recargo sobre lo que cotiza New Bytes; nulo hasta leerlo (o si no se pudo leer: el campo no se muestra).
  const [recargo, setRecargo] = useState<string | null>(null);
  const [guardandoRecargo, setGuardandoRecargo] = useState(false);

  useEffect(() => {
    let cancelado = false;
    supabase
      .from("suppliers")
      .select("id, name, envio_tarifa_plana, envio_demora_dias_min, envio_demora_dias_max")
      .eq("despacho_directo", true)
      .order("name")
      .then(({ data, error: e }) => {
        if (cancelado) return;
        if (e) {
          setError(e.message);
          return;
        }
        const lista = (data ?? []) as MayoristaDirecto[];
        setMayoristas(lista);
        setBorradores(Object.fromEntries(lista.map((m) => [m.id, aBorrador(m)])));
      });
    obtenerEnvios()
      .then((estado) => {
        if (!cancelado) setRecargo(String(estado.new_bytes?.recargo_porcentaje ?? 0));
      })
      .catch(() => {
        /* sin el dato no se muestra el campo; el resto de la pantalla sirve igual */
      });
    return () => {
      cancelado = true;
    };
  }, []);

  async function guardarRecargo(evento: FormEvent) {
    evento.preventDefault();
    const porcentaje = Number((recargo ?? "").trim().replace(",", ".") || "0");
    if (!(porcentaje >= 0 && porcentaje <= 300)) return void toast.error("El recargo es un porcentaje entre 0 y 300.");
    setGuardandoRecargo(true);
    try {
      const estado = await guardarEnvios({ new_bytes: { recargo_porcentaje: porcentaje } });
      setRecargo(String(estado.new_bytes?.recargo_porcentaje ?? porcentaje));
      toast.success("Recargo de New Bytes guardado");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setGuardandoRecargo(false);
    }
  }

  function guardar(evento: FormEvent, mayorista: MayoristaDirecto) {
    evento.preventDefault();
    const borrador = borradores[mayorista.id];
    const tarifa = borrador.tarifa.trim() === "" ? null : Number(borrador.tarifa.replace(",", "."));
    const min = borrador.min.trim() === "" ? null : Number(borrador.min);
    const max = borrador.max.trim() === "" ? null : Number(borrador.max);
    if (tarifa !== null && !(tarifa >= 0)) return void toast.error("La tarifa es un precio final en pesos, o vacía.");
    if ((min !== null && !Number.isInteger(min)) || (max !== null && !Number.isInteger(max)) || (min !== null && max !== null && max < min)) {
      return void toast.error("Revisá la demora: días enteros y la máxima no menor que la mínima.");
    }
    return guardarValores(mayorista, tarifa, min, max);
  }

  /** Deja a New Bytes sin tarifa plana, con los plazos como están guardados: la ficha y el carrito pasan a decir "A calcular". */
  function vaciarTarifa(mayorista: MayoristaDirecto) {
    return guardarValores(mayorista, null, mayorista.envio_demora_dias_min, mayorista.envio_demora_dias_max);
  }

  async function guardarValores(mayorista: MayoristaDirecto, tarifa: number | null, min: number | null, max: number | null) {
    setGuardando(mayorista.id);
    try {
      const { error: e } = await supabase
        .from("suppliers")
        .update({ envio_tarifa_plana: tarifa, envio_demora_dias_min: min, envio_demora_dias_max: max, updated_at: new Date().toISOString() })
        .eq("id", mayorista.id);
      if (e) throw new Error(e.message);
      const guardado = { ...mayorista, envio_tarifa_plana: tarifa, envio_demora_dias_min: min, envio_demora_dias_max: max };
      setMayoristas((previos) => previos.map((m) => (m.id === mayorista.id ? guardado : m)));
      setBorradores((previos) => ({ ...previos, [mayorista.id]: aBorrador(guardado) }));
      toast.success(`Envío de ${mayorista.name} guardado`);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setGuardando(null);
    }
  }

  if (error) return <SurfaceCard className="text-sm text-danger lg:col-span-2">{error}</SurfaceCard>;
  if (mayoristas.length === 0) return null;

  return (
    <SurfaceCard className="space-y-4 lg:col-span-2">
      <div>
        <h2 className="text-lg font-bold">Mayoristas que despachan directo</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Sus productos los manda el mayorista a la casa del cliente. Si el carrito también tiene productos que despacha Teqo, se cobra solo el
          envío más alto.
        </p>
      </div>
      {mayoristas.map((m) => {
        const borrador = borradores[m.id] ?? aBorrador(m);
        const cambiar = (campo: keyof Borrador, valor: string) => setBorradores((previos) => ({ ...previos, [m.id]: { ...borrador, [campo]: valor } }));
        const porCotizacion = esNewBytes(m.name);
        return (
          <div key={m.id} className="space-y-3 rounded-xl border border-border p-3">
            <form onSubmit={(e) => guardar(e, m)} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_1fr_auto]">
              <p className="text-sm font-bold sm:self-center">{m.name}</p>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{porCotizacion ? "Tarifa plana de respaldo (precio final)" : "Tarifa plana (precio final)"}</span>
                <Input
                  inputMode="decimal"
                  value={borrador.tarifa}
                  onChange={(e) => cambiar("tarifa", e.target.value)}
                  placeholder={porCotizacion ? "Vacía: sin respaldo" : "Vacía: sin cargar"}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Demora mínima (días)</span>
                <Input inputMode="numeric" value={borrador.min} onChange={(e) => cambiar("min", e.target.value)} />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Demora máxima (días)</span>
                <Input inputMode="numeric" value={borrador.max} onChange={(e) => cambiar("max", e.target.value)} />
              </label>
              <Button type="submit" disabled={guardando === m.id}>
                Guardar
              </Button>
            </form>
            {porCotizacion ? (
              <>
                <p className="text-sm text-muted-foreground">
                  El envío de {m.name} se cobra por cotización: cuando el comprador carga su dirección, la tienda le pregunta a {m.name} cuánto
                  sale mandar esos productos a ese código postal y cobra eso. Toma el más barato entre Entregar y Andreani a domicilio, los dos
                  con dropshipping. Si {m.name} no ofrece ninguno de los dos para ese código postal, la compra no se puede hacer y el comprador
                  ve un aviso para que escriba.
                </p>
                {m.envio_tarifa_plana !== null ? (
                  <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
                    <p>
                      Todavía hay una tarifa plana cargada. La ficha y el carrito la anuncian como el envío a todo el país antes de pedir la
                      dirección, y la compra la cobra solo si {m.name} no responde la cotización. Vaciala para que la ficha y el carrito digan «A
                      calcular».
                    </p>
                    <Button type="button" variant="outline" size="sm" disabled={guardando === m.id} onClick={() => vaciarTarifa(m)}>
                      Vaciar la tarifa
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Sin tarifa plana cargada, la ficha y el carrito dicen «A calcular» hasta que el comprador carga su dirección. Si {m.name} no
                    responde la cotización, el comprador tiene que probar de nuevo en unos minutos.
                  </p>
                )}
                {recargo !== null ? (
                  <form onSubmit={guardarRecargo} className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
                    <label className="block space-y-1 text-sm">
                      <span className="font-medium">Recargo sobre lo que cotiza {m.name} (%)</span>
                      <Input inputMode="decimal" value={recargo} onChange={(e) => setRecargo(e.target.value)} />
                      <span className="block text-xs text-muted-foreground">
                        Se le suma a la cotización antes de cobrársela al comprador. Sirve si {m.name} factura el envío más caro que lo que
                        cotiza, por ejemplo con el IVA aparte. En cero se cobra lo cotizado, redondeado.
                      </span>
                    </label>
                    <Button type="submit" variant="outline" disabled={guardandoRecargo}>
                      Guardar recargo
                    </Button>
                  </form>
                ) : null}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Paga esta tarifa plana por pedido. Sin tarifa cargada, sus productos no se pueden comprar.</p>
            )}
          </div>
        );
      })}
    </SurfaceCard>
  );
}
