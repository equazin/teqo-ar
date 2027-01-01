import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SurfaceCard } from "@/components/ui/surface-card";
import { guardarEnvios, obtenerEnvios, type EntregaEnLocal } from "@/lib/api/envios";
import { PROVINCIAS } from "@/lib/tienda/envios";

const VACIA: EntregaEnLocal = { recibe: "", email: "", telefono: "", calle: "", numero: "", piso: "", codigo_postal: "", localidad: "", provincia: "" };

const CAMPOS: Array<{ campo: Exclude<keyof EntregaEnLocal, "provincia">; nombre: string; largo: number; tipo?: "email" | "tel"; ayuda?: string }> = [
  { campo: "recibe", nombre: "Quién recibe", largo: 120, ayuda: "El nombre que va en el bulto" },
  { campo: "email", nombre: "Email para New Bytes", largo: 160, tipo: "email" },
  { campo: "telefono", nombre: "Teléfono", largo: 30, tipo: "tel" },
  { campo: "calle", nombre: "Calle", largo: 100 },
  { campo: "numero", nombre: "Número", largo: 12 },
  { campo: "piso", nombre: "Piso, departamento o local (opcional)", largo: 40 },
  { campo: "codigo_postal", nombre: "Código postal", largo: 4, ayuda: "4 números" },
  { campo: "localidad", nombre: "Localidad", largo: 80 },
];

/**
 * Configuración › Envíos: a dónde manda New Bytes los productos de una compra con retiro en el local. Con estos datos,
 * Pedir a New Bytes arma la compra con entrega en el local. Quien compra no los ve.
 */
export function RecibirEnElLocal() {
  const [entrega, setEntrega] = useState<EntregaEnLocal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let cancelado = false;
    obtenerEnvios()
      .then((estado) => {
        if (!cancelado) setEntrega({ ...VACIA, ...(estado.entrega ?? {}) });
      })
      .catch((e: unknown) => {
        if (!cancelado) setError(e instanceof Error ? e.message : "No se pudieron leer los datos para recibir en el local.");
      });
    return () => {
      cancelado = true;
    };
  }, []);

  async function guardar(evento: FormEvent) {
    evento.preventDefault();
    if (!entrega) return;
    setGuardando(true);
    try {
      const estado = await guardarEnvios({ entrega });
      setEntrega({ ...VACIA, ...(estado.entrega ?? entrega) });
      toast.success("Datos para recibir en el local guardados");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setGuardando(false);
    }
  }

  if (error) return <SurfaceCard className="text-sm text-danger lg:col-span-2">{error}</SurfaceCard>;
  if (!entrega) return null;

  return (
    <SurfaceCard className="space-y-4 lg:col-span-2">
      <div>
        <h2 className="text-lg font-bold">Recibir en el local</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          A dónde manda New Bytes los productos de una compra con retiro. Con estos datos, el botón Pedir a New Bytes arma la compra con entrega en
          tu local. Quien compra no los ve: lo que se le muestra es lo de Retiro en el local.
        </p>
      </div>
      <form onSubmit={guardar} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {CAMPOS.map(({ campo, nombre, largo, tipo, ayuda }) => (
            <label key={campo} className="block space-y-1 text-sm">
              <span className="font-medium">{nombre}</span>
              <Input
                type={tipo ?? "text"}
                inputMode={campo === "codigo_postal" ? "numeric" : undefined}
                value={entrega[campo]}
                onChange={(e) => setEntrega({ ...entrega, [campo]: e.target.value })}
                maxLength={largo}
                placeholder={ayuda}
              />
            </label>
          ))}
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Provincia</span>
            <select
              value={entrega.provincia}
              onChange={(e) => setEntrega({ ...entrega, provincia: e.target.value })}
              className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm"
            >
              <option value="">Elegí la provincia</option>
              {PROVINCIAS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Button type="submit" disabled={guardando}>
          Guardar
        </Button>
      </form>
    </SurfaceCard>
  );
}
