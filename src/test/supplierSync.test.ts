import { beforeEach, describe, expect, it, vi } from "vitest";

const { base, escrituras } = vi.hoisted(() => ({
  // Las filas que devuelve cada tabla al leerla.
  base: {} as Record<string, Array<Record<string, unknown>>>,
  // Lo que se mandó a escribir, en orden.
  escrituras: [] as Array<{ tabla: string; operacion: string; valores: Record<string, unknown> }>,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabla: string) => {
      let escrito: Record<string, unknown> | null = null;
      const respuesta = () => ({ data: escrito ? [{ id: 900, ...escrito }] : (base[tabla] ?? []), error: null });
      const una = async () => ({ data: respuesta().data[0] ?? null, error: null });
      const anotar = (operacion: string) => (valores: Record<string, unknown>) => {
        escrituras.push({ tabla, operacion, valores });
        escrito = valores;
        return consulta;
      };
      const consulta: Record<string, unknown> = {
        insert: anotar("insert"),
        update: anotar("update"),
        upsert: anotar("upsert"),
        single: una,
        maybeSingle: una,
        then: (resolver: (valor: unknown) => unknown, fallar: (error: unknown) => unknown) => Promise.resolve(respuesta()).then(resolver, fallar),
      };
      for (const paso of ["select", "eq", "neq", "in", "ilike", "order", "range", "limit"]) consulta[paso] = () => consulta;
      return consulta;
    },
  },
}));

vi.mock("@/lib/api/priceHistory", () => ({ recordPriceChange: vi.fn() }));

import {
  choosePreferredSupplier,
  findMatchingCatalogProduct,
  findProductByExactCode,
  isReliableProductCode,
  syncSupplierCatalogRecords,
  type SupplierCatalogRecord,
} from "@/lib/api/supplierSync";

describe("supplier sync", () => {
  it("matches an incoming product by manufacturer part number before name", () => {
    const record: SupplierCatalogRecord = {
      supplierName: "Proveedor B",
      supplierExternalId: "B-1000",
      supplierSku: "B-1000",
      canonicalSku: "LAT-5540",
      manufacturerPartNumber: "LAT-5540",
      name: "Notebook Dell Latitude 5540",
      costPrice: 950000,
      stockAvailable: 8,
      active: true,
    };

    const match = findMatchingCatalogProduct(
      [
        {
          id: 10,
          sku: "AIR-9999",
          name: "Notebook Dell Latitude 5540",
          name_original: "Notebook Dell Latitude 5540",
          cost_price: 990000,
          stock: 5,
          specs: { manufacturer_part_number: "LAT-5540" },
        },
        {
          id: 11,
          sku: "NOTE-ALTERNATIVA",
          name: "Otra notebook",
          cost_price: 910000,
          stock: 2,
        },
      ],
      record
    );

    expect(match?.id).toBe(10);
  });

  it("falls back to exact normalized name when there is no sku hint", () => {
    const record: SupplierCatalogRecord = {
      supplierName: "Proveedor C",
      supplierExternalId: "C-200",
      name: "Camara Hikvision ColorVu 4MP",
      costPrice: 150000,
      stockAvailable: 12,
      active: true,
    };

    const match = findMatchingCatalogProduct(
      [
        {
          id: 22,
          sku: null,
          name: "Camara Hikvision ColorVu 4MP",
          name_original: "Camara Hikvision ColorVu 4MP",
          cost_price: 180000,
          stock: 4,
        },
      ],
      record
    );

    expect(match?.id).toBe(22);
  });

  it("matches by EAN when sku/part number differ between suppliers", () => {
    const record: SupplierCatalogRecord = {
      supplierName: "ELIT",
      supplierExternalId: "991122",
      supplierSku: "EL-ABC-99",
      manufacturerPartNumber: null,
      ean: "7791234567890",
      name: "Monitor 24 pulgadas",
      costPrice: 250,
      stockAvailable: 3,
      active: true,
    };

    const match = findMatchingCatalogProduct(
      [
        {
          id: 30,
          sku: "AIR-XYZ-01",
          name: "Monitor Samsung 24",
          name_original: "Monitor Samsung 24",
          cost_price: 280,
          stock: 2,
          specs: { ean: "7791234567890" },
        },
      ],
      record
    );

    expect(match?.id).toBe(30);
  });

  it("matches by fuzzy name + brand when exact name is not identical", () => {
    const record: SupplierCatalogRecord = {
      supplierName: "ELIT",
      supplierExternalId: "A-77",
      supplierSku: "SKU-77",
      name: "Notebook Dell Inspiron 15 3520 i5 8gb 512gb",
      brand: "Dell",
      costPrice: 780,
      stockAvailable: 5,
      active: true,
    };

    const match = findMatchingCatalogProduct(
      [
        {
          id: 42,
          sku: "NB-DL-3520",
          name: "Notebook Dell Inspiron 15 3520 Core i5 8GB SSD 512GB",
          name_original: "Notebook Dell Inspiron 15 3520 Core i5 8GB SSD 512GB",
          cost_price: 810,
          stock: 4,
          specs: { supplier_brand: "Dell" },
        },
      ],
      record
    );

    expect(match?.id).toBe(42);
  });

  it("matches AIR internal sku against ELIT part-number model token", () => {
    const record: SupplierCatalogRecord = {
      supplierName: "ELIT",
      supplierExternalId: "EL-INTEL-285K",
      supplierSku: "BX80768285K",
      canonicalSku: "BX80768285K",
      manufacturerPartNumber: "BX80768285K",
      brand: "Intel",
      name: "Procesador Intel Core Ultra 7 BX80768285K",
      costPrice: 410,
      stockAvailable: 6,
      active: true,
    };

    const match = findMatchingCatalogProduct(
      [
        {
          id: 55,
          sku: "215125",
          name: "Procesador Intel Core Ultra 7 285K",
          name_original: "Procesador Intel Core Ultra 7 285K",
          cost_price: 430,
          stock: 3,
          specs: { supplier_brand: "Intel" },
        },
        {
          id: 56,
          sku: "778899",
          name: "Procesador AMD Ryzen 7 7800X3D",
          name_original: "Procesador AMD Ryzen 7 7800X3D",
          cost_price: 500,
          stock: 2,
          specs: { supplier_brand: "AMD" },
        },
      ],
      record
    );

    expect(match?.id).toBe(55);
  });

  it("does not match storage products with different capacity tiers", () => {
    const record: SupplierCatalogRecord = {
      supplierName: "ELIT",
      supplierExternalId: "SSD-4TB-001",
      supplierSku: "SFYR2S/4T0",
      canonicalSku: "SFYR2S/4T0",
      manufacturerPartNumber: "SFYR2S/4T0",
      brand: "Kingston",
      name: "Disco Interno SSD KINGSTON Fury Renegade 4TB M.2 G5 Nvme",
      category: "Discos SSD",
      costPrice: 1099,
      stockAvailable: 4,
      active: true,
    };

    const match = findMatchingCatalogProduct(
      [
        {
          id: 70,
          sku: "SFYR2S/1T0",
          name: "Disco Interno SSD KINGSTON Fury Renegade 1TB M.2 G5 Nvme",
          name_original: "Disco Interno SSD KINGSTON Fury Renegade 1TB M.2 G5 Nvme",
          category: "Discos SSD",
          cost_price: 439,
          stock: 9,
          specs: { supplier_brand: "Kingston" },
        },
      ],
      record
    );

    expect(match).toBeNull();
  });

  it("does not match storage products when supplier has capacity but system product does not", () => {
    const record: SupplierCatalogRecord = {
      supplierName: "ELIT",
      supplierExternalId: "SSD-2TB-001",
      supplierSku: "SFYR2S/2T0",
      canonicalSku: "SFYR2S/2T0",
      manufacturerPartNumber: "SFYR2S/2T0",
      brand: "Kingston",
      name: "Disco Interno SSD KINGSTON Fury Renegade 2TB M.2 G5 Nvme",
      category: "Discos SSD",
      costPrice: 464,
      stockAvailable: 8,
      active: true,
    };

    const match = findMatchingCatalogProduct(
      [
        {
          id: 71,
          sku: "REN-G5",
          name: "Disco Interno SSD KINGSTON Fury Renegade M.2 G5 Nvme",
          name_original: "Disco Interno SSD KINGSTON Fury Renegade M.2 G5 Nvme",
          category: "Discos SSD",
          cost_price: 439,
          stock: 9,
          specs: { supplier_brand: "Kingston" },
        },
      ],
      record
    );

    expect(match).toBeNull();
  });

  it("chooses the cheapest active supplier with stock as preferred", () => {
    const preferred = choosePreferredSupplier([
      {
        id: "a",
        product_id: 1,
        supplier_id: "sup-a",
        cost_price: 1000,
        stock_available: 0,
        stock_reserved: 0,
        price_multiplier: 1,
        lead_time_days: 1,
        is_preferred: true,
        active: true,
        external_id: "A-1",
      },
      {
        id: "b",
        product_id: 1,
        supplier_id: "sup-b",
        cost_price: 930,
        stock_available: 5,
        stock_reserved: 0,
        price_multiplier: 1,
        lead_time_days: 3,
        is_preferred: false,
        active: true,
        external_id: "B-1",
      },
      {
        id: "c",
        product_id: 1,
        supplier_id: "sup-c",
        cost_price: 970,
        stock_available: 9,
        stock_reserved: 0,
        price_multiplier: 1,
        lead_time_days: 2,
        is_preferred: false,
        active: true,
        external_id: "C-1",
      },
    ]);

    expect(preferred?.supplier_id).toBe("sup-b");
  });
});

describe("emparejar solo por código idéntico (AIR)", () => {
  const catalogo = [
    // Un producto de ELIT: su external_id es el número interno de ELIT.
    { id: 1, sku: "90NB0TY1-M00NB0", external_id: "20133", specs: { manufacturer_part_number: "90NB0TY1-M00NB0", elit_brand: "ASUS", ean: "4711387068489" } },
    { id: 2, sku: "KB-100", external_id: "37312", specs: { manufacturer_part_number: "KB-100", supplier_brand: "Noga" } },
    { id: 3, sku: "20133", external_id: "9", specs: {} },
    { id: 4, sku: "TZES231", external_id: "55", active: false, specs: { manufacturer_part_number: "TZE-S231" } },
    { id: 5, sku: "OTRO", external_id: "56", specs: { manufacturer_part_number: "tze s231", supplier_brand: "Brother" } },
  ];
  const articulo = (cambios: Partial<SupplierCatalogRecord>) => ({ name: "", brand: null, ...cambios });

  it("distingue un código que identifica de uno que puede ser casualidad", () => {
    expect(isReliableProductCode("90NB0TY1-M00NB0")).toBe(true);
    expect(isReliableProductCode("KB-100")).toBe(true);
    expect(isReliableProductCode("7798026131718")).toBe(true);
    expect(isReliableProductCode("910-005471")).toBe(true);
    // Números cortos: son códigos internos, se repiten entre mayoristas.
    expect(isReliableProductCode("20133")).toBe(false);
    expect(isReliableProductCode("1120")).toBe(false);
    expect(isReliableProductCode("A320")).toBe(false);
    expect(isReliableProductCode("00000000")).toBe(false);
    expect(isReliableProductCode("")).toBe(false);
    expect(isReliableProductCode(null)).toBe(false);
  });

  it("vincula por número de parte idéntico, sin importar guiones ni mayúsculas", () => {
    const match = findProductByExactCode(catalogo, articulo({ manufacturerPartNumber: "90nb0ty1 m00nb0", name: "NB ASUS VIVOBOOK 15", brand: "ASUS" }));
    expect(match?.id).toBe(1);
  });

  it("vincula por EAN idéntico", () => {
    const match = findProductByExactCode(catalogo, articulo({ manufacturerPartNumber: "4711387068489", ean: "4711387068489", name: "NB ASUS VIVOBOOK 15" }));
    expect(match?.id).toBe(1);
  });

  it("no vincula por el código interno del mayorista, aunque coincida con el de otro", () => {
    // El artículo 20133 de AIR no es el producto 20133 de ELIT ni el que tiene 20133 de SKU.
    const registro: SupplierCatalogRecord = {
      supplierName: "AIR",
      supplierExternalId: "20133",
      supplierSku: "20133",
      canonicalSku: "20133",
      manufacturerPartNumber: null,
      name: "20133",
      costPrice: 19.14,
      stockAvailable: 4,
      active: true,
    };
    expect(findProductByExactCode(catalogo, registro)).toBeNull();
    expect(findProductByExactCode(catalogo, { ...registro, manufacturerPartNumber: "20133" })).toBeNull();
  });

  it("no vincula por nombre parecido ni por un código que se parece", () => {
    expect(findProductByExactCode(catalogo, articulo({ manufacturerPartNumber: "90NB0TY1-M00NB1", name: "NB ASUS VIVOBOOK 15", brand: "ASUS" }))).toBeNull();
    expect(findProductByExactCode(catalogo, articulo({ manufacturerPartNumber: null, name: "NB ASUS VIVOBOOK 15 90NB0TY1-M00NB0" }))).toBeNull();
  });

  it("no vincula si el producto es de otra marca que usa el mismo código", () => {
    expect(findProductByExactCode(catalogo, articulo({ manufacturerPartNumber: "KB-100", name: "TECLADO GENIUS KB-100 USB", brand: "GENIUS" }))).toBeNull();
    expect(findProductByExactCode(catalogo, articulo({ manufacturerPartNumber: "KB-100", name: "TECLADO NOGA KB-100 USB", brand: null }))?.id).toBe(2);
    // Sin marca ni descripción en el artículo no hay con qué contradecir al código.
    expect(findProductByExactCode(catalogo, { manufacturerPartNumber: "KB-100" })?.id).toBe(2);
  });

  it("entre dos productos con el mismo código elige el activo", () => {
    expect(findProductByExactCode(catalogo, articulo({ manufacturerPartNumber: "TZES231", name: "CINTA P/ROTU BROTHER TZES231 12MM" }))?.id).toBe(5);
  });
});

describe("lo que se guarda en la fila del mayorista", () => {
  const COLUMNAS_NUEVAS = ["stock_por_deposito", "impuesto_interno", "impuesto_interno_alicuota"];
  const producto = { id: 7, sku: "KB-100", name: "Teclado", external_id: "37312", cost_price: 22, stock: 3, active: true, specs: {} };
  const oferta = { id: "fila-7", product_id: 7, supplier_id: "mayorista", external_id: "37312", cost_price: 22, stock_available: 3, stock_reserved: 0, price_multiplier: 1, lead_time_days: 2, is_preferred: true, active: true };
  const registro = (cambios: Partial<SupplierCatalogRecord> = {}): SupplierCatalogRecord => ({
    supplierName: "AIR",
    supplierExternalId: "37312",
    name: "Teclado",
    costPrice: 22,
    sourceCostPrice: 22,
    sourceCurrency: "USD",
    stockAvailable: 3,
    active: true,
    ...cambios,
  });
  const deAir = { stockPorDeposito: { ros: 3, lug: 0, cba: 9, mza: 0 }, impuestoInterno: 2, impuestoInternoAlicuota: 10 };
  const filaEscrita = () => escrituras.filter((e) => e.tabla === "product_suppliers" && e.operacion === "upsert").map((e) => e.valores);

  beforeEach(() => {
    escrituras.length = 0;
    base.suppliers = [{ id: "mayorista", name: "AIR" }];
    base.products = [{ ...producto }];
    base.product_suppliers = [{ ...oferta }];
    base.product_stock_summary = [{ product_id: 7, net_available: 3 }];
  });

  it("escribe el stock por depósito y el impuesto interno de AIR, y no le cambia nada al producto", async () => {
    const resultado = await syncSupplierCatalogRecords([registro(deAir)], undefined, { matching: "exact", existingProductsMode: "price_only", createMissingProducts: false });

    expect(resultado).toMatchObject({ updated: 1, inserted: 0, skipped: 0, errors: [] });
    expect(filaEscrita()).toEqual([
      expect.objectContaining({
        product_id: 7,
        supplier_id: "mayorista",
        cost_price: 22,
        source_cost_price: 22,
        stock_available: 3,
        lead_time_days: 2,
        stock_por_deposito: { ros: 3, lug: 0, cba: 9, mza: 0 },
        impuesto_interno: 2,
        impuesto_interno_alicuota: 10,
      }),
    ]);
    // Mismo costo y mismo stock: el producto de la tienda no se toca.
    expect(escrituras.filter((e) => e.tabla === "products")).toEqual([]);
  });

  it("también las escribe al dar de alta un producto nuevo, sin llevarlas al producto", async () => {
    base.products = [];
    base.product_suppliers = [];
    // Un artículo sin impuesto interno lleva cero, que no es lo mismo que no saberlo.
    await syncSupplierCatalogRecords([registro({ ...deAir, impuestoInterno: 0, impuestoInternoAlicuota: 0 })], undefined, { matching: "exact", existingProductsMode: "price_only" });

    expect(filaEscrita()).toEqual([expect.objectContaining({ product_id: 900, stock_por_deposito: deAir.stockPorDeposito, impuesto_interno: 0, impuesto_interno_alicuota: 0 })]);
    const alta = escrituras.find((e) => e.tabla === "products" && e.operacion === "insert")!;
    // specs sale por la vista pública de la tienda.
    expect(JSON.stringify(alta.valores)).not.toMatch(/impuesto_interno|stock_por_deposito|impuestoInterno|stockPorDeposito/);
  });

  it("un mayorista que no las informa escribe las mismas columnas de siempre", async () => {
    base.suppliers = [{ id: "mayorista", name: "ELIT" }];
    await syncSupplierCatalogRecords([registro({ supplierName: "ELIT" })], undefined, { existingProductsMode: "price_only" });

    expect(filaEscrita()).toHaveLength(1);
    for (const columna of COLUMNAS_NUEVAS) expect(filaEscrita()[0]).not.toHaveProperty(columna);
  });
});
