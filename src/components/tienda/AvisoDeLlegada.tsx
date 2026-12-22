import { useId, useState, type FormEvent } from "react";
import { Bell } from "lucide-react";
import { Input } from "@/components/ui/input";
import { pedirAvisoDeLlegada } from "@/lib/tienda/llegadas";
import { cn } from "@/lib/utils";

interface Props {
  productoId: number;
  /**
   * "sin-stock": el producto no se puede comprar y este es el camino principal. "preventa": se puede comprar en
   * preventa y el aviso es para quien prefiere esperar a que tenga stock: va plegado, en una línea.
   */
  variante: "sin-stock" | "preventa";
  /** El producto tiene unidades en camino: lo dice el título. */
  enCamino?: boolean;
}

type Estado = { paso: "formulario"; error: string | null } | { paso: "enviando" } | { paso: "anotado" } | { paso: "hay-stock" };

/**
 * "Avisame cuando llegue" (migración 170). Guarda el email y el producto, nada más. Se mandan como mucho dos correos
 * por pedido de aviso: uno si el producto abre su preventa y otro, el último, cuando tiene stock.
 */
export function AvisoDeLlegada({ productoId, variante, enCamino = false }: Props) {
  const [abierto, setAbierto] = useState(variante === "sin-stock");
  const [email, setEmail] = useState("");
  // Campo trampa: las personas no lo ven ni llegan con el teclado; lo que lo completa es un programa.
  const [sitio, setSitio] = useState("");
  const [estado, setEstado] = useState<Estado>({ paso: "formulario", error: null });
  const idDelCampo = useId();

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (estado.paso === "enviando") return;
    const direccion = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(direccion)) {
      setEstado({ paso: "formulario", error: "Revisá el email: no parece una dirección válida." });
      return;
    }
    setEstado({ paso: "enviando" });
    try {
      const resultado = await pedirAvisoDeLlegada(productoId, direccion, sitio);
      setEstado(resultado === "anotado" ? { paso: "anotado" } : { paso: "hay-stock" });
    } catch (e: unknown) {
      setEstado({ paso: "formulario", error: e instanceof Error ? e.message : "No pudimos anotar el aviso. Probá de nuevo en un rato." });
    }
  }

  if (estado.paso === "anotado") {
    return (
      <p role="status" className="rounded-2xl border border-border bg-secondary px-5 py-4 text-sm">
        <strong className="font-bold">Listo, te avisamos.</strong> Te escribimos a {email.trim()} cuando tenga stock. Las unidades no quedan reservadas.
      </p>
    );
  }
  if (estado.paso === "hay-stock") {
    return (
      <p role="status" className="rounded-2xl border border-border bg-secondary px-5 py-4 text-sm">
        Este producto ya se puede comprar.{" "}
        <button type="button" onClick={() => window.location.reload()} className="font-bold underline">
          Actualizá la página
        </button>{" "}
        para ver el stock.
      </p>
    );
  }

  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)} className="self-start py-1 text-left text-[13px] text-muted-foreground underline hover:text-foreground">
        ¿Preferís esperar a que tenga stock? Avisame cuando llegue
      </button>
    );
  }

  const enviando = estado.paso === "enviando";
  const error = estado.paso === "formulario" ? estado.error : null;
  return (
    <form onSubmit={enviar} noValidate className={cn("flex flex-col gap-3 rounded-2xl border border-border bg-card", variante === "sin-stock" ? "p-5" : "px-4 py-3.5")}>
      <div className="flex items-start gap-2.5">
        <Bell className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <div className="flex flex-col gap-0.5">
          <label htmlFor={idDelCampo} className="text-[15px] font-bold">
            Avisame cuando llegue
          </label>
          <p className="text-[13px] text-muted-foreground">
            {variante === "preventa"
              ? "Dejanos tu email y te escribimos cuando tenga stock para despachar en el momento."
              : enCamino
                ? "Tiene un ingreso en camino. Dejanos tu email y te escribimos cuando se pueda comprar."
                : "Dejanos tu email y te escribimos cuando se pueda comprar."}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Input
          id={idDelCampo}
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="tu@email.com"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (error) setEstado({ paso: "formulario", error: null });
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${idDelCampo}-error` : undefined}
          className="h-11 min-w-0 flex-[1_1_200px]"
        />
        <button
          type="submit"
          disabled={enviando}
          className="h-11 flex-[0_1_auto] rounded-xl bg-foreground px-5 text-sm font-bold text-background hover:bg-foreground/90 disabled:cursor-wait disabled:opacity-70"
        >
          {enviando ? "Anotando" : "Avisarme"}
        </button>
      </div>
      {/* Fuera de la vista y del recorrido con el teclado: solo lo completan los programas que llenan todo. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Sitio web
          <input type="text" name="sitio" tabIndex={-1} autoComplete="off" value={sitio} onChange={(e) => setSitio(e.target.value)} />
        </label>
      </div>
      {error && (
        <p id={`${idDelCampo}-error`} role="alert" className="text-[13px] text-danger">
          {error}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {variante === "preventa"
          ? "Usamos tu email solo para este aviso: un único correo, cuando tenga stock."
          : "Usamos tu email solo para este aviso: como mucho dos correos, uno si se abre la preventa y otro cuando tenga stock."}
      </p>
    </form>
  );
}
