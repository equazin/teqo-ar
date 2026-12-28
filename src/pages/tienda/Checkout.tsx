import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tienda } from "@/components/tienda/Tienda";
import { useAuth } from "@/context/AuthContext";
import { useCarritoDetallado } from "@/lib/tienda/carritoDetallado";
import { medirInicioDeCheckout } from "@/lib/tienda/medicion";
import {
  conDireccionPrincipal,
  cuponUsable,
  describirCupon,
  guardarMisDatos,
  leerMisDatos,
  misCupones,
  textoDeDireccion,
  type CuponDeLaCuenta,
  type DireccionGuardada,
  type MisDatos,
} from "@/lib/tienda/cuenta";
import { vaciarCarrito } from "@/lib/tienda/carrito";
import { formatearPesos } from "@/lib/tienda/dinero";
import { OpcionesDeEnvio } from "@/components/tienda/OpcionesDeEnvio";
import {
  ACLARACION_DEL_RETIRO,
  ID_DE_RETIRO,
  PROVINCIAS,
  consultarRetiro,
  cotizarEnvioADestino,
  formaDe,
  textoDeDemora,
  type OpcionDeEnvio,
  type RetiroEnElLocal,
} from "@/lib/tienda/envios";
import { MEDIOS_DE_PAGO, PreventaSinAceptar, crearPedido, type MedioDePago, type MedioDisponible, type PedidoNuevo } from "@/lib/tienda/pedidos";
import { fechaDelPedido, fechaLarga } from "@/lib/tienda/preventa";
import { crearPreferencia, listarMedios } from "@/lib/tienda/pagos";
import { codigoDeCreadorRecordado, creadorPorCodigo, limpiarCodigo } from "@/lib/tienda/creadores";
import { CUOTAS_SIN_INTERES, MEDIO_CON_CUOTAS, esCobroEnLinea, precioConMedio, proveedorEnLinea, valorDeLaCuota } from "@/lib/tienda/precios";
import { guardarRecordatorio, olvidarRecordatorio, recordatorioDisponible } from "@/lib/tienda/recordatorio";
import { usarSeo } from "@/lib/tienda/seo";
import { guardarToken } from "@/lib/tienda/tokenDeCompra";
import { cn } from "@/lib/utils";

const CLASE_SELECT =
  "flex h-11 w-full rounded-xl border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface Formulario {
  nombre: string;
  email: string;
  telefono: string;
  documento: string;
  calle: string;
  numero: string;
  piso: string;
  codigo_postal: string;
  localidad: string;
  provincia: string;
  /** El id de la opción de envío elegida (vacío hasta que hay cotización). */
  opcion_envio: string;
  sucursal_id: string;
  medio_pago: MedioDePago;
  cupon: string;
  codigo_creador: string;
  notas: string;
}

const VACIO: Formulario = {
  nombre: "",
  email: "",
  telefono: "",
  documento: "",
  calle: "",
  numero: "",
  piso: "",
  codigo_postal: "",
  localidad: "",
  provincia: "",
  opcion_envio: "",
  sucursal_id: "",
  medio_pago: "mercadopago",
  cupon: "",
  codigo_creador: "",
  notas: "",
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validar(f: Formulario, conRetiro = false): Partial<Record<keyof Formulario, string>> {
  const errores: Partial<Record<keyof Formulario, string>> = {};
  if (f.nombre.trim().length < 3) errores.nombre = "Escribí tu nombre y apellido.";
  if (!EMAIL.test(f.email.trim())) errores.email = "Revisá el email: ahí te mandamos la compra.";
  if (f.telefono.replace(/\D/g, "").length < 8) errores.telefono = "Escribí un teléfono con código de área.";
  if (!/^\d{7,11}$/.test(f.documento.replace(/[.\- ]/g, ""))) errores.documento = "Escribí tu DNI o CUIT, sin puntos.";
  // Con retiro en el local no se pide la dirección.
  if (conRetiro) return errores;
  if (f.calle.trim().length < 2) errores.calle = "Falta la calle.";
  if (f.numero.trim().length < 1) errores.numero = "Falta el número.";
  if (!/^\d{4}$/.test(f.codigo_postal.trim())) errores.codigo_postal = "El código postal tiene cuatro números.";
  if (f.localidad.trim().length < 2) errores.localidad = "Falta la localidad.";
  if (!PROVINCIAS.includes(f.provincia as (typeof PROVINCIAS)[number])) errores.provincia = "Elegí la provincia.";
  return errores;
}

/** Con una cotización nueva: la más barata de la forma de entrega que venía elegida (a domicilio, si no había). */
function opcionPorDefecto(lista: OpcionDeEnvio[], anterior: string): string {
  const forma = anterior.startsWith("sucursal") ? "sucursal" : "domicilio";
  const porPrecio = [...lista].sort((a, b) => a.precio - b.precio);
  return (porPrecio.find((o) => formaDe(o) === forma) ?? porPrecio.find((o) => formaDe(o) === "domicilio") ?? porPrecio[0])?.id ?? "";
}

function direccionAlFormulario(d: DireccionGuardada): Pick<Formulario, "calle" | "numero" | "piso" | "codigo_postal" | "localidad" | "provincia"> {
  return { calle: d.calle, numero: d.numero, piso: d.piso ?? "", codigo_postal: d.codigo_postal, localidad: d.localidad, provincia: d.provincia };
}

function Campo({ etiqueta, error, children }: { etiqueta: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="font-medium">{etiqueta}</span>
      {children}
      {error && <span className="block text-danger">{error}</span>}
    </label>
  );
}

type CreadorDelCodigo = { estado: "vacio" | "revisando" | "invalido" } | { estado: "valido"; nombre: string };

/** Revisa el código de creador mientras se escribe, para mostrar de quién es. El servidor lo vuelve a mirar al confirmar. */
function useCreadorDelCodigo(codigo: string): CreadorDelCodigo {
  const [resultado, setResultado] = useState<CreadorDelCodigo>({ estado: "vacio" });
  useEffect(() => {
    const limpio = limpiarCodigo(codigo);
    if (limpio.length < 3) {
      setResultado({ estado: limpio ? "invalido" : "vacio" });
      return;
    }
    let cancelado = false;
    setResultado({ estado: "revisando" });
    const espera = window.setTimeout(() => {
      creadorPorCodigo(limpio)
        .then((creador) => {
          if (!cancelado) setResultado(creador ? { estado: "valido", nombre: creador.nombre } : { estado: "invalido" });
        })
        .catch(() => {
          if (!cancelado) setResultado({ estado: "vacio" });
        });
    }, 400);
    return () => {
      cancelado = true;
      window.clearTimeout(espera);
    };
  }, [codigo]);
  return resultado;
}

export default function Checkout() {
  usarSeo("Finalizar la compra");
  const { pathname, search } = useLocation();
  const { user } = useAuth();
  const [parametros] = useSearchParams();
  const { lineas, subtotal, subtotalPorMedio, serviciosElegidos, itemsDeEnvio, claveDeEnvio, cargando, todoLeido, listoParaComprar, preventaFecha: preventaDelCarrito } =
    useCarritoDetallado();
  // Al salir a Mercado Pago la dirección de la pestaña queda en la de la compra. Si el comprador vuelve atrás, el
  // navegador puede restaurar esta pantalla tal como quedó (el checkout, ya sin carrito): se recarga para que
  // muestre la compra, con su botón para pagar.
  useEffect(() => {
    const alMostrar = (evento: PageTransitionEvent) => {
      if (evento.persisted && window.location.pathname.startsWith("/compra/")) window.location.reload();
    };
    window.addEventListener("pageshow", alMostrar);
    return () => window.removeEventListener("pageshow", alMostrar);
  }, []);
  // El carrito deja elegir el medio antes de llegar acá; si viene en la URL, arranca elegido.
  const medioDelCarrito = parametros.get("medio");
  const [f, setF] = useState<Formulario>(() => {
    // El código del creador que llegó en su enlace queda cargado; se puede borrar.
    const inicial = { ...VACIO, codigo_creador: codigoDeCreadorRecordado() };
    return MEDIOS_DE_PAGO.some((m) => m.id === medioDelCarrito) ? { ...inicial, medio_pago: medioDelCarrito as MedioDePago } : inicial;
  });
  const creadorDelCodigo = useCreadorDelCodigo(f.codigo_creador);
  const [errores, setErrores] = useState<Partial<Record<keyof Formulario, string>>>({});
  const [opciones, setOpciones] = useState<OpcionDeEnvio[] | null>(null);
  const [cotizando, setCotizando] = useState(false);
  const [errorDeEnvio, setErrorDeEnvio] = useState<string | null>(null);
  // Sube cuando el servidor avisa que el envío cambió al confirmar: se vuelve a cotizar.
  const [recotizar, setRecotizar] = useState(0);
  // Retiro en el local: si el panel lo tiene encendido y este carrito se puede retirar, se ofrece al principio del paso
  // de envío. Quien lo elige no carga dirección ni cotiza un envío. `revisarRetiro` sube cuando el servidor avisa, al
  // confirmar, que ya no se puede retirar: se vuelve a preguntar.
  const [retiro, setRetiro] = useState<RetiroEnElLocal | null>(null);
  const [eligioRetirar, setEligioRetirar] = useState(false);
  const [revisarRetiro, setRevisarRetiro] = useState(0);
  const conRetiro = eligioRetirar && retiro !== null;
  const [enviando, setEnviando] = useState(false);
  const [abriendoElPago, setAbriendoElPago] = useState(false);
  const [errorDelServidor, setErrorDelServidor] = useState<string | null>(null);
  // Preventa: la fecha de despacho que conoce el navegador y, si al confirmar el servidor dijo otra, esa. La compra se
  // crea solo con esa fecha aceptada; si cambia después de aceptar, hay que volver a aceptarla.
  const [preventaDelServidor, setPreventaDelServidor] = useState<string | null>(null);
  const preventaFecha = fechaDelPedido([preventaDelCarrito, preventaDelServidor]);
  const [preventaAceptada, setPreventaAceptada] = useState<string | null>(null);
  const aceptoLaPreventa = preventaFecha !== null && preventaAceptada === preventaFecha;
  const [faltaAceptarLaPreventa, setFaltaAceptarLaPreventa] = useState(false);
  const [medios, setMedios] = useState<MedioDisponible[]>(MEDIOS_DE_PAGO);
  // Con la sesión abierta: datos guardados, cupones activos y la opción de guardar lo de esta compra.
  const [misDatos, setMisDatos] = useState<MisDatos | null>(null);
  const [cuponesPropios, setCuponesPropios] = useState<CuponDeLaCuenta[]>([]);
  const [guardarEnLaCuenta, setGuardarEnLaCuenta] = useState(true);
  // Cada medio tiene su precio (recargo configurable); el servidor vuelve a calcularlo al confirmar.
  const subtotalDelMedio = subtotalPorMedio[f.medio_pago] ?? subtotal;

  const checkoutMedido = useRef(false);
  useEffect(() => {
    // Espera a que los productos estén leídos: antes, el valor da 0 y no hay items (en el primer render `cargando` todavía es false).
    if (checkoutMedido.current || cargando || !todoLeido || lineas.length === 0) return;
    checkoutMedido.current = true;
    medirInicioDeCheckout(lineas, subtotalDelMedio);
  }, [cargando, todoLeido, lineas, subtotalDelMedio]);

  useEffect(() => {
    let cancelado = false;
    listarMedios()
      .then((lista) => {
        if (cancelado || lista.length === 0) return;
        setMedios(lista);
        setF((previo) => (lista.some((m) => m.id === previo.medio_pago) ? previo : { ...previo, medio_pago: lista[0].id }));
      })
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setMisDatos(null);
      setCuponesPropios([]);
      return;
    }
    let cancelado = false;
    setF((previo) => ({ ...previo, email: user.email ?? previo.email }));
    leerMisDatos()
      .then((datos) => {
        if (cancelado || !datos) return;
        setMisDatos(datos);
        const principal = datos.direcciones[0];
        // Solo completa lo que está vacío: nunca pisa lo que la persona ya escribió.
        setF((previo) => ({
          ...previo,
          nombre: previo.nombre || datos.nombre,
          telefono: previo.telefono || datos.telefono,
          documento: previo.documento || datos.documento,
          ...(principal && !previo.calle && !previo.codigo_postal ? direccionAlFormulario(principal) : {}),
        }));
      })
      .catch(() => undefined);
    misCupones()
      .then((lista) => {
        if (!cancelado) setCuponesPropios(lista.filter(cuponUsable));
      })
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [user]);

  useEffect(() => {
    if (cargando || lineas.length === 0) return;
    let cancelado = false;
    void consultarRetiro(itemsDeEnvio).then((datos) => {
      if (cancelado) return;
      setRetiro(datos);
      // Si dejó de ofrecerse (cambió el carrito o se apagó en el panel), la compra vuelve al envío.
      if (!datos) setEligioRetirar(false);
    });
    return () => {
      cancelado = true;
    };
  }, [cargando, lineas.length, claveDeEnvio, revisarRetiro]); // eslint-disable-line react-hooks/exhaustive-deps

  // El envío depende del destino: se cotiza cuando están el código postal, la localidad y la provincia.
  const destinoCompleto =
    /^\d{4}$/.test(f.codigo_postal.trim()) && f.localidad.trim().length >= 2 && PROVINCIAS.includes(f.provincia as (typeof PROVINCIAS)[number]);
  useEffect(() => {
    if (lineas.length === 0 || cargando || !destinoCompleto) {
      setOpciones(null);
      setErrorDeEnvio(null);
      return;
    }
    let cancelado = false;
    setCotizando(true);
    const espera = window.setTimeout(() => {
      cotizarEnvioADestino(itemsDeEnvio, subtotalDelMedio, { codigo_postal: f.codigo_postal.trim(), localidad: f.localidad.trim(), provincia: f.provincia })
        .then(({ opciones: lista, error }) => {
          if (cancelado) return;
          setOpciones(lista);
          setErrorDeEnvio(lista.length === 0 ? (error ?? "No pudimos cotizar el envío a ese destino. Revisá el código postal.") : null);
          // Si la opción elegida sigue en la nueva cotización, queda (con su sucursal, si esa sucursal sigue); si no, la
          // más barata de la misma forma de entrega.
          setF((previo) => {
            const sigue = lista.find((o) => o.id === previo.opcion_envio);
            if (!sigue) return { ...previo, opcion_envio: opcionPorDefecto(lista, previo.opcion_envio), sucursal_id: "" };
            const sucursalSigue = !previo.sucursal_id || (sigue.sucursales ?? []).some((s) => String(s.id) === previo.sucursal_id);
            return sucursalSigue ? previo : { ...previo, sucursal_id: "" };
          });
        })
        .catch(() => {
          if (!cancelado) {
            setOpciones([]);
            setErrorDeEnvio("No pudimos cotizar el envío. Probá en un rato.");
          }
        })
        .finally(() => {
          if (!cancelado) setCotizando(false);
        });
    }, 500);
    return () => {
      cancelado = true;
      window.clearTimeout(espera);
    };
  }, [lineas.length, cargando, claveDeEnvio, subtotalDelMedio, destinoCompleto, f.codigo_postal, f.localidad, f.provincia, recotizar]); // eslint-disable-line react-hooks/exhaustive-deps

  // El recordatorio por si no termina la compra: se ofrece solo si está encendido en el panel, arranca sin marcar y
  // recién al marcarlo se guardan el email y el carrito. Nunca frena la compra.
  const [ofreceRecordatorio, setOfreceRecordatorio] = useState(false);
  const [recordar, setRecordar] = useState(false);
  const [errorAlOlvidar, setErrorAlOlvidar] = useState(false);
  // Guardar y borrar van en fila: si la persona desmarca mientras se está guardando, el borrado corre después.
  const ultimoCambio = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    let cancelado = false;
    recordatorioDisponible()
      .then((disponible) => {
        if (!cancelado) setOfreceRecordatorio(disponible);
      })
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, []);
  const emailValido = EMAIL.test(f.email.trim());
  const claveDeServicios = serviciosElegidos.map((s) => s.id).join(",");
  useEffect(() => {
    if (!recordar || !emailValido || enviando || cargando || lineas.length === 0) return;
    const espera = window.setTimeout(() => {
      const carrito = {
        email: f.email.trim(),
        nombre: f.nombre.trim() || undefined,
        items: lineas.map(({ linea }) => ({ product_id: linea.productoId, quantity: linea.cantidad })),
        servicios: serviciosElegidos.length > 0 ? serviciosElegidos.map((s) => s.id) : undefined,
      };
      ultimoCambio.current = ultimoCambio.current.then(() => guardarRecordatorio(carrito)).catch(() => undefined);
    }, 1_500);
    return () => window.clearTimeout(espera);
  }, [recordar, emailValido, enviando, cargando, lineas.length, claveDeEnvio, claveDeServicios, f.email, f.nombre]); // eslint-disable-line react-hooks/exhaustive-deps

  function cambiarRecordar(marcado: boolean) {
    setRecordar(marcado);
    setErrorAlOlvidar(false);
    if (marcado) return;
    ultimoCambio.current = ultimoCambio.current
      .then(() => olvidarRecordatorio())
      .catch(() => {
        // No se pudo borrar: la casilla vuelve a mostrar lo que está guardado.
        setRecordar(true);
        setErrorAlOlvidar(true);
      });
  }

  const elegida = opciones?.find((o) => o.id === f.opcion_envio) ?? null;
  const conSucursal = elegida !== null && formaDe(elegida) === "sucursal";
  const faltaSucursal = conSucursal && !f.sucursal_id;

  function cambiar<K extends keyof Formulario>(clave: K, valor: Formulario[K]) {
    setF((previo) => ({ ...previo, [clave]: valor }));
    setErrores((previos) => ({ ...previos, [clave]: undefined }));
  }

  async function confirmar(evento: FormEvent) {
    evento.preventDefault();
    const nuevosErrores = { ...validar(f, conRetiro), ...(!conRetiro && faltaSucursal ? { sucursal_id: "Elegí la sucursal donde retirás." } : {}) };
    setErrores(nuevosErrores);
    const sinAceptar = preventaFecha !== null && !aceptoLaPreventa;
    setFaltaAceptarLaPreventa(sinAceptar);
    // Con retiro en el local va solo la opción: no hay dirección ni cotización. Con envío, la opción cotizada y elegida.
    const envioDelPedido: PedidoNuevo["envio"] | null = conRetiro
      ? { opcion: ID_DE_RETIRO, precio_visto: 0 }
      : elegida && !cotizando
        ? {
            calle: f.calle.trim(),
            numero: f.numero.trim(),
            piso: f.piso.trim() || undefined,
            codigo_postal: f.codigo_postal.trim(),
            localidad: f.localidad.trim(),
            provincia: f.provincia,
            opcion: elegida.id,
            sucursal_id: conSucursal ? Number(f.sucursal_id) : undefined,
            precio_visto: elegida.precio,
          }
        : null;
    if (Object.keys(nuevosErrores).length > 0 || sinAceptar || !listoParaComprar || !envioDelPedido) return;
    setEnviando(true);
    setErrorDelServidor(null);
    // Con la compra ya creada la página se va (al pago o a la compra): el botón no se vuelve a habilitar.
    let creado: Awaited<ReturnType<typeof crearPedido>> | null = null;
    try {
      creado = await crearPedido({
        items: lineas.map(({ linea }) => ({ product_id: linea.productoId, quantity: linea.cantidad })),
        servicios: serviciosElegidos.length > 0 ? serviciosElegidos.map((s) => s.id) : undefined,
        comprador: { nombre: f.nombre.trim(), email: f.email.trim(), telefono: f.telefono.trim(), documento: f.documento.replace(/[.\- ]/g, "") },
        envio: envioDelPedido,
        medio_pago: f.medio_pago,
        cupon: f.cupon.trim() || undefined,
        codigo_creador: f.codigo_creador.trim() || undefined,
        notas: f.notas.trim() || undefined,
        preventa_aceptada: preventaFecha ?? undefined,
      });
      // Guardar los datos en la cuenta es una comodidad: corre mientras se abre el pago y no frena la compra.
      let datosGuardados: Promise<unknown> = Promise.resolve();
      if (user && guardarEnLaCuenta && conRetiro) {
        // Con retiro no hay dirección nueva: se guardan los datos y las direcciones quedan como estaban. Si no se
        // habían podido leer, se leen ahora; si tampoco se puede, no se guarda nada.
        datosGuardados = (misDatos ? Promise.resolve(misDatos) : leerMisDatos())
          .then((actuales) =>
            guardarMisDatos(user.id, {
              nombre: f.nombre.trim(),
              telefono: f.telefono.trim(),
              documento: f.documento.replace(/[.\- ]/g, ""),
              direcciones: actuales?.direcciones ?? [],
            }),
          )
          .catch(() => undefined);
      } else if (user && guardarEnLaCuenta) {
        const direccion: DireccionGuardada = {
          calle: f.calle.trim(),
          numero: f.numero.trim(),
          piso: f.piso.trim() || undefined,
          codigo_postal: f.codigo_postal.trim(),
          localidad: f.localidad.trim(),
          provincia: f.provincia,
        };
        // Si no se puede guardar, la compra igual sigue: es una comodidad, no parte del pedido.
        datosGuardados = guardarMisDatos(user.id, {
          nombre: f.nombre.trim(),
          telefono: f.telefono.trim(),
          documento: f.documento.replace(/[.\- ]/g, ""),
          direcciones: conDireccionPrincipal(misDatos?.direcciones ?? [], direccion),
        }).catch(() => undefined);
      }
      // Con Mercado Pago, Mobbex u Openpay se va directo a pagar, sin pasar por la página de la compra. Si no responde,
      // esa página tiene el botón para pagar.
      if (esCobroEnLinea(f.medio_pago)) {
        setAbriendoElPago(true);
        const [enlaceDePago] = await Promise.all([crearPreferencia(creado.id, creado.token).catch(() => null), datosGuardados]);
        if (enlaceDePago) {
          vaciarCarrito();
          // La dirección de esta pestaña pasa a ser la de la compra, sin el token (queda guardado en la pestaña):
          // quien vuelve atrás desde Mercado Pago cae en su compra y no en un carrito vacío. Si el navegador
          // restaura esta pantalla en lugar de cargar esa dirección, el efecto de arriba la recarga.
          if (guardarToken(String(creado.id), creado.token)) window.history.replaceState(null, "", `/compra/${creado.id}`);
          window.location.href = enlaceDePago;
          return;
        }
      }
      await datosGuardados;
      vaciarCarrito();
      // Con carga completa: el token se saca de la dirección antes de que corra cualquier etiqueta de medición.
      window.location.replace(`/compra/${creado.id}?t=${creado.token}`);
    } catch (e: unknown) {
      if (creado) {
        // La compra ya existe: falló un paso de después. Se muestra la compra, que tiene todo para pagarla.
        vaciarCarrito();
        window.location.replace(`/compra/${creado.id}?t=${creado.token}`);
        return;
      }
      // El servidor encontró una preventa que acá no se había aceptado (el último con stock se vendió recién, o la
      // fecha cambió): no creó nada. Se muestra su fecha y se pide aceptarla.
      if (e instanceof PreventaSinAceptar) {
        setPreventaDelServidor(e.fecha);
        setPreventaAceptada(null);
      }
      const mensaje = e instanceof Error ? e.message : "No se pudo crear el pedido.";
      setErrorDelServidor(mensaje);
      // El envío cambió desde que se cotizó (otro precio, o el transporte ya no cotiza): se cotiza de nuevo.
      if (/^El envío cambió/.test(mensaje)) setRecotizar((n) => n + 1);
      // El retiro en el local dejó de estar disponible (se apagó en el panel o cambió el carrito): vuelve el envío.
      if (/^El retiro en el local no está disponible/.test(mensaje)) {
        setEligioRetirar(false);
        setRevisarRetiro((n) => n + 1);
      }
    } finally {
      if (!creado) setEnviando(false);
    }
  }

  if (!cargando && lineas.length === 0) {
    return (
      <Tienda>
        <div className="container mx-auto flex flex-col items-start gap-4 px-4 py-24">
          <h1 className="text-[28px] font-bold leading-[34px]">No hay nada para comprar</h1>
          <Button asChild>
            <Link to="/">Ver la tienda</Link>
          </Button>
        </div>
      </Tienda>
    );
  }

  const costoEnvio = conRetiro ? 0 : (elegida?.precio ?? 0);
  const total = subtotalDelMedio + costoEnvio;

  return (
    <Tienda>
      <form onSubmit={confirmar} noValidate className="container mx-auto grid grid-cols-1 gap-8 px-4 py-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-10">
          <h1 className="text-[28px] font-bold leading-[34px] tracking-[-0.5px]">Finalizar la compra</h1>

          <section className="space-y-4">
            <h2 className="text-[20px] font-bold leading-[26px]">1. Tus datos</h2>
            {user ? (
              <p className="text-sm text-muted-foreground">
                Comprás con tu cuenta ({user.email}): la compra queda en <Link to="/cuenta" className="underline">Mi cuenta</Link>.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                Podés comprar sin cuenta. Si ya tenés una,{" "}
                <Link to={`/cuenta?volver=${encodeURIComponent(pathname + search)}`} className="underline">
                  entrá con tu email
                </Link>{" "}
                y completamos tus datos y tus cupones.
              </p>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Campo etiqueta="Nombre y apellido" error={errores.nombre}>
                <Input value={f.nombre} onChange={(e) => cambiar("nombre", e.target.value)} autoComplete="name" />
              </Campo>
              <Campo etiqueta="Email" error={errores.email}>
                <Input type="email" value={f.email} onChange={(e) => cambiar("email", e.target.value)} autoComplete="email" readOnly={Boolean(user)} />
              </Campo>
              <Campo etiqueta="Teléfono" error={errores.telefono}>
                <Input type="tel" value={f.telefono} onChange={(e) => cambiar("telefono", e.target.value)} autoComplete="tel" placeholder="Con código de área" />
              </Campo>
              <Campo etiqueta={conRetiro ? "DNI o CUIT (para la factura)" : "DNI o CUIT (para el envío y la factura)"} error={errores.documento}>
                <Input value={f.documento} onChange={(e) => cambiar("documento", e.target.value)} inputMode="numeric" />
              </Campo>
            </div>
            {ofreceRecordatorio && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={recordar} onChange={(e) => cambiarRecordar(e.target.checked)} className="mt-1" />
                <span>
                  Si no termino la compra, quiero un recordatorio por email
                  <span className="block text-muted-foreground">Guardamos tu nombre, tu email y este carrito hasta 30 días. Lo podés borrar desde el mismo email. Como mucho te mandamos uno por semana.</span>
                  {errorAlOlvidar && <span className="block text-danger">No pudimos borrar el recordatorio. Probá de nuevo en un momento.</span>}
                </span>
              </label>
            )}
          </section>

          <section className="space-y-4">
            <h2 className="text-[20px] font-bold leading-[26px]">{retiro ? "2. Envío o retiro" : "2. Envío"}</h2>
            {retiro && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label
                  className={cn(
                    "flex cursor-pointer gap-3 rounded-2xl border p-4 transition-colors",
                    !conRetiro ? "border-foreground bg-secondary" : "border-border bg-card hover:bg-secondary",
                  )}
                >
                  <input type="radio" name="entrega" checked={!conRetiro} onChange={() => setEligioRetirar(false)} className="mt-1" />
                  <span className="flex-1 space-y-1">
                    <span className="block font-bold">Envío</span>
                    <span className="block text-sm text-muted-foreground">A todo el país, salvo Tierra del Fuego</span>
                  </span>
                </label>
                <label
                  className={cn(
                    "flex cursor-pointer gap-3 rounded-2xl border p-4 transition-colors",
                    conRetiro ? "border-foreground bg-secondary" : "border-border bg-card hover:bg-secondary",
                  )}
                >
                  <input type="radio" name="entrega" checked={conRetiro} onChange={() => setEligioRetirar(true)} className="mt-1" />
                  <span className="flex-1 space-y-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-bold">Retiro en el local</span>
                      <span className="font-bold">Sin cargo</span>
                    </span>
                    <span className="block text-sm text-muted-foreground">Pasás a buscarlo cuando te avisamos que está listo</span>
                  </span>
                </label>
              </div>
            )}
            {conRetiro && retiro ? (
              <div className="space-y-2 rounded-2xl border border-border bg-card p-4 text-sm">
                <p className="font-bold">Dónde y cuándo se retira</p>
                <p>{retiro.direccion}</p>
                <p>{retiro.horario}</p>
                {retiro.indicaciones && <p>{retiro.indicaciones}</p>}
                <p className="rounded-xl bg-secondary p-3 font-medium">{ACLARACION_DEL_RETIRO}</p>
              </div>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">Mandamos a todo el país, salvo Tierra del Fuego. El costo depende del código postal y del tamaño del paquete.</p>
                {misDatos && misDatos.direcciones.length > 0 && (
                  <Campo etiqueta="Tus direcciones guardadas">
                    <select
                      value=""
                      onChange={(e) => {
                        const elegida = misDatos.direcciones[Number(e.target.value)];
                        if (elegida) setF((previo) => ({ ...previo, ...direccionAlFormulario(elegida) }));
                      }}
                      className={CLASE_SELECT}
                    >
                      <option value="">Elegí una para completar la dirección</option>
                      {misDatos.direcciones.map((d, i) => (
                        <option key={`${textoDeDireccion(d)}-${i}`} value={String(i)}>
                          {textoDeDireccion(d)}
                        </option>
                      ))}
                    </select>
                  </Campo>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-6">
                  <div className="sm:col-span-4">
                    <Campo etiqueta="Calle" error={errores.calle}>
                      <Input value={f.calle} onChange={(e) => cambiar("calle", e.target.value)} autoComplete="address-line1" />
                    </Campo>
                  </div>
                  <div className="sm:col-span-2">
                    <Campo etiqueta="Número" error={errores.numero}>
                      <Input value={f.numero} onChange={(e) => cambiar("numero", e.target.value)} />
                    </Campo>
                  </div>
                  <div className="sm:col-span-3">
                    <Campo etiqueta="Piso y departamento (opcional)">
                      <Input value={f.piso} onChange={(e) => cambiar("piso", e.target.value)} autoComplete="address-line2" />
                    </Campo>
                  </div>
                  <div className="sm:col-span-3">
                    <Campo etiqueta="Código postal" error={errores.codigo_postal}>
                      <Input value={f.codigo_postal} onChange={(e) => cambiar("codigo_postal", e.target.value)} inputMode="numeric" maxLength={4} autoComplete="postal-code" />
                    </Campo>
                  </div>
                  <div className="sm:col-span-3">
                    <Campo etiqueta="Localidad" error={errores.localidad}>
                      <Input value={f.localidad} onChange={(e) => cambiar("localidad", e.target.value)} autoComplete="address-level2" />
                    </Campo>
                  </div>
                  <div className="sm:col-span-3">
                    <Campo etiqueta="Provincia" error={errores.provincia}>
                      <select value={f.provincia} onChange={(e) => cambiar("provincia", e.target.value)} className={CLASE_SELECT} autoComplete="address-level1">
                        <option value="">Elegí la provincia</option>
                        {PROVINCIAS.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </Campo>
                  </div>
                </div>

                <div className="space-y-3">
                  {!destinoCompleto ? (
                    <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                      Completá el código postal, la localidad y la provincia para ver cuánto sale el envío.
                    </p>
                  ) : cotizando && opciones === null ? (
                    <p className="rounded-2xl border border-border p-4 text-sm text-muted-foreground">Cotizando el envío</p>
                  ) : errorDeEnvio ? (
                    <p className="rounded-xl bg-error-fondo p-3 text-sm text-danger">{errorDeEnvio}</p>
                  ) : (
                    <OpcionesDeEnvio
                      opciones={opciones ?? []}
                      elegidaId={f.opcion_envio}
                      onElegir={(id) => setF((previo) => (previo.opcion_envio === id ? previo : { ...previo, opcion_envio: id, sucursal_id: "" }))}
                      sucursalId={f.sucursal_id}
                      onElegirSucursal={(id) => cambiar("sucursal_id", id)}
                      errorDeSucursal={errores.sucursal_id}
                      enPreventa={preventaFecha !== null}
                    />
                  )}
                </div>
              </>
            )}
          </section>

          <section className="space-y-4">
            <h2 className="text-[20px] font-bold leading-[26px]">3. Cómo pagás</h2>
            <div className="grid gap-3">
              {medios.map((medio) => (
                <label
                  key={medio.id}
                  className={cn(
                    "flex cursor-pointer gap-3 rounded-2xl border p-4 transition-colors",
                    f.medio_pago === medio.id ? "border-foreground bg-secondary" : "border-border bg-card hover:bg-secondary",
                  )}
                >
                  <input type="radio" name="medio_pago" value={medio.id} checked={f.medio_pago === medio.id} onChange={() => cambiar("medio_pago", medio.id)} className="mt-1" />
                  <span className="flex-1 space-y-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-bold">{medio.nombre}</span>
                      <span className="font-bold tabular-nums">{formatearPesos((subtotalPorMedio[medio.id] ?? subtotal) + costoEnvio)}</span>
                    </span>
                    {medio.id === MEDIO_CON_CUOTAS && (
                      <span className="block text-sm font-medium tabular-nums">
                        {CUOTAS_SIN_INTERES} cuotas sin interés de {formatearPesos(valorDeLaCuota((subtotalPorMedio[medio.id] ?? subtotal) + costoEnvio))}
                      </span>
                    )}
                    <span className="block text-sm text-muted-foreground">{medio.detalle}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Campo etiqueta="Cupón (opcional)">
                <Input value={f.cupon} onChange={(e) => cambiar("cupon", e.target.value.toUpperCase())} autoComplete="off" />
                {cuponesPropios.length > 0 && (
                  <span className="flex flex-wrap gap-2 pt-1">
                    {cuponesPropios.map((c) => (
                      <button
                        key={c.codigo}
                        type="button"
                        onClick={() => cambiar("cupon", c.codigo)}
                        className={cn(
                          "rounded-chip border px-3 py-1 text-xs font-bold transition-colors",
                          f.cupon === c.codigo ? "border-foreground bg-foreground text-background" : "border-input bg-card hover:bg-secondary",
                        )}
                      >
                        Usar {c.codigo} · {describirCupon(c)}
                      </button>
                    ))}
                  </span>
                )}
              </Campo>
              <Campo etiqueta="Código de creador (opcional)">
                <Input
                  value={f.codigo_creador}
                  onChange={(e) => cambiar("codigo_creador", limpiarCodigo(e.target.value))}
                  autoComplete="off"
                  placeholder="Si te lo pasó un creador"
                />
                {creadorDelCodigo.estado === "valido" && <span className="block text-xs text-success">Código de {creadorDelCodigo.nombre}. No cambia tu precio.</span>}
                {creadorDelCodigo.estado === "invalido" && <span className="block text-xs text-danger">Ese código no existe o ya no está activo. Podés seguir igual: tu precio no cambia.</span>}
              </Campo>
              <Campo etiqueta={conRetiro ? "Nota para el pedido (opcional)" : "Nota para el envío (opcional)"}>
                <Input
                  value={f.notas}
                  onChange={(e) => cambiar("notas", e.target.value)}
                  maxLength={300}
                  placeholder={conRetiro ? "Algo que tengamos que saber" : "Horarios, referencias, portero"}
                />
              </Campo>
            </div>
          </section>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <div className="space-y-3 rounded-2xl border border-border bg-card p-6">
            <h2 className="text-[20px] font-bold leading-[26px]">4. Confirmar</h2>
            <ul className="divide-y divide-border text-sm">
              {lineas.map(({ linea, producto }) => (
                <li key={linea.productoId} className="flex justify-between gap-3 py-2">
                  <span className="min-w-0 truncate">
                    {linea.cantidad} × {producto?.nombre ?? "Producto"}
                  </span>
                  <span className="shrink-0 tabular-nums">{producto && precioConMedio(producto, f.medio_pago) !== null ? formatearPesos((precioConMedio(producto, f.medio_pago) ?? 0) * linea.cantidad) : ""}</span>
                </li>
              ))}
              {serviciosElegidos.map((s) => (
                <li key={s.id} className="flex justify-between gap-3 py-2">
                  <span className="min-w-0 truncate">{s.nombre}</span>
                  <span className="shrink-0 tabular-nums">{precioConMedio(s, f.medio_pago) !== null ? formatearPesos(precioConMedio(s, f.medio_pago) ?? 0) : ""}</span>
                </li>
              ))}
            </ul>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Subtotal</span>
              <span className="tabular-nums">{formatearPesos(subtotalDelMedio)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">{conRetiro ? "Retiro en el local" : elegida?.transporte ? `Envío con ${elegida.transporte}` : "Envío"}</span>
              <span className="shrink-0 tabular-nums">
                {conRetiro ? "Sin cargo" : cotizando ? "Cotizando" : !elegida ? "A calcular" : elegida.gratis ? "Sin cargo" : formatearPesos(elegida.precio)}
              </span>
            </div>
            {conRetiro && <p className="text-xs text-muted-foreground">{ACLARACION_DEL_RETIRO}</p>}
            {!conRetiro && elegida && textoDeDemora(elegida) && (
              <p className="text-xs text-muted-foreground">
                {textoDeDemora(elegida)} {preventaFecha ? "desde el despacho" : "desde que se acredita el pago"}.
              </p>
            )}
            <div className="flex justify-between border-t border-border pt-3 text-base font-bold">
              <span>Total</span>
              <span className="tabular-nums">{formatearPesos(total)}</span>
            </div>
            <p className="text-xs text-muted-foreground">Precios finales con IVA incluido. Si cargaste un cupón, el descuento se aplica al confirmar.</p>
            {user && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={guardarEnLaCuenta} onChange={(e) => setGuardarEnLaCuenta(e.target.checked)} className="mt-1" />
                <span>{conRetiro ? "Guardar mis datos en mi cuenta para la próxima compra" : "Guardar mis datos y esta dirección en mi cuenta para la próxima compra"}</span>
              </label>
            )}
            {preventaFecha && (
              <div className="space-y-2 rounded-xl border border-foreground bg-secondary p-3 text-sm">
                <p>
                  <strong className="font-bold">Compra en preventa.</strong> Tu pedido lleva productos que todavía no tienen stock:{" "}
                  {conRetiro ? "se prepara completo" : "se despacha completo"} desde el {fechaLarga(preventaFecha)}.
                  {conRetiro ? " Te avisamos cuando esté listo para retirar." : ""}
                </p>
                <label className="flex items-start gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={aceptoLaPreventa}
                    onChange={(e) => {
                      setPreventaAceptada(e.target.checked ? preventaFecha : null);
                      setFaltaAceptarLaPreventa(false);
                    }}
                    aria-invalid={faltaAceptarLaPreventa || undefined}
                    className="mt-1"
                  />
                  <span>
                    Acepto que mi pedido se {conRetiro ? "prepara" : "despacha"} desde el {fechaLarga(preventaFecha)}
                  </span>
                </label>
                {faltaAceptarLaPreventa && (
                  <p role="alert" className="text-danger">
                    Marcá la casilla para confirmar la compra en preventa.
                  </p>
                )}
              </div>
            )}
            {errorDelServidor && <p className="rounded-xl bg-error-fondo p-3 text-sm text-danger">{errorDelServidor}</p>}
            <Button type="submit" size="lg" className="w-full" disabled={enviando || !listoParaComprar || (!conRetiro && (cotizando || !elegida))}>
              {abriendoElPago ? `Abriendo ${proveedorEnLinea(f.medio_pago) ?? "el pago"}` : enviando ? "Creando tu pedido" : "Confirmar la compra"}
            </Button>
            <p className="text-xs text-muted-foreground">
              Al confirmar aceptás los <Link to="/terminos" className="underline">términos y condiciones</Link>. Podés arrepentirte dentro de los 10 días corridos de recibir el pedido.
            </p>
          </div>
        </aside>
      </form>
    </Tienda>
  );
}
