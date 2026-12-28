import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SurfaceCard } from "@/components/ui/surface-card";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  encenderOpiniones,
  leerOpiniones,
  MOTIVO_DE_OCULTAR,
  revisarOpinion,
  senalesDe,
  TOPE_DE_LA_LISTA,
  type AccionSobreLaOpinion,
  type EstadoDeOpinion,
  type MotivoDeOcultar,
  type OpinionDelPanel,
  type OpinionesDelPanel,
  type SenalDeOpinion,
} from "@/lib/api/opiniones";
import { contar } from "@/lib/panel/formatos";
import { cn } from "@/lib/utils";

/**
 * Ventas › Opiniones: lo que opinan quienes recibieron su compra, sobre la tienda y sobre cada producto. Nada se
 * publica solo: acá se publica, se responde, se edita para sacar un dato personal o se oculta con un motivo
 * (decisión de Nico del 11/12/2026: se publican también las negativas; solo se sacan insultos, datos personales y
 * enlaces). El pedido por mail a los 10 días de entregada se enciende acá (solo administradores).
 */

const ZONA = "America/Argentina/Buenos_Aires";
const formatoFechaYHora = new Intl.DateTimeFormat("es-AR", { timeZone: ZONA, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const formatoFecha = new Intl.DateTimeFormat("es-AR", { timeZone: ZONA, day: "2-digit", month: "2-digit", year: "numeric" });
const formatoNumero = new Intl.NumberFormat("es-AR");
const formatoPromedio = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Una fecha mal formada no rompe la pantalla: queda vacía. */
function conFormato(formato: Intl.DateTimeFormat, fecha: string | null): string {
  if (!fecha) return "";
  const d = new Date(fecha);
  return Number.isNaN(d.getTime()) ? "" : formato.format(d);
}
const fechaYHora = (fecha: string | null): string => conFormato(formatoFechaYHora, fecha);
const fecha = (valor: string | null): string => conFormato(formatoFecha, valor);

/** Los mismos topes que la base y el servidor. */
const LARGO_DE_LA_RESPUESTA = 1000;
const LARGO_DEL_TITULO = 80;
const LARGO_DEL_TEXTO = 2000;

const NOMBRE_DEL_ESTADO: Record<EstadoDeOpinion, string> = { para_revisar: "Para revisar", publicada: "Publicada", oculta: "Oculta" };
const NOMBRE_DE_LA_SENAL: Record<SenalDeOpinion, string> = { telefono: "Tiene un teléfono", email: "Tiene un email", enlace: "Tiene un enlace" };
const LO_QUE_QUEDA: Record<SenalDeOpinion, string> = { telefono: "un teléfono", email: "un email", enlace: "un enlace" };

/** "un teléfono", "un teléfono y un email", "un teléfono, un email y un enlace". */
function enPalabras(partes: readonly string[]): string {
  if (partes.length <= 1) return partes[0] ?? "";
  return `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`;
}

const EN_CURSO: Record<AccionSobreLaOpinion["accion"], string> = {
  publicar: "Publicando",
  ocultar: "Ocultando",
  responder: "Guardando",
  editar: "Guardando",
  volver: "Volviendo",
};

type Filtro = EstadoDeOpinion | "todas";

const FILTROS: Array<{ id: Filtro; nombre: string; vacio: string }> = [
  { id: "para_revisar", nombre: "Para revisar", vacio: "No hay opiniones para revisar." },
  { id: "publicada", nombre: "Publicadas", vacio: "Todavía no hay opiniones publicadas." },
  { id: "oculta", nombre: "Ocultas", vacio: "No hay opiniones ocultas." },
  { id: "todas", nombre: "Todas", vacio: "Todavía no llegó ninguna opinión." },
];

const COLUMNAS: ReadonlyArray<{ nombre: string; ancho: string }> = [
  { nombre: "Llegó", ancho: "w-[13%]" },
  { nombre: "Sobre", ancho: "w-[16%]" },
  { nombre: "Estrellas", ancho: "w-[10%]" },
  { nombre: "Opinión", ancho: "w-[33%]" },
  { nombre: "Estado", ancho: "w-[10%]" },
  { nombre: "Acciones", ancho: "w-[18%]" },
];

/** El editor abierto debajo de una fila: uno a la vez. */
type Edicion =
  | { id: number; tipo: "ocultar"; motivo: MotivoDeOcultar; avisar: boolean }
  | { id: number; tipo: "editar"; titulo: string; texto: string }
  | { id: number; tipo: "responder"; respuesta: string };

type Resumen = OpinionesDelPanel["resumen"];

/**
 * Mientras la lista no toca el tope llega entera, así que los números salen de ella y siguen al instante lo que se
 * publica u oculta acá. Con el tope, valen los de la base (el total), hasta la próxima actualización.
 */
function resumenDe(datos: OpinionesDelPanel): Resumen {
  if (datos.opiniones.length >= TOPE_DE_LA_LISTA) return datos.resumen;
  const cuantas = (estado: EstadoDeOpinion) => datos.opiniones.filter((o) => o.estado === estado).length;
  const deLaTienda = datos.opiniones.filter((o) => o.sobre === "tienda" && o.estado === "publicada");
  const suma = deLaTienda.reduce((total, o) => total + o.estrellas, 0);
  return {
    para_revisar: cuantas("para_revisar"),
    publicadas: cuantas("publicada"),
    ocultas: cuantas("oculta"),
    tienda: { promedio: deLaTienda.length > 0 ? Math.round((suma / deLaTienda.length) * 10) / 10 : null, cantidad: deLaTienda.length },
  };
}

function cuantasDelFiltro(resumen: Resumen, filtro: Filtro): number | null {
  if (filtro === "para_revisar") return resumen.para_revisar;
  if (filtro === "publicada") return resumen.publicadas;
  if (filtro === "oculta") return resumen.ocultas;
  return null;
}

const sinAcentos = (texto: string): string => texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function coincide(opinion: OpinionDelPanel, busqueda: string): boolean {
  const buscado = sinAcentos(busqueda.trim());
  if (!buscado) return true;
  const campos = [opinion.numero, opinion.sobre === "tienda" ? "La tienda" : opinion.producto_nombre, opinion.titulo, opinion.texto, opinion.firma, opinion.respuesta];
  return campos.some((valor) => sinAcentos(valor ?? "").includes(buscado));
}

/** Solo rutas de la propia tienda: la ficha se abre en otra pestaña del mismo sitio. */
const rutaSegura = (ruta: string | null): string | null => (ruta && ruta.startsWith("/") && !ruta.startsWith("//") ? ruta : null);

/**
 * El motivo que más probablemente corresponde, para no tener que elegirlo cada vez. Sin un dato a la vista queda el
 * neutro: el mail sale marcado por defecto y no conviene que diga "tiene palabras que no publicamos" si nadie lo eligió.
 */
function motivoSugerido(opinion: OpinionDelPanel): MotivoDeOcultar {
  const senales = senalesDe(opinion);
  if (senales.includes("telefono") || senales.includes("email")) return "datos_personales";
  if (senales.includes("enlace")) return "enlaces";
  return "otro";
}

const nombreDeLoOpinado = (opinion: OpinionDelPanel): string => (opinion.sobre === "tienda" ? "La tienda" : (opinion.producto_nombre ?? "Producto"));

function Estrellas({ valor }: { valor: number }) {
  const llenas = Math.max(0, Math.min(5, Math.round(valor)));
  return (
    <span role="img" aria-label={`${llenas} de 5 estrellas`} className="whitespace-nowrap text-[15px] tracking-[1px]">
      <span className="text-foreground">{"★".repeat(llenas)}</span>
      <span className="text-muted-foreground/40">{"★".repeat(5 - llenas)}</span>
    </span>
  );
}

function EstadoDeLaOpinion({ estado }: { estado: EstadoDeOpinion }) {
  const variante = estado === "publicada" ? "success" : estado === "oculta" ? "muted" : "outline";
  return (
    <Badge variant={variante} className={cn("whitespace-nowrap", estado === "para_revisar" && "border-foreground font-medium")}>
      {NOMBRE_DEL_ESTADO[estado]}
    </Badge>
  );
}

function Dato({ titulo, valor, sufijo, detalle }: { titulo: string; valor: string; sufijo?: string; detalle?: string }) {
  return (
    <SurfaceCard padding="sm" className="flex flex-col gap-1">
      <p className="text-[13px] text-muted-foreground">{titulo}</p>
      <p className="text-[26px] font-bold leading-8 tabular-nums">
        {valor}
        {sufijo && <span className="ml-1.5 text-sm font-medium text-muted-foreground">{sufijo}</span>}
      </p>
      {detalle && <p className="text-[13px] text-muted-foreground">{detalle}</p>}
    </SurfaceCard>
  );
}

function PedidoPorMail({
  desde,
  porPedir,
  isAdmin,
  guardando,
  onCambiar,
}: {
  desde: string | null;
  porPedir: number;
  isAdmin: boolean;
  guardando: boolean;
  onCambiar: (encender: boolean) => void;
}) {
  const titulo = "Pedir opiniones por mail";
  // Con uno solo cambia el verbo, no solo el sustantivo: "sale 1 pedido", "salen 3 pedidos".
  const uno = porPedir === 1;
  const cuantos = `${formatoNumero.format(porPedir)} ${uno ? "pedido" : "pedidos"}`;
  const deQue = uno ? "una compra entregada en los últimos 40 días" : "compras entregadas en los últimos 40 días";
  return (
    <SurfaceCard padding="md">
      <label className="flex items-start justify-between gap-4">
        <span className="min-w-0 space-y-1">
          <span className="block text-sm font-bold">{titulo}</span>
          <span className="block text-[13px] text-muted-foreground">
            A los 10 días de entregada cada compra le llega un mail, uno solo, para opinar sobre la tienda y los productos. Para pedirla antes, abrí la
            compra en Pedidos: en el resumen está el enlace para mandárselo por WhatsApp o por mail.
          </span>
          <span className="block text-[13px]">{desde ? `Encendido desde el ${fechaYHora(desde)}.` : "Apagado."}</span>
          {porPedir > 0 && (
            <span className="block text-[13px]">
              {desde
                ? `${uno ? "Queda" : "Quedan"} ${cuantos} por salir (${deQue}): ${uno ? "sale solo" : "salen solos"}, de 9 a 21 h.`
                : `Al encenderlo ${uno ? "sale" : "salen"} ${cuantos} (${deQue}), de 9 a 21 h.`}
            </span>
          )}
          {!isAdmin && <span className="block text-[13px] text-muted-foreground">Solo un administrador lo puede encender o apagar.</span>}
        </span>
        <Switch checked={Boolean(desde)} disabled={!isAdmin || guardando} onCheckedChange={onCambiar} aria-label={titulo} />
      </label>
    </SurfaceCard>
  );
}

function ContenidoDeLaOpinion({ opinion }: { opinion: OpinionDelPanel }) {
  const senales = opinion.estado === "oculta" ? [] : senalesDe(opinion);
  const oculta = opinion.estado === "oculta";
  return (
    <div className="flex max-w-[480px] flex-col gap-1.5">
      {opinion.titulo && <p className={cn("break-words font-bold", oculta && "text-muted-foreground")}>{opinion.titulo}</p>}
      {opinion.texto ? (
        <p className={cn("whitespace-pre-line break-words", oculta && "text-muted-foreground")}>{opinion.texto}</p>
      ) : (
        !opinion.titulo && <p className="text-muted-foreground">Sin texto: solo las estrellas.</p>
      )}
      {senales.length > 0 && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {senales.map((senal) => (
              <Badge key={senal} variant="destructive">
                {NOMBRE_DE_LA_SENAL[senal]}
              </Badge>
            ))}
          </div>
          <p className="text-[13px] text-muted-foreground">
            {opinion.estado === "publicada" ? "Ya está publicada: editala" : "Antes de publicarla, editala"} para sacar {senales.length > 1 ? "esos datos" : "ese dato"}.
          </p>
        </>
      )}
      {opinion.editada_en && <p className="text-[13px] text-muted-foreground">Editada el {fecha(opinion.editada_en)}.</p>}
      {opinion.respuesta && (
        <div className="rounded-xl bg-secondary px-3 py-2">
          <p className="text-[13px] font-bold">Respondiste{opinion.respondida_en ? ` el ${fecha(opinion.respondida_en)}` : ""}</p>
          <p className="whitespace-pre-line break-words">{opinion.respuesta}</p>
        </div>
      )}
      {oculta && opinion.motivo && <p className="text-[13px] text-muted-foreground">Motivo: {MOTIVO_DE_OCULTAR[opinion.motivo].toLowerCase()}.</p>}
    </div>
  );
}

function Acciones({
  opinion,
  enCurso,
  edicion,
  onAccion,
  onAbrir,
}: {
  opinion: OpinionDelPanel;
  enCurso: AccionSobreLaOpinion["accion"] | undefined;
  edicion: Edicion["tipo"] | null;
  onAccion: (accion: AccionSobreLaOpinion) => void;
  onAbrir: (tipo: Edicion["tipo"]) => void;
}) {
  const ocupado = enCurso !== undefined;
  const abrir = (tipo: Edicion["tipo"], texto: string) => (
    <Button type="button" variant="outline" size="sm" disabled={ocupado} aria-expanded={edicion === tipo} onClick={() => onAbrir(tipo)}>
      {texto}
    </Button>
  );
  const publicar = (
    <Button type="button" size="sm" disabled={ocupado} onClick={() => onAccion({ accion: "publicar" })}>
      {enCurso === "publicar" ? EN_CURSO.publicar : "Publicar"}
    </Button>
  );

  if (opinion.estado === "oculta")
    return (
      <div className="flex flex-wrap gap-1.5">
        {publicar}
        <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => onAccion({ accion: "volver" })}>
          {enCurso === "volver" ? EN_CURSO.volver : "Volver a revisar"}
        </Button>
      </div>
    );
  return (
    <div className="flex flex-wrap gap-1.5">
      {opinion.estado === "para_revisar" && publicar}
      {abrir("responder", opinion.respuesta ? "Editar respuesta" : "Responder")}
      {abrir("editar", "Editar")}
      {abrir("ocultar", "Ocultar")}
    </div>
  );
}

/** Lo que comparten los tres editores que se abren debajo de una fila. */
interface PropsDelEditor {
  opinion: OpinionDelPanel;
  enCurso: AccionSobreLaOpinion["accion"] | undefined;
  onAccion: (accion: AccionSobreLaOpinion) => void;
  onCerrar: () => void;
}

function Responder({ opinion, respuesta, enCurso, onCambiar, onAccion, onCerrar }: PropsDelEditor & { respuesta: string; onCambiar: (respuesta: string) => void }) {
  const limpia = respuesta.trim();
  const paraRevisar = opinion.estado === "para_revisar";
  const sinCambios = limpia === (opinion.respuesta ?? "").trim();
  // Vaciar una respuesta que ya estaba la borra, también si la opinión volvió a Para revisar (sin publicarla).
  const borra = limpia === "" && opinion.respuesta !== null;
  const deshabilitado = enCurso !== undefined || (borra ? false : paraRevisar ? limpia === "" : sinCambios);
  const textoDelBoton = borra ? "Borrar la respuesta" : paraRevisar ? "Publicar con la respuesta" : "Guardar respuesta";
  const accion: AccionSobreLaOpinion = paraRevisar && !borra ? { accion: "publicar", respuesta: limpia } : { accion: "responder", respuesta: limpia };
  return (
    <section aria-label={`Responder a ${opinion.firma}`} className="flex max-w-[760px] flex-col gap-3">
      <h3 className="text-base font-bold">
        Responder a {opinion.firma}{" "}
        <span className="text-sm font-normal text-muted-foreground">
          · {nombreDeLoOpinado(opinion)} · {contar(opinion.estrellas, "estrella", "estrellas")}
        </span>
      </h3>
      <label className="flex flex-col gap-1.5 text-sm font-bold">
        Tu respuesta, como «el equipo de Teqo»
        <Textarea rows={3} maxLength={LARGO_DE_LA_RESPUESTA} value={respuesta} onChange={(e) => onCambiar(e.target.value)} className="rounded-xl bg-card text-[15px] font-normal" />
      </label>
      {respuesta.length > LARGO_DE_LA_RESPUESTA - 100 && (
        <p className="text-[13px] text-muted-foreground">
          {LARGO_DE_LA_RESPUESTA - respuesta.length === 1
            ? "Queda 1 carácter."
            : `Quedan ${formatoNumero.format(LARGO_DE_LA_RESPUESTA - respuesta.length)} caracteres.`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="button" disabled={deshabilitado} onClick={() => onAccion(accion)}>
          {enCurso ? EN_CURSO[enCurso] : textoDelBoton}
        </Button>
        <Button type="button" variant="outline" disabled={enCurso !== undefined} onClick={onCerrar}>
          Cancelar
        </Button>
      </div>
      <p className="text-[13px] text-muted-foreground">
        {/* El servidor anota un solo aviso de respuesta por compra (avisos_al_comprador es única por compra y tipo). */}
        La respuesta se ve debajo de la opinión, como «el equipo de Teqo». Le avisamos por mail a quien opinó la primera vez que le respondés en esa compra.
      </p>
    </section>
  );
}

function Editar({
  opinion,
  titulo,
  texto,
  enCurso,
  onCambiar,
  onAccion,
  onCerrar,
}: PropsDelEditor & { titulo: string; texto: string; onCambiar: (cambio: { titulo?: string; texto?: string }) => void }) {
  const delProducto = opinion.sobre === "producto";
  const tituloNuevo = delProducto ? titulo.trim() || null : null;
  const textoNuevo = texto.trim() || null;
  const sinCambios = tituloNuevo === (delProducto ? opinion.titulo : null) && textoNuevo === opinion.texto;
  const quedan = senalesDe({ titulo: tituloNuevo, texto: textoNuevo });
  return (
    <section aria-label={`Editar la opinión de ${opinion.firma}`} className="flex max-w-[760px] flex-col gap-3">
      <h3 className="text-base font-bold">Editar la opinión de {opinion.firma}</h3>
      {delProducto && (
        <label className="flex flex-col gap-1.5 text-sm font-bold">
          Título
          <Input maxLength={LARGO_DEL_TITULO} value={titulo} onChange={(e) => onCambiar({ titulo: e.target.value })} className="font-normal" />
        </label>
      )}
      <label className="flex flex-col gap-1.5 text-sm font-bold">
        Texto
        <Textarea rows={4} maxLength={LARGO_DEL_TEXTO} value={texto} onChange={(e) => onCambiar({ texto: e.target.value })} className="rounded-xl bg-card text-[15px] font-normal" />
      </label>
      {quedan.length > 0 && <p className="text-[13px] text-danger">Todavía tiene {enPalabras(quedan.map((s) => LO_QUE_QUEDA[s]))}.</p>}
      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="button" disabled={enCurso !== undefined || sinCambios} onClick={() => onAccion({ accion: "editar", titulo: tituloNuevo, texto: textoNuevo })}>
          {enCurso ? EN_CURSO[enCurso] : "Guardar"}
        </Button>
        <Button type="button" variant="outline" disabled={enCurso !== undefined} onClick={onCerrar}>
          Cancelar
        </Button>
      </div>
      <p className="text-[13px] text-muted-foreground">Se guarda como editada; en la tienda dice que la editó Teqo.</p>
    </section>
  );
}

function Ocultar({
  opinion,
  motivo,
  avisar,
  enCurso,
  onCambiar,
  onAccion,
  onCerrar,
}: PropsDelEditor & { motivo: MotivoDeOcultar; avisar: boolean; onCambiar: (cambio: { motivo?: MotivoDeOcultar; avisar?: boolean }) => void }) {
  return (
    <section aria-label={`Ocultar la opinión de ${opinion.firma}`} className="flex max-w-[760px] flex-col gap-3">
      <h3 className="text-base font-bold">Ocultar la opinión de {opinion.firma}</h3>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1.5 text-[13px] text-muted-foreground">
          Motivo
          <select
            value={motivo}
            onChange={(e) => onCambiar({ motivo: e.target.value as MotivoDeOcultar })}
            className="h-11 rounded-xl border border-input bg-card px-3 text-sm text-foreground"
          >
            {(Object.keys(MOTIVO_DE_OCULTAR) as MotivoDeOcultar[]).map((clave) => (
              <option key={clave} value={clave}>
                {MOTIVO_DE_OCULTAR[clave]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={avisar} onChange={(e) => onCambiar({ avisar: e.target.checked })} className="h-4 w-4 accent-primary" />
          Avisarle por mail
        </label>
        <Button type="button" disabled={enCurso !== undefined} onClick={() => onAccion({ accion: "ocultar", motivo, avisar })}>
          {enCurso ? EN_CURSO[enCurso] : "Ocultar"}
        </Button>
        <Button type="button" variant="outline" disabled={enCurso !== undefined} onClick={onCerrar}>
          Cancelar
        </Button>
      </div>
      <p className="text-[13px] text-muted-foreground">
        {/* Como la respuesta: un solo aviso de opinión no publicada por compra. */}
        No sale en la tienda y queda en Ocultas, desde donde la podés publicar después. El mail le dice por qué no la publicamos; sale uno solo por compra.
      </p>
    </section>
  );
}

function FilaDeOpinion({
  opinion,
  enCurso,
  edicion,
  onAccion,
  onAbrir,
  onEditar,
  onCerrar,
  onVerCompra,
}: {
  opinion: OpinionDelPanel;
  enCurso: AccionSobreLaOpinion["accion"] | undefined;
  edicion: Edicion | null;
  onAccion: (accion: AccionSobreLaOpinion) => void;
  onAbrir: (tipo: Edicion["tipo"]) => void;
  onEditar: (edicion: Edicion) => void;
  onCerrar: () => void;
  onVerCompra: (idDeLaCompra: number) => void;
}) {
  const ruta = rutaSegura(opinion.producto_ruta);
  return (
    <Fragment>
      <tr className="align-top">
        <td className="px-4 py-3.5">
          <p className="whitespace-nowrap tabular-nums">{fechaYHora(opinion.creada_en)}</p>
          <p className="text-[13px] text-muted-foreground">{opinion.numero}</p>
          <Button type="button" variant="link" size="sm" className="h-auto p-0 text-[13px]" onClick={() => onVerCompra(opinion.order_id)}>
            Ver la compra
          </Button>
        </td>
        <td className="px-4 py-3.5">
          {opinion.sobre === "tienda" ? (
            <p className="font-bold">La tienda</p>
          ) : ruta ? (
            <a href={ruta} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1 font-bold hover:underline">
              <span className="break-words">{nombreDeLoOpinado(opinion)}</span>
              <ExternalLink className="mt-1 h-3 w-3 shrink-0" aria-hidden />
              <span className="sr-only">(se abre en otra pestaña)</span>
            </a>
          ) : (
            <p className="break-words font-bold">{nombreDeLoOpinado(opinion)}</p>
          )}
          <p className="text-[13px] text-muted-foreground">{opinion.firma}</p>
        </td>
        <td className="px-4 py-3.5">
          <Estrellas valor={opinion.estrellas} />
        </td>
        <td className="px-4 py-3.5">
          <ContenidoDeLaOpinion opinion={opinion} />
        </td>
        <td className="px-4 py-3.5">
          <EstadoDeLaOpinion estado={opinion.estado} />
        </td>
        <td className="px-4 py-3.5">
          <Acciones opinion={opinion} enCurso={enCurso} edicion={edicion?.tipo ?? null} onAccion={onAccion} onAbrir={onAbrir} />
        </td>
      </tr>
      {edicion && (
        <tr>
          <td colSpan={COLUMNAS.length} className="bg-secondary/40 px-5 py-4">
            <EditorDeLaFila opinion={opinion} edicion={edicion} enCurso={enCurso} onAccion={onAccion} onEditar={onEditar} onCerrar={onCerrar} />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function EditorDeLaFila({ opinion, edicion, enCurso, onAccion, onEditar, onCerrar }: PropsDelEditor & { edicion: Edicion; onEditar: (edicion: Edicion) => void }) {
  switch (edicion.tipo) {
    case "responder": {
      const actual = edicion;
      return (
        <Responder
          opinion={opinion}
          respuesta={actual.respuesta}
          enCurso={enCurso}
          onCambiar={(respuesta) => onEditar({ ...actual, respuesta })}
          onAccion={onAccion}
          onCerrar={onCerrar}
        />
      );
    }
    case "editar": {
      const actual = edicion;
      return (
        <Editar
          opinion={opinion}
          titulo={actual.titulo}
          texto={actual.texto}
          enCurso={enCurso}
          onCambiar={(cambio) => onEditar({ ...actual, ...cambio })}
          onAccion={onAccion}
          onCerrar={onCerrar}
        />
      );
    }
    case "ocultar": {
      const actual = edicion;
      return (
        <Ocultar
          opinion={opinion}
          motivo={actual.motivo}
          avisar={actual.avisar}
          enCurso={enCurso}
          onCambiar={(cambio) => onEditar({ ...actual, ...cambio })}
          onAccion={onAccion}
          onCerrar={onCerrar}
        />
      );
    }
  }
}

/** El editor que se abre con los datos de la opinión como están. */
function edicionNueva(opinion: OpinionDelPanel, tipo: Edicion["tipo"]): Edicion {
  if (tipo === "ocultar") return { id: opinion.id, tipo, motivo: motivoSugerido(opinion), avisar: true };
  if (tipo === "editar") return { id: opinion.id, tipo, titulo: opinion.titulo ?? "", texto: opinion.texto ?? "" };
  return { id: opinion.id, tipo, respuesta: opinion.respuesta ?? "" };
}

function avisoDeExito(antes: OpinionDelPanel, accion: AccionSobreLaOpinion): string {
  switch (accion.accion) {
    case "publicar":
      return accion.respuesta ? "Opinión publicada con la respuesta" : "Opinión publicada";
    case "ocultar":
      return "Opinión oculta";
    case "responder":
      return accion.respuesta ? "Respuesta guardada" : antes.respuesta ? "Respuesta borrada" : "Sin cambios";
    case "editar":
      return "Opinión editada";
    case "volver":
      return "La opinión volvió a Para revisar";
  }
}

export function OpinionesTab({ isAdmin, onVerCompra, onCambio }: { isAdmin: boolean; onVerCompra: (idDeLaCompra: number) => void; onCambio?: () => void }) {
  const [datos, setDatos] = useState<OpinionesDelPanel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actualizando, setActualizando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>("para_revisar");
  const [busqueda, setBusqueda] = useState("");
  const [edicion, setEdicion] = useState<Edicion | null>(null);
  const [enCurso, setEnCurso] = useState<Readonly<Record<number, AccionSobreLaOpinion["accion"]>>>({});
  const primeraCarga = useRef(true);

  const cargar = useCallback(async () => {
    setError(null);
    setActualizando(true);
    try {
      const leidas = await leerOpiniones();
      setDatos(leidas);
      // Si otra persona la ocultó mientras tanto, o ya no está, el editor abierto no tiene sobre qué trabajar.
      setEdicion((abierta) => (abierta && leidas.opiniones.some((o) => o.id === abierta.id && o.estado !== "oculta") ? abierta : null));
      // La primera vez, si no hay nada para revisar, se ven todas.
      if (primeraCarga.current) {
        primeraCarga.current = false;
        if (leidas.resumen.para_revisar === 0) setFiltro("todas");
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "No se pudieron cargar las opiniones.");
    } finally {
      setActualizando(false);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function actualizar() {
    await cargar();
    onCambio?.();
  }

  async function encender(encender: boolean) {
    setGuardando(true);
    try {
      const encendido = await encenderOpiniones(encender);
      setDatos((previo) => (previo ? { ...previo, encendido } : previo));
      toast.success(encendido.desde ? "Pedidos de opinión encendidos" : "Pedidos de opinión apagados");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setGuardando(false);
    }
  }

  async function revisar(opinion: OpinionDelPanel, accion: AccionSobreLaOpinion) {
    setEnCurso((previo) => ({ ...previo, [opinion.id]: accion.accion }));
    try {
      const actualizada = await revisarOpinion(opinion.id, accion);
      setDatos((previo) => (previo ? { ...previo, opiniones: previo.opiniones.map((o) => (o.id === actualizada.id ? actualizada : o)) } : previo));
      setEdicion((abierta) => (abierta?.id === opinion.id ? null : abierta));
      toast.success(avisoDeExito(opinion, accion));
      if (actualizada.estado !== opinion.estado) onCambio?.();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar la opinión.");
    } finally {
      setEnCurso((previo) => Object.fromEntries(Object.entries(previo).filter(([id]) => Number(id) !== opinion.id)));
    }
  }

  function abrir(opinion: OpinionDelPanel, tipo: Edicion["tipo"]) {
    setEdicion((abierta) => (abierta?.id === opinion.id && abierta.tipo === tipo ? null : edicionNueva(opinion, tipo)));
  }

  const resumen = useMemo(() => (datos ? resumenDe(datos) : null), [datos]);
  const visibles = useMemo(
    () => (datos ? datos.opiniones.filter((o) => (filtro === "todas" || o.estado === filtro) && coincide(o, busqueda)) : []),
    [datos, filtro, busqueda],
  );

  if (error && !datos)
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p className="text-sm text-danger">{error}</p>
        <Button type="button" variant="outline" onClick={() => void cargar()}>
          Probar de nuevo
        </Button>
      </div>
    );
  if (!datos || !resumen) return <p className="p-6 text-sm text-muted-foreground">Cargando las opiniones</p>;

  const vacio = FILTROS.find((f) => f.id === filtro)?.vacio ?? "No hay opiniones.";
  const promedio = resumen.tienda.promedio;

  return (
    <div className="flex max-w-[1360px] flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <h2 className="text-[28px] font-bold leading-[34px] tracking-[-0.4px]">Opiniones</h2>
          <p className="max-w-[720px] text-sm text-muted-foreground">
            Las dejan quienes recibieron su compra. Se publican cuando las aprobás; te avisamos por mail cuando llega una nueva.
          </p>
        </div>
        <Button type="button" variant="outline" disabled={actualizando} onClick={() => void actualizar()}>
          {actualizando ? "Actualizando" : "Actualizar"}
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <PedidoPorMail desde={datos.encendido.desde} porPedir={datos.por_pedir} isAdmin={isAdmin} guardando={guardando} onCambiar={(valor) => void encender(valor)} />

      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
        <Dato titulo="Para revisar" valor={formatoNumero.format(resumen.para_revisar)} />
        <Dato titulo="Publicadas" valor={formatoNumero.format(resumen.publicadas)} />
        <Dato titulo="Ocultas" valor={formatoNumero.format(resumen.ocultas)} />
        <Dato
          titulo="Promedio de la tienda"
          valor={promedio !== null ? formatoPromedio.format(promedio) : "Sin opiniones"}
          sufijo={promedio !== null ? "de 5" : undefined}
          detalle={promedio !== null ? contar(resumen.tienda.cantidad, "opinión publicada", "opiniones publicadas") : undefined}
        />
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div role="group" aria-label="Estado" className="flex flex-wrap items-center gap-2">
          {FILTROS.map((f) => {
            const cuantas = cuantasDelFiltro(resumen, f.id);
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={filtro === f.id}
                onClick={() => setFiltro(f.id)}
                className={cn(
                  "h-11 rounded-full border px-4 text-sm font-medium transition",
                  filtro === f.id ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground hover:bg-secondary",
                )}
              >
                {f.nombre}
                {cuantas !== null && ` (${formatoNumero.format(cuantas)})`}
              </button>
            );
          })}
        </div>
        <div className="ml-auto flex min-w-[240px] max-w-[380px] flex-1 flex-col gap-1.5">
          <label htmlFor="buscar-opinion" className="text-[13px] text-muted-foreground">
            Buscar por compra, producto o texto
          </label>
          <Input id="buscar-opinion" type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Por ejemplo, ORD-0017" />
        </div>
      </div>

      {datos.opiniones.length >= TOPE_DE_LA_LISTA && (
        <p className="text-[13px] text-muted-foreground">
          La lista trae {formatoNumero.format(TOPE_DE_LA_LISTA)} opiniones: las más viejas no aparecen, pero los números de arriba las cuentan.
        </p>
      )}

      {visibles.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {busqueda.trim() && datos.opiniones.length > 0
            ? "No hay opiniones con esa búsqueda."
            : filtro === "todas" && !datos.encendido.desde
              ? `${vacio} Llegan cuando se enciende el pedido por mail.`
              : vacio}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full min-w-[980px] border-collapse text-left text-sm">
            <caption className="sr-only">Opiniones</caption>
            <thead className="bg-secondary text-[13px] text-muted-foreground">
              <tr>
                {COLUMNAS.map((columna) => (
                  <th key={columna.nombre} scope="col" className={cn(columna.ancho, "px-4 py-3 font-medium")}>
                    {columna.nombre}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visibles.map((opinion) => (
                <FilaDeOpinion
                  key={opinion.id}
                  opinion={opinion}
                  enCurso={enCurso[opinion.id]}
                  edicion={edicion?.id === opinion.id ? edicion : null}
                  onAccion={(accion) => void revisar(opinion, accion)}
                  onAbrir={(tipo) => abrir(opinion, tipo)}
                  onEditar={setEdicion}
                  onCerrar={() => setEdicion(null)}
                  onVerCompra={onVerCompra}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
