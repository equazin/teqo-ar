import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { armarPdfDelPedido, type DatosDelComprobante } from "@/lib/panel/pdfDelPedido";
import { nombreDelNumeroDeCuenta } from "@/lib/tienda/pagos";

const ejemplo: DatosDelComprobante = {
  numero: "ORD-0022",
  fecha: "2026-12-22T14:00:00Z",
  estado: "pendiente_pago",
  medio_pago: "transferencia",
  comprador: { nombre: "Comprador de prueba", email: "comprador@example.com", telefono: "3410000000", documento: "30111222" },
  direccion: { calle: "Calle de prueba", numero: "123", piso: "", codigo_postal: "2000", localidad: "Rosario", provincia: "Santa Fe" },
  envio: { costo: 0, transporte: "A coordinar", sucursal: null },
  lineas: [
    { nombre: "Procesador AMD Ryzen 7 PRO 5755G, AM4, con cooler", cantidad: 1, precio: 386080 },
    { nombre: "Motherboard MSI A520M-A PRO, AM4, DDR4, Micro ATX", cantidad: 1, precio: 91000 },
    { nombre: "Disco SSD ADATA SU650 de 512 GB, 2,5\" SATA", cantidad: 1, precio: 130040 },
    { nombre: "Memoria RAM Arkham DDR4 de 16 GB, 3200 MHz, RGB", cantidad: 1, precio: 210390 },
    { nombre: "Gabinete Gamemax Nova N5 ATX, con 1 cooler RGB", cantidad: 1, precio: 47330 },
    { nombre: "Fuente de 550 W con 4 conectores SATA", cantidad: 1, precio: 27360 },
  ],
  subtotal: 892200,
  descuento: 0,
  total: 892200,
  cuenta: { titular: "Titular de prueba", cuit: "20-00000000-0", banco: "Banco de prueba", cbu: "0000000000000000000000", alias: "ALIAS.DE.PRUEBA" },
  vence_en: "2026-12-24T14:00:00Z",
  enlace: "https://teqo.com.ar/compra/22?t=abc",
};

describe("PDF del pedido", () => {
  it("arma una hoja A4 con el número, los productos y el total", () => {
    const doc = armarPdfDelPedido(ejemplo, null);
    expect(doc.getNumberOfPages()).toBe(1);
    const texto = doc.output();
    expect(texto).toContain("ORD-0022");
    expect(texto).toContain("892.200");
    expect(texto).toContain("ALIAS.DE.PRUEBA");
    // PDF_DE_MUESTRA=/tmp/muestra.pdf guarda una muestra con el logo, para mirarla.
    if (process.env.PDF_DE_MUESTRA) {
      const logo = `data:image/png;base64,${readFileSync("public/marca/teqo-logo-blanco.png").toString("base64")}`;
      writeFileSync(process.env.PDF_DE_MUESTRA, Buffer.from(armarPdfDelPedido(ejemplo, logo).output("arraybuffer")));
    }
  });

  it("con muchos productos pasa a otra hoja sin cortar el total", () => {
    const muchos = { ...ejemplo, lineas: Array.from({ length: 30 }, (_, i) => ({ nombre: `Producto ${i + 1}`, cantidad: 1, precio: 1000 })) };
    const doc = armarPdfDelPedido(muchos, null);
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
  });

  it("sin transferencia muestra el enlace para pagar", () => {
    const doc = armarPdfDelPedido({ ...ejemplo, medio_pago: "mercadopago", cuenta: null }, null);
    expect(doc.output()).toContain("teqo.com.ar/compra/22");
  });
});

describe("el número de la cuenta para transferir", () => {
  it("es CVU en una billetera y CBU en un banco", () => {
    expect(nombreDelNumeroDeCuenta("0000000000000000000000")).toBe("CVU");
    expect(nombreDelNumeroDeCuenta("1110000000000000000000")).toBe("CBU");
    expect(nombreDelNumeroDeCuenta(null)).toBe("CBU");
  });
});
