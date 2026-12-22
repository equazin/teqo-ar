import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as TeclaDeReact } from "react";
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronDown, Cpu, LayoutGrid, Package, Search, ShoppingCart, Tag, UserRound } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useCarritoDetallado } from "@/lib/tienda/carritoDetallado";
import { encontrarCategoria, listarCategorias, rutaDeCategoria, type CategoriaPublica } from "@/lib/tienda/catalogo";
import { formatearPesos } from "@/lib/tienda/dinero";
import { useBarraDeCompraVisible } from "@/lib/tienda/barrasFijas";
import { useEsCelular } from "@/lib/tienda/pantalla";
import { categoriaElegida, useSugerenciasDeBusqueda } from "@/lib/tienda/sugerenciasDeBusqueda";
import { cn } from "@/lib/utils";
import { PanelDeBusqueda, rutaDeResultados } from "./PanelDeBusqueda";
import { AccesoARegalos, FranjaDeFiestas, GuirnaldaDelEncabezado } from "./Fiestas";

function useCategoriasConProductos(): CategoriaPublica[] {
  const [categorias, setCategorias] = useState<CategoriaPublica[]>([]);
  useEffect(() => {
    let cancelado = false;
    listarCategorias()
      .then((lista) => {
        if (!cancelado) setCategorias(lista.filter((c) => c.cantidad > 0));
      })
      .catch(() => {
        if (!cancelado) setCategorias([]);
      });
    return () => {
      cancelado = true;
    };
  }, []);
  return categorias;
}

/**
 * Los enlaces de servicio, arriba de todo. En el celular van en un solo renglón de 40 px de alto: cada enlace ocupa
 * todo ese alto para que se pueda tocar sin errarle, aunque el texto y la píldora se vean chicos. En pantallas de
 * menos de 360 px "Ayuda" no entra y queda en el pie.
 */
function FranjaDeServicio() {
  return (
    <div className="border-b border-border bg-background">
      <div className="container mx-auto flex items-center justify-between gap-x-6 px-4 text-xs sm:flex-wrap sm:gap-y-1 sm:py-1.5 sm:text-[13px]">
        <p className="hidden flex-wrap gap-x-5 gap-y-0.5 text-muted-foreground sm:flex">
          <span>Envío a domicilio a todo el país, salvo Tierra del Fuego</span>
          <span className="hidden sm:inline">Precio final con IVA incluido</span>
        </p>
        <nav aria-label="Ayuda" className="flex w-full items-center justify-between gap-x-3 whitespace-nowrap sm:w-auto sm:justify-start sm:gap-x-4">
          <Link to="/ayuda" className="hidden min-h-10 items-center hover:underline min-[360px]:flex sm:min-h-0">
            Ayuda
          </Link>
          <Link to="/seguimiento" className="flex min-h-10 items-center hover:underline sm:min-h-0">
            Seguí tu compra
          </Link>
          <Link to="/arrepentimiento" className="group flex min-h-10 items-center sm:min-h-0">
            <span className="rounded-chip border border-input px-2.5 py-0.5 font-bold group-hover:bg-secondary sm:px-3">Botón de arrepentimiento</span>
          </Link>
        </nav>
      </div>
    </div>
  );
}

interface PropsDelBuscador {
  categorias: CategoriaPublica[];
  /** En el encabezado compacto: más bajo y sin el selector de categoría. */
  compacto?: boolean;
  className?: string;
}

/**
 * El buscador. Mientras se escribe (desde dos letras) abre el panel de sugerencias con productos, categorías y marcas;
 * las flechas recorren los productos y Enter abre el elegido. Sin elegir ninguno, Enter va a la página de resultados,
 * como siempre. Escape, tocar afuera o cambiar de página lo cierran.
 */
function Buscador({ categorias, compacto = false, className }: PropsDelBuscador) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [parametros] = useSearchParams();
  const [texto, setTexto] = useState(parametros.get("q") ?? "");
  const [donde, setDonde] = useState(parametros.get("en") ?? "");
  const [abierto, setAbierto] = useState(false);
  const [activa, setActiva] = useState(-1);
  const contenedor = useRef<HTMLDivElement>(null);
  const celular = useEsCelular();
  const id = useId();
  const idDeLaLista = `${id}-sugerencias`;
  const idDeOpcion = (indice: number) => `${id}-opcion-${indice}`;
  const categoria = useMemo(() => categoriaElegida(categorias, donde), [categorias, donde]);
  const { resumen, buscado, buscando } = useSugerenciasDeBusqueda(abierto ? texto : "", categoria);
  const conPanel = abierto && texto.trim().length >= 2 && buscado !== "";
  const deBordeABorde = compacto && celular;

  useEffect(() => {
    setTexto(parametros.get("q") ?? "");
    setDonde(parametros.get("en") ?? "");
  }, [parametros]);

  useEffect(() => {
    setAbierto(false);
  }, [pathname, search]);

  useEffect(() => {
    setActiva(-1);
  }, [buscado, donde]);

  useEffect(() => {
    if (!abierto) return;
    const alTocar = (evento: MouseEvent | TouchEvent) => {
      if (contenedor.current && !contenedor.current.contains(evento.target as Node)) setAbierto(false);
    };
    document.addEventListener("mousedown", alTocar);
    document.addEventListener("touchstart", alTocar);
    return () => {
      document.removeEventListener("mousedown", alTocar);
      document.removeEventListener("touchstart", alTocar);
    };
  }, [abierto]);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    const q = texto.trim();
    setAbierto(false);
    if (q.length >= 2) {
      navigate(rutaDeResultados(q, donde));
    } else if (donde) {
      navigate(`/${donde}`);
    }
  }

  function alTeclear(evento: TeclaDeReact<HTMLInputElement>) {
    const cantidad = conPanel ? resumen.productos.length : 0;
    if (evento.key === "Escape") {
      setAbierto(false);
    } else if (evento.key === "ArrowDown" && cantidad > 0) {
      evento.preventDefault();
      setAbierto(true);
      setActiva((a) => (a + 1) % cantidad);
    } else if (evento.key === "ArrowUp" && cantidad > 0) {
      evento.preventDefault();
      setActiva((a) => (a <= 0 ? cantidad - 1 : a - 1));
    } else if (evento.key === "Enter" && conPanel && activa >= 0 && resumen.productos[activa]) {
      evento.preventDefault();
      setAbierto(false);
      document.getElementById(idDeOpcion(activa))?.querySelector("a")?.click();
    }
  }

  return (
    <div ref={contenedor} className={cn(deBordeABorde ? "static" : "relative", className)}>
      {/* El velo oscurece la página debajo del panel; tocarlo lo cierra. */}
      {conPanel && <div aria-hidden className="fixed inset-0 z-30 bg-foreground/30" onClick={() => setAbierto(false)} />}
      <form
        role="search"
        onSubmit={enviar}
        className={cn("relative z-40 flex items-stretch overflow-hidden rounded-xl border border-input bg-background", compacto ? "h-10" : "h-11 md:h-12", conPanel && "border-foreground")}
      >
        {!compacto && (
          <>
            <label htmlFor={`${id}-en`} className="sr-only">
              Buscar en
            </label>
            <select
              id={`${id}-en`}
              value={donde}
              onChange={(e) => setDonde(e.target.value)}
              className="hidden max-w-[11rem] shrink-0 border-r border-border bg-secondary px-3 text-sm text-foreground focus-visible:outline-none sm:block"
            >
              <option value="">Todo</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.slug}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </>
        )}
        <label htmlFor={`${id}-texto`} className="sr-only">
          Buscar productos
        </label>
        <input
          id={`${id}-texto`}
          type="search"
          role="combobox"
          aria-expanded={conPanel}
          aria-controls={conPanel ? idDeLaLista : undefined}
          aria-autocomplete="list"
          aria-activedescendant={conPanel && activa >= 0 ? idDeOpcion(activa) : undefined}
          value={texto}
          onChange={(e) => {
            setTexto(e.target.value);
            setAbierto(true);
          }}
          onFocus={() => setAbierto(true)}
          onKeyDown={alTeclear}
          placeholder={compacto && celular ? "Buscar" : celular ? "Buscá por modelo o marca" : "Buscá por modelo, marca o lo que necesitás"}
          autoComplete="off"
          className={cn("min-w-0 flex-1 bg-transparent text-foreground placeholder:text-muted-foreground focus-visible:outline-none", compacto ? "px-3 text-[15px]" : "px-4 text-[15px]")}
        />
        <button
          type="submit"
          aria-label="Buscar"
          className={cn("flex shrink-0 items-center justify-center bg-primary text-primary-foreground hover:bg-primary/90", compacto ? "w-11" : "w-14")}
        >
          <Search className="h-5 w-5" aria-hidden />
        </button>
      </form>
      {conPanel && (
        <PanelDeBusqueda
          idDeLaLista={idDeLaLista}
          idDeOpcion={idDeOpcion}
          resumen={resumen}
          buscado={buscado}
          buscando={buscando}
          donde={donde}
          activa={activa}
          deBordeABorde={deBordeABorde}
          alElegir={() => setAbierto(false)}
        />
      )}
    </div>
  );
}

function MenuDeCategorias({ categorias, compacto = false }: { categorias: CategoriaPublica[]; compacto?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const idDelMenu = `${useId()}-categorias`;
  const [desplegadaEnCelular, setDesplegadaEnCelular] = useState<CategoriaPublica["id"] | null>(null);
  const contenedor = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();

  useEffect(() => {
    setAbierto(false);
    setDesplegadaEnCelular(null);
  }, [pathname]);

  useEffect(() => {
    if (!abierto) return;
    const alClic = (evento: MouseEvent) => {
      if (contenedor.current && !contenedor.current.contains(evento.target as Node)) setAbierto(false);
    };
    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key === "Escape") setAbierto(false);
    };
    document.addEventListener("mousedown", alClic);
    document.addEventListener("keydown", alTeclear);
    return () => {
      document.removeEventListener("mousedown", alClic);
      document.removeEventListener("keydown", alTeclear);
    };
  }, [abierto]);

  return (
    <div ref={contenedor} className="static">
      <button
        type="button"
        onClick={() => setAbierto((a) => !a)}
        aria-expanded={abierto}
        aria-controls={idDelMenu}
        aria-label={compacto ? "Categorías" : undefined}
        className={cn(
          "flex items-center gap-2.5 rounded-xl border border-border text-[15px] font-bold transition-colors",
          compacto ? "h-10 px-2.5 md:px-3.5" : "h-11 px-3.5 md:h-12 md:px-4",
          abierto ? "bg-accent" : "bg-secondary hover:bg-accent",
        )}
      >
        <LayoutGrid className="h-[18px] w-[18px]" aria-hidden />
        <span className={cn("hidden", compacto ? "md:inline" : "sm:inline")}>Categorías</span>
        <ChevronDown className={cn("h-4 w-4 transition-transform", compacto && "hidden md:block", abierto && "rotate-180")} aria-hidden />
      </button>
      {abierto && (
        <div
          id={idDelMenu}
          className="absolute inset-x-0 top-full z-50 max-h-[calc(100dvh-7rem)] overflow-y-auto overscroll-contain border-b border-border bg-card shadow-[0_24px_48px_rgba(0,0,0,0.5)]"
        >
          {/* En el celular: una fila grande por categoría, que se despliega para ver sus subcategorías. */}
          <ul className="container mx-auto flex flex-col px-4 py-2 sm:hidden">
            {categorias.map((raiz) => {
              const hijas = raiz.hijas.filter((h) => h.cantidad > 0);
              const desplegada = desplegadaEnCelular === raiz.id;
              return (
                <li key={raiz.id} className="border-b border-border">
                  <div className="flex items-center">
                    <Link to={`/${raiz.slug}`} className="flex min-h-[52px] flex-1 items-center text-base font-bold">
                      {raiz.nombre}
                    </Link>
                    {hijas.length > 0 && (
                      <button
                        type="button"
                        aria-expanded={desplegada}
                        aria-label={desplegada ? `Cerrar ${raiz.nombre}` : `Ver las subcategorías de ${raiz.nombre}`}
                        onClick={() => setDesplegadaEnCelular(desplegada ? null : raiz.id)}
                        className="flex h-[52px] w-12 items-center justify-center text-muted-foreground"
                      >
                        <ChevronDown className={cn("h-5 w-5 transition-transform", desplegada && "rotate-180")} aria-hidden />
                      </button>
                    )}
                  </div>
                  {desplegada && (
                    <div className="flex flex-col pb-2 pl-3">
                      {hijas.map((hija) => (
                        <Link key={hija.id} to={`/${hija.slug}`} className="flex min-h-11 items-center justify-between gap-3 text-[15px] text-muted-foreground">
                          <span>{hija.nombre}</span>
                          <span className="text-sm tabular-nums">{hija.cantidad}</span>
                        </Link>
                      ))}
                      <Link to={`/${raiz.slug}`} className="flex min-h-11 items-center text-[15px] font-bold">
                        Ver todo {raiz.nombre.toLowerCase()}
                      </Link>
                    </div>
                  )}
                </li>
              );
            })}
            <li className="flex flex-wrap gap-2 py-4">
              <AccesoARegalos className="h-10 px-4 text-sm" />
              <Link to="/ofertas" className="flex h-10 items-center gap-2 rounded-chip bg-primary px-4 text-sm font-bold text-primary-foreground">
                <Tag className="h-4 w-4" aria-hidden />
                Ofertas
              </Link>
              <Link to="/arma-tu-pc" className="flex h-10 items-center gap-2 rounded-chip border border-border px-4 text-sm font-bold">
                <Cpu className="h-4 w-4 text-primary" aria-hidden />
                Armá tu PC
              </Link>
              <Link to="/nuevos-ingresos" className="flex h-10 items-center rounded-chip border border-border px-4 text-sm">
                Nuevos ingresos
              </Link>
            </li>
          </ul>
          <div className="container mx-auto hidden grid-cols-1 gap-7 px-4 py-7 sm:grid sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
            {categorias.map((raiz) => {
              const hijas = raiz.hijas.filter((h) => h.cantidad > 0);
              return (
                <div key={raiz.id} className="flex flex-col gap-1">
                  <Link to={`/${raiz.slug}`} className="pb-2 font-display text-[15px] font-bold uppercase tracking-[0.06em] hover:underline">
                    {raiz.nombre}
                  </Link>
                  {hijas.map((hija) => (
                    <Link key={hija.id} to={`/${hija.slug}`} className="flex min-h-8 items-center justify-between gap-2 text-sm text-muted-foreground hover:text-foreground">
                      <span>{hija.nombre}</span>
                      <span className="tabular-nums text-input">{hija.cantidad}</span>
                    </Link>
                  ))}
                  {raiz.slug === "pc-y-componentes" && (
                    <Link to="/arma-tu-pc" className="mt-1 flex min-h-8 items-center gap-2 text-sm font-bold text-foreground hover:underline">
                      <Cpu className="h-4 w-4 text-primary" aria-hidden />
                      Armá tu PC
                    </Link>
                  )}
                  {hijas.length === 0 && (
                    <Link to={`/${raiz.slug}`} className="flex min-h-8 items-center justify-between gap-2 text-sm text-muted-foreground hover:text-foreground">
                      <span>Ver todo</span>
                      <span className="tabular-nums text-input">{raiz.cantidad}</span>
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** Mi cuenta: con la sesión abierta muestra el nombre del email; sin sesión invita a entrar. */
function AccesoACuenta({ compacto = false }: { compacto?: boolean }) {
  const { user } = useAuth();
  const nombre = user?.email?.split("@")[0] ?? null;
  return (
    <Link to="/cuenta" className="flex min-h-11 shrink-0 items-center gap-2.5 rounded-xl px-1.5 hover:bg-secondary" aria-label={user ? "Mi cuenta" : "Entrar a mi cuenta"}>
      <UserRound className="h-6 w-6" aria-hidden />
      <span className={cn("hidden flex-col leading-tight", !compacto && "lg:flex")}>
        <span className="text-xs text-muted-foreground">{user ? "Mi cuenta" : "Tu cuenta"}</span>
        <span className="max-w-[120px] truncate text-sm font-bold">{nombre ?? "Entrá"}</span>
      </span>
    </Link>
  );
}

function AccesoAlCarrito({ compacto = false }: { compacto?: boolean }) {
  const { unidades, subtotal } = useCarritoDetallado();
  return (
    <Link
      to="/carrito"
      className={cn(
        "flex shrink-0 items-center gap-3 rounded-xl border border-border bg-background transition-colors hover:bg-secondary",
        compacto ? "h-10 px-2.5 md:px-3" : "min-h-11 px-3.5",
      )}
    >
      <span className="relative flex">
        <ShoppingCart className="h-6 w-6" aria-hidden />
        {unidades > 0 && (
          <span className="absolute -right-2.5 -top-2 flex h-5 min-w-5 items-center justify-center rounded-chip bg-primary px-1 text-xs font-bold tabular-nums text-primary-foreground">
            {unidades}
          </span>
        )}
      </span>
      {compacto ? (
        <span className="hidden text-sm font-bold md:inline">Carrito</span>
      ) : (
        <span className="hidden flex-col leading-tight sm:flex">
          <span className="text-xs text-muted-foreground">Carrito</span>
          <span className="text-sm font-bold tabular-nums">{unidades > 0 && subtotal > 0 ? formatearPesos(subtotal) : "Vacío"}</span>
        </span>
      )}
      <span className="sr-only">{unidades === 1 ? "1 producto en el carrito" : `${unidades} productos en el carrito`}</span>
    </Link>
  );
}

/**
 * En el celular la barra de categorías va solo en el inicio. En las demás páginas (un listado, una ficha, el carrito)
 * la pantalla es para lo que se vino a ver: sin la barra, los productos y el precio aparecen sin tener que bajar. Las
 * categorías, las ofertas y los regalos siguen a un toque, en el botón de al lado del logo.
 */
const conBarraDeCategoriasEnCelular = (pathname: string): boolean => pathname === "/";

function NavegacionPorCategoria({ categorias }: { categorias: CategoriaPublica[] }) {
  const { pathname } = useLocation();
  const raizActual = useMemo(() => {
    const segmento = pathname.split("/").filter(Boolean)[0];
    if (!segmento) return null;
    const nodo = encontrarCategoria(categorias, segmento);
    return nodo ? (rutaDeCategoria(categorias, nodo.id)[0] ?? null) : null;
  }, [categorias, pathname]);

  return (
    <div className={cn("border-t border-border", !conBarraDeCategoriasEnCelular(pathname) && "hidden md:block")}>
      <nav aria-label="Categorías" className="container mx-auto flex items-center justify-between gap-6 overflow-x-auto px-4 [scrollbar-width:none]">
        <ul className="flex shrink-0 items-center gap-1">
          {/* En las fiestas, la guía de regalos va antes que las ofertas; fuera de fechas no ocupa lugar. */}
          <li className="empty:hidden">
            <AccesoARegalos className="h-8 pl-3 pr-4 text-[15px]" />
          </li>
          {/* Las ofertas van primero y en rojo: es lo único de la barra que no es una categoría y tiene que verse sin buscarlo. */}
          <li className="pr-2">
            <NavLink
              to="/ofertas"
              className="flex h-8 items-center gap-2 whitespace-nowrap rounded-chip bg-primary pl-3 pr-4 text-[15px] font-bold text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <Tag className="h-4 w-4" aria-hidden />
              Ofertas
            </NavLink>
          </li>
          {categorias.map((c) => {
            const activa = raizActual?.id === c.id;
            return (
              <li key={c.id}>
                <Link
                  to={`/${c.slug}`}
                  aria-current={activa ? "page" : undefined}
                  className={cn(
                    "flex h-[46px] items-center whitespace-nowrap border-b-[3px] px-3.5 text-[15px] transition-colors",
                    activa ? "border-foreground font-bold" : "border-transparent font-medium hover:border-input",
                  )}
                >
                  {c.nombre}
                </Link>
              </li>
            );
          })}
        </ul>
        <ul className="flex shrink-0 gap-1">
          <li>
            <NavLink to="/arma-tu-pc" className="flex h-[46px] items-center gap-2 whitespace-nowrap px-3 text-[15px] font-bold">
              <Cpu className="h-4 w-4 text-primary" aria-hidden />
              Armá tu PC
            </NavLink>
          </li>
          <li>
            <NavLink to="/nuevos-ingresos" className="flex h-[46px] items-center whitespace-nowrap px-3 text-[15px]">
              Nuevos ingresos
            </NavLink>
          </li>
        </ul>
      </nav>
    </div>
  );
}

/**
 * El encabezado compacto (maqueta 4, elegida por Nico el 14/12/2026): una sola línea fija arriba que aparece al bajar
 * más allá del encabezado completo, con el logo, las categorías, el buscador, la cuenta y el carrito. En el celular:
 * categorías, logo, buscador y carrito. En la ficha de la compu, mientras se ve la barra de compra fija, le deja el
 * lugar a ella. Oculto, no se puede enfocar ni lo leen los lectores de pantalla.
 */
function EncabezadoCompacto({ categorias, visible }: { categorias: CategoriaPublica[]; visible: boolean }) {
  const celular = useEsCelular();
  const logo = (
    <Link to="/" className="flex shrink-0 items-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Teqo, inicio">
      <img src="/marca/teqo-encendido-fondo-claro.svg" alt="teqo." className={celular ? "h-7 w-auto" : "h-8 w-auto"} />
    </Link>
  );
  return (
    <div
      aria-hidden={!visible || undefined}
      className={cn(
        "fixed inset-x-0 top-0 z-40 border-b border-border bg-card shadow-[0_8px_24px_rgba(0,0,0,0.08)] transition-[transform,visibility] duration-200",
        visible ? "visible translate-y-0" : "invisible -translate-y-full",
      )}
    >
      <div className="container mx-auto flex items-center gap-2 px-4 py-2 md:gap-4">
        {celular ? (
          <>
            <MenuDeCategorias categorias={categorias} compacto />
            {logo}
            <Buscador categorias={categorias} compacto className="min-w-0 flex-1" />
            <AccesoAlCarrito compacto />
          </>
        ) : (
          <>
            {logo}
            <MenuDeCategorias categorias={categorias} compacto />
            <Buscador categorias={categorias} compacto className="min-w-0 flex-1" />
            <AccesoACuenta compacto />
            <AccesoAlCarrito compacto />
          </>
        )}
      </div>
    </div>
  );
}

/** Cuánto hay que bajar, más allá del encabezado completo, para que aparezca el compacto. */
const MARGEN_DEL_COMPACTO = 24;

export function Encabezado() {
  const categorias = useCategoriasConProductos();
  const cabecera = useRef<HTMLElement>(null);
  const [pasado, setPasado] = useState(false);
  // El compacto se arma la primera vez que hace falta: en una visita que no baja no se cargan dos carritos ni dos buscadores.
  const [montado, setMontado] = useState(false);
  const conBarraDeCompra = useBarraDeCompraVisible();
  const celular = useEsCelular();
  const { pathname } = useLocation();

  useEffect(() => {
    let cuadro = 0;
    const medir = () => {
      cuadro = 0;
      setPasado(window.scrollY > (cabecera.current?.offsetHeight ?? 0) + MARGEN_DEL_COMPACTO);
    };
    const alDesplazar = () => {
      if (!cuadro) cuadro = window.requestAnimationFrame(medir);
    };
    medir();
    window.addEventListener("scroll", alDesplazar, { passive: true });
    window.addEventListener("resize", alDesplazar);
    return () => {
      window.removeEventListener("scroll", alDesplazar);
      window.removeEventListener("resize", alDesplazar);
      if (cuadro) window.cancelAnimationFrame(cuadro);
    };
  }, []);

  useEffect(() => {
    if (pasado) setMontado(true);
  }, [pasado]);

  return (
    <>
      {montado && <EncabezadoCompacto categorias={categorias} visible={pasado && !(conBarraDeCompra && !celular)} />}
      <header ref={cabecera} className="relative z-40 bg-card">
        <FranjaDeFiestas />
        <FranjaDeServicio />
        <div className="container mx-auto flex flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-2.5 md:gap-y-3 md:py-3.5">
          <Link to="/" className="flex h-11 shrink-0 items-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Teqo, inicio">
            <img src="/marca/teqo-encendido-fondo-claro.svg" alt="teqo." className="h-10 w-auto" />
          </Link>
          <MenuDeCategorias categorias={categorias} />
          <Buscador categorias={categorias} className="order-last w-full md:order-none md:w-auto md:flex-1" />
          <div className="ml-auto flex items-center gap-3 md:ml-0">
            <Link to="/seguimiento" className="hidden min-h-11 items-center gap-2.5 lg:flex">
              <Package className="h-6 w-6" aria-hidden />
              <span className="flex flex-col leading-tight">
                <span className="text-xs text-muted-foreground">Tu compra</span>
                <span className="text-sm font-bold">Seguila</span>
              </span>
            </Link>
            <AccesoACuenta />
            <AccesoAlCarrito />
          </div>
        </div>
        <NavegacionPorCategoria categorias={categorias} />
        {/* En el inicio las luces ya están en la portada: la guirnalda cuelga solo en las páginas interiores. */}
        {pathname !== "/" && <GuirnaldaDelEncabezado />}
      </header>
    </>
  );
}
