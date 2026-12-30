import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SurfaceCard } from "@/components/ui/surface-card";
import { useAlVolverALaPestana } from "@/hooks/useAlVolverALaPestana";
import {
  CRITERIOS_FISCALES,
  ERRORES,
  NOMBRES_DE_TIPOS,
  TIPOS_DE_PUBLICACION,
  desvincularCuenta,
  dominioDe,
  guardarAjustes,
  irAMercadoLibre,
  leerAjustes,
  leerCuenta,
  leerNumeroEscrito,
  mensajeDelError,
  pedirVinculacion,
  releerCuenta,
  type AjustesDeMercadoLibre,
  type CambiosDeAjustes,
  type CriterioFiscal,
  type CuentaDelPanel,
  type EstadoDeLaCuenta,
  type ReputacionGuardada,
  type RespuestaDeCuenta,
} from "@/lib/api/mercadolibre";
import { diaYHora } from "@/lib/panel/formatos";
import { DEPOSITOS_DE_AIR } from "@/lib/suppliers/air/reglas";
import { cn } from "@/lib/utils";

/**
 * Mercado Libre › Ajustes: la cuenta vinculada y las reglas con las que se calcula la ganancia. En esta etapa el panel
 * solo lee de Mercado Libre. Cada tarjeta guarda lo suyo; lo que se escribió en otra y no se guardó no se pierde.
 */

const formatoDelCampo = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });
const formatoEntero = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });

/** Entre la corrida de las 18 y la de las 9 pasan 15 horas: con un tope menor a 16, el stock queda en cero de noche. */
const HORAS_SIN_CORRIDAS = 16;

const NOMBRES_DE_CRITERIOS: Record<CriterioFiscal, string> = { con_iva: "Con IVA", sin_iva: "Sin IVA" };

const ESTADO_DE_LA_CUENTA: Record<EstadoDeLaCuenta, { texto: string; variante: "success" | "destructive" }> = {
  vinculada: { texto: "Vinculada", variante: "success" },
  caida: { texto: "Conexión caída", variante: "destructive" },
  aplicacion_bloqueada: { texto: "Aplicación bloqueada", variante: "destructive" },
};

const NOMBRES_DE_METRICAS: Record<ReputacionGuardada["metricas"][number]["clave"], string> = {
  reclamos: "Reclamos",
  demoras: "Demoras",
  cancelaciones: "Cancelaciones",
};

function Dato({ nombre, children }: { nombre: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-muted-foreground">{nombre}</dt>
      <dd className="break-words text-sm font-medium">{children}</dd>
    </div>
  );
}

function DatosDeLaCuenta({ cuenta }: { cuenta: CuentaDelPanel }) {
  const { reputacion } = cuenta;
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      <Dato nombre="Cuenta">{cuenta.apodo}</Dato>
      <Dato nombre="Número de vendedor">{cuenta.vendedor_id}</Dato>
      <Dato nombre="Vinculada">{diaYHora(cuenta.vinculada_en)}</Dato>
      <Dato nombre="Permiso renovado">{cuenta.renovada_en ? diaYHora(cuenta.renovada_en) : "Todavía no hizo falta"}</Dato>
      <Dato nombre="Modalidad de envío, como la informa Mercado Libre">{cuenta.modalidad_de_envio ?? (cuenta.modalidad_leida_en ? "Mercado Libre no informa ninguna activa" : "Todavía no se leyó")}</Dato>
      <Dato nombre="Permisos, como los informa Mercado Libre">{cuenta.permisos.length > 0 ? cuenta.permisos.join(", ") : "No los informó"}</Dato>
      <Dato nombre="Reputación">
        {!cuenta.reputacion_leida_en || !reputacion ? (
          "Todavía no se leyó"
        ) : (
          <>
            {reputacion.nivel ? `Nivel ${reputacion.nivel}` : "Sin nivel todavía"}
            {reputacion.estado_de_vendedor && ` · ${reputacion.estado_de_vendedor}`}
            {reputacion.ventas_completadas !== null && ` · ventas completadas: ${formatoEntero.format(reputacion.ventas_completadas)}`}
          </>
        )}
      </Dato>
      {(reputacion?.metricas ?? [])
        .filter((m) => m.porcentaje !== null)
        .map((m) => (
          <Dato key={m.clave} nombre={NOMBRES_DE_METRICAS[m.clave]}>
            {formatoDelCampo.format(m.porcentaje ?? 0)} %{m.periodo && ` · ${m.periodo}`}
          </Dato>
        ))}
    </dl>
  );
}

function TarjetaDeLaCuenta({ estado, onReleer }: { estado: RespuestaDeCuenta; onReleer: () => Promise<void> }) {
  const [ocupado, setOcupado] = useState<"vincular" | "desvincular" | "releer" | null>(null);
  const { cuenta, configurado, faltan, ultimo_intento: intento, ultima_corrida: corrida, direccion_de_retorno: direccion, dominio_para_vincular: dominio } = estado;
  const etiqueta = cuenta ? ESTADO_DE_LA_CUENTA[cuenta.estado] : null;
  const enOtroDominio = dominio !== null && dominioDe(window.location.host) !== dominio;

  async function hacer(cual: "vincular" | "desvincular" | "releer", tarea: () => Promise<void>, siFalla: string) {
    setOcupado(cual);
    try {
      await tarea();
    } catch (e: unknown) {
      toast.error(mensajeDelError(e, siFalla));
    } finally {
      setOcupado(null);
    }
  }

  const vincular = () => hacer("vincular", async () => irAMercadoLibre((await pedirVinculacion()).direccion), "No se pudo empezar a vincular la cuenta.");

  function desvincular() {
    if (!window.confirm("Se borran los permisos guardados y el panel deja de leer Mercado Libre. Los precios y los cargos ya leídos quedan, pero la ganancia no se calcula hasta que vuelvas a vincular. ¿Desvinculás la cuenta?")) return;
    void hacer(
      "desvincular",
      async () => {
        const { revocada_en_mercadolibre } = await desvincularCuenta();
        toast.success("Cuenta desvinculada", {
          description: revocada_en_mercadolibre ? undefined : "Mercado Libre no confirmó la baja del permiso. Los permisos guardados acá se borraron igual.",
        });
        await onReleer();
      },
      "No se pudo desvincular la cuenta.",
    );
  }

  const releer = () =>
    hacer(
      "releer",
      async () => {
        const resultado = await releerCuenta();
        if (resultado.ok) toast.success("Datos de la cuenta actualizados");
        else toast.error(ERRORES[resultado.error ?? "error"].mensaje);
        await onReleer();
      },
      "No se pudieron actualizar los datos de la cuenta.",
    );

  async function copiar(texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
      toast.success("Dirección copiada");
    } catch {
      toast.error("No se pudo copiar la dirección. Copiala a mano.");
    }
  }

  return (
    <SurfaceCard className="space-y-4 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold">Cuenta de Mercado Libre</h3>
        {etiqueta ? <Badge variant={etiqueta.variante}>{etiqueta.texto}</Badge> : <Badge variant="muted">Sin vincular</Badge>}
      </div>

      {!configurado && (
        <p role="alert" className="break-words rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm">
          <strong>Falta configurar Mercado Libre.</strong> En Vercel {faltan.length === 1 ? "falta la variable" : "faltan las variables"} {faltan.join(", ")}. Hasta que{" "}
          {faltan.length === 1 ? "esté cargada" : "estén cargadas"} no se puede vincular la cuenta ni leer cargos.
        </p>
      )}
      {cuenta?.estado === "caida" && (
        <p role="alert" className="text-sm text-danger">
          La conexión se cayó {diaYHora(cuenta.estado_en)}{cuenta.estado_motivo && ` (${cuenta.estado_motivo})`}. Tocá «Vincular de nuevo» y aceptá el permiso en Mercado Libre.
        </p>
      )}
      {cuenta?.estado === "aplicacion_bloqueada" && (
        <p role="alert" className="text-sm text-danger">
          {ERRORES.aplicacion_bloqueada.mensaje}
          {cuenta.estado_motivo && ` (${cuenta.estado_motivo})`}
        </p>
      )}
      {intento && intento.resultado !== "vinculada" && (
        <p role="status" className={cn("text-sm", intento.resultado === "pendiente" ? "text-muted-foreground" : "text-danger")}>
          Último intento de vincular, {diaYHora(intento.creado_en)}: {intento.mensaje}
        </p>
      )}

      {cuenta ? (
        <DatosDeLaCuenta cuenta={cuenta} />
      ) : (
        <p className="text-sm text-muted-foreground">
          Todavía no hay una cuenta vinculada. Al tocar «Vincular cuenta» vas a Mercado Libre a dar el permiso y volvés acá. Entrá con la cuenta titular: un colaborador no puede dar el permiso.
        </p>
      )}

      {enOtroDominio && (
        <p className="text-sm">
          Para vincular, abrí el panel en{" "}
          <a href={`https://${dominio}/admin`} className="font-medium underline underline-offset-4">
            {dominio}
          </a>
          : desde esta dirección no se puede.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={cuenta?.estado === "vinculada" ? "outline" : "default"} disabled={!configurado || ocupado !== null} onClick={() => void vincular()}>
          {ocupado === "vincular" ? "Yendo a Mercado Libre" : cuenta ? "Vincular de nuevo" : "Vincular cuenta"}
        </Button>
        {cuenta && (
          <>
            <Button type="button" variant="outline" disabled={!configurado || ocupado !== null} onClick={() => void releer()}>
              {ocupado === "releer" ? "Actualizando" : "Actualizar datos de la cuenta"}
            </Button>
            <Button type="button" variant="outline" disabled={ocupado !== null} onClick={desvincular}>
              {ocupado === "desvincular" ? "Desvinculando" : "Desvincular"}
            </Button>
          </>
        )}
      </div>
      {cuenta && corrida && (
        <p className="text-[13px] text-muted-foreground">
          Los datos de la cuenta se leen solos una vez por día. Última lectura: {diaYHora(corrida.corrio_en)}, {corrida.ok ? "salió bien" : `falló: ${ERRORES[corrida.error ?? "error"].mensaje}`}
        </p>
      )}

      <div className="space-y-2 border-t border-border pt-4">
        <p className="text-sm text-muted-foreground">La dirección de retorno que tiene que estar cargada, letra por letra, en la aplicación de Mercado Libre:</p>
        {direccion ? (
          <div className="flex flex-wrap gap-2">
            <Input readOnly value={direccion} onFocus={(e) => e.currentTarget.select()} aria-label="Dirección de retorno" className="min-w-0 flex-1 basis-[240px] text-[13px]" />
            <Button type="button" variant="outline" onClick={() => void copiar(direccion)}>
              <Copy aria-hidden />
              Copiar
            </Button>
          </div>
        ) : (
          <p className="text-sm text-danger">{ERRORES.falta_la_direccion.mensaje}</p>
        )}
      </div>
    </SurfaceCard>
  );
}

type CampoNumerico =
  | "ganancia_objetivo_pct"
  | "ganancia_minima_pct"
  | "unidades_de_seguridad"
  | "antiguedad_maxima_horas"
  | "iibb_pct"
  | "otros_impuestos_pct"
  | "embalaje_ars"
  | "publicidad_pct";
type CampoDeOpciones = "tipo_de_publicacion" | "criterio_fiscal";
type CampoEditable = CampoNumerico | CampoDeOpciones;

interface DefinicionDelNumero {
  campo: CampoNumerico;
  nombre: string;
  unidad: string;
  ayuda?: string;
  minimo?: number;
  maximo?: number;
  entero?: boolean;
}
interface DefinicionDeOpciones {
  campo: CampoDeOpciones;
  nombre: string;
  ayuda?: string;
  opciones: ReadonlyArray<{ valor: string; nombre: string }>;
}
type Definicion = DefinicionDelNumero | DefinicionDeOpciones;
const esDeOpciones = (d: Definicion): d is DefinicionDeOpciones => "opciones" in d;

type Borrador = Partial<Record<CampoEditable, string>>;

const textoGuardado = (ajustes: AjustesDeMercadoLibre, d: Definicion): string =>
  esDeOpciones(d) ? ajustes[d.campo] : formatoDelCampo.format(ajustes[d.campo]);

/** Qué tiene de malo un número escrito, o nulo. Los límites son los del servidor, que vuelve a controlar. */
function problemaDelNumero(d: DefinicionDelNumero, texto: string): string | null {
  const valor = leerNumeroEscrito(texto);
  if (valor === null) return "Escribí un número. Si no corresponde, poné 0.";
  if (Number.isNaN(valor)) return "Escribilo solo con números, con hasta dos decimales.";
  if (d.entero && !Number.isInteger(valor)) return "Va sin decimales.";
  if (d.minimo !== undefined && valor < d.minimo) return `El mínimo es ${formatoDelCampo.format(d.minimo)}.`;
  if (d.maximo !== undefined && valor > d.maximo) return `El máximo es ${formatoDelCampo.format(d.maximo)}.`;
  return null;
}

/** Un bloque de ajustes con su botón. `revisar` mira los campos entre sí, con los números que quedarían. */
function TarjetaDeAjustes({
  titulo,
  children,
  campos,
  ajustes,
  onGuardado,
  revisar,
}: {
  titulo: string;
  children?: ReactNode;
  campos: readonly Definicion[];
  ajustes: AjustesDeMercadoLibre;
  onGuardado: (ajustes: AjustesDeMercadoLibre) => void;
  revisar?: (valores: AjustesDeMercadoLibre) => Partial<Record<CampoEditable, string>>;
}) {
  const base = useId();
  // Solo lo que se tocó: lo demás sigue a los ajustes guardados.
  const [borrador, setBorrador] = useState<Borrador>({});
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cambios: CambiosDeAjustes = {};
  const problemas: Partial<Record<CampoEditable, string>> = {};
  for (const d of campos) {
    const texto = borrador[d.campo];
    if (texto === undefined) continue;
    if (esDeOpciones(d)) {
      if (texto !== ajustes[d.campo]) Object.assign(cambios, { [d.campo]: texto });
      continue;
    }
    const problema = problemaDelNumero(d, texto);
    if (problema) problemas[d.campo] = problema;
    else if (leerNumeroEscrito(texto) !== ajustes[d.campo]) Object.assign(cambios, { [d.campo]: leerNumeroEscrito(texto) });
  }
  const valido = Object.keys(problemas).length === 0;
  if (valido && revisar) Object.assign(problemas, revisar({ ...ajustes, ...cambios }));
  const hayProblemas = Object.keys(problemas).length > 0;
  const hayCambios = Object.keys(cambios).length > 0;

  async function guardar(evento: FormEvent) {
    evento.preventDefault();
    if (hayProblemas || !hayCambios) return;
    setGuardando(true);
    setError(null);
    try {
      onGuardado(await guardarAjustes(cambios));
      setBorrador({});
      toast.success("Ajustes guardados");
    } catch (e: unknown) {
      setError(mensajeDelError(e, "No se pudieron guardar los ajustes."));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <SurfaceCard className="flex flex-col gap-4">
      <div className="space-y-1">
        <h3 className="text-lg font-bold">{titulo}</h3>
        {children}
      </div>
      <form onSubmit={(e) => void guardar(e)} aria-label={titulo} noValidate className="flex flex-1 flex-col gap-3">
        {campos.map((d) => {
          const id = `${base}-${d.campo}`;
          const problema = problemas[d.campo];
          const describe = [d.ayuda ? `${id}-ayuda` : null, problema ? `${id}-problema` : null].filter(Boolean).join(" ") || undefined;
          const comunes = { id, value: borrador[d.campo] ?? textoGuardado(ajustes, d), disabled: guardando, "aria-invalid": Boolean(problema), "aria-describedby": describe };
          const cambiar = (valor: string) => setBorrador((previo) => ({ ...previo, [d.campo]: valor }));
          return (
            <div key={d.campo} className="space-y-1 text-sm">
              <label htmlFor={id} className="block font-medium">
                {d.nombre}
                {!esDeOpciones(d) && <span className="font-normal text-muted-foreground"> ({d.unidad})</span>}
              </label>
              {esDeOpciones(d) ? (
                <select {...comunes} onChange={(e) => cambiar(e.target.value)} className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm">
                  {d.opciones.map((o) => (
                    <option key={o.valor} value={o.valor}>
                      {o.nombre}
                    </option>
                  ))}
                </select>
              ) : (
                <Input {...comunes} inputMode={d.entero ? "numeric" : "decimal"} onChange={(e) => cambiar(e.target.value)} />
              )}
              {d.ayuda && (
                <p id={`${id}-ayuda`} className="text-[13px] text-muted-foreground">
                  {d.ayuda}
                </p>
              )}
              {problema && (
                <p id={`${id}-problema`} role="alert" className="text-[13px] text-danger">
                  {problema}
                </p>
              )}
            </div>
          );
        })}
        {error && (
          <p role="alert" className="text-[13px] text-danger">
            {error}
          </p>
        )}
        <div className="mt-auto pt-1">
          <Button type="submit" variant="soft" disabled={guardando || hayProblemas || !hayCambios}>
            {guardando ? "Guardando" : "Guardar"}
          </Button>
        </div>
      </form>
    </SurfaceCard>
  );
}

const DE_GANANCIA: readonly Definicion[] = [
  { campo: "ganancia_objetivo_pct", nombre: "Ganancia objetivo", unidad: "% del precio", maximo: 99.99, ayuda: "El precio sugerido es el menor que deja esta ganancia." },
  { campo: "ganancia_minima_pct", nombre: "Ganancia mínima", unidad: "% del precio", maximo: 99.99, ayuda: "Por debajo de esto, el producto se marca «Bajo la mínima»." },
  {
    campo: "tipo_de_publicacion",
    nombre: "Tipo de publicación",
    ayuda: "Para los productos que no eligieron uno propio. Al cambiarlo, hay que leer sus cargos de nuevo.",
    opciones: TIPOS_DE_PUBLICACION.map((valor) => ({ valor, nombre: NOMBRES_DE_TIPOS[valor] })),
  },
];

const DE_STOCK: readonly Definicion[] = [
  { campo: "unidades_de_seguridad", nombre: "Unidades de seguridad", unidad: "unidades", entero: true, maximo: 1000, ayuda: "Se restan del stock de AIR, además de lo que la tienda ya vendió." },
  { campo: "antiguedad_maxima_horas", nombre: "Antigüedad máxima del dato de AIR", unidad: "horas", entero: true, minimo: 1, maximo: 168, ayuda: "Con un dato más viejo, el stock para publicar pasa a cero." },
];

const DE_COSTOS: readonly Definicion[] = [
  { campo: "iibb_pct", nombre: "Ingresos Brutos estimado", unidad: "% del precio", maximo: 100, ayuda: "[A CONFIRMAR CON EL CONTADOR]" },
  { campo: "otros_impuestos_pct", nombre: "Otros impuestos estimados", unidad: "% del precio", maximo: 100, ayuda: "[A CONFIRMAR CON EL CONTADOR]" },
  { campo: "embalaje_ars", nombre: "Embalaje por venta", unidad: "pesos", maximo: 999_999_999.99 },
  {
    campo: "publicidad_pct",
    nombre: "Publicidad",
    unidad: "% del precio",
    maximo: 100,
    ayuda: "Lo que pensás gastar en publicidad por cada venta. Mercado Libre la cobra por clic, así que es una estimación. Dejalo en 0 si no hacés publicidad.",
  },
  {
    campo: "criterio_fiscal",
    nombre: "Cómo se hace la cuenta",
    ayuda: "Con IVA usa importes finales. Sin IVA se lo quita al precio, al cargo, al envío, a la publicidad, al costo y al embalaje. [A CONFIRMAR CON EL CONTADOR]",
    opciones: CRITERIOS_FISCALES.map((valor) => ({ valor, nombre: NOMBRES_DE_CRITERIOS[valor] })),
  },
];

const revisarGanancia = (a: AjustesDeMercadoLibre) =>
  a.ganancia_minima_pct > a.ganancia_objetivo_pct ? { ganancia_minima_pct: "No puede ser mayor que la ganancia objetivo." } : {};

export function MercadoLibreAjustes({ activa = true }: { activa?: boolean }) {
  const [cuenta, setCuenta] = useState<RespuestaDeCuenta | null>(null);
  const [ajustes, setAjustes] = useState<AjustesDeMercadoLibre | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const [laCuenta, losAjustes] = await Promise.all([leerCuenta(), leerAjustes()]);
      setCuenta(laCuenta);
      setAjustes(losAjustes);
    } catch (e: unknown) {
      setError(mensajeDelError(e, "No se pudieron cargar los ajustes de Mercado Libre."));
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);
  useAlVolverALaPestana(activa, () => void cargar());

  if (error && !(cuenta && ajustes))
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
        <Button type="button" variant="outline" onClick={() => void cargar()}>
          Probar de nuevo
        </Button>
      </div>
    );
  if (!cuenta || !ajustes) return <p className="p-6 text-sm text-muted-foreground">Cargando los ajustes de Mercado Libre</p>;

  const sucursal = DEPOSITOS_DE_AIR.find((d) => d.clave === ajustes.sucursal_de_retiro)?.nombre ?? ajustes.sucursal_de_retiro;

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-[28px] font-bold leading-[34px] tracking-[-0.4px]">Ajustes de Mercado Libre</h2>
        <p className="max-w-[720px] text-sm text-muted-foreground">
          La cuenta vinculada y las reglas con las que se calcula la ganancia. Por ahora el panel solo lee: no publica ni cambia nada en Mercado Libre.
        </p>
      </div>

      {/* Si falla una relectura, lo que ya estaba en pantalla queda, con lo que se haya escrito y no guardado. */}
      {error && (
        <p role="alert" className="text-sm text-danger">
          No se pudo actualizar esta pantalla: {error}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <TarjetaDeLaCuenta estado={cuenta} onReleer={cargar} />
        <TarjetaDeAjustes titulo="Ganancia y publicación" campos={DE_GANANCIA} ajustes={ajustes} onGuardado={setAjustes} revisar={revisarGanancia} />
        <TarjetaDeAjustes titulo="Impuestos y otros costos" campos={DE_COSTOS} ajustes={ajustes} onGuardado={setAjustes}>
          <p className="text-sm text-muted-foreground">Son estimaciones para planificar: la tienda no presenta nada ante ARCA ni la provincia.</p>
        </TarjetaDeAjustes>
        <TarjetaDeAjustes titulo="Stock de AIR" campos={DE_STOCK} ajustes={ajustes} onGuardado={setAjustes}>
          <p className="text-sm text-muted-foreground">
            Se cuenta solo el stock de la sucursal de {sucursal}.
            {ajustes.antiguedad_maxima_horas < HORAS_SIN_CORRIDAS && (
              <strong className="block font-medium text-foreground">
                Con {ajustes.antiguedad_maxima_horas} horas de antigüedad máxima, de noche todo queda sin stock para publicar: entre las 18 y las 9 no se lee AIR.
              </strong>
            )}
          </p>
        </TarjetaDeAjustes>
      </div>
    </div>
  );
}
