import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { decidirCookies, escucharAvisoDeCookies, iniciarMedicion, permisoDeCookies } from "@/lib/tienda/medicion";

/**
 * El aviso de cookies: Google y Meta arrancan activos y acá se pueden rechazar. Aparece la primera vez y cuando se elige "Cookies"
 * en el pie. Aceptar y rechazar pesan lo mismo, y rechazar no cambia nada en la compra. En el celular va con letra y
 * botones más chicos para tapar menos pantalla, y publica su alto en `--alto-del-aviso-de-cookies`: la barra de
 * compra de la ficha se apoya encima en vez de quedar tapada.
 */
export function AvisoDeCookies() {
  const [abierto, setAbierto] = useState(() => permisoDeCookies() === null);

  const aviso = useRef<HTMLDivElement>(null);

  useEffect(() => {
    iniciarMedicion();
    return escucharAvisoDeCookies(() => setAbierto(true));
  }, []);

  useEffect(() => {
    const elemento = aviso.current;
    const raiz = document.documentElement;
    if (!abierto || !elemento) return;
    const medir = () => raiz.style.setProperty("--alto-del-aviso-de-cookies", `${Math.round(elemento.getBoundingClientRect().height)}px`);
    medir();
    const observador = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(medir);
    observador?.observe(elemento);
    return () => {
      observador?.disconnect();
      raiz.style.removeProperty("--alto-del-aviso-de-cookies");
    };
  }, [abierto]);

  if (!abierto) return null;

  function decidir(acepta: boolean) {
    setAbierto(false);
    decidirCookies(acepta);
  }

  return (
    <div ref={aviso} role="dialog" aria-label="Cookies" className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] shadow-[0_-12px_32px_rgba(0,0,0,0.12)]">
      <div className="container mx-auto flex flex-col gap-2.5 px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-6 md:py-4">
        <p className="text-xs leading-snug text-muted-foreground md:text-sm md:leading-relaxed">
          Usamos cookies de Google y Meta para medir las visitas y mostrar mejor nuestra publicidad. Ya están activas; si no querés, podés rechazarlas. Las que necesita
          la tienda para funcionar van siempre. Más detalles en la{" "}
          <Link to="/privacidad" className="-my-2.5 py-2.5 text-foreground underline">
            política de privacidad
          </Link>
          .
        </p>
        <div className="grid shrink-0 grid-cols-2 gap-2 md:flex">
          <Button variant="outline" className="h-9 md:h-11" onClick={() => decidir(false)}>
            Rechazar
          </Button>
          <Button variant="outline" className="h-9 md:h-11" onClick={() => decidir(true)}>
            Aceptar
          </Button>
        </div>
      </div>
    </div>
  );
}
