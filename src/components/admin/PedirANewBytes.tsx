import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { comprarANewBytes, prepararCompraNewBytes, type CompraNewBytesPreparada, type OpcionDeEnvioNewBytes } from "@/lib/api/pagos";

const formatoPesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const pesos = (valor: number | null) => (valor === null ? "sin dato" : formatoPesos.format(valor));
const plazo = (o: OpcionDeEnvioNewBytes) => (o.dias !== null ? ` · ${o.dias} ${o.dias === 1 ? "día" : "días"}` : o.estimado ? ` · ${o.estimado}` : "");
const detalleDelEnvio = (o: OpcionDeEnvioNewBytes) => `${o.nombre} · ${pesos(o.costo)}${plazo(o)}`;

const MODO: Record<CompraNewBytesPreparada["modo"], string> = {
  apagado: "Las compras a New Bytes están apagadas: podés ver la compra, pero no hacerla.",
  prueba: "Entorno de prueba de New Bytes: no genera pedidos reales.",
  produccion: "Compra real en New Bytes: se te cobra y la despachan a la dirección de abajo.",
};

/**
 * La compra a New Bytes con envío directo al comprador o, si la compra es con retiro, al local. El panel la arma con lo que devuelve New Bytes (envíos con
 * dropshipping y medios de pago) y sale recién cuando el administrador la confirma (decisión de Nico del 17/12/2026).
 */
export function PedirANewBytes({ orderId, abierto, alCerrar, alPedir }: { orderId: number; abierto: boolean; alCerrar: () => void; alPedir: () => void }) {
  const [datos, setDatos] = useState<CompraNewBytesPreparada | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [envioId, setEnvioId] = useState<string>("");
  const [medioId, setMedioId] = useState<string>("");
  const [revisado, setRevisado] = useState(false);
  const [comprando, setComprando] = useState(false);
  const [hecha, setHecha] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    let vigente = true;
    setDatos(null);
    setError(null);
    setEnvioId("");
    setMedioId("");
    setRevisado(false);
    setHecha(false);
    prepararCompraNewBytes(orderId)
      .then((leidos) => {
        if (!vigente) return;
        setDatos(leidos);
        // Queda elegido el único envío posible o, si hay varios, el que se cotizó al vender (el que pagó el comprador).
        const cotizado = leidos.pedido.envio_cotizado?.transporte_id;
        if (leidos.envios.length === 1) setEnvioId(String(leidos.envios[0].id));
        else if (cotizado !== undefined && leidos.envios.some((o) => o.id === cotizado)) setEnvioId(String(cotizado));
        if (leidos.medios.length === 1) setMedioId(String(leidos.medios[0].id));
      })
      .catch((e: unknown) => vigente && setError(e instanceof Error ? e.message : "No se pudo preparar la compra."));
    return () => {
      vigente = false;
    };
  }, [abierto, orderId]);

  const envio = datos?.envios.find((o) => String(o.id) === envioId) ?? null;
  const sinDropshipping = datos?.envios_sin_dropshipping ?? [];
  const cobrado = datos?.lineas.reduce((suma, l) => suma + (l.cobrado ?? 0), 0) ?? 0;
  const listo = Boolean(datos?.puede_comprar && envio && medioId && (!datos.hay_que_revisar || revisado)) && !comprando && !hecha;

  async function comprar() {
    if (!datos || !envio || !medioId) return;
    setComprando(true);
    setError(null);
    try {
      const resultado = await comprarANewBytes({ order_id: orderId, envio_id: envio.id, medio_de_pago_id: Number(medioId), revisado: datos.hay_que_revisar ? revisado : undefined });
      setHecha(true);
      toast.success(resultado.modo === "prueba" ? "Compra de prueba hecha en New Bytes" : "Compra hecha en New Bytes");
      alPedir();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "No se pudo hacer la compra.");
    } finally {
      setComprando(false);
    }
  }

  return (
    <Dialog open={abierto} onOpenChange={(abrir) => !abrir && !comprando && alCerrar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Pedir a New Bytes{datos ? ` · ${datos.pedido.order_number}` : ""}</DialogTitle>
          <DialogDescription>{datos ? MODO[datos.modo] : "Preparando la compra con New Bytes."}</DialogDescription>
        </DialogHeader>

        {!datos && !error && <p className="text-sm text-muted-foreground">Consultando envíos y medios de pago en New Bytes.</p>}

        {datos && (
          <div className="space-y-4 text-sm">
            <section className="space-y-1">
              <p className="font-bold">{datos.pedido.en_el_local ? "Se entrega en tu local" : "Se envía a"}</p>
              <p>{datos.pedido.en_el_local ? datos.pedido.recibe : datos.pedido.comprador}</p>
              <p className="text-muted-foreground">{datos.pedido.direccion}</p>
              {datos.pedido.en_el_local && (
                <p className="text-xs text-muted-foreground">
                  {datos.pedido.comprador} retira en el local, así que este flete lo pagás vos. Cargalo en los costos del pedido para ver la ganancia real.
                </p>
              )}
            </section>

            <section className="space-y-1">
              <p className="font-bold">Productos</p>
              <ul className="space-y-0.5">
                {datos.lineas.map((l, i) => (
                  <li key={`${l.nombre}-${i}`} className="flex justify-between gap-3 tabular-nums">
                    <span>
                      {l.cantidad} × {l.nombre}
                      {l.id_del_mayorista ? <span className="text-muted-foreground"> · id {l.id_del_mayorista}</span> : null}
                    </span>
                    <span className="text-right text-muted-foreground">
                      cobrado {pesos(l.cobrado)} · costo al vender {pesos(l.costo)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                Cobrado por estos productos: {pesos(cobrado)}. Envío cobrado en el pedido: {pesos(datos.pedido.envio_cobrado)}.{" "}
                {datos.pedido.envio_cotizado
                  ? `Al vender, New Bytes cotizó ${datos.pedido.envio_cotizado.transporte} a ${pesos(datos.pedido.envio_cotizado.costo)}. `
                  : ""}
                El precio final de New Bytes lo fija su sistema al procesar la compra.
              </p>
            </section>

            {(datos.envios.length > 0 || sinDropshipping.length > 0 || datos.nota_de_envios) && (
              <section className="space-y-2">
                <p className="font-bold">Envío con dropshipping</p>
                {datos.envios.length > 0 && (
                  <RadioGroup value={envioId} onValueChange={setEnvioId}>
                    {datos.envios.map((o) => (
                      <div key={o.id} className="flex items-center gap-2">
                        <RadioGroupItem value={String(o.id)} id={`nb-envio-${o.id}`} />
                        <Label htmlFor={`nb-envio-${o.id}`} className="font-normal">
                          {detalleDelEnvio(o)}
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                )}
                {sinDropshipping.length > 0 && (
                  <div className="space-y-0.5 text-xs text-muted-foreground">
                    <p>New Bytes {datos.envios.length > 0 ? "también cotizó" : "cotizó"} estos envíos, pero no los marca como habilitados para dropshipping:</p>
                    <ul className="list-disc pl-4">
                      {sinDropshipping.map((o) => (
                        <li key={o.id}>{detalleDelEnvio(o)}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {datos.nota_de_envios && <p className="text-xs text-muted-foreground">{datos.nota_de_envios}</p>}
              </section>
            )}

            {datos.medios.length > 0 && (
              <section className="space-y-2">
                <p className="font-bold">Medio de pago en New Bytes</p>
                <RadioGroup value={medioId} onValueChange={setMedioId}>
                  {datos.medios.map((m) => (
                    <div key={m.id} className="flex items-center gap-2">
                      <RadioGroupItem value={String(m.id)} id={`nb-medio-${m.id}`} />
                      <Label htmlFor={`nb-medio-${m.id}`} className="font-normal">
                        {m.nombre}
                        {m.interes ? ` · interés ${m.interes}%` : ""}
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              </section>
            )}

            {datos.avisos.map((aviso) => (
              <Alert key={aviso}>
                <AlertDescription>{aviso}</AlertDescription>
              </Alert>
            ))}

            {datos.hay_que_revisar && (
              <div className="flex items-start gap-2">
                <Checkbox id="nb-revisado" checked={revisado} onCheckedChange={(v) => setRevisado(v === true)} />
                <Label htmlFor="nb-revisado" className="font-normal">
                  Revisé mis pedidos en nb.com.ar y esta compra no salió.
                </Label>
              </div>
            )}

            {datos.motivos.map((motivo) => (
              <Alert key={motivo} variant="destructive">
                <AlertDescription>{motivo}</AlertDescription>
              </Alert>
            ))}

            {hecha && (
              <Alert>
                <AlertDescription>Listo. New Bytes tomó la compra; el detalle quedó guardado en la actividad del pedido.</AlertDescription>
              </Alert>
            )}
          </div>
        )}

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={alCerrar} disabled={comprando}>
            {hecha ? "Cerrar" : "Cancelar"}
          </Button>
          {!hecha && (
            <Button type="button" onClick={comprar} disabled={!listo}>
              {comprando ? "Comprando" : datos?.modo === "prueba" ? "Comprar en el entorno de prueba" : "Comprar a New Bytes"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
