import { useCallback, useEffect, useMemo, useState } from "react";
import { useAlVolverALaPestana } from "@/hooks/useAlVolverALaPestana";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SurfaceCard } from "@/components/ui/surface-card";
import { ESTADO_DE_LA_COMPRA } from "@/lib/api/compradores";
import {
  estadoDeLaPreventa,
  guardarPreventa,
  leerPreventa,
  revisarCambio,
  topeEscrito,
  type CompraEnPreventa,
  type EstadoDeLaPreventa,
  type Preventa,
  type ProductoEnPreventa,
} from "@/lib/api/preventa";
import { contar } from "@/lib/panel/formatos";
import { formatearPesos } from "@/lib/tienda/dinero";
import { fechaLarga } from "@/lib/tienda/preventa";

/**
 * Preventa: los productos que AIR informa con unidades en camino, cuáles se venden en preventa y desde qué fecha se
 * despachan, y las compras en preventa que falta despachar. Encender, cambiar y apagar es solo para administradores.
 * De quienes pidieron el aviso de llegada se muestra la cantidad, nunca los correos.
 */

const formatoDia = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit" });
const dia = (fecha: string | null): string | null => {
  if (!fecha) return null;
  const leida = new Date(fecha);
  return Number.isNaN(leida.getTime()) ? null : formatoDia.format(leida);
};

const ETIQUETA: Record<EstadoDeLaPreventa, { texto: string; variante: "success" | "outline" | "destructive" | "muted" }> = {
  vendiendo: { texto: "En preventa", variante: "success" },
  completa: { texto: "Preventa completa", variante: "outline" },
  en_pausa: { texto: "En pausa: hay stock", variante: "outline" },
  vencida: { texto: "Fecha vencida", variante: "destructive" },
  se_apago: { texto: "Se apagó sola", variante: "muted" },
  apagada: { texto: "Apagada", variante: "muted" },
  nunca: { texto: "Sin preventa", variante: "muted" },
};

function explicacion(p: ProductoEnPreventa, estado: EstadoDeLaPreventa): string {
  const fecha = p.preventa_fecha ? fechaLarga(p.preventa_fecha) : "";
  const cambio = dia(p.preventa_cambio_en);
  switch (estado) {
    case "vendiendo":
      return `Se despacha desde el ${fecha}. Quedan ${contar(p.se_pueden_vender, "unidad", "unidades")} para vender en preventa${p.preventa_cupo ? `, con un tope de ${p.preventa_cupo}` : ""}.`;
    case "completa":
      return `Se despacha desde el ${fecha}. No quedan unidades para vender en preventa: las que vienen en camino${p.preventa_cupo ? `, o el tope de ${p.preventa_cupo},` : ""} ya están vendidas.`;
    case "en_pausa":
      return `Hay stock, así que se vende normal. Si se agota y siguen viniendo unidades en camino, la preventa vuelve sola, con despacho desde el ${fecha}.`;
    case "vencida":
      return `La fecha de despacho${fecha ? ` (${fecha})` : ""} ya pasó: no se vende en preventa hasta que cargues una nueva.`;
    case "se_apago":
      return `AIR dejó de informar unidades en camino${cambio ? ` el ${cambio}` : ""} y la preventa se apagó sola.`;
    case "apagada":
      return `La apagaron desde el panel${cambio ? ` el ${cambio}` : ""}.`;
    default:
      return p.entrante > 0 ? "Tiene unidades en camino y no se vende en preventa." : "";
  }
}

function Dato({ nombre, valor, alerta }: { nombre: string; valor: string; alerta?: string | null }) {
  return (
    <div className="min-w-[120px] flex-1 rounded-xl bg-secondary px-3 py-2">
      <dt className="text-[12px] text-muted-foreground">{nombre}</dt>
      <dd className="text-base font-bold tabular-nums">{valor}</dd>
      {alerta && <dd className="text-[12px] font-medium text-danger">{alerta}</dd>}
    </div>
  );
}

function FilaDeProducto({ producto: p, hoy, isAdmin, onCambio }: { producto: ProductoEnPreventa; hoy: string; isAdmin: boolean; onCambio: () => void }) {
  const estado = estadoDeLaPreventa(p, hoy);
  // Una fecha vieja de una preventa apagada no sirve de punto de partida: se empieza con el campo vacío.
  const fechaGuardada = p.preventa_fecha && (p.preventa_activa || hoy === "" || p.preventa_fecha >= hoy) ? p.preventa_fecha : "";
  const topeGuardado = p.preventa_cupo ? String(p.preventa_cupo) : "";
  const [fecha, setFecha] = useState(fechaGuardada);
  const [tope, setTope] = useState(topeGuardado);
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const etiqueta = ETIQUETA[estado];
  const detalle = explicacion(p, estado);
  const hayCambios = fecha !== fechaGuardada || tope.trim() !== topeGuardado;
  const sinEntrantes = p.entrante <= 0;

  async function guardar() {
    const topeLeido = topeEscrito(tope);
    const falta = revisarCambio(fecha, topeLeido, hoy);
    if (falta || topeLeido === "mal") {
      setAviso(falta);
      return;
    }
    setGuardando(true);
    setAviso(null);
    try {
      await guardarPreventa(p.id, { activa: true, fecha, cupo: topeLeido });
      toast.success(p.preventa_activa ? "Guardado. Las compras ya hechas conservan la fecha con la que se vendieron." : `Preventa encendida: se despacha desde el ${fechaLarga(fecha)}.`);
      onCambio();
    } catch (e: unknown) {
      setAviso(e instanceof Error ? e.message : "No se pudo guardar la preventa.");
    } finally {
      setGuardando(false);
    }
  }

  async function apagar() {
    setGuardando(true);
    setAviso(null);
    try {
      await guardarPreventa(p.id, { activa: false });
      toast.success(p.vendidas > 0 ? "Preventa apagada. Las compras ya hechas siguen en pie, con su fecha." : "Preventa apagada.");
      onCambio();
    } catch (e: unknown) {
      setAviso(e instanceof Error ? e.message : "No se pudo apagar la preventa.");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <li className="flex flex-col gap-3 px-5 py-4 text-sm">
      <div className="flex items-start gap-3">
        <span className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-lg bg-placa-foto">
          {p.imagen && <img src={p.imagen} alt="" loading="lazy" className="max-h-[46px] max-w-[42px] object-contain mix-blend-multiply" />}
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">{p.nombre}</span>
            <Badge variant={etiqueta.variante}>{etiqueta.texto}</Badge>
            {!p.publicado && <Badge variant="outline">Sin publicar</Badge>}
          </div>
          {p.sku && <p className="text-[13px] text-muted-foreground">Código {p.sku}</p>}
          {detalle && <p>{detalle}</p>}
          {!p.publicado && <p className="text-[13px] text-muted-foreground">No está publicado: en la tienda no se ve, tenga o no la preventa encendida.</p>}
        </div>
      </div>

      <dl className="flex flex-wrap gap-2">
        <Dato nombre="En camino, según AIR" valor={String(p.entrante)} />
        <Dato nombre="Stock para vender" valor={String(p.disponible)} />
        <Dato
          nombre="Vendidas en preventa sin despachar"
          valor={String(p.vendidas)}
          alerta={p.atrasadas > 0 ? `${contar(p.atrasadas, "unidad pasó", "unidades pasaron")} la fecha prometida` : null}
        />
        <Dato nombre="Esperan el aviso de llegada" valor={contar(p.esperan_aviso, "persona", "personas")} />
      </dl>

      {isAdmin && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-[13px]">
              <span className="font-medium">Se despacha desde</span>
              <Input type="date" min={hoy || undefined} value={fecha} disabled={guardando} onChange={(e) => setFecha(e.target.value)} className="w-[170px]" />
            </label>
            <label className="flex flex-col gap-1 text-[13px]">
              <span className="font-medium">Tope de unidades (opcional)</span>
              <Input
                inputMode="numeric"
                value={tope}
                disabled={guardando}
                placeholder={p.entrante > 0 ? `Hasta ${p.entrante}` : "Sin tope"}
                onChange={(e) => setTope(e.target.value)}
                className="w-[170px]"
              />
            </label>
            {p.preventa_activa ? (
              <>
                <Button type="button" size="sm" disabled={guardando || !hayCambios} onClick={() => void guardar()}>
                  {guardando ? "Guardando" : "Guardar cambios"}
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={guardando} onClick={() => void apagar()}>
                  Apagar la preventa
                </Button>
              </>
            ) : (
              <Button type="button" size="sm" disabled={guardando || sinEntrantes} onClick={() => void guardar()}>
                {guardando ? "Guardando" : "Encender la preventa"}
              </Button>
            )}
          </div>
          {aviso && (
            <p role="alert" className="text-[13px] text-danger">
              {aviso}
            </p>
          )}
          {!p.preventa_activa && sinEntrantes && <p className="text-[13px] text-muted-foreground">AIR no informa unidades en camino de este producto: no se puede vender en preventa.</p>}
        </div>
      )}
    </li>
  );
}

function FilaDeCompra({ compra, onVerCompra }: { compra: CompraEnPreventa; onVerCompra: (id: number) => void }) {
  const hecha = dia(compra.creada_en);
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 text-sm">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2 font-bold">
          <span>
            {compra.numero} · <span className="tabular-nums">{formatearPesos(compra.total)}</span>
          </span>
          <Badge variant="outline">{ESTADO_DE_LA_COMPRA[compra.estado] ?? compra.estado}</Badge>
          {compra.atrasada && <Badge variant="destructive">Pasó la fecha prometida</Badge>}
        </div>
        <p>{compra.nombre ?? "Sin nombre"}</p>
        <p className="text-[13px] text-muted-foreground">
          {[contar(compra.unidades, "unidad en preventa", "unidades en preventa"), `se despacha desde el ${fechaLarga(compra.preventa_fecha)}`, hecha ? `hecha el ${hecha}` : null]
            .filter(Boolean)
            .join(" · ")}
          .
        </p>
      </div>
      <Button type="button" variant="outline" size="sm" onClick={() => onVerCompra(compra.id)}>
        Ver la compra
      </Button>
    </li>
  );
}

type Filtro = "todos" | "encendida" | "esperan";
const DE_A = 40;

export function PreventaTab({ isAdmin, onVerCompra, activa = true }: { isAdmin: boolean; onVerCompra: (idDeLaCompra: number) => void; activa?: boolean }) {
  const [datos, setDatos] = useState<Preventa | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [busqueda, setBusqueda] = useState("");
  const [cuantos, setCuantos] = useState(DE_A);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      setDatos(await leerPreventa());
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "No se pudo cargar la preventa.");
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);
  // Una compra en preventa que se pagó desde otra pantalla se lee al volver a esta.
  useAlVolverALaPestana(activa, () => void cargar());

  const productos = useMemo(() => datos?.productos ?? [], [datos]);
  const cantidades = useMemo(
    () => ({
      todos: productos.length,
      encendida: productos.filter((p) => p.preventa_activa).length,
      esperan: productos.filter((p) => p.esperan_aviso > 0).length,
    }),
    [productos],
  );
  const filtrados = useMemo(() => {
    const buscado = busqueda.trim().toLowerCase();
    return productos.filter((p) => {
      if (filtro === "encendida" && !p.preventa_activa) return false;
      if (filtro === "esperan" && p.esperan_aviso <= 0) return false;
      return buscado === "" || p.nombre.toLowerCase().includes(buscado) || (p.sku ?? "").toLowerCase().includes(buscado);
    });
  }, [productos, filtro, busqueda]);

  if (error)
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p className="text-sm text-danger">{error}</p>
        <Button type="button" variant="outline" onClick={() => void cargar()}>
          Probar de nuevo
        </Button>
      </div>
    );
  if (!datos) return <p className="p-6 text-sm text-muted-foreground">Cargando la preventa</p>;

  const { hoy, pedidos } = datos;
  const atrasadas = pedidos.filter((c) => c.atrasada).length;
  const FILTROS: { id: Filtro; nombre: string }[] = [
    { id: "todos", nombre: "Todos" },
    { id: "encendida", nombre: "Con la preventa encendida" },
    { id: "esperan", nombre: "Con gente esperando el aviso" },
  ];

  return (
    <div className="flex max-w-[1080px] flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <h2 className="text-[28px] font-bold leading-[34px] tracking-[-0.4px]">Preventa</h2>
          <p className="max-w-[720px] text-sm text-muted-foreground">
            Los productos que AIR informa con unidades en camino. Acá decidís cuáles se venden en preventa y desde qué fecha se despachan.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => void cargar()}>
          Actualizar
        </Button>
      </div>

      {atrasadas > 0 && (
        <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/10 px-5 py-4 text-sm">
          <strong>{contar(atrasadas, "compra en preventa pasó", "compras en preventa pasaron")} la fecha prometida</strong> y {atrasadas === 1 ? "sigue" : "siguen"} sin despachar.{" "}
          {atrasadas === 1 ? "Está" : "Están"} más abajo, en Compras en preventa sin despachar.
        </p>
      )}

      <SurfaceCard padding="md" className="space-y-2 text-sm">
        <p className="font-bold">Cómo funciona</p>
        <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground">
          <li>La preventa se enciende por producto y con fecha. La fecha la cargás vos: AIR informa cuántas unidades vienen en camino, pero no cuándo llegan.</li>
          <li>Se vende en preventa solo mientras el producto no tiene stock, y hasta las unidades en camino o hasta el tope que cargues.</li>
          <li>Si entra stock, queda en pausa y el producto se vende normal. Si AIR deja de informar unidades en camino, se apaga sola.</li>
          <li>Quien compra acepta la fecha antes de pagar, y el pedido se despacha completo desde ese día. Cambiar la fecha acá no cambia la de las compras ya hechas.</li>
          <li>Quien pidió el aviso de llegada recibe un correo cuando se abre la preventa y otro cuando entra stock.</li>
        </ul>
        {!isAdmin && <p className="pt-1">Encender, cambiar y apagar la preventa es solo para administradores.</p>}
      </SurfaceCard>

      <section className="flex flex-col gap-2.5">
        <h3 className="text-lg font-bold">Productos · {productos.length}</h3>
        {productos.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Todavía ningún producto tiene unidades en camino. Aparecen acá después de la actualización automática de precios y stock, cuando AIR las informa.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {FILTROS.map((f) => (
                <Button
                  key={f.id}
                  type="button"
                  size="sm"
                  variant={filtro === f.id ? "default" : "outline"}
                  aria-pressed={filtro === f.id}
                  onClick={() => {
                    setFiltro(f.id);
                    setCuantos(DE_A);
                  }}
                >
                  {f.nombre} · {cantidades[f.id]}
                </Button>
              ))}
              <Input
                type="search"
                value={busqueda}
                placeholder="Buscar por nombre o código"
                aria-label="Buscar por nombre o código"
                onChange={(e) => {
                  setBusqueda(e.target.value);
                  setCuantos(DE_A);
                }}
                className="w-[260px]"
              />
            </div>
            {filtrados.length === 0 ? (
              <p className="text-sm text-muted-foreground">Ningún producto coincide con ese filtro.</p>
            ) : (
              <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
                {filtrados.slice(0, cuantos).map((p) => (
                  <FilaDeProducto key={p.id} producto={p} hoy={hoy} isAdmin={isAdmin} onCambio={() => void cargar()} />
                ))}
              </ul>
            )}
            {filtrados.length > cuantos && (
              <Button type="button" variant="outline" className="self-start" onClick={() => setCuantos((n) => n + DE_A)}>
                Mostrar más ({filtrados.length - cuantos})
              </Button>
            )}
          </>
        )}
      </section>

      <section className="flex flex-col gap-2.5">
        <h3 className="text-lg font-bold">Compras en preventa sin despachar · {pedidos.length}</h3>
        {pedidos.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay compras en preventa esperando despacho.</p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {pedidos.map((c) => (
              <FilaDeCompra key={c.id} compra={c} onVerCompra={onVerCompra} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
