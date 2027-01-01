import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SurfaceCard } from "@/components/ui/surface-card";
import { guardarEnvios, obtenerEnvios, type ConfiguracionDeRetiro } from "@/lib/api/envios";

const VACIO: ConfiguracionDeRetiro = { activo: false, direccion: "", horario: "", indicaciones: "" };

/**
 * Configuración › Envíos: el retiro en el local. Encendido y con la dirección y el horario cargados, la compra lo ofrece
 * al principio del paso de envío, sin cargo y sin pedir la dirección de quien compra. Vale para toda la tienda: lo que
 * despacha directo un mayorista se le pide con entrega en el local. Quien compra pasa a retirar recién con el aviso de
 * pedido listo, que sale por email al marcar la compra como lista para retirar.
 */
export function RetiroEnElLocal() {
  const [retiro, setRetiro] = useState<ConfiguracionDeRetiro | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let cancelado = false;
    obtenerEnvios()
      .then((estado) => {
        if (!cancelado) setRetiro({ ...VACIO, ...(estado.retiro ?? {}) });
      })
      .catch((e: unknown) => {
        if (!cancelado) setError(e instanceof Error ? e.message : "No se pudo leer el retiro en el local.");
      });
    return () => {
      cancelado = true;
    };
  }, []);

  async function guardar(evento: FormEvent) {
    evento.preventDefault();
    if (!retiro) return;
    const limpio: ConfiguracionDeRetiro = {
      activo: retiro.activo,
      direccion: retiro.direccion.trim(),
      horario: retiro.horario.trim(),
      indicaciones: retiro.indicaciones.trim(),
    };
    if (limpio.activo && (!limpio.direccion || !limpio.horario)) return void toast.error("Para activar el retiro en el local cargá la dirección y el horario.");
    setGuardando(true);
    try {
      const estado = await guardarEnvios({ retiro: limpio });
      setRetiro({ ...VACIO, ...(estado.retiro ?? limpio) });
      toast.success(limpio.activo ? "Retiro en el local activado" : "Retiro en el local guardado, sin activar");
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setGuardando(false);
    }
  }

  if (error) return <SurfaceCard className="text-sm text-danger lg:col-span-2">{error}</SurfaceCard>;
  if (!retiro) return null;

  return (
    <SurfaceCard className="space-y-4 lg:col-span-2">
      <div>
        <h2 className="text-lg font-bold">Retiro en el local</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Con el retiro activado, la compra ofrece pasar a buscar el pedido por el local, sin cargo y sin pedir dirección. A quien compra se le
          aclara que pase recién cuando le llegue el aviso de pedido listo: ese aviso sale por email cuando marcás la compra como lista para
          retirar. Vale para todos los productos. Lo que despacha New Bytes llega primero a tu local, con los datos de Recibir en el local.
        </p>
      </div>
      <form onSubmit={guardar} className="space-y-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={retiro.activo} onChange={(e) => setRetiro({ ...retiro, activo: e.target.checked })} />
          Ofrecer el retiro en el local
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Dirección del local</span>
          <Input value={retiro.direccion} onChange={(e) => setRetiro({ ...retiro, direccion: e.target.value })} maxLength={160} placeholder="Calle, número y localidad" />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Días y horario de retiro</span>
          <Input value={retiro.horario} onChange={(e) => setRetiro({ ...retiro, horario: e.target.value })} maxLength={160} placeholder="Qué días y en qué horario se retira" />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Indicaciones (opcional)</span>
          <Input
            value={retiro.indicaciones}
            onChange={(e) => setRetiro({ ...retiro, indicaciones: e.target.value })}
            maxLength={300}
            placeholder="Qué hay que llevar o por dónde se entra"
          />
        </label>
        <Button type="submit" disabled={guardando}>
          Guardar
        </Button>
      </form>
    </SurfaceCard>
  );
}
