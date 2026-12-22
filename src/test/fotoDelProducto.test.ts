import { describe, expect, it } from "vitest";
import { esErrorDeSinFoto, esFotoReal, fotoParaGuardar, mensajeAlPublicar, nombresParaAviso, tieneFoto } from "@/lib/tienda/fotoDelProducto";

// Los mismos casos con los que se probó la función de la base (migración 164): las dos cuentas tienen que coincidir.
describe("qué cuenta como foto", () => {
  it.each([
    [null, false],
    [undefined, false],
    ["", false],
    ["   ", false],
    ["/placeholder.png", false],
    ["/placeholder.svg", false],
    ["https://x.com/img/Placeholder.PNG?v=2", false],
    ["https://x.com/placeholder-grande.jpg#a", false],
    ["https://teqo.com.ar/fotos/a/1.jpg", true],
    ["/fotos/a/1.jpg", true],
    ["https://x.com/placeholder/foto-real.jpg", true],
    ["https://x.com/a.jpg?placeholder=1", true],
    [42, false],
    [{ url: "https://x.com/a.jpg" }, false],
  ])("%j → %s", (url, esperado) => {
    expect(esFotoReal(url)).toBe(esperado);
  });

  it.each([
    ["", [], false],
    [null, null, false],
    ["", {}, false],
    ["", "x.jpg", false],
    ["", [1, null, { a: 1 }], false],
    ["", ["/placeholder.png", ""], false],
    ["/placeholder.png", ["https://x.com/a.jpg"], true],
    ["https://x.com/a.jpg", [], true],
    ["", ["", "https://x.com/b.webp"], true],
    ["https://x.com/a.jpg", undefined, true],
  ])("image %j + images %j → %s", (image, images, esperado) => {
    expect(tieneFoto({ image, images })).toBe(esperado);
  });

  it("al guardar nunca deja la imagen de relleno", () => {
    expect(fotoParaGuardar("/placeholder.png")).toBe("");
    expect(fotoParaGuardar("")).toBe("");
    expect(fotoParaGuardar(null)).toBe("");
    expect(fotoParaGuardar(" https://teqo.com.ar/fotos/a/1.jpg ")).toBe("https://teqo.com.ar/fotos/a/1.jpg");
  });
});

describe("el aviso cuando no se puede publicar", () => {
  const sinFoto = { code: "TQ001", message: 'No se puede publicar "Mouse": no tiene foto.', hint: "Cargale una foto desde Editar producto y volvé a publicarlo." };

  it("muestra el mensaje de la base tal cual, con su indicación", () => {
    expect(esErrorDeSinFoto(sinFoto)).toBe(true);
    expect(mensajeAlPublicar(sinFoto)).toBe('No se puede publicar "Mouse": no tiene foto. Cargale una foto desde Editar producto y volvé a publicarlo.');
    expect(mensajeAlPublicar({ code: "TQ001" })).toBe("No se puede publicar un producto sin foto.");
  });

  it("cualquier otro error va con su explicación", () => {
    const otro = { code: "42501", message: "permission denied for table products" };
    expect(esErrorDeSinFoto(otro)).toBe(false);
    expect(mensajeAlPublicar(otro)).toBe("No se pudo cambiar la publicación: permission denied for table products");
    expect(mensajeAlPublicar(null)).toBe("No se pudo cambiar la publicación: error desconocido");
  });

  it("lista hasta cinco nombres y cuenta el resto", () => {
    expect(nombresParaAviso(["A", "B"])).toBe("· A\n· B");
    expect(nombresParaAviso(["A", "B", "C", "D", "E", "F", "G"])).toBe("· A\n· B\n· C\n· D\n· E\n· y 2 más");
  });
});

describe("la planilla y la traba de publicar sin foto", () => {
  it("un alta que pide salir publicada sin foto entra sin publicar; las demás no cambian", async () => {
    const { altasQueSePuedenPublicar } = await import("@/lib/tienda/fotoDelProducto");
    const filas = [
      { sku: "A", publicado: true },
      { sku: "B", publicado: true, image: "https://sitio.com/b.jpg" },
      { sku: "C", publicado: true, images: ["https://sitio.com/c.jpg"] },
      { sku: "D", publicado: false },
      { sku: "E" },
      { sku: "F", publicado: true, image: "/placeholder.png", images: [] },
    ];
    const { altas, sinFoto } = altasQueSePuedenPublicar(filas);
    expect(altas.map((a) => a.publicado)).toEqual([false, true, true, false, undefined, false]);
    expect(sinFoto.map((a) => a.sku)).toEqual(["A", "F"]);
    // Las filas originales quedan como estaban.
    expect(filas[0].publicado).toBe(true);
  });

  it("si la base rechaza publicar por la foto, guarda el resto de los cambios sin publicar", async () => {
    const { guardarAunqueNoSePublique } = await import("@/lib/tienda/fotoDelProducto");
    const pedidos: Array<Record<string, unknown>> = [];
    const guardar = async (cambios: Record<string, unknown>) => {
      pedidos.push(cambios);
      return { error: cambios.publicado === true ? { code: "TQ001", message: 'No se puede publicar "X": no tiene foto.' } : null };
    };
    expect(await guardarAunqueNoSePublique({ publicado: true, stock: 4 }, guardar)).toEqual({ error: null, guardado: true, sinPublicar: true });
    expect(pedidos).toEqual([{ publicado: true, stock: 4 }, { stock: 4 }]);
  });

  it("si lo único que pedía la fila era publicar, no guarda nada y lo avisa", async () => {
    const { guardarAunqueNoSePublique } = await import("@/lib/tienda/fotoDelProducto");
    let veces = 0;
    const guardar = async () => {
      veces += 1;
      return { error: { code: "TQ001", message: "sin foto" } };
    };
    expect(await guardarAunqueNoSePublique({ publicado: true }, guardar)).toEqual({ error: null, guardado: false, sinPublicar: true });
    expect(veces).toBe(1);
  });

  it("sin problemas guarda una sola vez, y otro error sale tal cual sin reintentar", async () => {
    const { guardarAunqueNoSePublique } = await import("@/lib/tienda/fotoDelProducto");
    let veces = 0;
    const bien = async () => {
      veces += 1;
      return { error: null };
    };
    expect(await guardarAunqueNoSePublique({ publicado: true, stock: 1 }, bien)).toEqual({ error: null, guardado: true, sinPublicar: false });
    expect(veces).toBe(1);

    const otro = { code: "23505", message: "duplicate key" };
    expect(await guardarAunqueNoSePublique({ publicado: true, sku: "A" }, async () => ({ error: otro }))).toEqual({ error: otro, guardado: false, sinPublicar: false });
    // Un rechazo por foto en una fila que no pedía publicar no se reintenta: no es lo que se esperaba.
    const raro = { code: "TQ001", message: "sin foto" };
    expect(await guardarAunqueNoSePublique({ stock: 2 }, async () => ({ error: raro }))).toEqual({ error: raro, guardado: false, sinPublicar: false });
  });

  it("si el segundo intento también falla, devuelve ese error y no da nada por guardado", async () => {
    const { guardarAunqueNoSePublique } = await import("@/lib/tienda/fotoDelProducto");
    const guardar = async (cambios: Record<string, unknown>) => ({
      error: cambios.publicado === true ? { code: "TQ001", message: "sin foto" } : { code: "22003", message: "numeric field overflow" },
    });
    expect(await guardarAunqueNoSePublique({ publicado: true, stock: 99 }, guardar)).toEqual({
      error: { code: "22003", message: "numeric field overflow" },
      guardado: false,
      sinPublicar: false,
    });
  });
});
