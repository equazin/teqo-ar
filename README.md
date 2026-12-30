# Teqo · tienda

Tienda online de Teqo para consumidores finales de toda la Argentina: notebooks, gaming, monitores y periféricos.

Este repositorio nació como copia de [Bartez Tech Nexus](https://github.com/equazin/bartez-tech-nexus), el portal
mayorista. La rama `teqo` lo convierte en la tienda de Teqo fase por fase; el plan completo está en
[docs/plan-teqo-desde-bartez.md](docs/plan-teqo-desde-bartez.md). `main` sigue siendo Bartez y no se toca.

## Stack

- Vite + React 18 + TypeScript, React Router 7
- Tailwind 3 con los tokens de Teqo (Prisma × Central, tema nocturno) y shadcn/ui
- Supabase para acceso, datos, RLS y Storage (proyecto propio de Teqo)
- Funciones de Vercel en `api/*.ts` para checkout, pagos, emails y precios
- Vitest para pruebas unitarias

## Primer inicio

```bash
npm install
cp .env.example .env
npm run dev
```

La tienda queda en http://localhost:8080 y el panel en http://localhost:8080/admin.

## Variables de entorno

Están documentadas en `.env.example`. Los valores reales los carga Andrés en Vercel y en Supabase; nunca van al
repositorio.

## Scripts

- `npm run dev`: desarrollo local
- `npm run build`: build de producción
- `npm run preview`: vista previa del build
- `npm test`: pruebas de Vitest
- `npm run lint`: ESLint
- `npm run typecheck`: TypeScript
- `npm run check`: typecheck, lint, test y build

## Base de datos

Las migraciones viven en `supabase/migrations`, numeradas en orden desde la 000 (la 000 crea las tablas que Bartez había hecho a mano). Se aplican con `supabase db push`
contra el proyecto de Teqo, antes de publicar el código que las usa. El proyecto depende de RPC y políticas RLS para la reserva atómica de stock, los
pedidos, los pagos y la auditoría.

## Despliegue

- Sitio y funciones en Vercel (región `gru1`), desde la rama `teqo`.
- Integración continua en `.github/workflows/ci.yml`: typecheck, lint, test y build.

## Reglas de interfaz

- Colores, tipografía, radios y espacios solo desde los tokens del tema (`src/index.css`, generado desde
  `src/tema/tokens.json`). Nada de colores hex en componentes de negocio.
- Contenedores: `SurfaceCard` para tarjetas y paneles; `EmptyState` para listados vacíos; `Badge` con variantes
  por tokens para estados.
- Acciones: `Button variant="default"` para la acción principal (rojo), `soft` para secundarias destacadas,
  `toolbar` para filtros y utilidades, `outline` para neutrales.

## Qué quedó hecho (fases 0 a 11 del plan)

- Tienda para el consumidor final en `src/pages/tienda` y `src/components/tienda`: inicio, categorías, fichas, búsqueda,
  carrito e invitado sin cuenta, checkout, compra por token, seguimiento, arrepentimiento, ayuda y páginas legales.
- Precios finales en pesos calculados en la base (`recalcular_precios`), con el dólar y el margen del panel; cuotas de
  Mercado Pago solo con sus datos (CFTEA y TEA).
- Pagos: Mercado Pago Checkout Pro con aviso firmado (`api/pagos.ts`) y transferencia confirmada desde el panel; un
  pedido se marca pagado solo por esos caminos. Mobbex y Openpay (BBVA) están programados y apagados hasta cargar sus
  credenciales (`.env.example`) y activarlos en Transferencia y medios: su aviso no viene firmado y cada pago se
  confirma consultándolo a la API del proveedor (`api/_shared/cobros.ts`). Envíos con una tarifa nacional por peso.
- Panel en modo tienda (`VITE_MODO_TIENDA=consumidor`): Dólar y margen, Envíos, Pagos, Transferencia y medios, Legal.
  El portal mayorista de Bartez se borró; las pestañas mayoristas vuelven con `VITE_MODO_TIENDA=mayorista`.
- Las rutas de la tienda (/api/checkout, /api/legal, /api/orders, /api/pagos y /api/precios) viven en `api/_tienda/` y salen
  por la función única `api/tienda.ts` con rewrites en vercel.json: el plan Hobby de Vercel admite 12 funciones por deploy.
- Mayoristas: ELIT, New Bytes y AIR actualizan costos y stock solos en cada corrida (`api/_tienda/sincronizacion.ts`,
  módulo `sincronizacion`). El costo de ELIT y de AIR es el precio más el impuesto interno, que informan aparte del
  IVA (`api/_shared/elitReglas.ts` y `api/_shared/airReglas.ts`). El producto que un mayorista deja de informar
  queda sin stock y conserva el último costo; en ELIT y en AIR, después de 48 horas sin confirmarse. AIR se enciende y se le eligen los depósitos que cuentan como stock en Precios › Dólar; sus
  credenciales van en Vercel (`AIR_API_USER` y `AIR_API_PASS`). Un producto de AIR se vincula a uno existente solo por
  número de parte o código de barras idéntico; el resto entra sin publicar. Reglas: `api/_shared/airReglas.ts`.
  AIR no manda fotos con el stock: en cada corrida, a los productos vinculados que no tienen foto se les piden las de
  su ficha (`q=get_meta`, campo `pictures[].source`), se revisa que sean imágenes de un tamaño que sirva y se guarda
  una copia en el depósito `products` (carpeta `air/`). Nunca pisa una foto ya cargada. Hasta 12 productos por
  corrida; lo que AIR no tiene se vuelve a preguntar a los 7 días (`api/_shared/airFotos.ts`).
- Mercado Libre, etapa 1 de [docs/plan-mercadolibre.md](docs/plan-mercadolibre.md), en solo lectura: vincula la cuenta y
  muestra, por cada producto de AIR, cuánto queda después del cargo por vender, el envío, los impuestos, la publicidad y
  el costo, con el stock de Rosario. No publica ni cambia nada en Mercado Libre. Solo para administradores, en las
  pantallas Publicaciones y ganancia y Ajustes de Mercado Libre (`api/_tienda/mercadolibre.ts`, módulo `mercadolibre`; las reglas están en
  `api/_shared/mercadolibreReglas.ts`). Falta para usarlo: aplicar la migración 183 en una sola transacción y antes de
  publicar el código (AIR ya escribe sus columnas nuevas); registrar en la aplicación de Mercado Libre la dirección
  `<VITE_SITE_URL>/api/mercadolibre/retorno`; y cargar en Vercel `MERCADOLIBRE_APP_ID`, `MERCADOLIBRE_CLIENT_SECRET` y
  `MERCADOLIBRE_CLAVE_DE_CIFRADO` (`.env.example`). Los permisos de la cuenta se guardan cifrados en la base: si cambia la
  clave de cifrado hay que vincular de nuevo. Los mantiene al día una tarea diaria de la base (`tienda-mercadolibre`). Con
  `npm run dev` no se puede probar, porque `/api/tienda` solo se atiende en Vercel. Todavía no se probó con la cuenta real.
- Fotos: un producto sin foto no se puede publicar (lo impide la base, migración 164; la imagen de relleno no cuenta).
  La pantalla Imágenes del panel busca fotos oficiales por marca y número de parte, solo en el sitio del fabricante
  (`api/image-finder.ts`, con sesión de administrador o vendedor y la clave `SERPER_API_KEY`); cada foto la aprueba una
  persona y queda guardada en la tienda, ya achicada (`src/lib/api/fotosDelPanel.ts`).
- SEO: `npm run build` prerenderiza categorías y fichas (`scripts/prerender.mjs`) con datos estructurados y el sitemap. Cada enlace sale con su propia vista previa para WhatsApp, el correo y las redes (título, descripción e imagen): el inicio con la tarjeta de la marca, cada producto con su foto, y cada categoría y cada página con su tarjeta de `public/compartir`. Las pantallas de la aplicación (la compra, el carrito, la cuenta, opinar, el panel) están en `PAGINAS_DE_LA_APLICACION` del mismo script; lo que se publica entre un despliegue y el siguiente lo resuelve `api/_tienda/pagina.ts`. Las tarjetas se generan con `npm run compartir` (`scripts/compartir`, necesita Playwright con Chromium): conviene correrlo al sumar o renombrar una categoría o una página, y subir las imágenes que cambian.

Pendiente del plan: la fase 12 (corte y lanzamiento). Nada de esto se verificó con pruebas ni builds todavía:
antes de desplegar, correr `npm run check`. Las migraciones se aplican en el proyecto `teqo` de Supabase (ref fvmdturspstoongbrtmc, región sa-east-1) con el MCP de Supabase o con `supabase db push`, en orden. La tienda está desplegada en Vercel como proyecto `teqo-tienda` (equipo equazins-projects), con la rama `teqo` como rama de producción y un guardia que salta los builds de cualquier otra rama: https://teqo-tienda.vercel.app. Las variables públicas, la clave de servicio de Supabase y CRON_SECRET ya están cargadas; faltan las de Mercado Pago (MERCADOPAGO_ACCESS_TOKEN y MERCADOPAGO_WEBHOOK_SECRET), el correo (SMTP_*, FROM_EMAIL, ADMIN_EMAIL) y, si se quiere, VERCEL_DEPLOY_HOOK_URL; las carga Andrés en Vercel › Settings › Environment Variables. El proyecto `bartez-tech-nexus` de Vercel sigue siendo Bartez y no se toca. Para correr la tienda en local: `cp .env.example .env`, cargar `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (la URL y la clave pública del proyecto `teqo`), `npm install` y `npm run dev` (http://localhost:8080). La clave de servicio y las credenciales de Mercado Pago las carga Andrés en Vercel; nunca van al repositorio.
