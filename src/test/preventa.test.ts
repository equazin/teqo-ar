import { describe, expect, it } from "vitest";
import { avisoDeLlegadaHTML } from "../../api/_shared/plantillas";
import { aceptaLaFecha, esFecha, evaluarLinea, fechaCorta, fechaDelPedido, fechaLarga, fraseDeDespacho, hoyEnArgentina } from "../../api/_shared/preventa";
import { avisoDeLlegadaSchema, tokenDeAvisoSchema } from "../../api/_shared/schemas";

describe("Preventa: fechas", () => {
  it("reconoce solo fechas de calendario que existen", () => {
    expect(esFecha("2027-01-15")).toBe(true);
    expect(esFecha("2027-02-30")).toBe(false);
    expect(esFecha("2027-1-5")).toBe(false);
    expect(esFecha("15/01/2027")).toBe(false);
    expect(esFecha(null)).toBe(false);
    expect(esFecha(20270115)).toBe(false);
  });

  it("escribe la fecha sin correrla de día", () => {
    expect(fechaLarga("2027-01-15")).toBe("15 de enero de 2027");
    expect(fechaLarga("2027-03-01")).toBe("1 de marzo de 2027");
    expect(fechaCorta("2026-12-31")).toBe("31 de diciembre");
    expect(fraseDeDespacho("2027-01-15")).toBe("Se despacha desde el 15 de enero de 2027.");
    // Lo que no es una fecha no se inventa.
    expect(fechaLarga("pronto")).toBe("pronto");
  });

  it("el día de hoy es el de la Argentina, no el del servidor", () => {
    // Las 02:30 UTC del 23 todavía son las 23:30 del 22 en Buenos Aires.
    expect(hoyEnArgentina(new Date("2026-12-23T02:30:00Z"))).toBe("2026-12-22");
    expect(hoyEnArgentina(new Date("2026-12-23T03:00:00Z"))).toBe("2026-12-23");
  });
});

describe("Preventa: si una línea se puede vender", () => {
  const preventa = { disponible: 5, fecha: "2027-01-15" };

  it("con stock se vende el stock, haya o no preventa cargada", () => {
    expect(evaluarLinea(2, 3, 0, null)).toEqual({ ok: true, preventa: null });
    expect(evaluarLinea(3, 5, 2, preventa)).toEqual({ ok: true, preventa: null });
  });

  it("mientras queda stock no se mezcla con la preventa", () => {
    // Quedan 2 y pide 3: no alcanza, aunque haya 5 en preventa.
    expect(evaluarLinea(3, 2, 0, preventa)).toEqual({ ok: false, enPreventa: false, quedan: 2 });
  });

  it("sin stock, sale de la preventa con su fecha", () => {
    expect(evaluarLinea(5, 0, 0, preventa)).toEqual({ ok: true, preventa: "2027-01-15" });
    expect(evaluarLinea(1, 4, 4, preventa)).toEqual({ ok: true, preventa: "2027-01-15" });
    // Vendido por encima del stock (preventas anteriores): la base ya descontó eso de lo disponible.
    expect(evaluarLinea(2, 0, 3, { disponible: 2, fecha: "2027-01-15" })).toEqual({ ok: true, preventa: "2027-01-15" });
  });

  it("no vende más unidades que las que quedan en preventa", () => {
    expect(evaluarLinea(6, 0, 0, preventa)).toEqual({ ok: false, enPreventa: true, quedan: 5 });
  });

  it("sin stock ni preventa, no se vende", () => {
    expect(evaluarLinea(1, 0, 0, null)).toEqual({ ok: false, enPreventa: false, quedan: 0 });
    expect(evaluarLinea(1, 0, 2, undefined)).toEqual({ ok: false, enPreventa: false, quedan: 0 });
    expect(evaluarLinea(1, 0, 0, { disponible: 0, fecha: "2027-01-15" })).toEqual({ ok: false, enPreventa: false, quedan: 0 });
  });
});

describe("Preventa: la fecha del pedido y lo que aceptó el comprador", () => {
  it("el pedido se despacha desde la fecha más lejana de sus líneas", () => {
    expect(fechaDelPedido([null, "2027-01-15", undefined, "2027-02-01", "2027-01-20"])).toBe("2027-02-01");
    expect(fechaDelPedido([null, undefined])).toBeNull();
    expect(fechaDelPedido([])).toBeNull();
    expect(fechaDelPedido(["no es fecha"])).toBeNull();
  });

  it("una compra sin preventa no necesita aceptar nada", () => {
    expect(aceptaLaFecha(undefined, null)).toBe(true);
    expect(aceptaLaFecha("2027-01-15", null)).toBe(true);
  });

  it("con preventa hace falta haber aceptado esa fecha o una posterior", () => {
    expect(aceptaLaFecha("2027-01-15", "2027-01-15")).toBe(true);
    expect(aceptaLaFecha("2027-02-01", "2027-01-15")).toBe(true);
    expect(aceptaLaFecha("2027-01-10", "2027-01-15")).toBe(false);
    expect(aceptaLaFecha(undefined, "2027-01-15")).toBe(false);
    expect(aceptaLaFecha(true, "2027-01-15")).toBe(false);
    expect(aceptaLaFecha("mañana", "2027-01-15")).toBe(false);
  });
});

describe("Avisos de llegada: lo que entra y lo que sale", () => {
  it("valida el pedido de aviso y normaliza el email", () => {
    expect(avisoDeLlegadaSchema.parse({ product_id: "12", email: "  Ana@Ejemplo.com " })).toEqual({ product_id: 12, email: "ana@ejemplo.com" });
    expect(avisoDeLlegadaSchema.safeParse({ product_id: 12, email: "ana" }).success).toBe(false);
    expect(avisoDeLlegadaSchema.safeParse({ product_id: 0, email: "ana@ejemplo.com" }).success).toBe(false);
    expect(avisoDeLlegadaSchema.safeParse({ product_id: 9_999_999_999, email: "ana@ejemplo.com" }).success).toBe(false);
    expect(tokenDeAvisoSchema.safeParse("a".repeat(64)).success).toBe(true);
    expect(tokenDeAvisoSchema.safeParse("a".repeat(48)).success).toBe(false);
    expect(tokenDeAvisoSchema.safeParse(`${"a".repeat(63)}'`).success).toBe(false);
  });

  // El único signo de exclamación permitido es el de la primera línea del documento.
  const sinEncabezado = (html: string) => html.replace("<!doctype html>", "");
  const producto = { producto: 'Monitor 27" <Gamer> & Cía', imagen: "https://ejemplo.com/foto.jpg", enlace: "https://teqo.com.ar/monitores/monitor-27" };

  it("el aviso de stock no promete reserva ni muestra precio, y es el último", () => {
    const html = avisoDeLlegadaHTML({ ...producto, tipo: "stock", preventaFecha: null, enlaceDeBaja: null });
    expect(html).toContain("Ya tiene stock");
    expect(html).toContain("Monitor 27&quot; &lt;Gamer&gt; &amp; Cía");
    expect(html).not.toContain("<Gamer>");
    expect(html).toContain('href="https://teqo.com.ar/monitores/monitor-27"');
    expect(html).toContain("no quedan reservadas");
    expect(html).toContain("Es el último aviso por este producto");
    expect(html).not.toContain("$");
    expect(html).not.toContain("preventa");
    expect(sinEncabezado(html)).not.toMatch(/[¡!]/);
  });

  it("el aviso de preventa dice desde cuándo se despacha y deja cancelar el de stock", () => {
    const html = avisoDeLlegadaHTML({ ...producto, tipo: "preventa", preventaFecha: "2027-01-15", enlaceDeBaja: `${producto.enlace}?cancelar-aviso=${"b".repeat(64)}` });
    expect(html).toContain("Ya se puede comprar en preventa");
    expect(html).toContain("Se despacha desde el 15 de enero de 2027.");
    expect(html).toContain(`cancelar-aviso=${"b".repeat(64)}`);
    expect(html).toContain("Cuando tenga stock te avisamos una vez más.");
    expect(html).not.toContain("$");
    expect(sinEncabezado(html)).not.toMatch(/[¡!]/);
  });

  it("no muestra una foto que no sea una dirección https limpia", () => {
    for (const imagen of [null, "http://ejemplo.com/foto.jpg", 'https://ejemplo.com/a.jpg" onerror="x', "javascript:alert(1)", "https://ejemplo.com/a b.jpg"]) {
      expect(avisoDeLlegadaHTML({ ...producto, imagen, tipo: "stock", preventaFecha: null, enlaceDeBaja: null })).not.toContain("<img");
    }
    expect(avisoDeLlegadaHTML({ ...producto, tipo: "stock", preventaFecha: null, enlaceDeBaja: null })).toContain('<img src="https://ejemplo.com/foto.jpg"');
  });
});
