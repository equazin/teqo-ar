import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/lib/supabase";
import { cargarPedido, editarPedido, leerConfiguracionDePagos, leerPedidoParaEditar, type ConfiguracionDePagos, type FaltanteDeStock, type PedidoParaCargar } from "@/lib/api/pagos";
import { descargarPdfDelPedido } from "@/lib/panel/pdfDelPedido";
import { PROVINCIAS, cotizarEnvioADestino, formaDe, textoDeDemora, type OpcionDeEnvio } from "@/lib/tienda/envios";

const formatoPesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });

interface ProductoDelBuscador {
  id: number;
  nombre: string;
  precio_final_ars: number | null;
  disponible: number;
  publicado: boolean;
}

interface Linea extends ProductoDelBuscador {
  cantidad: number;
}

interface Servicio {
  id: string;
  nombre: string;
  precios: Record<string, number> | null;
}

type Medio = PedidoParaCargar["medio_pago"];

const DIRECCION_VACIA = { calle: "", numero: "", piso: "", codigo_postal: "", localidad: "", provincia: "" };
const COMPRADOR_VACIO = { nombre: "", email: "", telefono: "", documento: "" };

/** Lo mismo que hace el servidor: precio con IVA más el margen del medio, redondeado a 10 pesos. Solo para mostrar. */
const conMargen = (precio: number, margen: number) => Math.round((precio * (1 + margen / 100)) / 10) * 10;

/** Precio de un servicio con un medio: sin precio propio en cuotas, Mobbex u Openpay, vale el de Mercado Pago. */
function precioDelServicio(s: Servicio, medio: Medio): number | null {
  const precios = s.precios ?? {};
  const conTarjeta = medio === "mercadopago_cuotas" || medio === "mobbex" || medio === "openpay";
  const precio = Number(precios[medio] ?? (conTarjeta ? precios.mercadopago : undefined));
  return Number.isFinite(precio) && precio > 0 ? precio : null;
}

/**
 * Con `pedidoId`, edita ese pedido pendiente de pago (Ventas › Pagos › Editar): arranca con lo que tiene y, al guardar,
 * el servidor recalcula todo, rehace la reserva de stock y cancela los enlaces de pago armados con el monto anterior.
 * El número y el enlace de la compra no cambian, y no sale ningún mail.
 *
 * Ventas › Pagos › Cargar un pedido: para un comprador que arregló la compra por otro lado (WhatsApp, teléfono) y no
 * tiene cuenta. El pedido queda a su email, con los precios del checkout, y el panel muestra el enlace de la compra para
 * mandárselo: desde ahí ve los datos para transferir o paga con Mercado Pago. Puede llevar productos sin publicar.
 * Solo administradores; el servidor vuelve a calcular precios, envío y stock.
 */
export function CargarPedido({
  abierto,
  alCerrar,
  alCargar,
  pedidoId,
}: {
  abierto: boolean;
  alCerrar: () => void;
  alCargar: () => void;
  pedidoId?: number;
}) {
  const editando = pedidoId !== undefined;
  const [configuracion, setConfiguracion] = useState<ConfiguracionDePagos | null>(null);
  const [servicios, setServicios] = useState<Servicio[]>([]);
  const [busqueda, setBusqueda] = useState("");
  const [encontrados, setEncontrados] = useState<ProductoDelBuscador[]>([]);
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [serviciosElegidos, setServiciosElegidos] = useState<string[]>([]);
  const [comprador, setComprador] = useState(COMPRADOR_VACIO);
  const [direccion, setDireccion] = useState(DIRECCION_VACIA);
  const [medio, setMedio] = useState<Medio>("transferencia");
  const [opciones, setOpciones] = useState<OpcionDeEnvio[]>([]);
  const [opcionId, setOpcionId] = useState("");
  const [sucursalId, setSucursalId] = useState("");
  const [cotizando, setCotizando] = useState(false);
  const [envioAMano, setEnvioAMano] = useState(false);
  const [precioEnvioAMano, setPrecioEnvioAMano] = useState("0");
  const [descuento, setDescuento] = useState("");
  const [notas, setNotas] = useState("");
  const [avisar, setAvisar] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cargado, setCargado] = useState<{ id: number; numero: string; enlace: string; mail: boolean; faltantes?: FaltanteDeStock[] } | null>(null);
  const [editado, setEditado] = useState<{ numero: string; total: number; pagos_cancelados: number; faltantes?: FaltanteDeStock[] } | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [numero, setNumero] = useState<string | null>(null);
  const [conCupon, setConCupon] = useState(false);
  const [mantenerEnvio, setMantenerEnvio] = useState(false);
  const [envioPrevio, setEnvioPrevio] = useState<{ costo: number; transporte: string | null } | null>(null);
  // Retiro en el local: el pedido no lleva dirección ni envío. Al editar, `eraRetiro` dice si ya era con retiro.
  const [retira, setRetira] = useState(false);
  const [eraRetiro, setEraRetiro] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    setBusqueda("");
    setEncontrados([]);
    setLineas([]);
    setServiciosElegidos([]);
    setComprador(COMPRADOR_VACIO);
    setDireccion(DIRECCION_VACIA);
    setMedio("transferencia");
    setOpciones([]);
    setOpcionId("");
    setSucursalId("");
    setEnvioAMano(false);
    setPrecioEnvioAMano("0");
    setDescuento("");
    setNotas("");
    setAvisar(false);
    setError(null);
    setCargado(null);
    setEditado(null);
    setNumero(null);
    setConCupon(false);
    setMantenerEnvio(false);
    setEnvioPrevio(null);
    setRetira(false);
    setEraRetiro(false);
    if (pedidoId !== undefined) {
      setLeyendo(true);
      leerPedidoParaEditar(pedidoId)
        .then((p) => {
          const d = p.direccion ?? {};
          const texto = (v: unknown) => (v === null || v === undefined ? "" : String(v));
          setNumero(p.numero);
          setLineas(p.lineas);
          setServiciosElegidos(p.servicios);
          setComprador({ nombre: texto(p.comprador.nombre), email: texto(p.comprador.email), telefono: texto(p.comprador.telefono), documento: texto(p.comprador.documento) });
          setDireccion({ calle: texto(d.calle), numero: texto(d.numero), piso: texto(d.piso), codigo_postal: texto(d.codigo_postal), localidad: texto(d.localidad), provincia: texto(d.provincia) });
          setMedio(p.medio_pago);
          // Arranca con el envío que tenía (precio, transporte y datos para Zipnova); se puede volver a cotizar.
          setMantenerEnvio(true);
          setEnvioPrevio({ costo: p.envio.costo, transporte: p.envio.transporte });
          setRetira(p.envio.retiro === true);
          setEraRetiro(p.envio.retiro === true);
          setDescuento(p.descuento > 0 ? String(p.descuento) : "");
          setConCupon(p.con_cupon);
          setNotas(p.notas ?? "");
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : "No se pudo leer el pedido."))
        .finally(() => setLeyendo(false));
    }
    leerConfiguracionDePagos()
      .then(setConfiguracion)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "No se pudieron leer los medios de pago."));
    supabase
      .from("servicios_tienda")
      .select("id, nombre, precios")
      .eq("activo", true)
      .then(({ data }) => setServicios((data ?? []) as Servicio[]));
  }, [abierto, pedidoId]);

  // Buscador: por nombre, SKU o número de producto, entre los activos (publicados o no).
  useEffect(() => {
    const texto = busqueda.trim();
    if (texto.length < 2) {
      setEncontrados([]);
      return;
    }
    let vigente = true;
    const espera = setTimeout(async () => {
      const limpio = texto.replace(/[%,()]/g, " ");
      const filtros = [`name.ilike.%${limpio}%`, `name_custom.ilike.%${limpio}%`, `sku.ilike.%${limpio}%`];
      if (/^\d+$/.test(texto)) filtros.push(`id.eq.${texto}`);
      const { data } = await supabase
        .from("products")
        .select("id, name, name_custom, precio_final_ars, stock, stock_reserved, publicado")
        .eq("active", true)
        .or(filtros.join(","))
        .order("publicado", { ascending: false })
        .limit(10);
      if (!vigente) return;
      setEncontrados(
        ((data ?? []) as Array<{ id: number; name: string; name_custom: string | null; precio_final_ars: number | null; stock: number | null; stock_reserved: number | null; publicado: boolean }>).map((p) => ({
          id: p.id,
          nombre: p.name_custom?.trim() || p.name,
          precio_final_ars: p.precio_final_ars === null ? null : Number(p.precio_final_ars),
          disponible: Math.max((p.stock ?? 0) - (p.stock_reserved ?? 0), 0),
          publicado: p.publicado,
        })),
      );
    }, 250);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [busqueda]);

  const medios = useMemo(() => (configuracion?.medios ?? []).filter((m) => m.activo).sort((a, b) => a.orden - b.orden), [configuracion]);
  const margen = Number(medios.find((m) => m.id === medio)?.margen_porcentaje ?? 0) || 0;

  const subtotal = useMemo(() => {
    const productos = lineas.reduce((suma, l) => suma + (l.precio_final_ars === null ? 0 : conMargen(l.precio_final_ars, margen) * l.cantidad), 0);
    const extras = servicios.filter((s) => serviciosElegidos.includes(s.id)).reduce((suma, s) => suma + (precioDelServicio(s, medio) ?? 0), 0);
    return productos + extras;
  }, [lineas, servicios, serviciosElegidos, medio, margen]);

  const opcion = opciones.find((o) => o.id === opcionId) ?? null;
  const precioEnvio = retira
    ? 0
    : mantenerEnvio
      ? (envioPrevio?.costo ?? 0)
      : envioAMano
        ? Math.max(Number(precioEnvioAMano) || 0, 0)
        : (opcion?.precio ?? null);
  const montoDescuento = Math.min(Math.max(Number(descuento) || 0, 0), subtotal);
  const total = precioEnvio === null ? null : subtotal + precioEnvio - montoDescuento;

  // Cambiar productos o destino invalida la cotización: el precio del envío depende de los dos.
  const claveDelEnvio = `${lineas.map((l) => `${l.id}x${l.cantidad}`).join(",")}|${direccion.codigo_postal}|${direccion.localidad}|${direccion.provincia}|${medio}`;
  useEffect(() => {
    setOpciones([]);
    setOpcionId("");
    setSucursalId("");
  }, [claveDelEnvio]);

  function agregar(p: ProductoDelBuscador) {
    setLineas((actuales) => {
      const ya = actuales.find((l) => l.id === p.id);
      if (ya) return actuales.map((l) => (l.id === p.id ? { ...l, cantidad: Math.min(l.cantidad + 1, 99) } : l));
      return [...actuales, { ...p, cantidad: 1 }];
    });
    setBusqueda("");
    setEncontrados([]);
  }

  /** Pasar de envío a retiro (o al revés) deja sin efecto el envío que tenía el pedido; volver a como estaba lo recupera. */
  function cambiarRetira(valor: boolean) {
    setRetira(valor);
    if (editando) setMantenerEnvio(valor === eraRetiro);
  }

  async function cotizar() {
    setCotizando(true);
    setError(null);
    try {
      const { opciones: cotizadas, error: problema } = await cotizarEnvioADestino(
        lineas.map((l) => ({ product_id: l.id, cantidad: l.cantidad })),
        subtotal,
        { codigo_postal: direccion.codigo_postal.trim(), localidad: direccion.localidad.trim(), provincia: direccion.provincia },
      );
      setOpciones(cotizadas);
      if (cotizadas.length === 1) setOpcionId(cotizadas[0].id);
      if (problema) setError(problema);
      else if (cotizadas.length === 0) setError("No hay opciones de envío para ese destino.");
    } finally {
      setCotizando(false);
    }
  }

  const faltaSucursal = !mantenerEnvio && !envioAMano && opcion !== null && formaDe(opcion) === "sucursal" && !sucursalId;
  const listo =
    lineas.length > 0 &&
    comprador.nombre.trim().length >= 3 &&
    /\S+@\S+\.\S+/.test(comprador.email) &&
    // Con retiro en el local no hace falta la dirección ni el envío.
    (retira ||
      (direccion.calle.trim() !== "" &&
        direccion.numero.trim() !== "" &&
        /^\d{4}$/.test(direccion.codigo_postal.trim()) &&
        direccion.localidad.trim() !== "" &&
        direccion.provincia !== "" &&
        (mantenerEnvio || envioAMano || opcion !== null) &&
        !faltaSucursal)) &&
    !guardando &&
    !leyendo &&
    !cargado &&
    !editado;

  async function guardar() {
    setGuardando(true);
    setError(null);
    try {
      const datos = {
        items: lineas.map((l) => ({ product_id: l.id, quantity: l.cantidad })),
        servicios: serviciosElegidos.length > 0 ? serviciosElegidos : undefined,
        comprador: {
          nombre: comprador.nombre.trim(),
          email: comprador.email.trim(),
          telefono: comprador.telefono.trim() || undefined,
          documento: comprador.documento.trim() || undefined,
        },
        // Con retiro en el local va solo la opción: sin dirección, sin cotización y sin precio a mano.
        envio: retira
          ? { opcion: "local" as const, precio_visto: 0 }
          : {
              calle: direccion.calle.trim(),
              numero: direccion.numero.trim(),
              piso: direccion.piso.trim() || undefined,
              codigo_postal: direccion.codigo_postal.trim(),
              localidad: direccion.localidad.trim(),
              provincia: direccion.provincia,
              opcion: envioAMano ? "domicilio" : (opcion?.id ?? "domicilio"),
              sucursal_id: !envioAMano && sucursalId ? Number(sucursalId) : undefined,
              precio_visto: !envioAMano && opcion ? opcion.precio : undefined,
            },
        envio_a_mano: !retira && envioAMano ? Math.max(Number(precioEnvioAMano) || 0, 0) : null,
        medio_pago: medio,
        descuento: montoDescuento > 0 ? montoDescuento : undefined,
        notas: notas.trim() || undefined,
        // El envío que tenía se mantiene solo si el pedido sigue siendo del mismo tipo (con retiro o con envío).
        mantener_envio: editando ? mantenerEnvio && retira === eraRetiro : undefined,
      };
      if (pedidoId !== undefined) {
        const resultado = await editarPedido(pedidoId, datos);
        setEditado(resultado);
        toast.success(`Pedido ${resultado.numero} editado`);
      } else {
        const resultado = await cargarPedido({ ...datos, avisar_al_comprador: avisar });
        setCargado(resultado);
        toast.success(`Pedido ${resultado.numero} cargado`);
      }
      alCargar();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "No se pudo cargar el pedido.");
    } finally {
      setGuardando(false);
    }
  }

  async function copiarEnlace() {
    if (!cargado) return;
    try {
      await navigator.clipboard.writeText(cargado.enlace);
      toast.success("Enlace copiado");
    } catch {
      toast.error("No se pudo copiar: seleccioná el enlace y copialo a mano.");
    }
  }

  const campo = (id: string, etiqueta: string, valor: string, cambiar: (v: string) => void, extra: Partial<React.ComponentProps<typeof Input>> = {}) => (
    <div className="space-y-1">
      <Label htmlFor={id}>{etiqueta}</Label>
      <Input id={id} value={valor} onChange={(e) => cambiar(e.target.value)} {...extra} />
    </div>
  );

  return (
    <Dialog open={abierto} onOpenChange={(abrir) => !abrir && !guardando && alCerrar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editando ? `Editar el pedido${numero ? ` ${numero}` : ""}` : "Cargar un pedido"}</DialogTitle>
          <DialogDescription>
            {editando
              ? "Solo mientras está pendiente de pago. Los precios se recalculan con los de hoy; el número y el enlace de la compra no cambian, y no se le manda ningún mail al comprador."
              : "Para un comprador sin cuenta: el pedido queda a su email, pendiente de pago, con los precios de la tienda. Se pueden sumar productos sin publicar."}
          </DialogDescription>
        </DialogHeader>

        {leyendo ? (
          <p className="text-sm text-muted-foreground">Leyendo el pedido</p>
        ) : editado ? (
          <div className="space-y-2 text-sm">
            <p className="font-bold">
              Pedido {editado.numero} editado. Total nuevo: {formatoPesos.format(editado.total)}.
            </p>
            <p className="text-muted-foreground">
              {editado.pagos_cancelados > 0
                ? "El enlace de pago que tenía quedó sin efecto: desde la página de la compra se arma uno nuevo con el total nuevo."
                : "El enlace de la compra es el mismo; ahí el comprador ve el total nuevo."}{" "}
              No se le mandó ningún mail.
            </p>
            {(editado?.faltantes?.length ?? 0) > 0 && (
              <Alert>
                <AlertDescription>
                  Sin stock suficiente: {editado?.faltantes?.map((f) => `${f.nombre} (pediste ${f.cantidad}, hay ${f.disponible})`).join("; ")}. Pedíselo al mayorista.
                </AlertDescription>
              </Alert>
            )}
          </div>
        ) : cargado ? (
          <div className="space-y-3 text-sm">
            <p className="font-bold">Pedido {cargado.numero} cargado.</p>
            <p>Mandale este enlace al comprador: ahí ve su compra y los datos para transferir, o paga con Mercado Pago.</p>
            <Input readOnly value={cargado.enlace} onFocus={(e) => e.currentTarget.select()} />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={copiarEnlace}>
                Copiar el enlace
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void descargarPdfDelPedido(cargado.id).catch((e: unknown) => toast.error(e instanceof Error ? e.message : "No se pudo armar el PDF."))}
              >
                Descargar PDF
              </Button>
            </div>
            <p className="text-muted-foreground">
              {cargado.mail ? "El mail de compra recibida está saliendo al comprador." : "No se le mandó ningún mail al comprador."}
            </p>
            {(cargado?.faltantes?.length ?? 0) > 0 && (
              <Alert>
                <AlertDescription>
                  Sin stock suficiente: {cargado?.faltantes?.map((f) => `${f.nombre} (pediste ${f.cantidad}, hay ${f.disponible})`).join("; ")}. Pedíselo al mayorista.
                </AlertDescription>
              </Alert>
            )}
          </div>
        ) : (
          <div className="space-y-5 text-sm">
            <section className="space-y-2">
              <p className="font-bold">Productos</p>
              <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar por nombre, SKU o número de producto" />
              {encontrados.length > 0 && (
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {encontrados.map((p) => (
                    <li key={p.id}>
                      <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted" onClick={() => agregar(p)}>
                        <span>
                          {p.nombre}
                          <span className="text-muted-foreground">
                            {" "}
                            · #{p.id} · {p.disponible} disponibles{p.publicado ? "" : " · sin publicar"}
                          </span>
                        </span>
                        <span className="tabular-nums">{p.precio_final_ars === null ? "sin precio" : formatoPesos.format(conMargen(p.precio_final_ars, margen))}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {lineas.length > 0 && (
                <ul className="space-y-1">
                  {lineas.map((l) => (
                    <li key={l.id} className="flex items-center justify-between gap-3">
                      <span className="min-w-0 flex-1">
                        {l.nombre}
                        {l.publicado ? "" : <span className="text-muted-foreground"> · sin publicar</span>}
                        {l.cantidad > l.disponible ? <span className="text-danger"> · sin stock suficiente (hay {l.disponible})</span> : null}
                      </span>
                      <Input
                        type="number"
                        min={1}
                        max={99}
                        value={l.cantidad}
                        aria-label={`Cantidad de ${l.nombre}`}
                        className="w-20"
                        onChange={(e) => {
                          const cantidad = Math.min(Math.max(Math.trunc(Number(e.target.value) || 1), 1), 99);
                          setLineas((actuales) => actuales.map((x) => (x.id === l.id ? { ...x, cantidad } : x)));
                        }}
                      />
                      <span className="w-28 text-right tabular-nums">
                        {l.precio_final_ars === null ? "sin precio" : formatoPesos.format(conMargen(l.precio_final_ars, margen) * l.cantidad)}
                      </span>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setLineas((actuales) => actuales.filter((x) => x.id !== l.id))}>
                        Quitar
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {lineas.some((l) => l.cantidad > l.disponible) && (
                <p className="text-xs text-danger">
                  Hay productos sin stock suficiente en lo que informa el mayorista. Se puede cargar igual: acordate de pedírselos al cargar la compra.
                </p>
              )}
              {servicios.length > 0 && (
                <div className="space-y-1">
                  {servicios.map((s) => {
                    const precio = precioDelServicio(s, medio);
                    return (
                      <div key={s.id} className="flex items-center gap-2">
                        <Checkbox
                          id={`servicio-${s.id}`}
                          checked={serviciosElegidos.includes(s.id)}
                          onCheckedChange={(v) => setServiciosElegidos((actuales) => (v === true ? [...actuales, s.id] : actuales.filter((x) => x !== s.id)))}
                        />
                        <Label htmlFor={`servicio-${s.id}`} className="font-normal">
                          {s.nombre} · {precio === null ? "sin precio con este medio" : formatoPesos.format(precio)}
                        </Label>
                      </div>
                    );
                  })}
                  <p className="text-xs text-muted-foreground">Desde acá se cargan aunque el pedido no tenga una PC completa. En la tienda siguen pidiendo la PC completa.</p>
                </div>
              )}
            </section>

            <section className="space-y-2">
              <p className="font-bold">Comprador</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {campo("cp-nombre", "Nombre y apellido", comprador.nombre, (v) => setComprador({ ...comprador, nombre: v }))}
                {campo("cp-email", "Email", comprador.email, (v) => setComprador({ ...comprador, email: v }), { type: "email" })}
                {campo("cp-telefono", "Teléfono (opcional)", comprador.telefono, (v) => setComprador({ ...comprador, telefono: v }))}
                {campo("cp-documento", "DNI o CUIT (opcional)", comprador.documento, (v) => setComprador({ ...comprador, documento: v }))}
              </div>
            </section>

            <section className="space-y-2">
              <p className="font-bold">Envío</p>
              <div className="flex items-center gap-2">
                <Checkbox id="cp-retira" checked={retira} onCheckedChange={(v) => cambiarRetira(v === true)} />
                <Label htmlFor="cp-retira" className="font-normal">
                  Retira en el local: sin cargo y sin dirección. Tiene que estar activado en Configuración › Envíos.
                </Label>
              </div>
              <div className={retira ? "hidden" : "space-y-2"}>
                <div className="grid gap-3 sm:grid-cols-3">
                  {campo("cp-calle", "Calle", direccion.calle, (v) => setDireccion({ ...direccion, calle: v }))}
                  {campo("cp-numero", "Número", direccion.numero, (v) => setDireccion({ ...direccion, numero: v }))}
                  {campo("cp-piso", "Piso y depto. (opcional)", direccion.piso, (v) => setDireccion({ ...direccion, piso: v }))}
                  {campo("cp-cp", "Código postal", direccion.codigo_postal, (v) => setDireccion({ ...direccion, codigo_postal: v }), { inputMode: "numeric", maxLength: 4 })}
                  {campo("cp-localidad", "Localidad", direccion.localidad, (v) => setDireccion({ ...direccion, localidad: v }))}
                  <div className="space-y-1">
                    <Label htmlFor="cp-provincia">Provincia</Label>
                    <select
                      id="cp-provincia"
                      value={direccion.provincia}
                      onChange={(e) => setDireccion({ ...direccion, provincia: e.target.value })}
                      className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm"
                    >
                      <option value="">Elegí</option>
                      {PROVINCIAS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {editando && envioPrevio && !eraRetiro && (
                  <div className="flex items-center gap-2">
                    <Checkbox id="cp-mantener-envio" checked={mantenerEnvio} onCheckedChange={(v) => setMantenerEnvio(v === true)} />
                    <Label htmlFor="cp-mantener-envio" className="font-normal">
                      Mantener el envío que tenía: {envioPrevio.costo > 0 ? formatoPesos.format(envioPrevio.costo) : "sin cargo"}
                      {envioPrevio.transporte ? ` · ${envioPrevio.transporte}` : ""}. Si cambiás la dirección o los productos, conviene volver a cotizar.
                    </Label>
                  </div>
                )}
                {!mantenerEnvio && (
                <>
                <div className="flex items-center gap-2">
                  <Checkbox id="cp-envio-a-mano" checked={envioAMano} onCheckedChange={(v) => setEnvioAMano(v === true)} />
                  <Label htmlFor="cp-envio-a-mano" className="font-normal">
                    Poner el precio del envío a mano (queda a coordinar, sin transporte cotizado)
                  </Label>
                </div>
                {envioAMano ? (
                  <div className="max-w-xs">{campo("cp-envio-precio", "Precio del envío (0 = sin cargo)", precioEnvioAMano, setPrecioEnvioAMano, { type: "number", min: 0 })}</div>
                ) : (
                  <div className="space-y-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={cotizar}
                      disabled={cotizando || lineas.length === 0 || !/^\d{4}$/.test(direccion.codigo_postal.trim()) || !direccion.localidad.trim() || !direccion.provincia}
                    >
                      {cotizando ? "Cotizando" : "Cotizar el envío"}
                    </Button>
                    {opciones.length > 0 && (
                      <RadioGroup value={opcionId} onValueChange={(v) => { setOpcionId(v); setSucursalId(""); }}>
                        {opciones.map((o) => (
                          <div key={o.id} className="flex items-center gap-2">
                            <RadioGroupItem value={o.id} id={`cp-envio-${o.id}`} />
                            <Label htmlFor={`cp-envio-${o.id}`} className="font-normal">
                              {o.transporte ?? "Envío"} · {formaDe(o) === "sucursal" ? "retiro en sucursal" : "a domicilio"} · {o.gratis ? "sin cargo" : formatoPesos.format(o.precio)}
                              {o.demora_dias_min !== null ? ` · ${textoDeDemora(o)}` : ""}
                            </Label>
                          </div>
                        ))}
                      </RadioGroup>
                    )}
                    {opcion && formaDe(opcion) === "sucursal" && (
                      <select
                        value={sucursalId}
                        onChange={(e) => setSucursalId(e.target.value)}
                        className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm"
                        aria-label="Sucursal"
                      >
                        <option value="">Elegí la sucursal</option>
                        {(opcion.sucursales ?? []).map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.nombre} · {s.direccion}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
                </>
                )}
              </div>
            </section>

            <section className="space-y-2">
              <p className="font-bold">Pago</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="cp-medio">Medio de pago</Label>
                  <select id="cp-medio" value={medio} onChange={(e) => setMedio(e.target.value as Medio)} className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm">
                    {medios.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                {campo("cp-descuento", "Descuento en pesos (opcional)", descuento, setDescuento, { type: "number", min: 0 })}
              </div>
              <div className="space-y-1">
                <Label htmlFor="cp-notas">Notas del pedido (opcional)</Label>
                <Textarea id="cp-notas" value={notas} maxLength={300} onChange={(e) => setNotas(e.target.value)} />
              </div>
              {conCupon && (
                <p className="text-xs text-muted-foreground">El pedido tiene un cupón: el descuento de arriba ya lo incluye y es el que queda.</p>
              )}
              {!editando && (
              <div className="flex items-start gap-2">
                <Checkbox id="cp-avisar" checked={avisar} onCheckedChange={(v) => setAvisar(v === true)} />
                <Label htmlFor="cp-avisar" className="font-normal">
                  Mandarle al comprador el mail de compra recibida, con el enlace para pagar
                </Label>
              </div>
              )}
            </section>

            <section className="space-y-0.5 tabular-nums">
              <p className="flex justify-between">
                <span>Productos y servicios</span>
                <span>{formatoPesos.format(subtotal)}</span>
              </p>
              <p className="flex justify-between">
                <span>Envío</span>
                <span>{precioEnvio === null ? "falta cotizar" : precioEnvio === 0 ? "sin cargo" : formatoPesos.format(precioEnvio)}</span>
              </p>
              {montoDescuento > 0 && (
                <p className="flex justify-between">
                  <span>Descuento</span>
                  <span>-{formatoPesos.format(montoDescuento)}</span>
                </p>
              )}
              <p className="flex justify-between font-bold">
                <span>Total</span>
                <span>{total === null ? "falta el envío" : formatoPesos.format(total)}</span>
              </p>
              <p className="text-xs text-muted-foreground">Es una vista previa: el servidor vuelve a calcular precios, envío y stock al cargar.</p>
            </section>
          </div>
        )}

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={alCerrar} disabled={guardando}>
            {cargado || editado ? "Cerrar" : "Cancelar"}
          </Button>
          {!cargado && !editado && (
            <Button type="button" onClick={guardar} disabled={!listo}>
              {guardando ? "Guardando" : editando ? "Guardar los cambios" : "Cargar el pedido"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
