import { useEffect, useRef } from "react";

/**
 * Las pestañas del panel quedan montadas aunque no se vean (KeepAliveTab), así que leen sus datos una sola vez. Con
 * esto, cada vez que se vuelve a una pestaña se llama a `alVolver`, para leer de nuevo lo que pudo cambiar en otra
 * pantalla (por ejemplo, una transferencia confirmada desde Pedidos). La primera vez no avisa: esa lectura ya la hace
 * la pestaña al montarse.
 */
export function useAlVolverALaPestana(activa: boolean, alVolver: () => void): void {
  const yaEstuvo = useRef(false);
  const ultimo = useRef(alVolver);
  useEffect(() => {
    ultimo.current = alVolver;
  });
  useEffect(() => {
    if (!activa) return;
    if (!yaEstuvo.current) {
      yaEstuvo.current = true;
      return;
    }
    ultimo.current();
  }, [activa]);
}
