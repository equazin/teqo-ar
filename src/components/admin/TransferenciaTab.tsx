import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SurfaceCard } from "@/components/ui/surface-card";
import { guardarConfiguracionDePagos, leerConfiguracionDePagos, vencerPendientes, type ConfiguracionDePagos } from "@/lib/api/pagos";
import { CUOTAS_SIN_INTERES } from "@/lib/tienda/precios";

const CAMPOS: Array<{ clave: "titular" | "cuit" | "banco" | "cbu" | "alias"; etiqueta: string }> = [
  { clave: "titular", etiqueta: "Titular de la cuenta" },
  { clave: "cuit", etiqueta: "CUIT del titular" },
  { clave: "banco", etiqueta: "Banco o billetera" },
  { clave: "cbu", etiqueta: "CBU o CVU (22 números)" },
  { clave: "alias", etiqueta: "Alias" },
];

/** Configuración › Transferencia y medios: la cuenta para transferir, los medios activos y el plazo para pagar. */
export function TransferenciaTab() {
  const [config, setConfig] = useState<ConfiguracionDePagos | null>(null);
  const [cuenta, setCuenta] = useState<Record<string, string>>({});
  const [horas, setHoras] = useState("");
  const [horasDeMercadoPago, setHorasDeMercadoPago] = useState("");
  const [margenes, setMargenes] = useState<Record<string, string>>({});
  const [guardandoMargenes, setGuardandoMargenes] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  function tomar(c: ConfiguracionDePagos) {
    setConfig(c);
    setCuenta(Object.fromEntries(CAMPOS.map(({ clave }) => [clave, c.transferencia?.[clave] ?? ""])));
    setHoras(c.pendiente_vence_horas === null ? "" : String(c.pendiente_vence_horas));
    setHorasDeMercadoPago(c.pendiente_vence_horas_mercadopago === null || c.pendiente_vence_horas_mercadopago === undefined ? "" : String(c.pendiente_vence_horas_mercadopago));
    setMargenes(Object.fromEntries(c.medios.map((m) => [m.id, String(Number(m.margen_porcentaje ?? 0))])));
  }

  async function guardarMargenes(evento: FormEvent) {
    evento.preventDefault();
    const valores: Record<string, number> = {};
    for (const [id, texto] of Object.entries(margenes)) {
      const numero = Number(texto.replace(",", "."));
      if (!Number.isFinite(numero) || numero < 0 || numero > 500) {
        toast.error("Cada margen va de 0 a 500 %.");
        return;
      }
      valores[id] = numero;
    }
    setGuardandoMargenes(true);
    try {
      tomar(await guardarConfiguracionDePagos({ margenes: valores }));
      toast.success("Márgenes guardados: la tienda ya muestra los precios nuevos");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudieron guardar los márgenes.");
    } finally {
      setGuardandoMargenes(false);
    }
  }

  useEffect(() => {
    leerConfiguracionDePagos()
      .then(tomar)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "No se pudo cargar la configuración."));
  }, []);

  async function guardar(evento: FormEvent) {
    evento.preventDefault();
    setGuardando(true);
    try {
      tomar(
        await guardarConfiguracionDePagos({
          transferencia: { titular: cuenta.titular, cuit: cuenta.cuit, banco: cuenta.banco, cbu: cuenta.cbu, alias: cuenta.alias },
          pendiente_vence_horas: horas.trim() === "" ? null : Number(horas),
          pendiente_vence_horas_mercadopago: horasDeMercadoPago.trim() === "" ? null : Number(horasDeMercadoPago),
        }),
      );
      toast.success("Configuración de pagos guardada");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setGuardando(false);
    }
  }

  async function cambiarMedio(id: string, activo: boolean) {
    try {
      tomar(await guardarConfiguracionDePagos({ medios: { [id]: activo } }));
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo cambiar el medio.");
    }
  }

  async function vencerAhora() {
    try {
      const r = await vencerPendientes();
      toast.success(r.aviso ?? `${r.vencidos} pedidos vencidos`);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo correr el vencimiento.");
    }
  }

  if (error) return <p className="p-6 text-sm text-danger">{error}</p>;
  if (!config) return <p className="p-6 text-sm text-muted-foreground">Cargando la configuración de pagos</p>;

  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
      <SurfaceCard className="space-y-4">
        <div>
          <h2 className="text-lg font-bold">Cuenta para transferir</h2>
          <p className="mt-1 text-sm text-muted-foreground">Lo que ve el comprador al elegir transferencia. Sin cargar, la tienda muestra que los datos están a confirmar.</p>
        </div>
        <form onSubmit={guardar} className="space-y-3">
          {CAMPOS.map(({ clave, etiqueta }) => (
            <label key={clave} className="block space-y-1 text-sm">
              <span className="font-medium">{etiqueta}</span>
              <Input value={cuenta[clave] ?? ""} onChange={(e) => setCuenta({ ...cuenta, [clave]: e.target.value })} />
            </label>
          ))}
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Plazo para pagar por transferencia (horas; vacío: no vence)</span>
            <Input inputMode="numeric" value={horas} onChange={(e) => setHoras(e.target.value)} />
            <span className="block text-xs text-muted-foreground">Pasado el plazo, el pedido pendiente vence y libera el stock. Una transferencia que llega después igual se puede confirmar.</span>
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Plazo para pagar con Mercado Pago (horas; vacío: el de transferencia)</span>
            <Input inputMode="numeric" value={horasDeMercadoPago} onChange={(e) => setHorasDeMercadoPago(e.target.value)} />
            <span className="block text-xs text-muted-foreground">Mercado Pago se paga en el momento: con un plazo corto, una compra abandonada no retiene el stock. Los pedidos vencidos se revisan cada 15 minutos.</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={guardando}>
              Guardar
            </Button>
            <Button type="button" variant="outline" onClick={vencerAhora}>
              Vencer pendientes ahora
            </Button>
          </div>
        </form>
      </SurfaceCard>

      <SurfaceCard className="space-y-4">
        <div>
          <h2 className="text-lg font-bold">Medios de pago</h2>
          <p className="mt-1 text-sm text-muted-foreground">El checkout ofrece solo los activos. Mercado Pago, Mobbex y Openpay necesitan además sus credenciales en el hosting; antes de activarlos, cargá el margen que cubra su comisión.</p>
        </div>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {config.medios.map((medio) => (
            <li key={medio.id} className="flex items-center justify-between gap-3 px-3 py-3 text-sm">
              <span>
                <span className="font-bold">{medio.nombre}</span>
                <span className="block text-xs text-muted-foreground">{medio.detalle}</span>
                {(medio.id === "mercadopago" || medio.id === "mercadopago_cuotas") && (
                  <span className={`block text-xs ${config.mercadopago_configurado ? "text-success" : "text-danger"}`}>
                    {config.mercadopago_configurado ? (config.webhook_configurado ? "Credenciales y secreto del aviso cargados" : "Falta el secreto del aviso: los pagos no se acreditan") : "Faltan las credenciales en el hosting"}
                  </span>
                )}
                {(medio.id === "mobbex" || medio.id === "openpay") && (
                  <span className={`block text-xs ${(medio.id === "mobbex" ? config.mobbex_configurado : config.openpay_configurado) ? "text-success" : "text-danger"}`}>
                    {(medio.id === "mobbex" ? config.mobbex_configurado : config.openpay_configurado)
                      ? "Credenciales cargadas. Cada pago se confirma consultándolo con esas credenciales."
                      : "Faltan las credenciales en el hosting: aunque esté activo, el checkout no lo ofrece"}
                  </span>
                )}
                {medio.id === "mercadopago" && <span className="block text-xs text-muted-foreground">Mercado Pago deja pagar en 1 sola cuota.</span>}
                {medio.id === "mercadopago_cuotas" && (
                  <span className="block text-xs text-muted-foreground">
                    Hasta {CUOTAS_SIN_INTERES} cuotas y solo con crédito. Las {CUOTAS_SIN_INTERES} cuotas sin interés tienen que estar activadas en la cuenta de Mercado Pago (Costos y cuotas): si
                    no, el cliente paga interés.
                  </span>
                )}
              </span>
              <Button type="button" size="sm" variant={medio.activo ? "outline" : "default"} onClick={() => cambiarMedio(medio.id, !medio.activo)}>
                {medio.activo ? "Desactivar" : "Activar"}
              </Button>
            </li>
          ))}
        </ul>
        <form onSubmit={guardarMargenes} className="space-y-3 border-t border-border pt-4">
          <div>
            <h3 className="font-bold">Margen por medio de pago</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Margen sobre el costo según cómo paga el cliente: precio = costo en pesos × (1 + margen) + IVA. La tienda muestra el precio de cada medio y cobra el del
              elegido. Una regla de precios por categoría o producto suma su margen encima. El envío no lleva margen.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {config.medios.map((medio) => (
              <label key={medio.id} className="block space-y-1 text-sm">
                <span className="font-medium">{medio.nombre} (% sobre el costo)</span>
                <Input inputMode="decimal" value={margenes[medio.id] ?? "0"} onChange={(e) => setMargenes({ ...margenes, [medio.id]: e.target.value })} />
              </label>
            ))}
          </div>
          <Button type="submit" disabled={guardandoMargenes}>
            Guardar márgenes
          </Button>
        </form>
      </SurfaceCard>
    </div>
  );
}
