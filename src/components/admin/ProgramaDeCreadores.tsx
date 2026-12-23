import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SurfaceCard } from "@/components/ui/surface-card";
import {
  comprasDeCreador,
  deshacerPagoDeCreador,
  guardarCreador,
  guardarReglasDeCreadores,
  leerPanelDeCreadores,
  marcarPagoDeCreador,
  type CompraDelPanel,
  type CreadorAGuardar,
  type CreadorDelPanel,
  type PanelDeCreadores,
  type ReglasDeCreadores,
} from "@/lib/api/creadoresPanel";
import { limpiarCodigo } from "@/lib/tienda/creadores";

const CLASE_SELECT = "h-10 w-full rounded-xl border border-input bg-card px-3 text-sm";
const pesos = (n: number) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(Number(n));
const fecha = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", year: "numeric" });
const nombreDelMes = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
const porcentaje = (n: number) => `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(Number(n))} %`;

const ESTADOS: Record<CompraDelPanel["estado"], string> = { pendiente: "Pendiente", disponible: "Liberada", anulada: "Anulada" };

/** En un mes sin pagar: cuánto hay que pagar, si no es lo mismo que generó (se ajusta por los meses ya pagados). */
function ajusteDelMes(m: { generado: number; pagado: number | null; a_pagar?: number | null }): string {
  if (m.pagado !== null || m.a_pagar === null || m.a_pagar === undefined || Number(m.a_pagar) === Number(m.generado)) return "";
  return Number(m.a_pagar) < Number(m.generado)
    ? ` · a pagar ${pesos(Number(m.a_pagar))}: se descuenta lo que ya cobró de más`
    : ` · a pagar ${pesos(Number(m.a_pagar))}: suma lo que quedó sin pagar de un mes anterior`;
}

function Reglas({ inicial, alGuardar }: { inicial: ReglasDeCreadores; alGuardar: (r: ReglasDeCreadores) => void }) {
  const [r, setR] = useState(inicial);
  const [guardando, setGuardando] = useState(false);

  async function guardar() {
    setGuardando(true);
    try {
      const guardadas = await guardarReglasDeCreadores(r);
      setR(guardadas);
      alGuardar(guardadas);
      toast.success(guardadas.activo ? "Reglas guardadas: el programa está activo." : "Reglas guardadas (programa apagado: los códigos no suman).");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudieron guardar las reglas.");
    } finally {
      setGuardando(false);
    }
  }

  const campos: Array<{ clave: keyof Omit<ReglasDeCreadores, "activo">; etiqueta: string; ayuda?: string; paso?: string }> = [
    { clave: "porcentaje_credito", etiqueta: "Crédito por defecto (%)", ayuda: "Para los creadores nuevos.", paso: "0.5" },
    { clave: "porcentaje_comision", etiqueta: "Comisión por defecto (%)", ayuda: "Para los creadores nuevos.", paso: "0.5" },
    { clave: "dias_de_espera", etiqueta: "Días desde la entrega hasta liberar", ayuda: "10 = plazo de arrepentimiento." },
    { clave: "dias_del_cupon", etiqueta: "Días para usar el cupón del crédito", ayuda: "Si vence sin usarse, el crédito vuelve." },
    { clave: "oferta_maxima", etiqueta: "Oferta máxima que suma (%)", ayuda: "Un producto con más oferta que esta no suma.", paso: "0.5" },
    { clave: "tope_sobre_ganancia", etiqueta: "Tope de la comisión sobre la ganancia (%)", ayuda: "Si la comisión de un producto lo pasa, ese producto no suma." },
  ];

  return (
    <SurfaceCard className="space-y-4">
      <div>
        <h3 className="text-base font-bold">Reglas</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Cuenta el precio de contado de los productos, pague como pague el comprador, sin envío ni servicios y después del cupón. Una devolución parcial baja lo
          que sumó en la misma proporción. Los porcentajes de cada creador se cambian en su ficha.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={r.activo} onChange={(e) => setR({ ...r, activo: e.target.checked })} />
        Programa activo (el checkout acepta los códigos y las compras suman)
      </label>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {campos.map((c) => (
          <label key={c.clave} className="space-y-1 text-sm">
            <span className="font-medium">{c.etiqueta}</span>
            <Input type="number" min={0} step={c.paso ?? "1"} value={r[c.clave]} onChange={(e) => setR({ ...r, [c.clave]: Number(e.target.value) || 0 })} />
            {c.ayuda && <span className="block text-xs text-muted-foreground">{c.ayuda}</span>}
          </label>
        ))}
      </div>
      <Button onClick={() => void guardar()} disabled={guardando}>
        {guardando ? "Guardando" : "Guardar reglas"}
      </Button>
    </SurfaceCard>
  );
}

function FormularioDeCreador({
  inicial,
  reglas,
  alGuardar,
  alCancelar,
}: {
  inicial: CreadorDelPanel | null;
  reglas: ReglasDeCreadores;
  alGuardar: (panel: PanelDeCreadores) => void;
  alCancelar?: () => void;
}) {
  const vacio: CreadorAGuardar = {
    nombre: "",
    email: "",
    codigo: "",
    modalidad: "credito",
    porcentaje_credito: reglas.porcentaje_credito,
    porcentaje_comision: reglas.porcentaje_comision,
    activo: true,
    notas: "",
  };
  const [c, setC] = useState<CreadorAGuardar>(
    inicial
      ? {
          id: inicial.id,
          nombre: inicial.nombre,
          email: inicial.email,
          codigo: inicial.codigo,
          modalidad: inicial.modalidad,
          porcentaje_credito: Number(inicial.porcentaje_credito),
          porcentaje_comision: Number(inicial.porcentaje_comision),
          activo: inicial.activo,
          notas: inicial.notas ?? "",
        }
      : vacio,
  );
  const [guardando, setGuardando] = useState(false);

  async function guardar(evento: FormEvent) {
    evento.preventDefault();
    setGuardando(true);
    try {
      const panel = await guardarCreador(c);
      toast.success(inicial ? "Creador actualizado." : `Creador cargado: el código ${c.codigo} ya suma.`);
      if (!inicial) setC(vacio);
      alGuardar(panel);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar el creador.");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={guardar} noValidate className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span className="font-medium">Nombre</span>
          <Input value={c.nombre} onChange={(e) => setC({ ...c, nombre: e.target.value })} maxLength={80} placeholder="Salvador" />
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Email de su cuenta en la tienda</span>
          <Input type="email" value={c.email} onChange={(e) => setC({ ...c, email: e.target.value.trim() })} maxLength={320} />
          <span className="block text-xs text-muted-foreground">Con ese email entra a Mi cuenta y ve su sección.</span>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Código</span>
          <Input value={c.codigo} onChange={(e) => setC({ ...c, codigo: limpiarCodigo(e.target.value) })} placeholder="SALVA" className="font-mono" />
          <span className="block text-xs text-muted-foreground">De 3 a 20 letras o números.</span>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Crédito (%)</span>
          <Input type="number" min={0} max={50} step="0.5" value={c.porcentaje_credito} onChange={(e) => setC({ ...c, porcentaje_credito: Number(e.target.value) || 0 })} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Comisión (%)</span>
          <Input type="number" min={0} max={50} step="0.5" value={c.porcentaje_comision} onChange={(e) => setC({ ...c, porcentaje_comision: Number(e.target.value) || 0 })} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Suma como</span>
          <select className={CLASE_SELECT} value={c.modalidad} onChange={(e) => setC({ ...c, modalidad: e.target.value === "comision" ? "comision" : "credito" })}>
            <option value="credito">Crédito en la tienda</option>
            <option value="comision">Comisión en efectivo</option>
          </select>
          <span className="block text-xs text-muted-foreground">El creador también lo puede cambiar desde su cuenta.</span>
        </label>
      </div>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Notas internas</span>
        <Input value={c.notas} onChange={(e) => setC({ ...c, notas: e.target.value })} maxLength={500} placeholder="Canal, cómo le pagamos, acuerdos" />
      </label>
      {inicial && (
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={c.activo} onChange={(e) => setC({ ...c, activo: e.target.checked })} />
          Activo (si lo pausás, el código deja de aceptarse; lo ya sumado se mantiene)
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={guardando}>
          {guardando ? "Guardando" : inicial ? "Guardar cambios" : "Agregar creador"}
        </Button>
        {alCancelar && (
          <Button type="button" variant="outline" onClick={alCancelar}>
            Cancelar
          </Button>
        )}
      </div>
    </form>
  );
}

function FichaDeCreador({ creador, reglas, alCambiar }: { creador: CreadorDelPanel; reglas: ReglasDeCreadores; alCambiar: (panel: PanelDeCreadores) => void }) {
  const [editando, setEditando] = useState(false);
  const [compras, setCompras] = useState<CompraDelPanel[] | null>(null);
  const [viendoCompras, setViendoCompras] = useState(false);
  const [procesando, setProcesando] = useState<string | null>(null);
  const r = creador.resumen;

  async function verCompras() {
    setViendoCompras(!viendoCompras);
    if (compras !== null || viendoCompras) return;
    try {
      setCompras(await comprasDeCreador(creador.id));
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudieron leer las compras.");
      setCompras([]);
    }
  }

  async function pagar(mes: string, monto: number) {
    const nombre = nombreDelMes.format(new Date(mes));
    const nota = window.prompt(
      monto > 0
        ? `Marcar pagados ${pesos(monto)} a ${creador.nombre} por ${nombre}. Nota opcional (por ejemplo, cómo se pagó):`
        : `Marcar ${nombre} como pagado sin transferir nada: lo cubre lo que ${creador.nombre} ya cobró de más. Nota opcional:`,
      "",
    );
    if (nota === null) return;
    setProcesando(mes);
    try {
      alCambiar(await marcarPagoDeCreador(creador.id, mes, nota));
      toast.success("Pago anotado.");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo marcar el pago.");
    } finally {
      setProcesando(null);
    }
  }

  async function deshacer(mes: string) {
    if (!window.confirm(`¿Deshacer el pago de ${nombreDelMes.format(new Date(mes))}? Vuelve a figurar como por pagar.`)) return;
    setProcesando(mes);
    try {
      alCambiar(await deshacerPagoDeCreador(creador.id, mes));
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo deshacer el pago.");
    } finally {
      setProcesando(null);
    }
  }

  return (
    <SurfaceCard className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-base font-bold">
            {creador.nombre} <span className="font-mono text-sm text-muted-foreground">· {creador.codigo}</span>
            {!creador.activo && <span className="ml-2 rounded-chip bg-secondary px-2 py-0.5 text-xs">En pausa</span>}
          </h3>
          <p className="text-sm text-muted-foreground">
            {creador.email}
            {creador.tiene_cuenta ? " · ya tiene cuenta en la tienda" : " · todavía no creó su cuenta con ese email"}
          </p>
          <p className="text-sm text-muted-foreground">
            Suma como {creador.modalidad === "credito" ? "crédito" : "comisión"} · crédito {porcentaje(creador.porcentaje_credito)} · comisión{" "}
            {porcentaje(creador.porcentaje_comision)}
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => setEditando(!editando)}>
          {editando ? "Cerrar" : "Editar"}
        </Button>
      </div>

      {editando && (
        <FormularioDeCreador
          inicial={creador}
          reglas={reglas}
          alGuardar={(panel) => {
            setEditando(false);
            alCambiar(panel);
          }}
          alCancelar={() => setEditando(false)}
        />
      )}

      <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl bg-secondary p-3">
          <p className="text-xs text-muted-foreground">Vendido con su código</p>
          <p className="text-lg font-bold tabular-nums">{pesos(r.vendido)}</p>
          <p className="text-xs text-muted-foreground">{r.compras} compras sin anular</p>
        </div>
        <div className="rounded-xl bg-secondary p-3">
          <p className="text-xs text-muted-foreground">Comisión por pagar</p>
          <p className="text-lg font-bold tabular-nums">{pesos(r.comision_a_pagar)}</p>
          <p className="text-xs text-muted-foreground">Más {pesos(r.comision_pendiente)} pendientes</p>
        </div>
        <div className="rounded-xl bg-secondary p-3">
          <p className="text-xs text-muted-foreground">Crédito disponible</p>
          <p className="text-lg font-bold tabular-nums">{pesos(r.credito_disponible)}</p>
          <p className="text-xs text-muted-foreground">Más {pesos(r.credito_pendiente)} pendientes</p>
        </div>
        <div className="rounded-xl bg-secondary p-3">
          <p className="text-xs text-muted-foreground">Crédito ya usado</p>
          <p className="text-lg font-bold tabular-nums">{pesos(r.credito_usado)}</p>
          {r.credito_a_descontar > 0 && <p className="text-xs text-danger">Debe {pesos(r.credito_a_descontar)} por una compra anulada</p>}
        </div>
      </div>

      {r.meses.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-bold">Comisión por mes</h4>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {r.meses.map((m) => (
              <li key={m.mes} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                <div>
                  <p className="font-medium first-letter:uppercase">{nombreDelMes.format(new Date(m.mes))}</p>
                  <p className="text-xs text-muted-foreground">
                    Generado {pesos(m.generado)}
                    {ajusteDelMes(m)}
                    {m.pagado !== null && m.pagado_en ? ` · pagado ${pesos(m.pagado)} el ${fecha.format(new Date(m.pagado_en))}` : ""}
                    {m.nota ? ` · ${m.nota}` : ""}
                    {m.pagado !== null && Number(m.pagado) !== Number(m.generado) ? " · no coincide con lo generado: la diferencia se ajusta en los otros pagos" : ""}
                  </p>
                </div>
                {m.pagado !== null ? (
                  <Button size="sm" variant="ghost" disabled={procesando === m.mes} onClick={() => void deshacer(m.mes)}>
                    Deshacer pago
                  </Button>
                ) : m.cerrado && Number(m.generado) > 0 ? (
                  <Button size="sm" disabled={procesando === m.mes} onClick={() => void pagar(m.mes, Number(m.a_pagar ?? m.generado))}>
                    Marcar pagado
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">{m.cerrado ? "Sin comisión" : "Mes en curso"}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-2">
        <Button size="sm" variant="outline" onClick={() => void verCompras()}>
          {viendoCompras ? "Ocultar compras" : "Ver compras con su código"}
        </Button>
        {viendoCompras &&
          (compras === null ? (
            <p className="text-sm text-muted-foreground">Cargando</p>
          ) : compras.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay compras pagadas con su código.</p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {compras.map((k) => (
                <li key={k.order_id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                  <div>
                    <p className="font-medium">
                      {k.numero ?? `#${k.order_id}`} · {fecha.format(new Date(k.fecha))}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {ESTADOS[k.estado]}
                      {k.estado === "pendiente" && k.disponible_desde ? ` hasta el ${fecha.format(new Date(k.disponible_desde))}` : ""} · {pesos(k.base)} a precio de
                      contado · {k.modalidad === "credito" ? "crédito" : "comisión"} {porcentaje(k.porcentaje)}
                      {Number(k.sin_comision) > 0 ? ` · ${Number(k.sin_comision) === 1 ? "1 producto no suma" : `${k.sin_comision} productos no suman`}` : ""}
                      {k.reintegro_parcial ? " · con reintegro parcial" : ""}
                    </p>
                  </div>
                  <span className={k.estado === "anulada" ? "font-bold tabular-nums text-muted-foreground line-through" : "font-bold tabular-nums"}>{pesos(k.monto)}</span>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </SurfaceCard>
  );
}

/** Panel › Marketing › Creadores. */
export function ProgramaDeCreadores() {
  const [panel, setPanel] = useState<PanelDeCreadores | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    leerPanelDeCreadores()
      .then(setPanel)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "No se pudo leer el programa de creadores."));
  }, []);

  if (error) return <p className="rounded-xl bg-error-fondo p-4 text-sm text-danger">{error}</p>;
  if (!panel) return <p className="text-sm text-muted-foreground">Cargando creadores</p>;

  const aPagar = panel.creadores.reduce((suma, c) => suma + Number(c.resumen.comision_a_pagar), 0);

  return (
    <div className="space-y-5">
      <SurfaceCard className="space-y-2">
        <h3 className="text-base font-bold">Creadores</h3>
        <p className="text-sm text-muted-foreground">
          Cada creador tiene un código que el comprador carga en el checkout (o que llega cargado desde su enlace, teqo.com.ar/?creador=CODIGO). La compra no
          cambia de precio. El creador ve sus números en Mi cuenta › Creadores con su email.
        </p>
        {aPagar !== 0 && <p className="text-sm font-medium">Comisión por pagar entre todos: {pesos(aPagar)}</p>}
      </SurfaceCard>

      <SurfaceCard className="space-y-4">
        <h3 className="text-base font-bold">Agregar un creador</h3>
        <FormularioDeCreador inicial={null} reglas={panel.configuracion} alGuardar={setPanel} />
      </SurfaceCard>

      {panel.creadores.map((c) => (
        <FichaDeCreador key={c.id} creador={c} reglas={panel.configuracion} alCambiar={setPanel} />
      ))}

      <Reglas inicial={panel.configuracion} alGuardar={(configuracion) => setPanel({ ...panel, configuracion })} />
    </div>
  );
}
