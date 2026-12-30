import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AJUSTES_POR_DEFECTO, OPCIONES_DE_CUOTAS, PUBLICACION_EN_MERCADOLIBRE, SUCURSALES_DE_AIR, TAREA_DE_LA_BASE } from "../../api/_shared/mercadolibreReglas";

/**
 * Vitest no llega a la base: que nada quede abierto lo garantiza la comprobación del final de la 183. Esta prueba lee
 * el texto y exige que cada tabla y cada función que crea lleve su cierre, y que lo que la base y el código dicen dos
 * veces (opciones, valores iniciales) sea lo mismo.
 */

const CARPETA = join(process.cwd(), "supabase", "migrations");
const NOMBRE = "183_mercadolibre_conexion_y_ganancia.sql";
const SQL = readFileSync(join(CARPETA, NOMBRE), "utf8");
/** Sin los comentarios: un REVOKE comentado no cierra nada. */
const CODIGO = SQL.replace(/--.*$/gm, "");
const TABLAS = ["mercadolibre_cuenta", "mercadolibre_intentos", "mercadolibre_ajustes", "mercadolibre_productos"];
const FUNCIONES = ["mercadolibre_tomar_turno", "mercadolibre_guardar_tokens", "mercadolibre_soltar_turno", "mercadolibre_marcar_caida", "mercadolibre_usar_intento", "mercadolibre_mantener_correr"];

interface Funcion {
  nombre: string;
  /** Los tipos de los argumentos, como los nombra un GRANT. */
  tipos: string;
  /** Lo que va entre los argumentos y el cuerpo: lenguaje, seguridad y search_path. */
  cabecera: string;
  cuerpo: string;
}

const funciones: Funcion[] = [...CODIGO.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\s*\(([^)]*)\)([\s\S]*?)AS \$\$([\s\S]*?)\$\$;/g)].map(([, nombre, argumentos, cabecera, cuerpo]) => ({
  nombre,
  tipos: argumentos
    .split(",")
    .map((a) => a.trim().split(/\s+/)[1] ?? "")
    .filter(Boolean)
    .join(", "),
  cabecera,
  cuerpo,
}));
const funcion = (nombre: string): Funcion => {
  const f = funciones.find((g) => g.nombre === nombre);
  if (!f) throw new Error(`no está ${nombre}`);
  return f;
};
const tabla = (nombre: string): string => CODIGO.match(new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${nombre} \\(([\\s\\S]*?)\\n\\);`))?.[1] ?? "";

describe("la migración 183", () => {
  it("es la única con ese número", () => {
    expect(readdirSync(CARPETA).filter((archivo) => archivo.startsWith("183"))).toEqual([NOMBRE]);
  });

  it("crea las cuatro tablas y las seis funciones, y la prueba las ve a todas", () => {
    expect([...CODIGO.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map((m) => m[1])).toEqual(TABLAS);
    expect(funciones.map((f) => f.nombre)).toEqual(FUNCIONES);
    expect(CODIGO.match(/CREATE\s+(OR REPLACE\s+)?FUNCTION/g)).toHaveLength(FUNCIONES.length);
    expect(CODIGO.match(/CREATE TABLE/g)).toHaveLength(TABLAS.length);
  });

  it.each(TABLAS)("%s queda solo para el servidor", (nombre) => {
    expect(CODIGO).toContain(`ALTER TABLE public.${nombre} ENABLE ROW LEVEL SECURITY;`);
    expect(CODIGO).toContain(`REVOKE ALL ON public.${nombre} FROM PUBLIC, anon, authenticated;`);
    expect(CODIGO).toContain(`GRANT ALL ON public.${nombre} TO service_role;`);
  });

  it.each(FUNCIONES)("%s lleva su REVOKE y su GRANT, y ningún otro permiso", (nombre) => {
    const { tipos, cabecera } = funcion(nombre);
    const firma = `public.${nombre}(${tipos})`;
    expect(CODIGO).toContain(`REVOKE ALL ON FUNCTION ${firma} FROM PUBLIC, anon, authenticated;`);
    expect(CODIGO).toContain(`GRANT EXECUTE ON FUNCTION ${firma} TO service_role;`);
    // La comprobación del final también la nombra, con la misma firma.
    expect(CODIGO).toContain(`'${firma}'`);
    expect(cabecera).toMatch(/SET search_path (=|TO) '?public'?/);
    expect(cabecera).toContain(nombre === "mercadolibre_mantener_correr" ? "SECURITY DEFINER" : "SECURITY INVOKER");
  });

  it("no abre nada a visitantes ni a cuentas de cliente, y no crea políticas ni vistas", () => {
    for (const [grant] of CODIGO.matchAll(/^GRANT [^;]*;/gm)) expect(grant).toMatch(/ TO service_role;$/);
    expect(CODIGO).not.toMatch(/CREATE POLICY|CREATE (OR REPLACE )?VIEW/);
  });

  it("el turno de renovación dura 30 segundos y solo quien lo tiene guarda o marca", () => {
    expect(funcion("mercadolibre_tomar_turno").cuerpo).toContain("interval '30 seconds'");
    for (const nombre of ["mercadolibre_guardar_tokens", "mercadolibre_soltar_turno", "mercadolibre_marcar_caida"]) expect(funcion(nombre).cuerpo).toContain("turno_de_renovacion = p_turno");
    expect(funcion("mercadolibre_marcar_caida").cuerpo).toContain("renovacion_cifrada = p_renovacion_cifrada");
  });

  it("el intento sirve una sola vez, a quien lo pidió y sin vencer, en una sola sentencia", () => {
    const { cuerpo } = funcion("mercadolibre_usar_intento");
    for (const condicion of ["valor = p_valor", "usuario_id = p_usuario", "usado_en IS NULL", "vence_en > now()"]) expect(cuerpo).toContain(condicion);
    expect(cuerpo.match(/;/g)).toHaveLength(1);
  });

  it("la tarea diaria llama a mantener con una clave de un solo uso y no lleva ningún dato", () => {
    const { cuerpo } = funcion("mercadolibre_mantener_correr");
    expect(cuerpo).toContain(`INSERT INTO tienda_llamadas (tarea) VALUES ('${TAREA_DE_LA_BASE}')`);
    expect(cuerpo).toContain("/api/tienda?modulo=mercadolibre&recurso=mantener'");
    expect(cuerpo).toContain("'x-teqo-llamada', v_clave");
    expect(CODIGO).toMatch(/cron\.schedule\('tienda-mercadolibre', '\d+ \d+ \* \* \*'/);
  });

  it("los valores iniciales de los ajustes son los del código, con la publicidad en 0", () => {
    const columnas = tabla("mercadolibre_ajustes");
    for (const [clave, valor] of Object.entries(AJUSTES_POR_DEFECTO)) {
      const inicial = columnas.match(new RegExp(`^\\s*${clave}\\s.*?DEFAULT (\\S+)`, "m"))?.[1];
      expect([clave, inicial]).toEqual([clave, typeof valor === "string" ? `'${valor}'` : String(valor)]);
    }
    expect(AJUSTES_POR_DEFECTO.publicidad_pct).toBe(0);
  });

  it("las cuotas de cada tipo y los depósitos son los del código", () => {
    const lista = (valores: readonly string[]) => valores.map((v) => `'${v}'`).join(", ");
    const productos = tabla("mercadolibre_productos");
    expect(productos).toContain(`opcion_de_cuotas IN (${lista(OPCIONES_DE_CUOTAS)})`);
    for (const tipo of ["clasica", "premium"] as const) {
      expect(productos).toContain(`tipo_de_publicacion = '${tipo}' AND opcion_de_cuotas IN (${lista(OPCIONES_DE_CUOTAS.filter((o) => PUBLICACION_EN_MERCADOLIBRE[o].tipo === tipo))})`);
    }
    expect(tabla("mercadolibre_ajustes")).toContain(`sucursal_de_retiro IN (${lista(SUCURSALES_DE_AIR)})`);
  });

  it("el precio sugerido se guarda aparte de la lectura del precio elegido", () => {
    expect(tabla("mercadolibre_productos")).toContain("sugerencia          jsonb CHECK (sugerencia IS NULL OR jsonb_typeof(sugerencia) = 'object')");
  });

  it("suma las tres columnas de product_suppliers sin valor inicial: en nulo quieren decir que falta leer AIR", () => {
    for (const columna of ["stock_por_deposito", "impuesto_interno", "impuesto_interno_alicuota"]) {
      const alta = CODIGO.match(new RegExp(`ALTER TABLE public\\.product_suppliers ADD COLUMN IF NOT EXISTS ${columna} [^;]*;`))?.[0] ?? "";
      expect(alta).not.toBe("");
      expect(alta).not.toMatch(/DEFAULT|NOT NULL/);
    }
  });
});
