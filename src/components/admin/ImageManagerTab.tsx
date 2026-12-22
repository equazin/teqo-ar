import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, ExternalLink, Eye, Image as ImageIcon, ImageOff, RefreshCw, Search, Upload, X, XCircle } from "lucide-react";
import {
  aprobarSugerencia,
  buscadoComo,
  buscarFotos,
  descartarSugerencia,
  ErrorAlTraerLaFoto,
  estadoDelBuscador,
  pendientesPorProducto,
  productosParaFotos,
  resumenVacio,
  sugerenciasDe,
  textoDeBusqueda,
  usarFotoSubida,
  type AvanceDeBusqueda,
  type FotoAsignada,
  type ImageSuggestion,
  type ResumenDeBusqueda,
} from "@/lib/api/imageSearchService";
import { esFotoReal, tieneFoto } from "@/lib/tienda/fotoDelProducto";
import { displayName, type Product } from "@/models/products";

/**
 * Pantalla Imágenes del panel: qué productos no tienen foto, la búsqueda de fotos oficiales del fabricante y la
 * revisión de lo que se encontró. Ninguna foto se asigna sola: cada una la aprueba una persona, y la aprobada queda
 * guardada en la tienda (no enlazada al sitio de origen). Un producto sin foto no se puede publicar.
 */
interface Props {
  isDark?: boolean;
  products?: Product[];
  onRefreshProducts?: () => void;
}

type Filtro = "sin_foto" | "por_revisar" | "todos";
type Aviso = { tipo: "ok" | "nota" | "error"; texto: string };

/** Hasta cuántas filas se dibujan: con más, se pide acotar con el buscador. */
const FILAS_A_LA_VISTA = 300;
/** A partir de cuántos productos se pide confirmar una búsqueda en tanda. */
const CONFIRMAR_DESDE = 40;

const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : String(e));

function primeraFoto(producto: Pick<Product, "image" | "images">): string | null {
  const deLaLista = Array.isArray(producto.images) ? producto.images.find(esFotoReal) : undefined;
  return deLaLista ?? (esFotoReal(producto.image) ? producto.image : null);
}

export function ImageManagerTab({ isDark = true, onRefreshProducts }: Props) {
  const dk = (d: string, l: string) => (isDark ? d : l);

  const [productos, setProductos] = useState<Product[]>([]);
  const [pendientes, setPendientes] = useState<Map<number, number>>(new Map());
  const [cargando, setCargando] = useState(true);
  const [errorDeCarga, setErrorDeCarga] = useState<string | null>(null);
  /** null mientras se averigua; false si falta la clave del servicio de búsqueda. */
  const [configurado, setConfigurado] = useState<boolean | null>(null);
  const [errorDelBuscador, setErrorDelBuscador] = useState<string | null>(null);

  const [filtro, setFiltro] = useState<Filtro>("sin_foto");
  const [texto, setTexto] = useState("");
  const [elegidoId, setElegidoId] = useState<number | null>(null);
  const [sugerencias, setSugerencias] = useState<ImageSuggestion[]>([]);
  const [cargandoSugerencias, setCargandoSugerencias] = useState(false);

  const [buscando, setBuscando] = useState(false);
  const [avance, setAvance] = useState<AvanceDeBusqueda | null>(null);
  const [resumen, setResumen] = useState<ResumenDeBusqueda | null>(null);
  const [errorDeBusqueda, setErrorDeBusqueda] = useState<string | null>(null);
  const corteRef = useRef<AbortController | null>(null);

  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const archivoRef = useRef<HTMLInputElement | null>(null);
  const pedidoDeSugerencias = useRef(0);

  // El resto del panel (la tabla de productos) se entera de las fotos nuevas, sin recargar por cada una.
  const refrescarRef = useRef(onRefreshProducts);
  refrescarRef.current = onRefreshProducts;
  const avisoPendiente = useRef<ReturnType<typeof setTimeout> | null>(null);
  const avisarCambio = useCallback(() => {
    if (avisoPendiente.current) clearTimeout(avisoPendiente.current);
    avisoPendiente.current = setTimeout(() => {
      avisoPendiente.current = null;
      refrescarRef.current?.();
    }, 1500);
  }, []);
  useEffect(
    () => () => {
      corteRef.current?.abort();
      if (avisoPendiente.current) {
        clearTimeout(avisoPendiente.current);
        refrescarRef.current?.();
      }
    },
    [],
  );

  const recargarPendientes = useCallback(async () => {
    try {
      setPendientes(await pendientesPorProducto());
    } catch (e: unknown) {
      setErrorDeCarga(mensajeDe(e));
    }
  }, []);

  const cargar = useCallback(async () => {
    setCargando(true);
    setErrorDeCarga(null);
    try {
      const [lista, porRevisar] = await Promise.all([productosParaFotos(), pendientesPorProducto()]);
      setProductos(lista);
      setPendientes(porRevisar);
    } catch (e: unknown) {
      setErrorDeCarga(mensajeDe(e));
    }
    setCargando(false);
  }, []);

  const cargarSugerencias = useCallback(async (productoId: number) => {
    const pedido = (pedidoDeSugerencias.current += 1);
    setCargandoSugerencias(true);
    try {
      const lista = await sugerenciasDe(productoId);
      if (pedido === pedidoDeSugerencias.current) setSugerencias(lista);
    } catch (e: unknown) {
      if (pedido === pedidoDeSugerencias.current) {
        setSugerencias([]);
        setAviso({ tipo: "error", texto: mensajeDe(e) });
      }
    }
    if (pedido === pedidoDeSugerencias.current) setCargandoSugerencias(false);
  }, []);

  useEffect(() => {
    void cargar();
    estadoDelBuscador()
      .then((estado) => setConfigurado(estado.configurado))
      .catch((e: unknown) => {
        setConfigurado(false);
        setErrorDelBuscador(mensajeDe(e));
      });
  }, [cargar]);

  useEffect(() => {
    setAviso(null);
    setSugerencias([]);
    if (elegidoId !== null) void cargarSugerencias(elegidoId);
  }, [elegidoId, cargarSugerencias]);

  // --- Lo que se muestra ---
  const sinFoto = useMemo(() => productos.filter((p) => !tieneFoto(p)), [productos]);
  const porRevisar = useMemo(() => productos.filter((p) => (pendientes.get(p.id) ?? 0) > 0), [productos, pendientes]);
  /** La búsqueda en tanda: los que no tienen foto ni fotos esperando revisión. */
  const paraBuscar = useMemo(() => sinFoto.filter((p) => (pendientes.get(p.id) ?? 0) === 0), [sinFoto, pendientes]);

  const filtrados = useMemo(() => {
    const base = filtro === "sin_foto" ? sinFoto : filtro === "por_revisar" ? porRevisar : productos;
    const q = texto.trim().toLowerCase();
    if (!q) return base;
    return base.filter((p) => [displayName(p), p.sku, p.category, p.brand_name].some((campo) => (campo ?? "").toLowerCase().includes(q)));
  }, [filtro, sinFoto, porRevisar, productos, texto]);

  const elegido = useMemo(() => productos.find((p) => p.id === elegidoId) ?? null, [productos, elegidoId]);
  const paraRevisar = sugerencias.filter((s) => s.status === "pending");
  const resueltas = sugerencias.filter((s) => s.status !== "pending");
  const puedeBuscar = configurado === true;
  const porcentaje = avance && avance.total > 0 ? Math.round((avance.hechos / avance.total) * 100) : 0;

  // --- Acciones ---
  function aplicarFoto(productoId: number, asignada: FotoAsignada) {
    setProductos((previos) => previos.map((p) => (p.id === productoId ? { ...p, ...asignada } : p)));
    avisarCambio();
  }

  async function buscarEnTanda() {
    const ids = paraBuscar.map((p) => p.id);
    if (ids.length === 0 || buscando) return;
    if (
      ids.length >= CONFIRMAR_DESDE &&
      !window.confirm(`Vas a buscar fotos de ${ids.length} productos. Son hasta dos búsquedas por producto en el servicio de búsqueda. ¿Seguimos?`)
    ) {
      return;
    }
    const corte = new AbortController();
    corteRef.current = corte;
    setBuscando(true);
    setErrorDeBusqueda(null);
    setResumen(null);
    setAvance({ hechos: 0, total: ids.length, resumen: resumenVacio() });
    let ultimo = resumenVacio();
    try {
      await buscarFotos(
        ids,
        (paso) => {
          ultimo = paso.resumen;
          setAvance(paso);
        },
        corte.signal,
      );
    } catch (e: unknown) {
      if (!(e instanceof Error && e.name === "AbortError")) setErrorDeBusqueda(mensajeDe(e));
    }
    corteRef.current = null;
    setBuscando(false);
    setAvance(null);
    if (ultimo.buscados > 0) setResumen(ultimo);
    await recargarPendientes();
    if (elegidoId !== null) await cargarSugerencias(elegidoId);
  }

  async function buscarUno(producto: Product) {
    setOcupado(`buscar-${producto.id}`);
    setAviso(null);
    try {
      const [resultado] = await buscarFotos([producto.id]);
      const como = resultado ? buscadoComo(resultado) : "";
      await Promise.all([cargarSugerencias(producto.id), recargarPendientes()]);
      setAviso({ tipo: resultado?.estado === "sugeridas" ? "ok" : "nota", texto: `${textoDeBusqueda(resultado)}${como ? ` Se buscó como ${como}.` : ""}` });
    } catch (e: unknown) {
      setAviso({ tipo: "error", texto: mensajeDe(e) });
    }
    setOcupado(null);
  }

  async function subir(producto: Product, archivo: File) {
    setOcupado(`subir-${producto.id}`);
    setAviso(null);
    try {
      aplicarFoto(producto.id, await usarFotoSubida(producto.id, archivo));
      setAviso({ tipo: "ok", texto: "La foto quedó guardada en la tienda y asignada al producto." });
    } catch (e: unknown) {
      setAviso({ tipo: "error", texto: mensajeDe(e) });
    }
    setOcupado(null);
  }

  async function aprobar(sugerencia: ImageSuggestion) {
    setOcupado(sugerencia.id);
    setAviso(null);
    try {
      aplicarFoto(sugerencia.product_id, await aprobarSugerencia(sugerencia));
      setPendientes((previos) => {
        const copia = new Map(previos);
        copia.delete(sugerencia.product_id);
        return copia;
      });
      await cargarSugerencias(sugerencia.product_id);
      setAviso({ tipo: "ok", texto: "La foto quedó guardada en la tienda y asignada al producto." });
    } catch (e: unknown) {
      const ayuda = e instanceof ErrorAlTraerLaFoto ? " Si el sitio no deja bajarla, abrila con el enlace, guardala y subila a mano." : "";
      setAviso({ tipo: "error", texto: `${mensajeDe(e)}${ayuda}` });
    }
    setOcupado(null);
  }

  async function descartar(sugerencia: ImageSuggestion) {
    setOcupado(sugerencia.id);
    setAviso(null);
    try {
      await descartarSugerencia(sugerencia);
      setPendientes((previos) => {
        const copia = new Map(previos);
        const quedan = (copia.get(sugerencia.product_id) ?? 1) - 1;
        if (quedan > 0) copia.set(sugerencia.product_id, quedan);
        else copia.delete(sugerencia.product_id);
        return copia;
      });
      await cargarSugerencias(sugerencia.product_id);
    } catch (e: unknown) {
      setAviso({ tipo: "error", texto: mensajeDe(e) });
    }
    setOcupado(null);
  }

  // --- Piezas ---
  const tarjeta = dk("bg-[#111] border-[#1f1f1f]", "bg-white border-[#e5e5e5]");
  const tenue = dk("text-gray-500", "text-[#a3a3a3]");
  const fuerte = dk("text-white", "text-[#171717]");
  const botonSecundario = `flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${dk(
    "border-[#333] text-gray-300 hover:border-[#444] hover:text-white",
    "border-[#e5e5e5] text-[#525252] hover:border-[#d4d4d4] hover:text-[#171717]",
  )}`;
  const estiloDeAviso: Record<Aviso["tipo"], string> = {
    ok: dk("border-emerald-500/20 bg-emerald-500/5 text-emerald-300", "border-emerald-200 bg-emerald-50 text-emerald-800"),
    nota: dk("border-[#262626] bg-[#0d0d0d] text-gray-300", "border-[#e5e5e5] bg-[#fafafa] text-[#525252]"),
    error: dk("border-red-500/20 bg-red-500/5 text-red-300", "border-red-200 bg-red-50 text-red-700"),
  };

  const numeros = [
    { rotulo: "Productos activos", valor: productos.length, Icono: ImageIcon, color: "text-[#2D9F6A]" },
    { rotulo: "Con foto", valor: productos.length - sinFoto.length, Icono: CheckCircle2, color: "text-emerald-400" },
    { rotulo: "Sin foto", valor: sinFoto.length, Icono: ImageOff, color: "text-red-400" },
    { rotulo: "Con fotos para revisar", valor: porRevisar.length, Icono: AlertTriangle, color: "text-yellow-400" },
  ];

  return (
    <div className="w-full max-w-none space-y-5">
      {/* Encabezado */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className={`text-lg font-bold ${fuerte}`}>Fotos de los productos</h2>
          <p className={`mt-0.5 max-w-2xl text-xs ${dk("text-gray-500", "text-[#737373]")}`}>
            Un producto sin foto no se puede publicar. Acá buscás fotos oficiales en el sitio del fabricante, por marca y número de parte, y aprobás
            la que va: queda guardada en la tienda. También podés subir una foto propia.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void buscarEnTanda()}
            disabled={buscando || !puedeBuscar || paraBuscar.length === 0}
            title={paraBuscar.length === 0 ? "No hay productos sin foto por buscar" : "Busca fotos de los productos sin foto que no tienen ninguna esperando revisión"}
            className="flex items-center gap-1.5 rounded-lg bg-[#2D9F6A] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#25835A] disabled:opacity-50"
          >
            {buscando ? <RefreshCw size={12} className="animate-spin" /> : <Search size={12} />}
            {buscando ? "Buscando" : `Buscar fotos de los que faltan (${paraBuscar.length})`}
          </button>
          {buscando && (
            <button
              onClick={() => corteRef.current?.abort()}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-2 text-xs transition ${dk(
                "border-[#333] text-gray-400 hover:border-red-500/30 hover:text-red-400",
                "border-[#e5e5e5] text-[#737373] hover:border-red-200 hover:text-red-600",
              )}`}
            >
              <X size={11} /> Cancelar
            </button>
          )}
        </div>
      </div>

      {/* Falta la clave del servicio de búsqueda, o no se pudo consultar */}
      {configurado === false && (
        <div className={`rounded-xl border p-3 text-xs ${dk("border-yellow-500/20 bg-yellow-500/5 text-yellow-200", "border-yellow-200 bg-yellow-50 text-yellow-900")}`}>
          <p className="font-semibold">La búsqueda de fotos no está disponible</p>
          <p className="mt-0.5">
            {errorDelBuscador ??
              "Falta cargar la clave del servicio de búsqueda de imágenes en Vercel (variable SERPER_API_KEY). Mientras tanto podés subir las fotos a mano, desde acá o desde Editar producto."}
          </p>
        </div>
      )}

      {/* Números */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {numeros.map(({ rotulo, valor, Icono, color }) => (
          <div key={rotulo} className={`rounded-xl border p-3.5 ${tarjeta}`}>
            <div className="mb-1 flex items-center gap-2">
              <div className={`flex h-7 w-7 items-center justify-center rounded-lg ${dk("bg-[#1a1a1a]", "bg-[#f5f5f5]")}`}>
                <Icono size={13} className={color} />
              </div>
              <span className={`text-[10px] font-bold uppercase tracking-widest ${tenue}`}>{rotulo}</span>
            </div>
            <p className={`text-xl font-extrabold tabular-nums ${fuerte}`}>{cargando ? "..." : valor.toLocaleString("es-AR")}</p>
          </div>
        ))}
      </div>

      {/* Avance de la búsqueda en tanda */}
      {buscando && avance && (
        <div className={`rounded-xl border p-4 ${tarjeta}`}>
          <div className="mb-2 flex items-center justify-between">
            <span className={`text-xs font-semibold ${fuerte}`}>
              Buscando: {avance.hechos} de {avance.total} productos
            </span>
            <span className={`text-xs tabular-nums ${dk("text-gray-400", "text-[#737373]")}`}>{porcentaje}%</span>
          </div>
          <div className={`h-2 overflow-hidden rounded-full ${dk("bg-[#1a1a1a]", "bg-[#e5e5e5]")}`}>
            <div className="h-full rounded-full bg-[#2D9F6A] transition-all duration-300" style={{ width: `${porcentaje}%` }} />
          </div>
          <p className={`mt-2 text-[11px] ${tenue}`}>
            Con fotos para revisar: {avance.resumen.conSugerencias} · Sin fotos oficiales: {avance.resumen.sinResultados} · Sin marca: {avance.resumen.sinMarca}
          </p>
        </div>
      )}

      {/* Resultado de la búsqueda en tanda */}
      {resumen && !buscando && (
        <div className={`rounded-xl border p-4 text-xs ${estiloDeAviso.ok}`}>
          <p className="font-semibold">
            Búsqueda terminada: {resumen.buscados} producto{resumen.buscados !== 1 ? "s" : ""}
          </p>
          <p className="mt-1">
            Con fotos para revisar: <strong>{resumen.conSugerencias}</strong> · Sin fotos en el sitio del fabricante: <strong>{resumen.sinResultados}</strong> · Sin marca
            cargada: <strong>{resumen.sinMarca}</strong>
            {resumen.sinNovedades > 0 && (
              <>
                {" "}
                · Sin fotos nuevas: <strong>{resumen.sinNovedades}</strong>
              </>
            )}
          </p>
          {resumen.conSugerencias > 0 && filtro !== "por_revisar" && (
            <button onClick={() => setFiltro("por_revisar")} className="mt-2 font-semibold underline underline-offset-2">
              Ver los que tienen fotos para revisar
            </button>
          )}
        </div>
      )}

      {(errorDeBusqueda || errorDeCarga) && (
        <div className={`rounded-xl border p-3 text-xs ${estiloDeAviso.error}`}>{errorDeBusqueda ?? errorDeCarga}</div>
      )}

      {/* Filtro y buscador de la lista */}
      <div className={`rounded-xl border p-4 ${tarjeta}`}>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <label htmlFor="fotos-filtro" className={`text-[11px] font-semibold uppercase tracking-wider ${tenue}`}>
              Mostrar
            </label>
            <select
              id="fotos-filtro"
              value={filtro}
              onChange={(e) => setFiltro(e.target.value as Filtro)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs outline-none ${dk("border-[#262626] bg-[#0d0d0d] text-white", "border-[#e5e5e5] bg-white text-[#171717]")}`}
            >
              <option value="sin_foto">Sin foto ({sinFoto.length})</option>
              <option value="por_revisar">Con fotos para revisar ({porRevisar.length})</option>
              <option value="todos">Todos los productos ({productos.length})</option>
            </select>
          </div>

          <div className="min-w-[200px] flex-1">
            <div className="relative">
              <Search size={12} className={`absolute left-2.5 top-1/2 -translate-y-1/2 ${tenue}`} />
              <input
                type="text"
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                placeholder="Buscar por nombre, código, marca o categoría"
                aria-label="Buscar en la lista"
                className={`w-full rounded-lg border py-1.5 pl-8 pr-3 text-xs outline-none ${dk(
                  "border-[#262626] bg-[#0d0d0d] text-white placeholder:text-gray-600 focus:border-[#2D9F6A]",
                  "border-[#e5e5e5] bg-white text-[#171717] placeholder:text-[#a3a3a3] focus:border-[#2D9F6A]",
                )}`}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Lista y detalle */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="space-y-1 lg:col-span-3">
          <div className="mb-2 flex items-center justify-between">
            <span className={`text-xs font-semibold ${dk("text-gray-400", "text-[#737373]")}`}>
              {filtrados.length.toLocaleString("es-AR")} producto{filtrados.length !== 1 ? "s" : ""}
              {filtrados.length > FILAS_A_LA_VISTA ? ` · se muestran los primeros ${FILAS_A_LA_VISTA}: acotá con el buscador` : ""}
            </span>
            <button
              onClick={() => void cargar()}
              disabled={cargando}
              className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] transition disabled:opacity-50 ${dk(
                "text-gray-500 hover:bg-[#1c1c1c] hover:text-white",
                "text-[#737373] hover:bg-[#f5f5f5] hover:text-[#171717]",
              )}`}
            >
              <RefreshCw size={10} className={cargando ? "animate-spin" : ""} /> Recargar
            </button>
          </div>

          {cargando ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className={`h-14 animate-pulse rounded-lg ${dk("bg-[#111]", "bg-[#f5f5f5]")}`} />
              ))}
            </div>
          ) : filtrados.length === 0 ? (
            <div className={`rounded-xl border py-12 text-center ${tarjeta}`}>
              <ImageIcon size={32} className={`mx-auto ${dk("text-gray-600", "text-[#d4d4d4]")}`} />
              <p className={`mt-2 text-sm ${tenue}`}>
                {texto.trim()
                  ? "Ningún producto coincide con la búsqueda."
                  : filtro === "sin_foto"
                    ? "Todos los productos activos tienen foto."
                    : filtro === "por_revisar"
                      ? "No hay fotos esperando revisión."
                      : "No hay productos activos."}
              </p>
            </div>
          ) : (
            <div className={`overflow-hidden rounded-xl border ${dk("border-[#1f1f1f]", "border-[#e5e5e5]")}`}>
              <div className="max-h-[600px] overflow-y-auto">
                {filtrados.slice(0, FILAS_A_LA_VISTA).map((producto) => {
                  const foto = primeraFoto(producto);
                  const esElElegido = elegidoId === producto.id;
                  const esperando = pendientes.get(producto.id) ?? 0;
                  return (
                    <button
                      key={producto.id}
                      onClick={() => setElegidoId(producto.id)}
                      aria-pressed={esElElegido}
                      className={`flex w-full items-center gap-3 border-b px-3 py-2.5 text-left transition last:border-b-0 ${
                        esElElegido
                          ? dk("border-[#1f1f1f] bg-[#1a2e22]", "border-[#e5e5e5] bg-[#f0faf5]")
                          : dk("border-[#1a1a1a] bg-[#0d0d0d] hover:bg-[#111]", "border-[#f0f0f0] bg-white hover:bg-[#fafafa]")
                      }`}
                    >
                      <div
                        className={`flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg border ${dk(
                          "border-[#262626] bg-[#1a1a1a]",
                          "border-[#e5e5e5] bg-[#f5f5f5]",
                        )}`}
                      >
                        {foto ? (
                          <img src={foto} alt="" loading="lazy" decoding="async" className="h-full w-full bg-white object-contain" />
                        ) : (
                          <ImageOff size={14} className={dk("text-gray-600", "text-[#d4d4d4]")} />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-xs font-semibold ${fuerte}`}>{displayName(producto)}</p>
                        <p className={`truncate text-[10px] ${tenue}`}>
                          {[producto.sku ? `Código: ${producto.sku}` : "", producto.brand_name ?? "", producto.category ?? ""].filter(Boolean).join(" · ")}
                        </p>
                      </div>

                      <div className="flex flex-shrink-0 items-center gap-2">
                        {esperando > 0 && (
                          <span
                            className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${dk(
                              "border-yellow-500/30 bg-yellow-500/10 text-yellow-300",
                              "border-yellow-200 bg-yellow-50 text-yellow-800",
                            )}`}
                          >
                            {esperando} para revisar
                          </span>
                        )}
                        {foto ? (
                          <CheckCircle2 size={12} className={dk("text-emerald-400", "text-emerald-600")} aria-label="Con foto" />
                        ) : (
                          <XCircle size={12} className={dk("text-red-400", "text-red-500")} aria-label="Sin foto" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Detalle del producto elegido */}
        <div className="lg:col-span-2">
          {elegido ? (
            <div className={`sticky top-4 space-y-4 rounded-xl border p-4 ${tarjeta}`}>
              <div>
                <p className={`text-sm font-bold ${fuerte}`}>{displayName(elegido)}</p>
                <p className={`text-[11px] ${tenue}`}>
                  {[elegido.sku ? `Código: ${elegido.sku}` : "Sin código", elegido.brand_name ?? "", elegido.publicado ? "Publicado" : "Sin publicar"].filter(Boolean).join(" · ")}
                </p>
              </div>

              <div>
                <p className={`mb-2 text-[10px] font-bold uppercase tracking-widest ${tenue}`}>Foto actual</p>
                <div
                  className={`flex aspect-square max-w-[200px] items-center justify-center overflow-hidden rounded-xl border ${dk(
                    "border-[#262626] bg-[#0d0d0d]",
                    "border-[#e5e5e5] bg-[#f5f5f5]",
                  )}`}
                >
                  {primeraFoto(elegido) ? (
                    <img src={primeraFoto(elegido) ?? ""} alt={displayName(elegido)} className="h-full w-full bg-white object-contain p-2" />
                  ) : (
                    <div className="text-center">
                      <ImageOff size={24} className={`mx-auto ${dk("text-gray-600", "text-[#d4d4d4]")}`} />
                      <p className={`mt-1 text-[11px] ${dk("text-gray-600", "text-[#a3a3a3]")}`}>Sin foto</p>
                    </div>
                  )}
                </div>
                <p className={`mt-2 text-[11px] ${tenue}`}>
                  {primeraFoto(elegido)
                    ? elegido.publicado
                      ? "Si aprobás o subís otra, pasa a ser la foto principal."
                      : "Ya tiene foto: lo podés publicar desde Productos."
                    : "Mientras no tenga foto no se puede publicar."}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void buscarUno(elegido)}
                  disabled={!puedeBuscar || ocupado !== null || buscando}
                  className="flex items-center gap-1.5 rounded-md bg-[#2D9F6A] px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#25835A] disabled:opacity-50"
                >
                  <RefreshCw size={11} className={ocupado === `buscar-${elegido.id}` ? "animate-spin" : ""} />
                  {ocupado === `buscar-${elegido.id}` ? "Buscando" : "Buscar fotos oficiales"}
                </button>
                <button onClick={() => archivoRef.current?.click()} disabled={ocupado !== null} className={`${botonSecundario} px-2.5 py-1.5`}>
                  <Upload size={11} />
                  {ocupado === `subir-${elegido.id}` ? "Subiendo" : "Subir una foto"}
                </button>
                <input
                  ref={archivoRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  aria-label="Elegir una foto de la computadora"
                  onChange={(e) => {
                    const archivo = e.target.files?.[0];
                    e.target.value = "";
                    if (archivo) void subir(elegido, archivo);
                  }}
                />
              </div>

              {aviso && (
                <div role={aviso.tipo === "error" ? "alert" : "status"} className={`rounded-lg border p-2.5 text-[11px] leading-relaxed ${estiloDeAviso[aviso.tipo]}`}>
                  {aviso.texto}
                </div>
              )}

              <div>
                <p className={`mb-2 text-[10px] font-bold uppercase tracking-widest ${tenue}`}>Fotos para revisar</p>

                {cargandoSugerencias ? (
                  <div className="space-y-2">
                    {Array.from({ length: 2 }).map((_, i) => (
                      <div key={i} className={`h-20 animate-pulse rounded-lg ${dk("bg-[#1a1a1a]", "bg-[#f5f5f5]")}`} />
                    ))}
                  </div>
                ) : paraRevisar.length === 0 ? (
                  <p className={`py-3 text-xs ${dk("text-gray-600", "text-[#a3a3a3]")}`}>
                    No hay fotos esperando revisión.{puedeBuscar ? " Buscá fotos oficiales o subí una." : " Podés subir una."}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {paraRevisar.map((sugerencia, indice) => (
                      <div key={sugerencia.id} className={`rounded-lg border p-2.5 ${dk("border-[#262626] bg-[#0d0d0d]", "border-[#e5e5e5] bg-[#fafafa]")}`}>
                        <div className="flex gap-2.5">
                          <a
                            href={sugerencia.image_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Abrir la foto en tamaño completo"
                            className={`flex h-24 w-24 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-white ${dk("border-[#333]", "border-[#e5e5e5]")}`}
                          >
                            <img src={sugerencia.image_url} alt={`Foto ${indice + 1} para revisar`} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain p-0.5" />
                          </a>

                          <div className="min-w-0 flex-1">
                            <p className={`truncate text-[11px] font-semibold ${fuerte}`}>{sugerencia.source || "Sitio del fabricante"}</p>
                            <p className={`mb-2 text-[10px] ${tenue}`}>Coincidencia con el producto: {Math.round(sugerencia.score * 100)}%</p>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                onClick={() => void aprobar(sugerencia)}
                                disabled={ocupado !== null}
                                className="flex items-center gap-1 rounded-md bg-[#2D9F6A] px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-[#25835A] disabled:opacity-50"
                              >
                                {ocupado === sugerencia.id ? <RefreshCw size={10} className="animate-spin" /> : <Check size={10} />} Usar esta foto
                              </button>
                              <button onClick={() => void descartar(sugerencia)} disabled={ocupado !== null} className={botonSecundario}>
                                <X size={10} /> Descartar
                              </button>
                              <a
                                href={sugerencia.image_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="Abrir la foto en otra pestaña"
                                className={`rounded-md px-1.5 py-1 transition ${dk("text-gray-500 hover:text-white", "text-[#a3a3a3] hover:text-[#171717]")}`}
                              >
                                <ExternalLink size={11} />
                              </a>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {resueltas.length > 0 && (
                  <details className="mt-3">
                    <summary className={`cursor-pointer text-[10px] ${dk("text-gray-600", "text-[#a3a3a3]")}`}>Ya revisadas ({resueltas.length})</summary>
                    <div className="mt-1.5 space-y-1">
                      {resueltas.map((s) => (
                        <div key={s.id} className={`flex items-center gap-2 rounded-md px-2 py-1 text-[10px] ${dk("bg-[#1a1a1a]", "bg-[#f5f5f5]")}`}>
                          {s.status === "approved" ? <CheckCircle2 size={10} className="text-emerald-400" /> : <XCircle size={10} className="text-red-400" />}
                          <span className={dk("text-gray-400", "text-[#737373]")}>
                            {s.status === "approved" ? "Aprobada" : "Descartada"} · {s.source}
                          </span>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            </div>
          ) : (
            <div className={`rounded-xl border p-8 text-center ${tarjeta}`}>
              <Eye size={28} className={`mx-auto ${dk("text-gray-600", "text-[#d4d4d4]")}`} />
              <p className={`mt-3 text-sm ${tenue}`}>Elegí un producto para ver su foto y las que hay para revisar.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
