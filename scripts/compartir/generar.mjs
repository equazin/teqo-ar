// Genera las imágenes que acompañan a cada enlace de la tienda cuando se comparte por WhatsApp, por correo o en
// redes (public/compartir): una por página (tarjetas.json) y una por categoría de la base. Miden 1200 × 630 y
// siguen el estilo de los banners oscuros de la tienda. scripts/prerender.mjs las pone en la cabecera de cada
// página; una categoría que todavía no tiene la suya usa la de la categoría que la contiene o la del inicio, que
// es la imagen general del sitio (lleva el logo grande: «marca», con su alto en píxeles, en tarjetas.json).
// Los productos no llevan tarjeta: cada uno se comparte con su foto.
//
// Uso: npm run compartir [-- nombre ...]
//   Sin nombres genera todas y borra las que ya no corresponden a nada; con nombres (ofertas,
//   categoria-monitores), solo esas.
//
// Necesita Playwright con Chromium, que no es dependencia del proyecto (npx playwright install chromium, o un
// entorno que ya lo traiga), y para las categorías VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY, como el prerender.
// Sin esas dos variables genera solo las páginas. Conviene correrlo cuando se suma o se renombra una categoría.
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const aca = dirname(fileURLToPath(import.meta.url));
const raiz = join(aca, "..", "..");
const destino = join(raiz, "public", "compartir");
const ANCHO = 1200;
const ALTO = 630;
const SLUG = /^[a-z0-9][a-z0-9-]{0,120}$/;
/** El titular entra en el cuadrado del centro (630 de lado), por si la vista previa se recorta cuadrada. */
const ANCHO_DEL_TITULAR = 600;
/** Un nombre de categoría de hasta este largo va en un solo renglón. */
const LARGO_DE_UN_RENGLON = 14;
/** Palabras que no cierran un renglón: el corte va antes. */
const NO_CIERRAN_RENGLON = new Set(["y", "e", "o", "u", "a", "de", "del", "la", "el", "los", "las", "en", "con", "sin", "por"]);

const tarjetas = JSON.parse(readFileSync(join(aca, "tarjetas.json"), "utf8"));
const iconos = JSON.parse(readFileSync(join(aca, "iconos.json"), "utf8"));

/** Parte el nombre de una categoría en uno o dos renglones parejos. */
function renglonesDe(nombre) {
  const limpio = String(nombre ?? "").trim().replace(/\s+/g, " ");
  const palabras = limpio.split(" ");
  if (palabras.length === 1 || limpio.length <= LARGO_DE_UN_RENGLON) return [limpio];
  let mejor = null;
  for (let i = 1; i < palabras.length; i += 1) {
    if (NO_CIERRAN_RENGLON.has(palabras[i - 1].toLowerCase())) continue;
    const renglones = [palabras.slice(0, i).join(" "), palabras.slice(i).join(" ")];
    const diferencia = Math.abs(renglones[0].length - renglones[1].length);
    if (!mejor || diferencia < mejor.diferencia) mejor = { renglones, diferencia };
  }
  return mejor ? mejor.renglones : [limpio];
}

const dibujoDe = (nombres) =>
  nombres.map((nombre) => {
    const dibujo = iconos[nombre];
    if (!Array.isArray(dibujo)) throw new Error(`No existe el ícono "${nombre}" en iconos.json.`);
    return dibujo;
  });

/** Las tarjetas de las categorías, con los nombres que tienen hoy en la base. */
async function tarjetasDeCategorias() {
  const url = process.env.VITE_SUPABASE_URL?.trim();
  const clave = process.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (!url || !clave) {
    console.log("[compartir] Sin VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY: se generan solo las páginas.");
    return null;
  }
  const supabase = createClient(url, clave, { auth: { persistSession: false } });
  const { data, error } = await supabase.rpc("tienda_categorias");
  if (error) throw new Error(`No se pudieron leer las categorías: ${error.message}`);
  const categorias = (data ?? []).filter((c) => SLUG.test(c.slug ?? ""));
  const porId = new Map(categorias.map((c) => [Number(c.id), c]));
  const padreDe = (c) => (c.padre_id === null || c.padre_id === undefined ? null : (porId.get(Number(c.padre_id)) ?? null));
  const config = tarjetas.categorias;
  const iconosDe = (c) => {
    for (let actual = c, vueltas = 0; actual && vueltas < 6; actual = padreDe(actual), vueltas += 1) {
      if (config.iconos[actual.slug]) return config.iconos[actual.slug];
    }
    return config.iconos_por_defecto;
  };
  return categorias.map((c) => ({
    archivo: `categoria-${c.slug}`,
    rotulo: padreDe(c)?.nombre ?? config.rotulo_de_las_principales,
    renglones: config.renglones[c.slug] ?? renglonesDe(c.nombre),
    iconos: iconosDe(c),
  }));
}

/** Un archivo del proyecto metido en la página: así la plantilla no depende de dónde se abra. */
const incrustado = (tipo, ...partes) => `data:${tipo};base64,${readFileSync(join(raiz, ...partes)).toString("base64")}`;

const PLANTILLA = `<!doctype html>
<html lang="es-AR">
<head>
<meta charset="utf-8" />
<style>
  @font-face { font-family: "Barlow Condensed"; src: url("${incrustado("font/woff2", "public", "fonts", "BarlowCondensed-800.woff2")}") format("woff2"); font-weight: 800; }
  @font-face { font-family: "DM Sans"; src: url("${incrustado("font/woff2", "public", "fonts", "DMSans-700.woff2")}") format("woff2"); font-weight: 700; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${ANCHO}px; height: ${ALTO}px; overflow: hidden; background: #101114; }
  .lienzo { position: relative; width: ${ANCHO}px; height: ${ALTO}px; overflow: hidden; background: #101114; color: #fff; font-family: "DM Sans", sans-serif; }
  /* La luz roja de los banners oscuros de la tienda: un resplandor abajo y dos líneas finas. */
  .luz { position: absolute; inset: 0; background:
      radial-gradient(620px 300px at 50% 108%, rgba(232, 11, 42, 0.42), rgba(232, 11, 42, 0) 70%),
      radial-gradient(900px 420px at 50% -20%, rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0) 70%); }
  .linea { position: absolute; background: #E80B2A; box-shadow: 0 0 14px 3px rgba(232, 11, 42, 0.75), 0 0 44px 10px rgba(232, 11, 42, 0.35); opacity: 0.9; }
  .linea.horizontal { left: 0; right: 0; top: 548px; height: 2px; }
  .linea.vertical { top: 0; bottom: 0; left: 1112px; width: 2px; }
  .logo { position: absolute; top: 40px; left: 50%; height: 72px; width: auto; transform: translateX(-50%); }
  /* El rótulo, el titular y los íconos van centrados entre el logo y la línea: lo que importa queda en el centro. */
  .contenido { position: absolute; left: 0; right: 0; top: 112px; height: 436px; display: flex; flex-direction: column; align-items: center; justify-content: center; }
  .rotulo { font-weight: 700; font-size: 28px; line-height: 36px; letter-spacing: 0.14em; text-transform: uppercase; color: #E80B2A; white-space: nowrap; }
  h1 { margin-top: 10px; font-family: "Barlow Condensed", sans-serif; font-weight: 800; line-height: 0.94; text-transform: uppercase; text-align: center; letter-spacing: 0.005em; }
  h1 span { display: block; white-space: nowrap; }
  h1 i { display: inline-block; font-style: normal; }
  h1 .rojo { color: #E80B2A; }
  .iconos { margin-top: 30px; display: flex; }
  .iconos svg { display: block; width: 88px; height: 88px; }
  /* La tarjeta del inicio: el logo va grande, dentro del bloque centrado, y no arriba. */
  .marca { display: none; width: auto; margin-bottom: 30px; }
  .con-marca .logo { display: none; }
  .con-marca .contenido { top: 0; height: 548px; }
  .con-marca .marca { display: block; }
  .con-marca h1 { margin-top: 0; }
  .sin-rotulo .rotulo { display: none; }
</style>
</head>
<body>
<div class="lienzo">
  <div class="luz"></div>
  <div class="linea horizontal"></div>
  <div class="linea vertical"></div>
  <img class="logo" src="${incrustado("image/svg+xml", "public", "marca", "teqo-encendido-fondo-oscuro.svg")}" alt="" />
  <div class="contenido">
    <img class="marca" src="${incrustado("image/svg+xml", "public", "marca", "teqo-encendido-fondo-oscuro.svg")}" alt="" />
    <p class="rotulo"></p>
    <h1></h1>
    <div class="iconos"></div>
  </div>
</div>
</body>
</html>`;

/** Corre dentro de la página: escribe la tarjeta y achica el titular hasta que entre. Todo el texto entra como texto. */
async function dibujar({ rotulo, renglones, dibujos, anchoDelTitular, marca }) {
  const SVG = "http://www.w3.org/2000/svg";
  const lienzo = document.querySelector(".lienzo");
  lienzo.classList.toggle("con-marca", marca > 0);
  lienzo.classList.toggle("sin-rotulo", !rotulo);
  if (marca > 0) document.querySelector(".marca").style.height = `${marca}px`;
  const etiqueta = document.querySelector(".rotulo");
  etiqueta.style.fontSize = "";
  etiqueta.textContent = rotulo;
  const titular = document.querySelector("h1");
  titular.replaceChildren(
    ...renglones.map((texto, i) => {
      const renglon = document.createElement("span");
      if (renglones.length > 1 && i === renglones.length - 1) renglon.className = "rojo";
      const palabras = document.createElement("i");
      palabras.textContent = texto;
      renglon.append(palabras);
      return renglon;
    }),
  );
  const fila = document.querySelector(".iconos");
  fila.style.gap = dibujos.length > 3 ? "18px" : "30px";
  fila.replaceChildren(
    ...dibujos.map((formas) => {
      const svg = document.createElementNS(SVG, "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      for (const [clave, valor] of Object.entries({ fill: "none", stroke: "#FFFFFF", "stroke-width": "1.9", "stroke-linecap": "round", "stroke-linejoin": "round" })) {
        svg.setAttribute(clave, valor);
      }
      for (const [etiqueta, atributos] of formas) {
        const forma = document.createElementNS(SVG, etiqueta);
        for (const [clave, valor] of Object.entries(atributos)) forma.setAttribute(clave, String(valor));
        svg.append(forma);
      }
      return svg;
    }),
  );
  // Las fuentes se piden a mano: si no, el titular se mide con una de reemplazo.
  const fuentes = await Promise.all([document.fonts.load('800 94px "Barlow Condensed"'), document.fonts.load('700 24px "DM Sans"')]);
  if (fuentes.some((f) => f.length === 0)) throw new Error("No cargaron las fuentes de la tarjeta.");
  for (const logo of document.querySelectorAll(".logo, .marca")) {
    if (!logo.complete) await logo.decode();
    if (logo.naturalWidth === 0) throw new Error("No cargó el logo de la tarjeta.");
  }
  // Un rótulo largo se achica hasta entrar en el mismo ancho que el titular.
  const anchoDelRotulo = etiqueta.getBoundingClientRect().width;
  if (anchoDelRotulo > anchoDelTitular) etiqueta.style.fontSize = `${Math.floor((28 * anchoDelTitular) / anchoDelRotulo)}px`;
  // Un renglón solo va más grande que dos.
  const [tope, piso] = renglones.length === 1 ? [128, 64] : [94, 56];
  const ancho = () => Math.max(...[...titular.querySelectorAll("i")].map((i) => i.getBoundingClientRect().width));
  let cuerpo = tope;
  titular.style.fontSize = `${cuerpo}px`;
  const medido = ancho();
  if (medido > anchoDelTitular) {
    cuerpo = Math.max(piso, Math.floor((cuerpo * anchoDelTitular) / medido));
    titular.style.fontSize = `${cuerpo}px`;
  }
  return { cuerpo, ancho: Math.round(ancho()), rotulo: Math.round(etiqueta.getBoundingClientRect().width) };
}

async function main() {
  let chromium;
  try {
    ({ chromium } = createRequire(import.meta.url)("playwright"));
  } catch {
    console.error("[compartir] Falta Playwright: instalalo con «npm install --no-save playwright && npx playwright install chromium» y volvé a correr.");
    process.exitCode = 1;
    return;
  }
  const pedidas = new Set(process.argv.slice(2));
  const deCategorias = await tarjetasDeCategorias();
  const todas = [...tarjetas.paginas, ...(deCategorias ?? [])];
  const lista = pedidas.size > 0 ? todas.filter((t) => pedidas.has(t.archivo)) : todas;
  for (const nombre of pedidas) if (!todas.some((t) => t.archivo === nombre)) console.log(`[compartir] No hay una tarjeta llamada "${nombre}".`);
  mkdirSync(destino, { recursive: true });

  const navegador = await chromium.launch();
  try {
    const pagina = await navegador.newPage({ viewport: { width: ANCHO, height: ALTO }, deviceScaleFactor: 1 });
    await pagina.setContent(PLANTILLA, { waitUntil: "load" });
    for (const tarjeta of lista) {
      if (!SLUG.test(tarjeta.archivo)) throw new Error(`Nombre de archivo no válido: ${tarjeta.archivo}`);
      const medidas = await pagina.evaluate(dibujar, {
        rotulo: tarjeta.rotulo,
        renglones: tarjeta.renglones,
        dibujos: dibujoDe(tarjeta.iconos),
        anchoDelTitular: ANCHO_DEL_TITULAR,
        marca: Number(tarjeta.marca) || 0,
      });
      await pagina.screenshot({ path: join(destino, `${tarjeta.archivo}.jpg`), type: "jpeg", quality: 92 });
      console.log(`[compartir] ${tarjeta.archivo}.jpg · ${tarjeta.renglones.join(" / ")} · ${medidas.cuerpo} px, ${medidas.ancho} de ancho, rótulo de ${medidas.rotulo}`);
    }
  } finally {
    await navegador.close();
  }
  // Con todo generado y las categorías leídas, lo que sobra es de una página o de una categoría que ya no existe.
  if (pedidas.size === 0 && deCategorias) {
    const vigentes = new Set(todas.map((t) => `${t.archivo}.jpg`));
    for (const archivo of readdirSync(destino)) {
      if (!archivo.endsWith(".jpg") || vigentes.has(archivo)) continue;
      rmSync(join(destino, archivo));
      console.log(`[compartir] ${archivo} ya no corresponde a nada: borrada.`);
    }
  }
  console.log(`[compartir] ${lista.length} imágenes en public/compartir.`);
}

main().catch((e) => {
  console.error("[compartir] Falló:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
