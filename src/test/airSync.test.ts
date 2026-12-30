import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fetchAllAirProductsMock,
  fetchAllAirSypMock,
  checkAirTokenMock,
  fetchAirCatalogoMock,
  syncSupplierCatalogRecordsMock,
  configuracion,
} = vi.hoisted(() => ({
  fetchAllAirProductsMock: vi.fn(),
  fetchAllAirSypMock: vi.fn(),
  checkAirTokenMock: vi.fn(),
  fetchAirCatalogoMock: vi.fn(),
  syncSupplierCatalogRecordsMock: vi.fn(),
  // Lo que hay guardado en tienda_configuracion para la clave sincronizacion_air.
  configuracion: { valor: null as unknown },
}));

vi.mock("@/lib/api/airApi", () => ({
  fetchAllAirProducts: fetchAllAirProductsMock,
  fetchAllAirSyp: fetchAllAirSypMock,
  checkAirToken: checkAirTokenMock,
  fetchAirCatalogo: fetchAirCatalogoMock,
}));

vi.mock("@/lib/api/supplierSync", () => ({
  syncSupplierCatalogRecords: syncSupplierCatalogRecordsMock,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: configuracion.valor === null ? null : { valor: configuracion.valor }, error: null }),
        }),
      }),
    }),
  },
}));

import {
  cargarContextoDeAir,
  leerArticuloDeAir,
  nombreEnAir,
  olvidarContextoDeAir,
  syncAirCatalog,
  syncAirIncomingCatalog,
  syncAirPricesStock,
  syncSelectedAirProducts,
} from "@/lib/api/airSync";

const registros = () => syncSupplierCatalogRecordsMock.mock.calls[0][0] as Array<Record<string, unknown>>;
const opciones = () => syncSupplierCatalogRecordsMock.mock.calls[0][2] as Record<string, unknown>;

describe("air sync flows", () => {
  beforeEach(() => {
    fetchAllAirProductsMock.mockReset();
    fetchAllAirSypMock.mockReset();
    checkAirTokenMock.mockReset();
    fetchAirCatalogoMock.mockReset();
    syncSupplierCatalogRecordsMock.mockReset();
    olvidarContextoDeAir();
    localStorage.clear();
    configuracion.valor = null;

    checkAirTokenMock.mockResolvedValue({ cotiza: "1480.00" });
    fetchAirCatalogoMock.mockResolvedValue({
      rubros: [
        { codigo: "001-0160", nombre: "ESTABILIZADORES", arts: 12 },
        { codigo: "002", nombre: "NOTEBOOKS", arts: 80 },
      ],
      grupos: [{ codigo: "23", nombre: "TRV", arts: 30 }],
    });
    syncSupplierCatalogRecordsMock.mockResolvedValue({
      supplierId: "air-supplier",
      inserted: 0,
      updated: 0,
      skipped: 0,
      touchedProductIds: [],
      errors: [],
    });
  });

  it("allows catalog sync to create new AIR products", async () => {
    fetchAllAirProductsMock.mockResolvedValue([
      {
        codigo: "SKU-1",
        descrip: "Producto AIR",
        precio: 10,
        ros: { disponible: 3 },
        lug: { disponible: 0 },
        estado: { id: "P" },
        impuesto_iva: { alicuota: 21 },
      },
    ]);

    await syncAirCatalog();

    expect(syncSupplierCatalogRecordsMock).toHaveBeenCalledTimes(1);
    expect(opciones()).not.toHaveProperty("createMissingProducts");
  });

  it("prevents price/stock sync from creating missing products", async () => {
    fetchAllAirSypMock.mockResolvedValue([
      {
        codigo: "SKU-2",
        precio: 25,
        ros: { disponible: 5 },
        lug: { disponible: 1 },
      },
    ]);

    await syncAirPricesStock();

    expect(syncSupplierCatalogRecordsMock).toHaveBeenCalledTimes(1);
    expect(opciones()).toMatchObject({
      createMissingProducts: false,
    });
    // Una fila de stock y precio no trae nombres: no hace falta el catálogo de AIR.
    expect(fetchAirCatalogoMock).not.toHaveBeenCalled();
  });

  it("syncs only AIR products with incoming stock in incoming mode", async () => {
    fetchAllAirProductsMock.mockResolvedValue([
      {
        codigo: "SKU-IN",
        descrip: "Producto entrante",
        precio: 40,
        ros: { disponible: 0, entrante: 6 },
        lug: { disponible: 0, entrante: 0 },
        estado: { id: "P" },
        impuesto_iva: { alicuota: 21 },
      },
      {
        codigo: "SKU-OUT",
        descrip: "Producto normal",
        precio: 20,
        ros: { disponible: 4, entrante: 0 },
        lug: { disponible: 0, entrante: 0 },
        estado: { id: "P" },
        impuesto_iva: { alicuota: 21 },
      },
    ]);

    await syncAirIncomingCatalog();

    expect(syncSupplierCatalogRecordsMock).toHaveBeenCalledTimes(1);
    expect(registros()).toHaveLength(1);
    expect(registros()[0]).toMatchObject({
      supplierExternalId: "SKU-IN",
      stockAvailable: 0,
      leadTimeDays: 5,
      metadata: {
        air_incoming_stock: "6",
        air_incoming_lead_days: "5",
      },
    });
  });

  it("nunca empareja por el código interno de AIR ni por nombre parecido: solo por código idéntico", async () => {
    fetchAllAirProductsMock.mockResolvedValue([{ codigo: "1120", descrip: "Algo", precio: 10, ros: { disponible: 1 } }]);
    fetchAllAirSypMock.mockResolvedValue([{ codigo: "1120", precio: 10, ros: { disponible: 1 } }]);

    await syncAirCatalog();
    expect(opciones()).toMatchObject({ matching: "exact", existingProductsMode: "price_only" });
    syncSupplierCatalogRecordsMock.mockClear();

    await syncAirPricesStock();
    expect(opciones()).toMatchObject({ matching: "exact", existingProductsMode: "price_only", createMissingProducts: false });
    syncSupplierCatalogRecordsMock.mockClear();

    await syncAirIncomingCatalog();
    expect(syncSupplierCatalogRecordsMock).not.toHaveBeenCalled();
    fetchAllAirProductsMock.mockResolvedValue([{ codigo: "1120", descrip: "Algo", precio: 10, ros: { disponible: 0, entrante: 2 } }]);
    await syncAirIncomingCatalog();
    expect(opciones()).toMatchObject({ matching: "exact", existingProductsMode: "price_only" });
    syncSupplierCatalogRecordsMock.mockClear();

    await syncSelectedAirProducts([{ codigo: "1120", descrip: "Algo", precio: 10, ros: { name: "Rosario", fisico: 1, disponible: 1, entrante: 0 } }]);
    expect(opciones()).toMatchObject({ matching: "exact", existingProductsMode: "price_only" });
  });

  it("arma el registro con el costo real, la marca y el rubro por nombre", async () => {
    await syncSelectedAirProducts([
      {
        codigo: "37312",
        descrip: "ESTABILIZADOR TRV MICROVOLT L 1200",
        part_number: "7798026131718",
        precio: 20,
        moneda: "DOL",
        impuesto_iva: { alicuota: 10.5, base_imponible: 20, impuesto_determinado: 2.1 },
        impuesto_interno: { alicuota: 10, base_imponible: 20, impuesto_determinado: 2 },
        estado: { id: "O", name: "Producto en oferta" },
        ros: { name: "Rosario", fisico: 76, disponible: 63, entrante: 0 },
        lug: { name: "Lugano", fisico: 39, disponible: 39, entrante: 0 },
        rubro: "001-0160",
        grupo: "23",
        garantia: "12 meses",
      },
    ]);

    expect(registros()[0]).toMatchObject({
      supplierName: "AIR",
      supplierExternalId: "37312",
      canonicalSku: "7798026131718",
      manufacturerPartNumber: "7798026131718",
      ean: "7798026131718",
      brand: "TRV",
      category: "ESTABILIZADORES",
      image: "",
      costPrice: 22,
      sourceCostPrice: 22,
      sourceCurrency: "USD",
      stockAvailable: 63,
      stockPorDeposito: { ros: 63, lug: 39, cba: 0, mza: 0 },
      impuestoInterno: 2,
      impuestoInternoAlicuota: 10,
      // Un artículo en oferta es tan vendible como cualquiera: antes quedaba inactivo.
      active: true,
      ivaRate: 10.5,
      leadTimeDays: 0,
      metadata: { air_group: "TRV", air_group_code: "23", air_rubro: "001-0160", air_stock_otros_depositos: "39", air_garantia: "12 meses" },
    });
    // En dólares no hace falta preguntarle la cotización a AIR.
    expect(checkAirTokenMock).not.toHaveBeenCalled();
  });

  it("cuenta el stock de los depósitos elegidos en la configuración", async () => {
    configuracion.valor = { activa: true, depositos: ["ros", "lug"] };
    await syncSelectedAirProducts([
      { codigo: "1", descrip: "A", precio: 10, ros: { name: "", fisico: 0, disponible: 0, entrante: 0 }, lug: { name: "", fisico: 7, disponible: 7, entrante: 0 }, cba: { name: "", fisico: 9, disponible: 9, entrante: 0 } },
    ]);
    expect(registros()[0]).toMatchObject({ stockAvailable: 7, leadTimeDays: 3, metadata: { air_stock_otros_depositos: "9" } });
    expect(registros()[0].stockPorDeposito).toEqual({ ros: 0, lug: 7, cba: 9, mza: 0 });
  });

  it("los tres recorridos completos también llevan el stock por depósito y el impuesto interno", async () => {
    const articulo = {
      codigo: "8",
      descrip: "Con impuesto interno",
      precio: 100,
      impuesto_interno: { alicuota: 10.5, base_imponible: 100, impuesto_determinado: 10.5 },
      ros: { disponible: 2, entrante: 1 },
      mza: { disponible: 4 },
    };
    fetchAllAirProductsMock.mockResolvedValue([articulo]);
    fetchAllAirSypMock.mockResolvedValue([articulo]);

    for (const recorrido of [syncAirCatalog, syncAirPricesStock, syncAirIncomingCatalog]) {
      syncSupplierCatalogRecordsMock.mockClear();
      await recorrido();
      expect(registros()[0], recorrido.name).toMatchObject({
        costPrice: 110.5,
        sourceCostPrice: 110.5,
        stockAvailable: 2,
        stockPorDeposito: { ros: 2, lug: 0, cba: 0, mza: 4 },
        impuestoInterno: 10.5,
        impuestoInternoAlicuota: 10.5,
      });
    }
  });

  it("pasa los precios en pesos a dólares con la cotización de AIR, que pide una sola vez", async () => {
    const enPesos = { codigo: "2", descrip: "B", precio: 148000, moneda: "PES", ros: { name: "", fisico: 1, disponible: 1, entrante: 0 } };
    await syncSelectedAirProducts([enPesos]);
    await syncSelectedAirProducts([enPesos]);

    expect(registros()[0]).toMatchObject({ costPrice: 100, sourceCostPrice: 148000, sourceCurrency: "ARS", sourceExchangeRate: 1480 });
    expect(checkAirTokenMock).toHaveBeenCalledTimes(1);
  });

  it("no importa lo que no puede leer, y lo avisa", async () => {
    checkAirTokenMock.mockRejectedValue(new Error("Too many queries detected"));
    const progreso = await syncSelectedAirProducts([
      { codigo: "2", descrip: "En pesos", precio: 148000, moneda: "PES", ros: { name: "", fisico: 1, disponible: 1, entrante: 0 } },
      { codigo: "3", descrip: "Sin precio", precio: 0, ros: { name: "", fisico: 1, disponible: 1, entrante: 0 } },
      { codigo: "4", descrip: "Bien", precio: 5, ros: { name: "", fisico: 1, disponible: 1, entrante: 0 } },
    ]);

    expect(registros().map((r) => r.supplierExternalId)).toEqual(["4"]);
    expect(progreso.phase).toBe("done");
    expect(progreso.skipped).toBe(2);
    expect(progreso.errors).toEqual(["2 artículos no se importaron: AIR no informa su precio o está en pesos sin cotización."]);
  });

  it("si no puede leer ninguno, termina sin tocar el catálogo", async () => {
    const progreso = await syncSelectedAirProducts([{ codigo: "3", descrip: "Sin precio", precio: 0 }]);
    expect(syncSupplierCatalogRecordsMock).not.toHaveBeenCalled();
    expect(progreso).toMatchObject({ phase: "done", inserted: 0, updated: 0, skipped: 1 });
  });

  it("marca el alta forzada solo en los elegidos", async () => {
    const articulo = (codigo: string) => ({ codigo, descrip: codigo, precio: 5, ros: { name: "", fisico: 1, disponible: 1, entrante: 0 } });
    await syncSelectedAirProducts([articulo("10"), articulo("11")], { forceCreateExternalIds: ["11"] });
    expect(registros().map((r) => [r.supplierExternalId, r.forceCreate ?? false])).toEqual([["10", false], ["11", true]]);
  });

  it("guarda los nombres de rubros y grupos para no repetirle la consulta a AIR", async () => {
    await cargarContextoDeAir();
    olvidarContextoDeAir();
    const contexto = await cargarContextoDeAir();

    expect(fetchAirCatalogoMock).toHaveBeenCalledTimes(1);
    expect(nombreEnAir(contexto.grupos, "23")).toBe("TRV");
    expect(nombreEnAir(contexto.rubros, "001-0160")).toBe("ESTABILIZADORES");
    // Un rubro sin nombre propio toma el de su familia; uno desconocido queda sin nombre.
    expect(nombreEnAir(contexto.rubros, "002-0040")).toBe("NOTEBOOKS");
    expect(nombreEnAir(contexto.rubros, "999-0001")).toBeNull();
    expect(nombreEnAir(contexto.grupos, "")).toBeNull();
  });

  it("sin el catálogo de AIR importa igual, sin marca y sin categoría", async () => {
    fetchAirCatalogoMock.mockRejectedValue(new Error("Too many queries detected"));
    await syncSelectedAirProducts([{ codigo: "5", descrip: "C", precio: 5, grupo: "23", rubro: "001-0160", ros: { name: "", fisico: 1, disponible: 1, entrante: 0 } }]);
    expect(registros()[0]).toMatchObject({ brand: null, category: "Sin categoria", metadata: { air_group_code: "23" } });
    expect(registros()[0].metadata).not.toHaveProperty("air_group");
  });

  it("muestra en la vista previa lo mismo que después guarda", async () => {
    const contexto = await cargarContextoDeAir();
    const vista = leerArticuloDeAir(
      { codigo: "9", precio: 50, moneda: "DOL", grupo: "23", rubro: "001-0160", ros: { disponible: 2 }, mza: { disponible: 4, entrante: 3 } },
      contexto,
    );
    expect(vista).toEqual({ costoUsd: 50, motivo: null, moneda: "USD", stock: 2, stockEnOtros: 4, entrante: 3, marca: "TRV", rubro: "ESTABILIZADORES" });
    expect(leerArticuloDeAir({ codigo: "9", precio: 50, moneda: "PES" }, contexto)).toMatchObject({ costoUsd: null, motivo: "moneda", moneda: "ARS" });
  });
});
