import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import type { Tab } from "@/components/admin/layout/adminNavConfig";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAlVolverALaPestana } from "@/hooks/useAlVolverALaPestana";
import {
  ERRORES,
  IMPIDEN_COTIZAR,
  NOMBRES_DE_CUOTAS,
  NOMBRES_DE_ESTADOS,
  NOMBRES_DE_ESTADOS_DE_AIR,
  NOMBRES_DE_FALTANTES,
  NOMBRES_DE_MOTIVOS,
  NOMBRES_DE_TIPOS,
  OPCIONES_DE_CUOTAS,
  OPCION_POR_DEFECTO,
  PUBLICACION_EN_MERCADOLIBRE,
  TIPOS_DE_PUBLICACION,
  calcularCuenta,
  guardarProducto,
  leerCargos,
  leerNumeroEscrito,
  leerProductos,
  mensajeDelError,
  sugerirCategorias,
  type AjustesDeMercadoLibre,
  type CambiosDelProducto,
  type CategoriaSugerida,
  type EstadoDeGanancia,
  type FinDeLaLectura,
  type GananciaDelPanel,
  type LecturaDelPanel,
  type OpcionDeCuotas,
  type ProductoDeMercadoLibre,
  type RespuestaDeCalcular,
  type RespuestaDeProductos,
  type TipoDePublicacion,
} from "@/lib/api/mercadolibre";
import { contar, diaYHora, entero, pesos } from "@/lib/panel/formatos";
import { DEPOSITOS_DE_AIR } from "@/lib/suppliers/air/reglas";
import { cn } from "@/lib/utils";

/**
 * Mercado Libre › Publicaciones y ganancia: cada producto de AIR con lo que se podría publicar, lo que cuesta, lo que
 * cobra Mercado Libre y lo que queda. En esta etapa es solo lectura: nada de acá publica ni cambia una publicación.
 * La cuenta la hace siempre el servidor; esta pantalla la muestra.
 */

const conCentavos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const enDolares = new Intl.NumberFormat("es-AR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatoDelCampo = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });
const formatoDeGanancia = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** La ganancia ya viene cortada hacia abajo a dos decimales: se escribe con los dos y no se redondea de nuevo. */
const porcentajeDeGanancia = (valor: number): string => `${formatoDeGanancia.format(valor)} %`;
const porcentajeCargado = (valor: number): string => `${formatoDelCampo.format(valor)} %`;
/** Lo que se resta. El cero va sin signo. */
const resta = (monto: number, formato: (monto: number) => string): string => (monto === 0 ? formato(0) : formato(-monto));
const enSuMoneda = (monto: number, moneda: "USD" | "ARS"): string => (moneda === "USD" ? enDolares : conCentavos).format(monto);
const nombreDeLaSucursal = (clave: string): string => DEPOSITOS_DE_AIR.find((d) => d.clave === clave)?.nombre ?? clave;

const VARIANTE_DEL_ESTADO: Record<EstadoDeGanancia, "success" | "outline" | "destructive"> = {
  cumple: "success",
  bajo_el_objetivo: "outline",
  bajo_la_minima: "destructive",
  pierde: "destructive",
};

type Conexion = RespuestaDeProductos["conexion"];

const AVISO_SIN_CONEXION: Record<Exclude<Conexion, "vinculada">, string> = {
  falta_configurar: ERRORES.falta_configurar.mensaje,
  sin_vincular: ERRORES.sin_cuenta.mensaje,
  caida: ERRORES.cuenta_caida.mensaje,
  aplicacion_bloqueada: ERRORES.aplicacion_bloqueada.mensaje,
};

/** Por qué no se pueden leer los cargos de un producto, o nulo si se puede. */
function porQueNoSeLee(p: ProductoDeMercadoLibre, conexion: Conexion, modalidad: string | null): string | null {
  if (conexion !== "vinculada") return AVISO_SIN_CONEXION[conexion];
  const impiden = p.faltantes.filter((f) => IMPIDEN_COTIZAR.includes(f));
  if (impiden.length > 0) return `${impiden.map((f) => NOMBRES_DE_FALTANTES[f]).join(". ")}.`;
  if (p.air.costo_ars === null) return `${NOMBRES_DE_MOTIVOS[p.sin_ganancia ?? "sin_costo"]}.`;
  // Sin modalidad leída el servidor marca todo como no cotizable, pero la lee al pedirle los cargos: no es un freno.
  if (!p.se_puede_cotizar && modalidad !== null) return ERRORES.no_se_puede_cotizar.mensaje;
  return null;
}

type Filtro = "todos" | EstadoDeGanancia | "sin_ganancia" | "falta_algo";
const FILTROS: ReadonlyArray<{ id: Filtro; nombre: string }> = [
  { id: "todos", nombre: "Todos" },
  { id: "pierde", nombre: NOMBRES_DE_ESTADOS.pierde },
  { id: "bajo_la_minima", nombre: NOMBRES_DE_ESTADOS.bajo_la_minima },
  { id: "bajo_el_objetivo", nombre: NOMBRES_DE_ESTADOS.bajo_el_objetivo },
  { id: "cumple", nombre: NOMBRES_DE_ESTADOS.cumple },
  { id: "sin_ganancia", nombre: "Sin ganancia calculada" },
  { id: "falta_algo", nombre: "Les falta algo" },
];

function entraEnElFiltro(p: ProductoDeMercadoLibre, filtro: Filtro): boolean {
  if (filtro === "todos") return true;
  if (filtro === "sin_ganancia") return p.ganancia === null;
  if (filtro === "falta_algo") return p.faltantes.length > 0;
  return p.ganancia?.estado === filtro;
}

const COLUMNAS: ReadonlyArray<{ nombre: string; numero?: boolean }> = [
  { nombre: "Producto" },
  { nombre: "Para publicar", numero: true },
  { nombre: "Costo de AIR", numero: true },
  { nombre: "Precio en Mercado Libre", numero: true },
  { nombre: "Cargo y envío", numero: true },
  { nombre: "Impuestos, publicidad y embalaje", numero: true },
  { nombre: "Te queda", numero: true },
  { nombre: "Detalle" },
];
const DE_A = 40;

// ── La cuenta de un producto ────────────────────────────────────────────────

function Renglon({ nombre, detalle, monto, destacado }: { nombre: string; detalle?: string | null; monto: string; destacado?: "bien" | "mal" }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4 py-2", destacado && "border-t border-foreground/30 text-base font-bold", destacado === "mal" && "text-danger")}>
      <dt className="min-w-0">
        {nombre}
        {detalle && <span className="block text-[13px] font-normal text-muted-foreground">{detalle}</span>}
      </dt>
      <dd className="shrink-0 tabular-nums">{monto}</dd>
    </div>
  );
}

/** Un renglón por término, con centavos, para que se vea que suman lo que queda. */
function CuentaCompleta({
  ganancia: g,
  lectura,
  producto,
  ajustes,
  dolar,
}: {
  ganancia: GananciaDelPanel;
  lectura: LecturaDelPanel;
  producto: ProductoDeMercadoLibre;
  ajustes: AjustesDeMercadoLibre;
  dolar: number | null;
}) {
  const { air } = producto;
  const conCentavosDe = (monto: number) => conCentavos.format(monto);
  const sinIva = g.criterio === "sin_iva" ? " · se le resta el IVA" : "";
  const cargo = [lectura.cargo_pct !== null ? porcentajeCargado(lectura.cargo_pct) : null, lectura.costo_fijo_ars ? `${conCentavos.format(lectura.costo_fijo_ars)} de costo fijo` : null].filter(Boolean).join(" + ");
  const costo =
    air.costo !== null && air.moneda !== null
      ? [
          enSuMoneda(air.costo, air.moneda),
          air.impuesto_interno ? `+ ${enSuMoneda(air.impuesto_interno, air.moneda)} de impuesto interno` : null,
          g.criterio === "con_iva" ? "+ IVA" : null,
          air.moneda === "USD" && dolar !== null ? `· dólar a ${conCentavos.format(dolar)}` : null,
        ]
          .filter(Boolean)
          .join(" ")
      : null;
  return (
    <dl className="divide-y divide-border">
      {g.criterio === "sin_iva" ? (
        <Renglon nombre="Precio de venta sin IVA" detalle={`Precio final: ${conCentavos.format(g.precio_ars)}`} monto={conCentavosDe(g.ingreso_ars)} />
      ) : (
        <Renglon nombre="Precio de venta" detalle="Final, con IVA" monto={conCentavosDe(g.ingreso_ars)} />
      )}
      <Renglon nombre="Cargo por venta" detalle={`${cargo}${sinIva}` || null} monto={resta(g.cargo_ars, conCentavosDe)} />
      <Renglon nombre="Envío a tu cargo" detalle={`Peso que factura Mercado Libre: ${entero(lectura.peso_facturable_g)} g${sinIva}`} monto={resta(g.envio_ars, conCentavosDe)} />
      <Renglon nombre="Impuestos estimados" detalle={`${porcentajeCargado(ajustes.iibb_pct + ajustes.otros_impuestos_pct)} del precio, cargado en Ajustes`} monto={resta(g.impuestos_ars, conCentavosDe)} />
      <Renglon nombre="Publicidad estimada" detalle={`${porcentajeCargado(ajustes.publicidad_pct)} del precio, cargado en Ajustes${sinIva}`} monto={resta(g.publicidad_ars, conCentavosDe)} />
      <Renglon nombre="Costo de AIR" detalle={costo} monto={resta(g.costo_ars, conCentavosDe)} />
      <Renglon nombre="Embalaje estimado" detalle={`Cargado en Ajustes${sinIva}`} monto={resta(g.embalaje_ars, conCentavosDe)} />
      <Renglon
        nombre={g.estado === "pierde" ? "Pierde" : "Te queda"}
        detalle={`${porcentajeDeGanancia(g.ganancia_pct)} del ${g.criterio === "sin_iva" ? "precio sin IVA" : "precio"}${g.estado === "pierde" ? "" : ` · ${NOMBRES_DE_ESTADOS[g.estado]}`}`}
        monto={conCentavosDe(g.ganancia_ars)}
        destacado={g.estado === "pierde" ? "mal" : "bien"}
      />
    </dl>
  );
}

function Bloque({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card p-5">
      <h4 className="text-base font-bold">{titulo}</h4>
      {children}
    </section>
  );
}

const CLASE_DEL_SELECT = "h-11 w-full rounded-xl border border-input bg-card px-3 text-sm";

function VerCuenta({
  producto: p,
  ajustes,
  dolar,
  noSeLee,
  puedeSugerir,
  leyendo,
  onProducto,
  onDolar,
  onLeer,
  onNavigateTab,
}: {
  producto: ProductoDeMercadoLibre;
  ajustes: AjustesDeMercadoLibre;
  dolar: number | null;
  noSeLee: string | null;
  puedeSugerir: boolean;
  leyendo: boolean;
  /** Un producto recién guardado, con el dólar con que el servidor hizo su cuenta. */
  onProducto: (p: ProductoDeMercadoLibre, dolar: number | null) => void;
  /** El servidor hizo una cuenta con este dólar: si no es el de la lista, hay que releerla. */
  onDolar: (dolar: number | null) => void;
  onLeer: (precio?: "sugerido") => Promise<void>;
  onNavigateTab: (tab: Tab) => void;
}) {
  const base = useId();
  // Lo escrito y no guardado. En nulo, el campo muestra lo que tiene el producto.
  const [precioEscrito, setPrecioEscrito] = useState<string | null>(null);
  const [publicacion, setPublicacion] = useState<{ tipo: TipoDePublicacion; opcion: OpcionDeCuotas } | null>(null);
  const [modeloEscrito, setModeloEscrito] = useState<string | null>(null);
  const [categoriaEscrita, setCategoriaEscrita] = useState<string | null>(null);
  const [prueba, setPrueba] = useState<RespuestaDeCalcular | null>(null);
  const [sugerencias, setSugerencias] = useState<CategoriaSugerida[] | null>(null);
  const [ocupado, setOcupado] = useState<"calcular" | "precio" | "datos" | "sugerir" | null>(null);
  const [error, setError] = useState<{ en: "precio" | "datos"; mensaje: string } | null>(null);

  const tipo = publicacion?.tipo ?? p.tipo_de_publicacion;
  const opcion = publicacion?.opcion ?? p.opcion_de_cuotas;
  const cambioLaPublicacion = tipo !== p.tipo_de_publicacion || opcion !== p.opcion_de_cuotas;
  const textoDelPrecio = precioEscrito ?? (p.precio_ars === null ? "" : formatoDelCampo.format(p.precio_ars));
  const precio = leerNumeroEscrito(textoDelPrecio);
  const precioMal = Number.isNaN(precio) || precio === 0;
  const cambioElPrecio = !precioMal && precio !== p.precio_ars;
  const modelo = (modeloEscrito ?? p.modelo ?? "").trim();
  const categoria = (categoriaEscrita ?? p.categoria_id ?? "").trim().toUpperCase();
  const cambiaronLosDatos = modelo !== (p.modelo ?? "") || categoria !== (p.categoria_id ?? "");
  const quieto = ocupado === null && !leyendo;
  const { lectura, sugerido } = p;
  // Se mide con el dólar y los ajustes de hoy: uno que llegaba cuando se buscó puede no llegar más, y al revés.
  const sugeridoSirve = sugerido?.ganancia.estado === "cumple";

  // Una prueba vale para lo que dice el formulario y con los ajustes de hoy: si algo de eso cambia, ya no es esa cuenta.
  useEffect(() => setPrueba(null), [ajustes.actualizado_en, precio, tipo, opcion, p.categoria_id]);
  // Con el dólar cambia también, salvo que la prueba ya se haya hecho con el nuevo: la lista se relee por ella.
  useEffect(() => setPrueba((previa) => (previa?.dolar === dolar ? previa : null)), [dolar]);

  async function hacer(cual: NonNullable<typeof ocupado>, tarea: () => Promise<void>, siFalla: string) {
    setOcupado(cual);
    setError(null);
    try {
      await tarea();
    } catch (e: unknown) {
      setError({ en: cual === "calcular" || cual === "precio" ? "precio" : "datos", mensaje: mensajeDelError(e, siFalla) });
    } finally {
      setOcupado(null);
    }
  }

  function guardar(cual: "precio" | "datos", cambios: Omit<CambiosDelProducto, "product_id">, listo: string) {
    return hacer(
      cual,
      async () => {
        const { producto: guardado, dolar: conDolar } = await guardarProducto({ product_id: p.product_id, ...cambios });
        onProducto(guardado, conDolar);
        if (cual === "precio") {
          setPrecioEscrito(null);
          setPublicacion(null);
          setPrueba(null);
        } else {
          setModeloEscrito(null);
          setCategoriaEscrita(null);
          setSugerencias(null);
        }
        toast.success(listo);
        // Con otro precio u otra publicación, los cargos guardados ya no sirven: se leen en el mismo paso.
        if (cual === "precio" && guardado.precio_ars !== null && guardado.lectura?.estado !== "al_dia" && noSeLee === null) await onLeer();
      },
      "No se pudieron guardar los cambios.",
    );
  }

  function guardarPrecio() {
    void guardar(
      "precio",
      { ...(cambioElPrecio ? { precio_ars: precio } : {}), ...(cambioLaPublicacion ? { tipo_de_publicacion: tipo, opcion_de_cuotas: opcion } : {}) },
      "Guardado. En Mercado Libre no cambia nada.",
    );
  }

  const probar = () =>
    hacer(
      "calcular",
      async () => {
        const hecha = await calcularCuenta({ product_id: p.product_id, precio_ars: precio ?? 0, tipo_de_publicacion: tipo, opcion_de_cuotas: opcion });
        setPrueba(hecha);
        onDolar(hecha.dolar);
      },
      "No se pudo hacer la cuenta con ese precio.",
    );

  function guardarDatos(evento: FormEvent) {
    evento.preventDefault();
    void guardar(
      "datos",
      {
        ...(modelo !== (p.modelo ?? "") ? { modelo: modelo || null } : {}),
        ...(categoria !== (p.categoria_id ?? "") ? { categoria_id: categoria || null } : {}),
      },
      "Datos guardados",
    );
  }

  const faltaDeLaPlanilla = p.faltantes.some((f) => f === "sin_peso" || f === "sin_marca" || f === "sin_fotos");

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Bloque titulo={prueba ? `La cuenta a ${pesos(prueba.ganancia.precio_ars)}, de prueba` : "La cuenta"}>
        <div className="space-y-3 text-sm">
          {prueba ? (
            <>
              <p className="text-muted-foreground">
                Leída recién en Mercado Libre con publicación {NOMBRES_DE_TIPOS[tipo]}, {NOMBRES_DE_CUOTAS[opcion].toLowerCase()}. No se guardó nada.
              </p>
              <CuentaCompleta ganancia={prueba.ganancia} lectura={prueba.lectura} producto={p} ajustes={ajustes} dolar={prueba.dolar} />
              <Button type="button" variant="outline" size="sm" onClick={() => setPrueba(null)}>
                Volver a la cuenta guardada
              </Button>
            </>
          ) : p.ganancia && lectura ? (
            <>
              <CuentaCompleta ganancia={p.ganancia} lectura={lectura} producto={p} ajustes={ajustes} dolar={dolar} />
              <p className="text-[13px] text-muted-foreground">Cargo y envío leídos {diaYHora(lectura.leida_en)}.</p>
            </>
          ) : (
            <p>{NOMBRES_DE_MOTIVOS[p.sin_ganancia ?? "sin_lectura"]}.</p>
          )}
        </div>
        {p.lectura_error && (
          <p className="text-[13px] text-danger">
            La última lectura falló{p.lectura_error.en && `, ${diaYHora(p.lectura_error.en)}`}: {p.lectura_error.mensaje}
          </p>
        )}
        <ul className="space-y-1 text-[13px] text-muted-foreground">
          <li>{p.air.leido_en ? `Costo y stock de AIR leídos ${diaYHora(p.air.leido_en)}.` : "AIR todavía no se leyó para este producto."}</li>
          {p.paquete && (
            <li>
              Paquete estimado: {entero(p.paquete.peso_g)} g y {p.paquete.alto_cm} × {p.paquete.ancho_cm} × {p.paquete.largo_cm} cm, con las medidas de {p.paquete.medidas_de === "categoria" ? "su categoría" : "la categoría que la contiene"}.
            </li>
          )}
          {p.air.multiplicador_distinto_de_uno && <li className="text-foreground">Este producto tiene un multiplicador de precio distinto de 1. Esta cuenta no lo aplica.</li>}
        </ul>
      </Bloque>

      <div className="flex min-w-0 flex-col gap-4">
        <Bloque titulo="Precio y publicación">
          <form
            aria-label={`Precio y publicación de ${p.nombre}`}
            className="flex flex-col gap-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              if (quieto && !noSeLee && !precioMal && precio !== null) void probar();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="font-medium">Precio final</span>
                <Input inputMode="decimal" value={textoDelPrecio} disabled={!quieto} placeholder="Sin precio" aria-invalid={precioMal} aria-describedby={precioMal ? `${base}-precio` : undefined} onChange={(e) => setPrecioEscrito(e.target.value)} />
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Publicación</span>
                <select
                  value={tipo}
                  disabled={!quieto}
                  className={CLASE_DEL_SELECT}
                  onChange={(e) => {
                    const nuevo = e.target.value as TipoDePublicacion;
                    setPublicacion({ tipo: nuevo, opcion: OPCION_POR_DEFECTO[nuevo] });
                  }}
                >
                  {TIPOS_DE_PUBLICACION.map((t) => (
                    <option key={t} value={t}>
                      {NOMBRES_DE_TIPOS[t]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Cuotas</span>
                <select value={opcion} disabled={!quieto} className={CLASE_DEL_SELECT} onChange={(e) => setPublicacion({ tipo, opcion: e.target.value as OpcionDeCuotas })}>
                  {OPCIONES_DE_CUOTAS.filter((o) => PUBLICACION_EN_MERCADOLIBRE[o].tipo === tipo).map((o) => (
                    <option key={o} value={o}>
                      {NOMBRES_DE_CUOTAS[o]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {precioMal && (
              <p id={`${base}-precio`} role="alert" className="text-[13px] text-danger">
                Escribí el precio solo con números, mayor que cero y con hasta dos decimales.
              </p>
            )}
            {!p.publicacion_por_defecto && !cambioLaPublicacion && (
              <p className="text-[13px] text-muted-foreground">
                Este producto tiene su propia publicación.{" "}
                <button
                  type="button"
                  disabled={!quieto}
                  className="font-medium text-foreground underline underline-offset-4 disabled:opacity-50"
                  onClick={() => void guardar("precio", { tipo_de_publicacion: null }, `Vuelve a usar la de los ajustes: ${NOMBRES_DE_TIPOS[ajustes.tipo_de_publicacion]}.`)}
                >
                  Usar la de los ajustes
                </button>
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="soft" size="sm" disabled={!quieto || noSeLee !== null || precioMal || precio === null}>
                {ocupado === "calcular" ? "Calculando" : "Probar sin guardar"}
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={!quieto || precioMal || !(cambioElPrecio || cambioLaPublicacion)} onClick={guardarPrecio}>
                {ocupado === "precio" ? "Guardando" : "Guardar precio"}
              </Button>
            </div>
            <div role="status" className="empty:hidden">
              {prueba && (
                <p>
                  A {pesos(prueba.ganancia.precio_ars)} {prueba.ganancia.estado === "pierde" ? "se pierde" : "te queda"} <strong className="tabular-nums">{pesos(Math.abs(prueba.ganancia.ganancia_ars))}</strong> (
                  {porcentajeDeGanancia(prueba.ganancia.ganancia_pct)}). {NOMBRES_DE_ESTADOS[prueba.ganancia.estado]}.
                </p>
              )}
            </div>
            {error?.en === "precio" && (
              <p role="alert" className="text-[13px] text-danger">
                {error.mensaje}
              </p>
            )}
          </form>

          <div className="space-y-2 border-t border-border pt-3 text-sm">
            {sugerido && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <p>
                  {sugeridoSirve ? (
                    <>
                      Precio sugerido: <strong className="tabular-nums">{pesos(sugerido.precio_ars)}</strong>. Hoy te deja el {porcentajeDeGanancia(sugerido.ganancia.ganancia_pct)}, y el objetivo es {porcentajeCargado(ajustes.ganancia_objetivo_pct)}.
                    </>
                  ) : sugerido.converge ? (
                    <>
                      El precio sugerido, <strong className="tabular-nums">{pesos(sugerido.precio_ars)}</strong>, se buscó con otro dólar o con otros ajustes: hoy deja el {porcentajeDeGanancia(sugerido.ganancia.ganancia_pct)} y no llega al{" "}
                      {porcentajeCargado(ajustes.ganancia_objetivo_pct)}. Buscalo de nuevo.
                    </>
                  ) : (
                    <>
                      Ningún precio probado llega al {porcentajeCargado(ajustes.ganancia_objetivo_pct)} de ganancia. El último fue <strong className="tabular-nums">{pesos(sugerido.precio_ars)}</strong>.
                    </>
                  )}
                </p>
                {sugeridoSirve && (
                  <Button type="button" variant="outline" size="sm" disabled={!quieto} onClick={() => void guardar("precio", { precio_ars: sugerido.precio_ars }, "Precio guardado. En Mercado Libre no cambia nada.")}>
                    Usar {pesos(sugerido.precio_ars)}
                  </Button>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {p.precio_ars !== null && (
                <Button type="button" variant="outline" size="sm" disabled={!quieto || noSeLee !== null} onClick={() => void onLeer()}>
                  Leer cargos
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" disabled={!quieto || noSeLee !== null} onClick={() => void onLeer("sugerido")}>
                Buscar el precio sugerido
              </Button>
            </div>
            {leyendo && <p className="text-[13px] text-muted-foreground">Leyendo cargos en Mercado Libre</p>}
            {noSeLee && <p className="text-[13px] text-muted-foreground">No se pueden leer los cargos. {noSeLee}</p>}
          </div>
        </Bloque>

        <Bloque titulo="Datos para Mercado Libre">
          {p.faltantes.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {p.faltantes.map((f) => (
                <li key={f}>
                  {NOMBRES_DE_FALTANTES[f]}
                  {IMPIDEN_COTIZAR.includes(f) && <span className="text-muted-foreground"> · sin esto no se leen los cargos</span>}
                </li>
              ))}
            </ul>
          )}
          {(faltaDeLaPlanilla || p.faltantes.includes("sin_medidas")) && (
            <div className="space-y-2 text-[13px] text-muted-foreground">
              {faltaDeLaPlanilla && <p>El peso, la marca y las fotos se cargan con la planilla de Catálogo › Importaciones.</p>}
              {p.faltantes.includes("sin_medidas") && <p>Las medidas de la caja se cargan por categoría en Configuración › Envíos.</p>}
              <div className="flex flex-wrap gap-2">
                {faltaDeLaPlanilla && (
                  <Button type="button" variant="outline" size="sm" onClick={() => onNavigateTab("imports")}>
                    Ir a Importaciones
                  </Button>
                )}
                {p.faltantes.includes("sin_medidas") && (
                  <Button type="button" variant="outline" size="sm" onClick={() => onNavigateTab("envios")}>
                    Ir a Envíos
                  </Button>
                )}
              </div>
            </div>
          )}
          <form aria-label={`Datos para Mercado Libre de ${p.nombre}`} className="flex flex-col gap-3 text-sm" onSubmit={guardarDatos}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="font-medium">Modelo</span>
                <Input value={modeloEscrito ?? p.modelo ?? ""} maxLength={120} disabled={!quieto} placeholder="Como lo nombra el fabricante" onChange={(e) => setModeloEscrito(e.target.value)} />
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Código de categoría</span>
                <Input value={categoriaEscrita ?? p.categoria_id ?? ""} disabled={!quieto} placeholder="MLA y números" aria-describedby={`${base}-categoria`} onChange={(e) => setCategoriaEscrita(e.target.value)} />
              </label>
            </div>
            <p id={`${base}-categoria`} className="text-[13px] text-muted-foreground">
              {p.categoria_id ? `Categoría de Mercado Libre: ${p.categoria_nombre ?? p.categoria_id}.` : "Todavía no tiene una categoría de Mercado Libre."}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="outline" size="sm" disabled={!quieto || !cambiaronLosDatos}>
                {ocupado === "datos" ? "Guardando" : "Guardar datos"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!quieto || !puedeSugerir}
                onClick={() => void hacer("sugerir", async () => setSugerencias(await sugerirCategorias(p.product_id)), "No se pudieron buscar categorías.")}
              >
                {ocupado === "sugerir" ? "Buscando" : "Sugerir categoría"}
              </Button>
            </div>
            <div aria-live="polite">
              {sugerencias?.length === 0 && <p className="text-[13px] text-muted-foreground">Mercado Libre no sugirió ninguna categoría para este nombre. Escribí el código a mano.</p>}
              {sugerencias && sugerencias.length > 0 && (
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {sugerencias.map((s) => (
                    <li key={s.categoria_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <span className="min-w-0">
                        {s.categoria_nombre}
                        <span className="block text-[13px] text-muted-foreground">
                          {s.categoria_id}
                          {s.dominio_nombre && ` · ${s.dominio_nombre}`}
                        </span>
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!quieto}
                        aria-label={`Usar la categoría ${s.categoria_nombre}`}
                        onClick={() => void guardar("datos", { categoria_id: s.categoria_id, categoria_nombre: s.categoria_nombre }, "Categoría guardada")}
                      >
                        Usar
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {error?.en === "datos" && (
              <p role="alert" className="text-[13px] text-danger">
                {error.mensaje}
              </p>
            )}
          </form>
        </Bloque>
      </div>
    </div>
  );
}

// ── La tabla ────────────────────────────────────────────────────────────────

function TeQueda({ producto: p }: { producto: ProductoDeMercadoLibre }) {
  if (!p.ganancia) return <span className="text-[13px] text-muted-foreground">{NOMBRES_DE_MOTIVOS[p.sin_ganancia ?? "sin_lectura"]}</span>;
  const { ganancia_ars, ganancia_pct, estado } = p.ganancia;
  return (
    <>
      <span className={cn("block text-base font-bold tabular-nums", estado === "pierde" && "text-danger")}>{pesos(ganancia_ars)}</span>
      <span className={cn("block tabular-nums", estado === "pierde" && "text-danger")}>{porcentajeDeGanancia(ganancia_pct)}</span>
      <Badge variant={VARIANTE_DEL_ESTADO[estado]} className="mt-1 whitespace-nowrap">
        {NOMBRES_DE_ESTADOS[estado]}
      </Badge>
    </>
  );
}

const CELDA = "px-3 py-3.5 first:pl-4 last:pr-4";
const CELDA_NUMERICA = cn(CELDA, "text-right tabular-nums");
const SECUNDARIO = "block text-[13px] text-muted-foreground";

function FilaDeProducto({
  producto: p,
  ajustes,
  abierta,
  onAbrir,
  children,
}: {
  producto: ProductoDeMercadoLibre;
  ajustes: AjustesDeMercadoLibre;
  abierta: boolean;
  onAbrir: () => void;
  children: ReactNode;
}) {
  const detalle = useId();
  const { ganancia: g, lectura, air, stock } = p;
  const precio = p.precio_ars ?? p.sugerido?.precio_ars ?? null;
  return (
    <Fragment>
      <tr className="align-top">
        <th scope="row" className={cn(CELDA, "font-normal")}>
          <div className="flex items-start gap-3">
            <span className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-lg bg-placa-foto">
              {p.imagen && <img src={p.imagen} alt="" loading="lazy" className="max-h-[46px] max-w-[42px] object-contain mix-blend-multiply" />}
            </span>
            <div className="min-w-0">
              <span className="block break-words font-bold">{p.nombre}</span>
              <span className={SECUNDARIO}>{[p.marca, p.sku ?? p.codigo_de_air].filter(Boolean).join(" · ")}</span>
              {/* En una pantalla angosta la columna "Te queda" queda fuera de la vista: acá está lo que manda. */}
              {g && (
                <span className={cn("block font-bold tabular-nums xl:hidden", g.estado === "pierde" && "text-danger")}>
                  {g.estado === "pierde" ? "Pierde" : "Te queda"} {pesos(g.ganancia_ars)} · {porcentajeDeGanancia(g.ganancia_pct)}
                </span>
              )}
            </div>
          </div>
        </th>
        <td className={CELDA_NUMERICA}>
          <span className="block font-bold">{entero(stock.publicable)}</span>
          {air.estado !== "al_dia" && <span className="block text-[13px]">{NOMBRES_DE_ESTADOS_DE_AIR[air.estado]}</span>}
          {stock.en_la_sucursal !== null && (
            <span className={SECUNDARIO}>
              {nombreDeLaSucursal(ajustes.sucursal_de_retiro)}: {entero(stock.en_la_sucursal)}
            </span>
          )}
          {stock.reservado > 0 && <span className={SECUNDARIO}>Ya vendidas: {entero(stock.reservado)}</span>}
        </td>
        <td className={CELDA_NUMERICA}>
          {air.costo_ars === null ? <span className={SECUNDARIO}>Sin dato</span> : <span className="block font-bold">{pesos(air.costo_ars)}</span>}
          {air.costo_ars !== null && air.moneda === "USD" && air.costo !== null && <span className={SECUNDARIO}>{enDolares.format(air.costo + (air.impuesto_interno ?? 0))} sin IVA</span>}
        </td>
        <td className={CELDA_NUMERICA}>
          {precio === null ? <span className={SECUNDARIO}>Sin precio</span> : <span className="block font-bold">{pesos(precio)}</span>}
          {p.precio_ars === null && precio !== null && <span className={SECUNDARIO}>{p.sugerido?.ganancia.estado === "cumple" ? "sugerido" : "sugerido, no llega al objetivo"}</span>}
          <span className={SECUNDARIO}>{NOMBRES_DE_TIPOS[p.tipo_de_publicacion]}</span>
        </td>
        <td className={CELDA_NUMERICA}>
          {g ? (
            <>
              <span className="block">{resta(g.cargo_ars + g.envio_ars, pesos)}</span>
              <span className={SECUNDARIO}>envío {pesos(g.envio_ars)}</span>
            </>
          ) : (
            <span className={SECUNDARIO}>{lectura ? `Leídos a ${pesos(lectura.precio_ars)}` : "Sin leer"}</span>
          )}
          {lectura && <span className={SECUNDARIO}>{diaYHora(lectura.leida_en)}</span>}
        </td>
        <td className={CELDA_NUMERICA}>
          {g ? resta(g.impuestos_ars + g.publicidad_ars + g.embalaje_ars, pesos) : <span className={SECUNDARIO}>Sin calcular</span>}
        </td>
        <td className={CELDA_NUMERICA}>
          <TeQueda producto={p} />
        </td>
        <td className={CELDA}>
          <div className="flex flex-col items-start gap-2">
            <Button type="button" variant="outline" size="sm" aria-expanded={abierta} aria-controls={abierta ? detalle : undefined} aria-label={`${abierta ? "Cerrar" : "Ver"} cuenta de ${p.nombre}`} onClick={onAbrir}>
              {abierta ? "Cerrar cuenta" : "Ver cuenta"}
            </Button>
            {p.lectura_error && <span className="text-[13px] text-danger">La última lectura falló</span>}
            {p.faltantes.length > 0 && <span className="text-[13px] text-muted-foreground">{p.faltantes.map((f) => NOMBRES_DE_FALTANTES[f]).join(" · ")}</span>}
          </div>
        </td>
      </tr>
      {abierta && (
        <tr id={detalle}>
          <td colSpan={COLUMNAS.length} className="bg-secondary/40 px-5 py-4">
            {/* La tabla es más ancha que la pantalla: el detalle queda fijo a la izquierda y del ancho de lo que se ve
                (los descuentos son los márgenes del panel y, desde md, la barra lateral), así no hay que correrla para leerlo. */}
            <div className="sticky left-5 w-[min(100%,calc(100vw-6.5rem))] md:w-[min(100%,calc(100vw-27.5rem))]">{children}</div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

const avisoDeLaLectura = ({ cortada, faltan }: FinDeLaLectura): string => {
  const quedaron = `${contar(faltan, "producto quedó", "productos quedaron")} sin leer. Lo leído hasta ahí está guardado.`;
  switch (cortada) {
    case "frenada":
      return `Frenaste la lectura. ${quedaron}`;
    case "limite":
      return `Mercado Libre limitó los pedidos. Esperá unos minutos antes de seguir. ${quedaron}`;
    case "sin_respuesta":
      return `Mercado Libre dejó de responder. Probá de nuevo en unos minutos. ${quedaron}`;
    default:
      return `La lectura tardó demasiado. ${quedaron}`;
  }
};

export function MercadoLibrePublicaciones({ activa = true, onNavigateTab }: { activa?: boolean; onNavigateTab: (tab: Tab) => void }) {
  const [datos, setDatos] = useState<RespuestaDeProductos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [busqueda, setBusqueda] = useState("");
  const [cuantos, setCuantos] = useState(DE_A);
  const [abierto, setAbierto] = useState<number | null>(null);
  const [leyendo, setLeyendo] = useState<{ hechos: number; total: number; frenando: boolean } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const frenar = useRef(false);
  const ultimoPedido = useRef(0);

  const cargar = useCallback(async () => {
    const este = ++ultimoPedido.current;
    setError(null);
    try {
      const nuevos = await leerProductos();
      if (este === ultimoPedido.current) setDatos(nuevos);
    } catch (e: unknown) {
      if (este === ultimoPedido.current) setError(mensajeDelError(e, "No se pudieron cargar los productos."));
    }
  }, []);

  useEffect(() => {
    void cargar();
    // Al salir del panel no se pide otra tanda.
    return () => {
      frenar.current = true;
    };
  }, [cargar]);
  // Un ajuste, el dólar o la cuenta pudieron cambiar en otra pantalla.
  useAlVolverALaPestana(activa, () => void cargar());

  const reemplazar = useCallback((nuevos: ProductoDeMercadoLibre[]) => {
    const porId = new Map(nuevos.map((p) => [p.product_id, p]));
    setDatos((previo) => previo && { ...previo, productos: previo.productos.map((p) => porId.get(p.product_id) ?? p) });
  }, []);

  async function leer(ids: number[], precio?: "sugerido") {
    if (leyendo || ids.length === 0) return;
    frenar.current = false;
    setAviso(null);
    setLeyendo({ hechos: 0, total: ids.length, frenando: false });
    let conError = 0;
    // Mientras se leía pudo cambiar el dólar: unas filas quedarían con uno y otras con otro.
    let dolarDelServidor = datos?.dolar ?? null;
    try {
      const fin = await leerCargos(ids, {
        precio,
        hayQueFrenar: () => frenar.current,
        alAvanzar: (leidos, hechos, conDolar) => {
          dolarDelServidor = conDolar;
          conError += leidos.filter((p) => p.lectura_error).length;
          reemplazar(leidos);
          setLeyendo((previo) => previo && { ...previo, hechos });
        },
      });
      if (fin.cortada) setAviso(avisoDeLaLectura(fin));
      else if (conError > 0) setAviso(`${contar(conError, "producto no se pudo", "productos no se pudieron")} leer. El motivo está en su cuenta.`);
      else toast.success("Cargos leídos", { description: contar(ids.length, "producto", "productos") });
      // La primera lectura también trae la modalidad de envío de la cuenta, que cambia a todos los productos.
      if (datos?.modalidad_de_envio === null || dolarDelServidor !== (datos?.dolar ?? null)) await cargar();
    } catch (e: unknown) {
      setAviso(mensajeDelError(e, "No se pudieron leer los cargos."));
      await cargar();
    } finally {
      setLeyendo(null);
    }
  }

  const productos = useMemo(() => datos?.productos ?? [], [datos]);
  const buscados = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    if (!texto) return productos;
    return productos.filter((p) => [p.nombre, p.sku, p.codigo_de_air, p.marca].some((dato) => (dato ?? "").toLowerCase().includes(texto)));
  }, [productos, busqueda]);
  // El producto abierto no se va de la lista si lo que se le guardó lo saca del filtro.
  const visibles = useMemo(() => buscados.filter((p) => entraEnElFiltro(p, filtro) || p.product_id === abierto), [buscados, filtro, abierto]);

  if (error && !datos)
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
  if (!datos) return <p className="p-6 text-sm text-muted-foreground">Cargando los productos de AIR</p>;

  const { ajustes, conexion, dolar, modalidad_de_envio: modalidad } = datos;
  const alCambiarElDolar = (conDolar: number | null) => {
    if (conDolar !== dolar) void cargar();
  };
  const legibles = visibles.filter((p) => porQueNoSeLee(p, conexion, modalidad) === null).map((p) => p.product_id);

  // Con los impuestos sin cargar, "Cumple el objetivo" cuenta de más: se dice arriba de la tabla.
  const sinImpuestos = productos.length > 0 && ajustes.iibb_pct + ajustes.otros_impuestos_pct === 0;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <h2 className="text-[28px] font-bold leading-[34px] tracking-[-0.4px]">Publicaciones y ganancia</h2>
          <p className="max-w-[720px] text-sm text-muted-foreground">
            Los productos de AIR y lo que deja cada uno después de los cargos de Mercado Libre. La ganancia objetivo es {porcentajeCargado(ajustes.ganancia_objetivo_pct)} y la mínima,{" "}
            {porcentajeCargado(ajustes.ganancia_minima_pct)}. Por ahora el panel solo lee: no publica ni cambia nada en Mercado Libre.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {leyendo ? (
            <Button
              type="button"
              variant="outline"
              disabled={leyendo.frenando}
              onClick={() => {
                frenar.current = true;
                setLeyendo((previo) => previo && { ...previo, frenando: true });
              }}
            >
              {leyendo.frenando ? "Frenando" : "Frenar"}
            </Button>
          ) : (
            <Button type="button" disabled={legibles.length === 0} onClick={() => void leer(legibles)}>
              Leer cargos{legibles.length > 0 && ` de ${contar(legibles.length, "producto", "productos")}`}
            </Button>
          )}
        </div>
      </div>

      <div aria-live="polite" className="empty:hidden">
        {leyendo && (
          <p className="text-sm">
            Leyendo cargos en Mercado Libre: {entero(leyendo.hechos)} de {entero(leyendo.total)}. {leyendo.frenando ? "Se frena al terminar la tanda en curso." : "Puede tardar unos minutos."}
          </p>
        )}
        {!leyendo && aviso && <p className="rounded-2xl border border-border bg-secondary px-5 py-4 text-sm">{aviso}</p>}
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          No se pudo actualizar la lista: {error}
        </p>
      )}
      {conexion !== "vinculada" && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/40 bg-danger/10 px-5 py-4 text-sm">
          <p className="min-w-0 flex-1 basis-[260px]">
            <strong>Sin conexión con Mercado Libre.</strong> {AVISO_SIN_CONEXION[conexion]} El stock y el costo se ven igual; los cargos no se pueden leer.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => onNavigateTab("ml_ajustes")}>
            Ir a Ajustes
          </Button>
        </div>
      )}
      {dolar === null && <p className="text-sm text-danger">Falta la cotización del dólar: los productos que AIR cotiza en dólares quedan sin costo. Cargala en Configuración › Dólar y margen.</p>}
      {sinImpuestos && (
        <p className="rounded-2xl border border-border bg-secondary px-5 py-4 text-sm">
          <strong>La ganancia todavía no descuenta impuestos.</strong> En Ajustes están en 0: cargá los que te pase el contador antes de decidir un precio.
        </p>
      )}

      {productos.length === 0 ? (
        <p className="text-sm text-muted-foreground">No hay productos de AIR publicados en la tienda. Aparecen acá cuando están publicados y vinculados con AIR.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div role="group" aria-label="Filtrar productos" className="flex flex-wrap items-center gap-2">
              {FILTROS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={filtro === f.id}
                  onClick={() => {
                    setFiltro(f.id);
                    setCuantos(DE_A);
                    setAbierto(null);
                  }}
                  className={cn(
                    "h-11 rounded-full border px-4 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                    filtro === f.id ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground hover:bg-secondary",
                  )}
                >
                  {f.nombre} ({entero(buscados.filter((p) => entraEnElFiltro(p, f.id)).length)})
                </button>
              ))}
            </div>
            <label className="flex min-w-[220px] max-w-[380px] flex-1 flex-col gap-1.5 text-[13px] text-muted-foreground">
              Buscar por nombre, código o marca
              <Input
                type="search"
                value={busqueda}
                className="text-foreground"
                onChange={(e) => {
                  setBusqueda(e.target.value);
                  setCuantos(DE_A);
                  setAbierto(null);
                }}
              />
            </label>
          </div>

          <p className="text-[13px] text-muted-foreground">
            {[
              `${entero(visibles.length)} de ${contar(productos.length, "producto", "productos")} de AIR`,
              `stock de ${nombreDeLaSucursal(ajustes.sucursal_de_retiro)}, menos lo ya vendido y ${contar(ajustes.unidades_de_seguridad, "unidad", "unidades")} de seguridad`,
              ajustes.criterio_fiscal === "con_iva" ? "todo con IVA" : "todo sin IVA, salvo el precio",
              dolar !== null ? `dólar de la tienda a ${conCentavos.format(dolar)}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>

          {visibles.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ningún producto coincide con ese filtro.</p>
          ) : (
            <div
              role="region"
              aria-label="Productos de AIR y su ganancia. La tabla se desplaza a lo ancho."
              tabIndex={0}
              className="overflow-x-auto rounded-2xl border border-border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <table className="w-full min-w-[1040px] border-collapse text-left text-sm">
                <caption className="sr-only">Productos de AIR y su ganancia en Mercado Libre</caption>
                <thead className="bg-secondary text-[13px] text-muted-foreground">
                  <tr>
                    {COLUMNAS.map((columna, i) => (
                      <th key={columna.nombre} scope="col" className={cn("px-3 py-3 font-medium first:pl-4 last:pr-4", columna.numero && "text-right", i === 0 && "w-[23%]", (i === 1 || i === 4) && "min-w-[124px]", i === COLUMNAS.length - 1 && "w-[13%]")}>
                        {columna.nombre}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visibles.slice(0, cuantos).map((p) => (
                    <FilaDeProducto key={p.product_id} producto={p} ajustes={ajustes} abierta={abierto === p.product_id} onAbrir={() => setAbierto((previo) => (previo === p.product_id ? null : p.product_id))}>
                      <VerCuenta
                        producto={p}
                        ajustes={ajustes}
                        dolar={dolar}
                        noSeLee={porQueNoSeLee(p, conexion, modalidad)}
                        puedeSugerir={conexion === "vinculada"}
                        leyendo={leyendo !== null}
                        onProducto={(nuevo, conDolar) => {
                          reemplazar([nuevo]);
                          alCambiarElDolar(conDolar);
                        }}
                        onDolar={alCambiarElDolar}
                        onLeer={(precio) => leer([p.product_id], precio)}
                        onNavigateTab={onNavigateTab}
                      />
                    </FilaDeProducto>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {visibles.length > cuantos && (
            <Button type="button" variant="outline" className="self-start" onClick={() => setCuantos((n) => n + DE_A)}>
              Mostrar más ({visibles.length - cuantos})
            </Button>
          )}
        </>
      )}
    </div>
  );
}
