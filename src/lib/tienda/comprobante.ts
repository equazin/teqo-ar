/**
 * Prepara el comprobante de transferencia que elige quien compró, antes de mandarlo: un PDF va como está y una foto
 * pesada (la cámara del celular saca varias de más de 3 MB) se achica en el navegador, para que cargarla no falle.
 */

/** Lo más que acepta el servidor por comprobante. */
const PESO_MAXIMO = 3 * 1024 * 1024;
/** Una imagen de uno de estos tipos y hasta este peso va como está, sin tocarla. */
const TIPOS_DE_IMAGEN = ["image/jpeg", "image/png", "image/webp"];
const PESO_SIN_ACHICAR = 1.5 * 1024 * 1024;
/** Alcanza para leer un comprobante sin esfuerzo. */
const LADO_MAXIMO = 2000;

const NO_SE_PUDO_LEER = "No pudimos leer ese archivo. Elegí una foto, una captura de pantalla o el PDF del comprobante.";

function leerEnBase64(archivo: Blob): Promise<string> {
  return new Promise((resolver, rechazar) => {
    const lector = new FileReader();
    lector.onload = () => resolver(String(lector.result).replace(/^data:[^;,]*;base64,/, ""));
    lector.onerror = () => rechazar(new Error(NO_SE_PUDO_LEER));
    lector.readAsDataURL(archivo);
  });
}

/** La pasa a JPG, con el lado más largo de hasta 2000 px. Falla si el navegador no puede abrir la imagen. */
async function achicar(archivo: Blob): Promise<Blob> {
  const direccion = URL.createObjectURL(archivo);
  try {
    const imagen = await new Promise<HTMLImageElement>((resolver, rechazar) => {
      const etiqueta = new Image();
      etiqueta.onload = () => resolver(etiqueta);
      etiqueta.onerror = () => rechazar(new Error(NO_SE_PUDO_LEER));
      etiqueta.src = direccion;
    });
    const mayor = Math.max(imagen.naturalWidth, imagen.naturalHeight);
    if (!mayor) throw new Error(NO_SE_PUDO_LEER);
    const escala = Math.min(1, LADO_MAXIMO / mayor);
    const lienzo = document.createElement("canvas");
    lienzo.width = Math.max(1, Math.round(imagen.naturalWidth * escala));
    lienzo.height = Math.max(1, Math.round(imagen.naturalHeight * escala));
    const contexto = lienzo.getContext("2d");
    if (!contexto) throw new Error(NO_SE_PUDO_LEER);
    // Fondo blanco: una captura con transparencia no queda negra al pasar a JPG.
    contexto.fillStyle = "#ffffff";
    contexto.fillRect(0, 0, lienzo.width, lienzo.height);
    contexto.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
    return await new Promise<Blob>((resolver, rechazar) => {
      lienzo.toBlob((resultado) => (resultado ? resolver(resultado) : rechazar(new Error(NO_SE_PUDO_LEER))), "image/jpeg", 0.85);
    });
  } finally {
    URL.revokeObjectURL(direccion);
  }
}

/** El archivo listo para mandar, en base64. Tira un error con el mensaje para mostrar si no sirve. */
export async function prepararComprobante(archivo: File): Promise<string> {
  const esPdf = archivo.type === "application/pdf" || /\.pdf$/i.test(archivo.name);
  if (esPdf) {
    if (archivo.size > PESO_MAXIMO) throw new Error("El PDF pesa más de 3 MB. Probá con una captura de pantalla del comprobante.");
    return leerEnBase64(archivo);
  }
  const vaComoEsta = TIPOS_DE_IMAGEN.includes(archivo.type) && archivo.size <= PESO_SIN_ACHICAR;
  const lista = vaComoEsta ? archivo : await achicar(archivo);
  if (lista.size > PESO_MAXIMO) throw new Error("La imagen pesa más de 3 MB. Probá con una captura de pantalla del comprobante.");
  return leerEnBase64(lista);
}
