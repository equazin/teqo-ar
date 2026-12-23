import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatearPesos } from "@/lib/tienda/dinero";
import {
  canjearCredito,
  elegirModalidad,
  type CompraConCodigo,
  type CuponDeCredito,
  type MiProgramaDeCreador,
  type Modalidad,
} from "@/lib/tienda/creadores";
import { cn } from "@/lib/utils";

const fecha = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "long", year: "numeric" });
const fechaCorta = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short" });
const nombreDelMes = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
const porcentaje = (n: number) => `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(Number(n))} %`;

const ESTADOS: Record<CompraConCodigo["estado"], string> = {
  pendiente: "Pendiente",
  disponible: "Liberada",
  anulada: "Anulada",
};

function Cifra({ titulo, valor, detalle, destacada = false }: { titulo: string; valor: number; detalle?: string | null; destacada?: boolean }) {
  return (
    <div className={cn("flex flex-col gap-1 rounded-2xl border p-5", destacada ? "border-foreground bg-foreground text-background" : "border-border bg-card")}>
      <span className={cn("text-xs font-semibold", destacada ? "text-background/75" : "text-muted-foreground")}>{titulo}</span>
      <span className="text-[28px] font-bold leading-none tracking-[-0.02em] tabular-nums">{formatearPesos(Math.max(Number(valor), 0))}</span>
      {detalle && <span className={cn("text-[13px]", destacada ? "text-background/80" : "text-muted-foreground")}>{detalle}</span>}
    </div>
  );
}

/** Mi cuenta › Creadores: el código, la elección entre crédito y comisión, los números y las compras con el código. */
export function MiSeccionDeCreador({ datos: inicial, alVerCupones }: { datos: MiProgramaDeCreador; alVerCupones: () => void }) {
  const [datos, setDatos] = useState(inicial);
  const [cambiando, setCambiando] = useState(false);
  const [errorDeModalidad, setErrorDeModalidad] = useState<string | null>(null);
  const [monto, setMonto] = useState(String(Math.floor(inicial.resumen.credito_disponible)));
  const [canjeando, setCanjeando] = useState(false);
  const [cupon, setCupon] = useState<CuponDeCredito | null>(null);
  const [errorDelCanje, setErrorDelCanje] = useState<string | null>(null);

  const { creador, programa, resumen, compras, canjes } = datos;
  const enlace = `${window.location.origin}/?creador=${encodeURIComponent(creador.codigo)}`;
  const disponible = Math.floor(Number(resumen.credito_disponible));
  const pedido = Number.parseInt(monto, 10) || 0;

  async function elegir(modalidad: Modalidad) {
    if (modalidad === creador.modalidad) return;
    setCambiando(true);
    setErrorDeModalidad(null);
    try {
      setDatos(await elegirModalidad(modalidad));
    } catch (e: unknown) {
      setErrorDeModalidad(e instanceof Error ? e.message : "No pudimos guardar tu elección.");
    } finally {
      setCambiando(false);
    }
  }

  async function canjear(evento: FormEvent) {
    evento.preventDefault();
    setErrorDelCanje(null);
    if (pedido < 1) {
      setErrorDelCanje("Indicá cuánto crédito querés usar.");
      return;
    }
    if (pedido > disponible) {
      setErrorDelCanje(`Tenés ${formatearPesos(disponible)} de crédito disponible.`);
      return;
    }
    setCanjeando(true);
    try {
      const nuevo = await canjearCredito(pedido);
      setCupon(nuevo);
      const restante = disponible - nuevo.valor;
      setMonto(String(Math.max(restante, 0)));
      setDatos((previo) => ({
        ...previo,
        resumen: { ...previo.resumen, credito_disponible: restante, credito_usado: Number(previo.resumen.credito_usado) + nuevo.valor },
        canjes: [{ codigo: nuevo.codigo, monto: nuevo.valor, fecha: new Date().toISOString(), vence_en: nuevo.vence_en, usado: false, vencido: false }, ...previo.canjes],
      }));
    } catch (e: unknown) {
      setErrorDelCanje(e instanceof Error ? e.message : "No pudimos generar el cupón.");
    } finally {
      setCanjeando(false);
    }
  }

  return (
    <div className="space-y-6">
      {!creador.activo && <p className="rounded-xl bg-secondary p-4 text-sm">Tu código está en pausa: las compras nuevas no suman. Lo que ya sumaste sigue acá.</p>}

      <section className="space-y-3 rounded-2xl border border-border bg-card p-6">
        <div className="space-y-1">
          <span className="text-xs font-semibold text-muted-foreground">Tu código</span>
          <p className="font-mono text-3xl font-bold tracking-[0.12em]">{creador.codigo}</p>
        </div>
        <p className="text-sm text-muted-foreground">
          Quien compra con tu código paga lo mismo. También podés compartir tu enlace: deja el código cargado en el checkout durante 30 días.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="break-all rounded-lg bg-secondary px-3 py-2 text-sm">{enlace}</code>
          <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(enlace)}>
            Copiar enlace
          </Button>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">Qué querés sumar</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Crédito o comisión">
          {(
            [
              { id: "credito", titulo: `Crédito en Teqo · ${porcentaje(creador.porcentaje_credito)}`, detalle: "Para comprar en la tienda con un cupón a tu nombre." },
              { id: "comision", titulo: `Comisión · ${porcentaje(creador.porcentaje_comision)}`, detalle: "En efectivo, se paga una vez por mes." },
            ] as const
          ).map((opcion) => (
            <button
              key={opcion.id}
              type="button"
              role="radio"
              aria-checked={creador.modalidad === opcion.id}
              disabled={cambiando}
              onClick={() => void elegir(opcion.id)}
              className={cn(
                "space-y-1 rounded-2xl border p-5 text-left transition-colors",
                creador.modalidad === opcion.id ? "border-foreground bg-foreground text-background" : "border-input bg-card hover:bg-secondary",
              )}
            >
              <span className="block font-bold">{opcion.titulo}</span>
              <span className={cn("block text-sm", creador.modalidad === opcion.id ? "text-background/80" : "text-muted-foreground")}>{opcion.detalle}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">El cambio vale para las compras que entren desde ahora. Las anteriores siguen como estaban.</p>
        {errorDeModalidad && <p className="rounded-xl bg-error-fondo p-3 text-sm text-danger">{errorDeModalidad}</p>}
      </section>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Cifra titulo="Crédito disponible" valor={resumen.credito_disponible} detalle={resumen.credito_pendiente > 0 ? `Más ${formatearPesos(resumen.credito_pendiente)} pendientes` : null} destacada />
        <Cifra
          titulo="Comisión por cobrar"
          valor={resumen.comision_a_pagar}
          detalle={resumen.comision_pendiente > 0 ? `Más ${formatearPesos(resumen.comision_pendiente)} pendientes` : "Ya liberada, se paga por mes"}
        />
        <Cifra titulo="Ventas con tu código" valor={resumen.vendido} detalle={`${resumen.compras} ${resumen.compras === 1 ? "compra" : "compras"} en productos`} />
      </div>
      {resumen.proxima_liberacion && <p className="text-sm text-muted-foreground">Lo próximo se libera el {fecha.format(new Date(resumen.proxima_liberacion))}.</p>}
      {resumen.credito_a_descontar > 0 && (
        <p className="rounded-xl bg-secondary p-4 text-sm">
          Se anuló una compra cuyo crédito ya habías usado: se descuentan {formatearPesos(resumen.credito_a_descontar)} del crédito que sumes.
        </p>
      )}

      {(disponible > 0 || cupon) && (
        <section className="space-y-4 rounded-2xl border border-border bg-card p-6">
          <div className="space-y-1">
            <h2 className="text-xl font-bold">Usar mi crédito</h2>
            <p className="text-sm text-muted-foreground">
              Te damos un cupón de descuento ya activo en tu cuenta, para usar al finalizar la compra con la sesión abierta. Vale {programa.dias_del_cupon} días; si no lo
              usás, el crédito vuelve.
            </p>
          </div>
          {cupon ? (
            <div className="space-y-3 rounded-xl bg-exito-fondo p-4">
              <p className="font-mono text-2xl font-bold tracking-[0.12em]">{cupon.codigo}</p>
              <p className="text-sm">
                {formatearPesos(cupon.valor)} de descuento. Vence el {fecha.format(new Date(cupon.vence_en))}.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={alVerCupones}>
                  Ver mis cupones
                </Button>
                {disponible - cupon.valor > 0 && (
                  <Button size="sm" variant="outline" onClick={() => setCupon(null)}>
                    Generar otro
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={canjear} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="block flex-1 space-y-1 text-sm">
                <span className="font-medium">Monto del cupón</span>
                <Input inputMode="numeric" value={monto} onChange={(e) => setMonto(e.target.value.replace(/\D/g, "").slice(0, 9))} className="tabular-nums" />
                <span className="block text-xs text-muted-foreground">Hasta {formatearPesos(disponible)}.</span>
              </label>
              <Button type="submit" size="lg" disabled={canjeando}>
                {canjeando ? "Generando" : "Generar el cupón"}
              </Button>
            </form>
          )}
          {errorDelCanje && <p className="rounded-xl bg-error-fondo p-3 text-sm text-danger">{errorDelCanje}</p>}
        </section>
      )}

      {resumen.meses.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-bold">Comisión por mes</h2>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {resumen.meses.map((m) => (
              <li key={m.mes} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium first-letter:uppercase">{nombreDelMes.format(new Date(m.mes))}</p>
                  <p className="text-xs text-muted-foreground">
                    {m.pagado !== null && m.pagado_en
                      ? `Pagada el ${fechaCorta.format(new Date(m.pagado_en))}`
                      : !m.cerrado
                        ? "Mes en curso"
                        : m.a_pagar !== null && m.a_pagar !== undefined && Number(m.a_pagar) !== Number(m.generado)
                          ? "Por pagar, con el ajuste de meses anteriores"
                          : "Por pagar"}
                  </p>
                </div>
                <span className="font-bold tabular-nums">{formatearPesos(Number(m.pagado ?? m.a_pagar ?? m.generado))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-xl font-bold">Compras con tu código</h2>
        {compras.length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no hay compras con tu código. Aparecen acá cuando se pagan.</p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {compras.map((c, i) => (
              <li key={`${c.numero ?? ""}-${i}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium">
                    {fechaCorta.format(new Date(c.fecha))} · {formatearPesos(Number(c.base))} a precio de contado
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {ESTADOS[c.estado]}
                    {c.estado === "pendiente" && c.disponible_desde ? ` hasta el ${fechaCorta.format(new Date(c.disponible_desde))}` : ""}
                    {c.estado === "pendiente" && !c.disponible_desde ? " hasta la entrega y los días de arrepentimiento" : ""}
                    {` · ${c.modalidad === "credito" ? "Crédito" : "Comisión"} ${porcentaje(c.porcentaje)}`}
                    {Number(c.sin_comision) > 0 ? ` · ${Number(c.sin_comision) === 1 ? "1 producto no suma" : `${c.sin_comision} productos no suman`}` : ""}
                    {c.reintegro_parcial ? " · se devolvió una parte" : ""}
                  </p>
                </div>
                <span className={cn("font-bold tabular-nums", c.estado === "anulada" ? "text-muted-foreground line-through" : c.estado === "disponible" ? "text-success" : "text-foreground")}>
                  {formatearPesos(Number(c.monto))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {canjes.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-bold">Cupones de tu crédito</h2>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {canjes.map((k) => (
              <li key={k.codigo} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
                <div className="space-y-0.5">
                  <p className="font-mono text-sm font-bold">{k.codigo}</p>
                  <p className="text-xs text-muted-foreground">
                    {k.usado ? "Usado" : k.vencido ? "Venció sin usarse: el crédito volvió" : k.vence_en ? `Vence el ${fechaCorta.format(new Date(k.vence_en))}` : "Activo"}
                  </p>
                </div>
                <span className="font-bold tabular-nums">{formatearPesos(Number(k.monto))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2 text-sm text-muted-foreground">
        <h2 className="text-base font-bold text-foreground">Cómo funciona</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Cuenta el precio de contado de los productos, pague como pague el comprador. El envío y los servicios no suman, y si usó un cupón, se cuenta después
            del descuento.
          </li>
          <li>Los productos con más de {porcentaje(programa.oferta_maxima ?? 5)} de oferta o en liquidación no suman.</li>
          <li>Cada compra queda pendiente hasta que se entrega y pasan {programa.dias_de_espera} días, el plazo de arrepentimiento.</li>
          <li>Si la compra se cancela, se devuelve o el comprador se arrepiente, se anula lo que sumó. Si se devuelve una parte, baja en esa proporción.</li>
          <li>Tus propias compras no suman con tu código.</li>
        </ul>
      </section>
    </div>
  );
}
