import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImageSuggestion, ResultadoDeBusqueda } from "@/lib/api/imageSearchService";
import type { Product } from "@/models/products";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

const servidor = vi.hoisted(() => ({
  estadoDelBuscador: vi.fn(),
  productosParaFotos: vi.fn(),
  pendientesPorProducto: vi.fn(),
  sugerenciasDe: vi.fn(),
  buscarFotos: vi.fn(),
  aprobarSugerencia: vi.fn(),
  descartarSugerencia: vi.fn(),
  usarFotoSubida: vi.fn(),
}));

vi.mock("@/lib/api/imageSearchService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/imageSearchService")>()),
  ...servidor,
}));

import { ErrorAlTraerLaFoto, resumenVacio, sumarAlResumen } from "@/lib/api/imageSearchService";
import { ImageManagerTab } from "@/components/admin/ImageManagerTab";

const producto = (id: number, name: string, extra: Partial<Product> = {}) => ({ id, name, sku: `COD-${id}`, category: "Motherboards", brand_name: "ASUS", active: true, publicado: false, image: "", ...extra }) as unknown as Product;

const PLACA = producto(113, "Motherboard ASUS Prime B760M-A AX6 II");
const TECLADO = producto(200, "Teclado Redragon Kumara", { brand_name: "Redragon", image: "/placeholder.png" });
const MONITOR = producto(300, "Monitor LG 24MR400", { brand_name: "LG", image: "https://static.nb.com.ar/i/monitor.jpg", publicado: true });
const MOUSE = producto(400, "Mouse Logitech G203", { brand_name: "Logitech" });

const sugerencia = (id: string, product_id: number, extra: Partial<ImageSuggestion> = {}): ImageSuggestion => ({
  id,
  product_id,
  image_url: `https://dlcdnwebimgs.asus.com/gain/${id}/w800`,
  score: 0.92,
  source: "asus.com",
  status: "pending",
  created_at: "2026-12-22T12:00:00Z",
  ...extra,
});

const resultado = (productoId: number, extra: Partial<ResultadoDeBusqueda> = {}): ResultadoDeBusqueda => ({
  productoId,
  estado: "sugeridas",
  nuevas: 2,
  deOtrosSitios: 5,
  marca: "ASUS",
  codigo: "PRIME B760M-A AX6 II",
  marcaDelNombre: false,
  ...extra,
});

const boton = (nombre: RegExp | string) => screen.getByRole("button", { name: nombre });
const elegir = async (nombre: string) => fireEvent.click(await screen.findByRole("button", { name: new RegExp(nombre) }));

beforeEach(() => {
  for (const simulacro of Object.values(servidor)) simulacro.mockReset();
  servidor.estadoDelBuscador.mockResolvedValue({ configurado: true });
  servidor.productosParaFotos.mockResolvedValue([PLACA, TECLADO, MONITOR, MOUSE]);
  servidor.pendientesPorProducto.mockResolvedValue(new Map([[113, 2]]));
  servidor.sugerenciasDe.mockImplementation(async (id: number) => (id === 113 ? [sugerencia("a", 113), sugerencia("b", 113, { score: 0.6 })] : []));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("pantalla Imágenes del panel", () => {
  it("lista los productos sin foto (la imagen de relleno no cuenta) y los números", async () => {
    render(<ImageManagerTab />);
    expect(await screen.findByText("Motherboard ASUS Prime B760M-A AX6 II")).toBeInTheDocument();
    expect(screen.getByText("Teclado Redragon Kumara")).toBeInTheDocument();
    expect(screen.getByText("Mouse Logitech G203")).toBeInTheDocument();
    expect(screen.queryByText("Monitor LG 24MR400")).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Sin foto (3)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Con fotos para revisar (1)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Todos los productos (4)" })).toBeInTheDocument();
    expect(screen.getByText("2 para revisar")).toBeInTheDocument();
    // La búsqueda en tanda deja afuera al que ya tiene fotos esperando revisión.
    expect(boton(/Buscar fotos de los que faltan \(2\)/)).toBeEnabled();
  });

  it("sin la clave del servicio avisa qué falta y no deja buscar, pero sí subir", async () => {
    servidor.estadoDelBuscador.mockResolvedValue({ configurado: false });
    render(<ImageManagerTab />);
    expect(await screen.findByText("La búsqueda de fotos no está disponible")).toBeInTheDocument();
    expect(screen.getByText(/SERPER_API_KEY/)).toBeInTheDocument();
    expect(boton(/Buscar fotos de los que faltan/)).toBeDisabled();
    await elegir("Mouse Logitech G203");
    expect(boton("Buscar fotos oficiales")).toBeDisabled();
    expect(boton("Subir una foto")).toBeEnabled();
  });

  it("si no se puede consultar el buscador, muestra el motivo", async () => {
    servidor.estadoDelBuscador.mockRejectedValue(new Error("Iniciá sesión en el panel para usar el buscador de fotos."));
    render(<ImageManagerTab />);
    expect(await screen.findByText("Iniciá sesión en el panel para usar el buscador de fotos.")).toBeInTheDocument();
    expect(boton(/Buscar fotos de los que faltan/)).toBeDisabled();
  });

  it("aprobar una foto la asigna, saca al producto de los que faltan y avisa al resto del panel", async () => {
    const refrescar = vi.fn();
    servidor.aprobarSugerencia.mockResolvedValue({ image: "https://fvmd.supabase.co/storage/v1/object/public/products/nueva.jpg" });
    render(<ImageManagerTab onRefreshProducts={refrescar} />);
    await elegir("Motherboard ASUS Prime B760M-A AX6 II");
    const usar = await screen.findAllByRole("button", { name: /Usar esta foto/ });
    expect(usar).toHaveLength(2);
    expect(screen.getAllByText("asus.com")).toHaveLength(2);
    expect(screen.getByText("Coincidencia con el producto: 92%")).toBeInTheDocument();
    expect(screen.getByText("Mientras no tenga foto no se puede publicar.")).toBeInTheDocument();

    servidor.sugerenciasDe.mockResolvedValue([sugerencia("a", 113, { status: "approved" }), sugerencia("b", 113, { status: "rejected" })]);
    fireEvent.click(usar[0]);
    expect(await screen.findByText("La foto quedó guardada en la tienda y asignada al producto.")).toBeInTheDocument();
    expect(servidor.aprobarSugerencia).toHaveBeenCalledWith(expect.objectContaining({ id: "a", product_id: 113 }));
    expect(screen.getByText("Ya tiene foto: lo podés publicar desde Productos.")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Sin foto (2)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Con fotos para revisar (0)" })).toBeInTheDocument();
    expect(screen.getByText("Ya revisadas (2)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Usar esta foto/ })).not.toBeInTheDocument();
    await waitFor(() => expect(refrescar).toHaveBeenCalledTimes(1), { timeout: 4000 });
  });

  it("si el sitio no deja bajar la foto, explica cómo seguir", async () => {
    servidor.aprobarSugerencia.mockRejectedValue(new ErrorAlTraerLaFoto("El sitio respondió 403 al pedir la foto."));
    render(<ImageManagerTab />);
    await elegir("Motherboard ASUS Prime B760M-A AX6 II");
    fireEvent.click((await screen.findAllByRole("button", { name: /Usar esta foto/ }))[0]);
    const aviso = await screen.findByRole("alert");
    expect(aviso).toHaveTextContent("El sitio respondió 403 al pedir la foto. Si el sitio no deja bajarla, abrila con el enlace, guardala y subila a mano.");
    expect(screen.getByRole("option", { name: "Sin foto (3)" })).toBeInTheDocument();
  });

  it("descartar una foto la saca de las pendientes", async () => {
    servidor.descartarSugerencia.mockResolvedValue(undefined);
    render(<ImageManagerTab />);
    await elegir("Motherboard ASUS Prime B760M-A AX6 II");
    const descartar = await screen.findAllByRole("button", { name: /Descartar/ });
    servidor.sugerenciasDe.mockResolvedValue([sugerencia("a", 113), sugerencia("b", 113, { status: "rejected" })]);
    fireEvent.click(descartar[1]);
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Usar esta foto/ })).toHaveLength(1));
    expect(servidor.descartarSugerencia).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }));
    expect(screen.getByText("1 para revisar")).toBeInTheDocument();
  });

  it("buscar para un producto cuenta qué pasó y con qué se buscó", async () => {
    servidor.buscarFotos.mockResolvedValue([resultado(400, { estado: "sin_resultados", nuevas: 0, deOtrosSitios: 7, marca: "Logitech", codigo: null })]);
    render(<ImageManagerTab />);
    await elegir("Mouse Logitech G203");
    fireEvent.click(boton("Buscar fotos oficiales"));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "No se encontraron fotos en el sitio del fabricante. Se descartaron 7 de otros sitios. Podés subir la foto a mano. Se buscó como Logitech.",
    );
    expect(servidor.buscarFotos).toHaveBeenCalledWith([400]);
  });

  it("avisa cuando la marca salió del nombre o cuando no hay marca", async () => {
    servidor.buscarFotos.mockResolvedValueOnce([resultado(400, { nuevas: 1, deOtrosSitios: 0, marca: "Logitech", codigo: "910-005790", marcaDelNombre: true })]);
    render(<ImageManagerTab />);
    await elegir("Mouse Logitech G203");
    fireEvent.click(boton("Buscar fotos oficiales"));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Hay una foto nueva para revisar. Se buscó como Logitech · 910-005790 (la marca se tomó del nombre: el producto no la tiene cargada).",
    );

    servidor.buscarFotos.mockResolvedValueOnce([resultado(400, { estado: "sin_marca", nuevas: 0, deOtrosSitios: 0, marca: null, codigo: null })]);
    fireEvent.click(boton("Buscar fotos oficiales"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/no tiene marca cargada/));
  });

  it("la búsqueda en tanda recorre los que faltan y deja ver los que tienen fotos para revisar", async () => {
    servidor.buscarFotos.mockImplementation(async (ids: number[], alAvanzar?: (a: { hechos: number; total: number; resumen: ReturnType<typeof resumenVacio> }) => void) => {
      const resultados = [resultado(200, { estado: "sin_resultados", nuevas: 0 }), resultado(400)];
      alAvanzar?.({ hechos: ids.length, total: ids.length, resumen: sumarAlResumen(resumenVacio(), resultados) });
      return resultados;
    });
    render(<ImageManagerTab />);
    fireEvent.click(await screen.findByRole("button", { name: /Buscar fotos de los que faltan \(2\)/ }));
    expect(await screen.findByText("Búsqueda terminada: 2 productos")).toBeInTheDocument();
    expect(servidor.buscarFotos).toHaveBeenCalledWith([200, 400], expect.any(Function), expect.any(AbortSignal));

    servidor.pendientesPorProducto.mockResolvedValue(new Map([[113, 2], [400, 2]]));
    fireEvent.click(boton("Ver los que tienen fotos para revisar"));
    expect((screen.getByLabelText("Mostrar") as HTMLSelectElement).value).toBe("por_revisar");
  });

  it("si la búsqueda en tanda se corta, muestra el motivo y lo que llegó a buscar", async () => {
    servidor.buscarFotos.mockImplementation(async (_ids: number[], alAvanzar?: (a: { hechos: number; total: number; resumen: ReturnType<typeof resumenVacio> }) => void) => {
      alAvanzar?.({ hechos: 1, total: 2, resumen: sumarAlResumen(resumenVacio(), [resultado(200)]) });
      throw new Error("El servicio de búsqueda no acepta más búsquedas por ahora: se terminó el cupo de la cuenta o hubo demasiadas seguidas.");
    });
    render(<ImageManagerTab />);
    fireEvent.click(await screen.findByRole("button", { name: /Buscar fotos de los que faltan \(2\)/ }));
    expect(await screen.findByText(/se terminó el cupo de la cuenta/)).toBeInTheDocument();
    expect(screen.getByText("Búsqueda terminada: 1 producto")).toBeInTheDocument();
  });

  it("pide confirmar antes de una tanda grande", async () => {
    const muchos = Array.from({ length: 45 }, (_, i) => producto(1000 + i, `Producto sin foto ${i}`));
    servidor.productosParaFotos.mockResolvedValue(muchos);
    servidor.pendientesPorProducto.mockResolvedValue(new Map());
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<ImageManagerTab />);
    fireEvent.click(await screen.findByRole("button", { name: /Buscar fotos de los que faltan \(45\)/ }));
    expect(confirmar).toHaveBeenCalledWith(expect.stringContaining("45 productos"));
    expect(servidor.buscarFotos).not.toHaveBeenCalled();
  });

  it("subir una foto propia la asigna al producto", async () => {
    servidor.usarFotoSubida.mockResolvedValue({ image: "https://fvmd.supabase.co/storage/v1/object/public/products/propia.jpg" });
    render(<ImageManagerTab />);
    await elegir("Mouse Logitech G203");
    const archivo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "mouse.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Elegir una foto de la computadora"), { target: { files: [archivo] } });
    expect(await screen.findByText("La foto quedó guardada en la tienda y asignada al producto.")).toBeInTheDocument();
    expect(servidor.usarFotoSubida).toHaveBeenCalledWith(400, archivo);
    expect(screen.getByRole("option", { name: "Sin foto (2)" })).toBeInTheDocument();
  });

  it("filtra por texto y por los que tienen fotos para revisar", async () => {
    render(<ImageManagerTab />);
    await screen.findByText("Mouse Logitech G203");
    fireEvent.change(screen.getByLabelText("Buscar en la lista"), { target: { value: "redragon" } });
    expect(screen.getByText("Teclado Redragon Kumara")).toBeInTheDocument();
    expect(screen.queryByText("Mouse Logitech G203")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buscar en la lista"), { target: { value: "" } });

    fireEvent.change(screen.getByLabelText("Mostrar"), { target: { value: "por_revisar" } });
    expect(screen.getByText("Motherboard ASUS Prime B760M-A AX6 II")).toBeInTheDocument();
    expect(screen.queryByText("Mouse Logitech G203")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Mostrar"), { target: { value: "todos" } });
    const fila = screen.getByRole("button", { name: /Monitor LG 24MR400/ });
    expect(within(fila).getByLabelText("Con foto")).toBeInTheDocument();
  });

  it("si no se pueden leer los productos, lo dice", async () => {
    servidor.productosParaFotos.mockRejectedValue(new Error("No se pudieron leer los productos: permiso denegado"));
    render(<ImageManagerTab />);
    expect(await screen.findByText("No se pudieron leer los productos: permiso denegado")).toBeInTheDocument();
  });
});
