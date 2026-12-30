# Plan: Mercado Libre en la tienda

Pedido de Nico. Escrito el 30/12/2026 sobre la rama `teqo`. Estado: la etapa 1 está programada
y todavía no se usó con la cuenta real (sección 6, "Etapa 1"); las demás son propuesta.

Este plan reemplaza, para la arquitectura, al que se escribió en el otro repositorio (`teqo`, motor propio y panel
en Next.js). De aquel plan sirven el alcance, las decisiones de Nico, lo investigado sobre la API de Mercado Libre y
el orden de las etapas. No sirve su arquitectura: esta tienda es Vite + React, Supabase y funciones de Vercel
(`README.md:92`), y Railway no participa.

Agregado de Nico del 30/12/2026: la publicidad dentro de Mercado Libre (Product Ads) y las promociones entran en el
alcance. En la etapa 1 es un renglón más de la cuenta de ganancia (sección 4); el resto es la etapa 6.

Cómo leerlo. **LEÍDO** es lo que está en el código o las migraciones de este repositorio, con archivo y línea.
**SUPUESTO** es lo que se deduce y falta comprobar. **[A CONFIRMAR]** es una decisión que todavía no tomó nadie.
Lo que se dice de la API de Mercado Libre sale de su documentación: no se probó ninguna llamada con la cuenta real.
Las rutas son relativas a la raíz del repositorio; las migraciones se citan por su nombre y están en
`supabase/migrations/`.

## 1. Qué se pidió y qué queda afuera

**Se pidió**

- Vincular la tienda a Mercado Libre solo con productos de AIR, que Nico retira en Rosario y despacha por correo.
- Stock: solo el de la sucursal de Rosario de AIR.
- Una sección del panel dedicada, con cada producto y la ganancia que deja después de los costos de publicar y vender.
- Manejar todo desde el panel de Teqo, sin entrar a Mercado Libre.
- Ganancia objetivo 20 %. Despacho en el día si la venta entra antes de las 14.
- Publicidad dentro de Mercado Libre (Product Ads) y promociones: lo que se gasta en publicidad cuenta como un costo
  más de cada producto, y el panel muestra el gasto y las promociones de cada publicación y deja manejarlas sin
  que la ganancia baje de la mínima sin aviso (pedido el 30/12/2026; sección 4 y etapa 6).

**Queda afuera**

- Productos de otros mayoristas (ELIT, New Bytes, INVID) y productos propios.
- Depósito de Mercado Libre (Full), Flex y cualquier logística que no sea despachar por correo.
- De la publicidad y las promociones, lo que no aplica a esta cuenta: Brand Ads y Display (son para marcas, tiendas
  oficiales y compra de espacios), los cupones del vendedor (Mercado Libre los ofrece solo en Brasil) y la
  liquidación de stock de Full.
- Cambiar los precios de la tienda: el precio de Mercado Libre es aparte y no toca `precio_final_ars`.
- Presentar algo ante ARCA: la tienda no factura sola hoy y este plan no lo agrega.
- Lo que la API no deja hacer y se sigue haciendo en Mercado Libre: el horario de corte (la API solo lo lee, y no
  está comprobado que la cuenta deje elegirlo; decisión 12), la modalidad de envío y los datos de la cuenta,
  activar Publicidad en la cuenta, y lo que pida la revisión de la aplicación. Crear o pausar campañas de
  publicidad está sin confirmar: la guía que lo explica pide contraseña (etapa 6).

## 2. Decisiones

**Tomadas por Nico** (el plan las respeta)

| Tema | Decisión |
| --- | --- |
| Productos | Solo los de AIR |
| Stock | Solo la sucursal de Rosario de AIR |
| Ganancia objetivo | 20 % |
| Despacho | En el día si la venta entra antes de las 14. Es la forma de trabajo; qué corte aplica Mercado Libre es la decisión 12 |
| Cuenta | Una cuenta de Mercado Libre nueva, a nombre de Nico con el mail de Teqo, la misma con la que la tienda cobra por Mercado Pago |
| Aplicación | Ya pidió la validación, con Authorization Code y Refresh Token, sin PKCE, unidad de negocio Mercado Libre, y lectura y escritura en Usuarios, Comunicaciones, Publicación, Facturación y Venta y envíos. Publicidad y Promociones, cupones y descuentos quedaron en "Sin acceso" (decisión 17) |
| Dónde se maneja | Todo desde el panel de Teqo |
| Publicidad y promociones | Entran en el alcance (30/12/2026). En la etapa 1, un porcentaje de publicidad cargado a mano que la cuenta resta como un costo más; lo demás, en la etapa 6 |

**Abiertas**

| # | Tema | Propuesta | Quién decide |
| --- | --- | --- | --- |
| 1 | Ganancia mínima | Arranca en 10 %. [A CONFIRMAR] entre 5 y 10 % | Nico |
| 2 | Dominio de la dirección de retorno | El de `VITE_SITE_URL` cargada en Vercel. SUPUESTO: `teqo.com.ar`. Vincular funciona solo con el panel abierto en ese dominio (ver 3.4). [A CONFIRMAR] | Andrés |
| 3 | Venta que ya cobró Mercado Libre frente a la regla "pagado solo por aviso firmado" | Confirmarla consultando la orden a la API con el token de la cuenta, como ya se hace con Mobbex y Openpay, y escribir la excepción en `CLAUDE.md` (ver 7) | Andrés, antes de la etapa 3 |
| 4 | Ganancia con IVA o sin IVA | Arranca "con IVA" (todo en importes finales). Dentro de la cuenta hay dos supuestos más: que el cargo, el envío y el embalaje traen 21 % de IVA, y que el impuesto interno de AIR no lleva IVA (ver 4). Los tres, [A CONFIRMAR CON EL CONTADOR] | Contador |
| 5 | Impuestos estimados (Ingresos Brutos y otros) | Arrancan en 0 y se cargan a mano. Valores [A CONFIRMAR CON EL CONTADOR] | Contador y Nico |
| 6 | Costo de embalaje por venta | Arranca en 0 y se carga a mano. [A CONFIRMAR] | Nico |
| 7 | Tipo de publicación y cuotas | Clásica (`gold_special`, sin cuotas) por defecto. Premium (`gold_pro`) se elige por producto y arranca en 6 cuotas, que es la que va sin campaña. Las otras opciones (3, 9 y 12 cuotas, y cuotas con interés bajo sobre la Clásica) tienen cada una su costo y también se eligen por producto. [A CONFIRMAR] | Nico |
| 8 | Qué es "un producto de AIR" | Está publicado y activo en la tienda y tiene fila de AIR vinculada. [A CONFIRMAR] si entran también los que la tienda todavía no publicó. La cuenta usa siempre el costo y el stock de AIR, aunque la tienda lo venda de otro mayorista | Nico |
| 9 | Unidades de seguridad y antigüedad máxima del dato de AIR | 1 unidad. Tope de antigüedad: [A CONFIRMAR] (ver 4) | Nico |
| 10 | Productos sin peso propio o sin medidas de su categoría | No se cotizan con el peso ni con la caja por defecto: quedan como "le falta el peso" o "le faltan las medidas". Las medidas de la categoría se usan y se muestran como estimadas | Nico |
| 11 | Dónde quedan las ventas de Mercado Libre | Tablas propias del módulo, sin mezclarlas con `orders`. La reserva de stock sí es una sola: una venta de Mercado Libre suma a `products.stock_reserved`, que es lo que ya resta la tienda (ver 4 y etapa 3) | Andrés, antes de la etapa 3 |
| 12 | Horario de corte | El panel muestra el corte que informa Mercado Libre, si la modalidad lo informa, y ordena las ventas por la hora límite de cada envío. Que la cuenta deje elegir las 14: [A CONFIRMAR con la cuenta real] | Nico |
| 13 | Factura al comprador de Mercado Libre | Sin definir. Hoy la factura se sube a mano | Nico y contador, antes de la etapa 5 |
| 14 | Tokens de Mercado Libre cifrados en la base | Es una excepción a "secretos solo en variables de entorno" y hay que escribirla en `CLAUDE.md` (ver 3.3) | Andrés, antes de la etapa 1 |
| 15 | Envío gratis por debajo del monto en que es obligatorio | Arranca ofreciéndolo siempre: la cuenta toma el envío a cargo del vendedor a cualquier precio. [A CONFIRMAR] | Nico |
| 16 | Quién ve el módulo | Solo administrador. LEÍDO: el panel entero rechaza a quien no lo es (`src/App.tsx:72-79`). El plan del otro repositorio dejaba ver ventas, etiquetas, preguntas y mensajes a un operador, sin cargos ni ganancia: acá eso queda afuera. [A CONFIRMAR] | Nico |
| 17 | Permisos de Publicidad y de Promociones, cupones y descuentos en la aplicación | Pasarlos ahora de "Sin acceso" a lectura y escritura, antes de vincular, para autorizar una sola vez: sin ellos la etapa 6 recibe 403. La documentación dice que los permisos se habilitan en la configuración de la aplicación y que todos los elegidos se le muestran a quien autoriza; no dice si cambiarlos en una aplicación en revisión o ya aprobada dispara otra revisión, ni si la cuenta que ya autorizó tiene que autorizar de nuevo: [A CONFIRMAR] al hacerlo. Si la revisión se reinicia, la etapa 1 espera esos días; la alternativa es cambiarlos después de la aprobación y, SUPUESTO, vincular otra vez | Nico, con Andrés, antes de vincular |
| 18 | Publicidad estimada | `publicidad_pct`: el porcentaje del precio de venta que se piensa gastar en Product Ads. Arranca en 0 y se carga a mano. Valor [A CONFIRMAR]. Si con el criterio "sin IVA" se le quita el 21 % como al cargo, [A CONFIRMAR CON EL CONTADOR] (ver 4) | Nico y contador |
| 19 | Cómo se mide un presupuesto de publicidad contra la ganancia mínima | La publicidad se cobra por clic, no por venta. Propuesta: la cuenta usa el peor caso, que es el objetivo de la campaña (el gasto que acepta por cada peso vendido), y el panel compara después con el gasto real. [A CONFIRMAR] (etapa 6) | Nico, antes de la etapa 6 |
| 20 | Promociones que Mercado Libre activa sola | La documentación dice que hay campañas con participación automática (la única que nombra es la de precios competitivos que paga entera Mercado Libre) y una lista de exclusión para quedar afuera. El precio que ve el comprador cambiaría sin que el panel lo pida. Propuesta: arrancar con la cuenta excluida y sumarse a mano desde el panel. [A CONFIRMAR] (etapa 6) | Nico, antes de la primera publicación (etapa 2) |

## 3. Cómo encaja en esta arquitectura

### 3.1 Un módulo más del enrutador

LEÍDO. Vercel Hobby admite 12 funciones por despliegue (`README.md:74-75`, `api/tienda.ts:20-36`) y hoy hay 11
archivos en `api/*.ts`. Las rutas de la tienda salen por una sola función, `api/tienda.ts`, que elige el módulo con
`?modulo=` en el mapa `MODULOS` (`api/tienda.ts:42`) y lo despacha (`api/tienda.ts:44-53`). Cada módulo elige
adentro con `?recurso=`.

Mercado Libre entra como el módulo 17: `api/_tienda/mercadolibre.ts`, registrado en `MODULOS`. En las etapas 1 y 2
no se crea ningún archivo en `api/` y la cuenta de funciones queda en 11. Dónde se reciben los avisos (etapa 3) se
decide con una medición: puede gastar el lugar 12 (ver 7).

El panel lo llama como al resto: `fetch("/api/tienda?modulo=mercadolibre&recurso=…")` con la sesión en
`Authorization: Bearer` (modelo: `src/lib/api/andreani.ts:101-125`). Las respuestas usan `ok` y `fail`
(`api/_shared/http.ts:12-27`).

LEÍDO. En desarrollo local, `vite.config.ts:118-137` no enruta `/api/tienda`: el módulo se prueba con Vitest y en
el despliegue, igual que los otros módulos que no tienen ruta propia.

### 3.2 Tablas, funciones y permisos

LEÍDO. La regla del repositorio para tablas nuevas es cerrar todo y abrir a mano
(`145_cerrar_lo_heredado_al_publico.sql:15-18`). Hay dos modelos: tabla solo para el servidor
(`155_compras_sin_terminar.sql:29-31`) y tabla solo para administrador con política
(`154_costos_reales_del_pedido.sql:41-51`). La última migración es la 182: la próxima libre es la 183.

Propuesta: una migración, `183_mercadolibre_conexion_y_ganancia.sql`, idempotente, con cuatro tablas. Las cuatro
quedan **solo para el servidor**: RLS prendido, sin políticas, `REVOKE ALL` a `PUBLIC`, `anon` y `authenticated`,
y `GRANT` a `service_role`. El panel no las lee directo: pasa siempre por el módulo, que exige administrador.

| Tabla | Qué guarda |
| --- | --- |
| `mercadolibre_cuenta` | Una sola fila: vendedor, apodo, sitio, los dos tokens cifrados, cuándo vence el de acceso, cuándo se renovó por última vez, los permisos que devolvió Mercado Libre (`scope`), quién vinculó y cuándo, estado (`vinculada`, `caida` o `aplicacion_bloqueada`), reputación leída, modalidad de envío de la cuenta con su fecha de lectura, y el turno de renovación: "renovando hasta" y el identificador del turno (ver 3.5) |
| `mercadolibre_intentos` | Cada pedido de vincular: valor al azar, usuario que lo pidió, vencimiento, cuándo se usó y cómo terminó (un motivo en texto fijo propio, sin datos de Mercado Libre). Hace que el `state` sirva una sola vez y que Ajustes pueda decir por qué falló |
| `mercadolibre_ajustes` | Una sola fila: ganancia objetivo y mínima, tipo de publicación por defecto, unidades de seguridad, antigüedad máxima del dato de AIR, sucursal de retiro (`ros`), criterio fiscal, Ingresos Brutos, otros impuestos, embalaje y publicidad estimada (`publicidad_pct`) |
| `mercadolibre_productos` | Por producto: categoría de Mercado Libre, modelo, tipo de publicación y opción de cuotas, precio de venta en Mercado Libre, y la última lectura: lo que volvió (cargo por venta con su detalle, envío a cargo del vendedor, peso facturable) y lo que se mandó (la cuenta, precio, modalidad, modo, peso y medidas, con o sin envío gratis, dólar), cuándo, y el error si falló. El precio sugerido que se busca con otro precio ya elegido va aparte, con su lectura (`sugerencia`): así no pisa la de ese precio |

Por qué tablas propias y no lo que ya existe:

- LEÍDO. `tienda_configuracion` la lee todo el equipo (`137_cuenta_de_cliente.sql:126-129`) y un cambio ahí dispara
  el recálculo de precios (`108_precios_finales.sql:246-249`). Los ajustes de ganancia no van ahí.
- LEÍDO. `products.specs` sale por la vista pública `tienda_productos` con un filtro por nombre de clave
  (`124_margen_por_medio_de_pago.sql:120-131`). Una clave nueva de Mercado Libre podría quedar a la vista. Por eso
  los datos por producto van en `mercadolibre_productos`, no en `specs`.

**Funciones de la 183** (turno de renovación, guardar el par nuevo, intento de un solo uso). LEÍDO: la 145 solo le
quita el permiso de ejecutar por defecto a `PUBLIC` y a `anon` (`145_cerrar_lo_heredado_al_publico.sql:92-93`);
`authenticated`, que en esta tienda es cualquier comprador con cuenta (`:3-4`), no figura, y por eso la regla es que
cada función nueva lleve su `REVOKE` y su `GRANT` (`:17-18`; modelo `155_compras_sin_terminar.sql:46-59`).
SUPUESTO: sin ese `REVOKE`, una cuenta de cliente podría llamarlas por la API de Supabase. Cada una lleva:

- `REVOKE ALL` a `PUBLIC`, `anon` y `authenticated`, y `GRANT EXECUTE` solo a `service_role`.
- `SECURITY INVOKER`: las llama solo el servidor con `service_role`, que ya tiene permiso sobre las tablas. Así un
  `REVOKE` olvidado no abre nada.
- `SET search_path = public`, o `public, extensions` si usa `pgcrypto`. LEÍDO: con `public` solo,
  `gen_random_bytes` no se encuentra (`167_pedido_del_panel_search_path.sql:1-8`).

La única con permisos elevados es la que dispara la tarea diaria desde la base (ver 3.5), con el modelo de
`recordatorios_correr` (`155_compras_sin_terminar.sql:132-159`). La migración termina con una comprobación como la
de la 145 (`:95-115`): si `anon` o `authenticated` pueden ejecutar alguna de estas funciones o leer alguna de las
cuatro tablas, no se aplica.

**Tres columnas nuevas en `product_suppliers`**, que salen de la lectura de AIR:

- `stock_por_deposito` (jsonb): cuánto hay en cada depósito, para saber lo de Rosario aunque la tienda cuente más.
  LEÍDO: hoy se guarda un solo número, `stock_available` (`013_product_suppliers.sql:11-27`), que es la suma de los
  depósitos elegidos (`api/_shared/airReglas.ts:133-139`). El valor inicial es solo `ros`
  (`164_air_y_publicar_con_foto.sql:15-21`), pero esa migración no pisa un valor ya guardado y el panel deja
  cambiarlo (`src/components/admin/SincronizacionAutomatica.tsx:106-114`). SUPUESTO: hoy sigue siendo solo Rosario.
- `impuesto_interno` (en la moneda de `source_cost_price`) e `impuesto_interno_alicuota`. LEÍDO: el costo se guarda
  con el interno ya sumado (`api/_shared/airReglas.ts:121-130`, `:171`) y el interno no queda en ninguna columna. La
  cuenta lo necesita aparte (sección 4) y la etapa 2 necesita la alícuota para publicar.

LEÍDO. La fila de AIR la escriben cuatro caminos y solo uno reparte todo lo que devuelve `camposDeAir`: la corrida
automática (`api/_tienda/sincronizacion.ts:635-639`). La importación del panel arma un registro con nombres propios
(`src/lib/api/airSync.ts:212-246`) y escribe una lista cerrada de columnas (`src/lib/api/supplierSync.ts:971-1003`,
`:1285`); Stock edita `stock_available` a mano y agrega filas (`src/components/admin/StockTab.tsx:303-309`,
`:334-341`); y hay migraciones que insertan filas de AIR (`180_alta_del_disco_seagate_skyhawk_st2000vx017_de_air.sql:142`).
Reglas:

- La importación del panel pasa a escribir también las tres columnas (etapa 1).
- Mercado Libre nunca usa `stock_available`. Si `stock_por_deposito` o `impuesto_interno` están en nulo (fila
  cargada a mano, por migración o todavía no releída), el producto queda como "Falta leer AIR": stock publicable
  cero y sin ganancia calculada.
- Una edición a mano en Stock no cambia estas columnas ni `last_synced_at`: para Mercado Libre vale la última
  lectura de AIR, con su fecha. La excepción es cambiar el código del artículo: esa lectura es del anterior, así que
  las tres columnas vuelven a nulo y el producto queda como "Falta leer AIR" hasta la próxima. `last_synced_at` no se
  toca: de ahí salen las 48 horas de espera de la tienda antes de dejar sin stock lo que un mayorista no informa.
- `specs.air_stock_otros_depositos` (`src/lib/api/airSync.ts:217`, `:246`) no se usa: lo escribe solo la importación
  del panel y vive en `specs`.

### 3.3 Dónde se guardan los tokens

LEÍDO. Este repositorio no guarda hoy ningún token de terceros en la base ni tiene un ayudante de cifrado: los de
AIR y de Openpay viven solo en memoria (`api/_shared/airServidor.ts:46-49`, `api/_shared/openpay.ts:28`). La
extensión `pgcrypto` está creada (`000_tablas_base.sql:10`), pero no hay ningún uso de cifrado simétrico en `api/`,
`src/lib/` ni en las migraciones.

**Esto es una excepción a una regla fija** y la decide Andrés antes de la etapa 1 (decisión 14). LEÍDO:
`CLAUDE.md:43` dice "Secretos solo en variables de entorno". Los tokens de Mercado Libre no pueden cumplirla: el de
renovación cambia en cada uso y tiene que durar entre una llamada y la siguiente. La documentación de Mercado Libre
pide cifrado en reposo y la clave fuera de la base. Frase propuesta para `CLAUDE.md`: "Excepción (decisión de
Andrés del [FECHA]): los tokens de acceso y de renovación de Mercado Libre se guardan en `mercadolibre_cuenta`,
cifrados con AES-256-GCM. La clave de cifrado vive solo en una variable de entorno de Vercel y la tabla la lee solo
el servidor."

Propuesta:

- Un ayudante nuevo, `api/_shared/cifrado.ts`, con AES-256-GCM de `node:crypto` (sin dependencias nuevas). Cada
  valor guarda versión, vector de inicio, sello y texto cifrado.
- La clave va en una variable de entorno nueva, `MERCADOLIBRE_CLAVE_DE_CIFRADO`: 32 bytes al azar en base64. Vive
  solo en Vercel; nunca en la base ni en el repositorio, que es público (`.env.example:100`).
- Los tokens se cifran antes de guardarse en `mercadolibre_cuenta` y se descifran solo dentro del servidor. No
  salen en ninguna respuesta ni se escriben en los registros.
- La firma del `state` usa una clave derivada de la misma variable, distinta de la que cifra.
- Si la clave se pierde o se cambia, los tokens guardados no se pueden leer: hay que vincular de nuevo. No se
  pierde nada más.

Límite: la clave de servicio de Supabase y la clave de cifrado viven las dos en Vercel. El cifrado cubre una fuga
de la base o de una copia de la base, no una fuga de Vercel.

### 3.4 El retorno de la autorización

LEÍDO. El panel es una sola ruta, `/admin`, con coincidencia exacta (`src/App.tsx:88`, `src/App.tsx:153`); las
pantallas son pestañas guardadas en el navegador (`src/pages/Admin.tsx:245-255`). Una dirección como
`/admin/mercado-libre/retorno` no existe. Por eso el retorno es una ruta del servidor y no una pantalla.

Propuesta:

- Un rewrite nuevo en `vercel.json`, antes del comodín `/api/(.*)` (`vercel.json:178`) y con la misma forma que el
  de pagos (`vercel.json:153-156`): `/api/mercadolibre/retorno` → `/api/tienda?modulo=mercadolibre&recurso=retorno`.
- **La dirección de retorno que hay que sumar en la aplicación de Mercado Libre** es
  `<dirección de la tienda>/api/mercadolibre/retorno`. Mercado Libre la compara letra por letra, exige https y no
  admite partes variables. El módulo la arma con la misma regla que pagos: LEÍDO, `sitio()` devuelve `VITE_SITE_URL`
  o, si falta, el primer origen de `API_ALLOWED_ORIGIN`, sin barra final (`api/_tienda/pagos.ts:113-117`). Esa
  cadena, sin tocar, es la que se manda al pedir el permiso y otra vez al canjear el código. SUPUESTO: da
  `https://teqo.com.ar/api/mercadolibre/retorno`, que es el dominio al que llaman las tareas de la base
  (`155_compras_sin_terminar.sql:148`). [A CONFIRMAR] con el valor cargado en Vercel (decisión 2). La dirección del
  otro repositorio puede quedar registrada: la aplicación admite varias.
- **Vincular funciona solo desde ese dominio.** LEÍDO: la tienda responde en dos, `teqo.com.ar` y
  `teqo-tienda.vercel.app` (`.env.example:13-15`, `README.md:92`), y la sesión del panel vive en el navegador y viaja
  en la cabecera (`src/lib/api/andreani.ts:101-106`), así que en el otro dominio no existe. `vincular` compara el
  dominio del pedido con el de la dirección de retorno y, si no coinciden, responde 409 "Abrí el panel en
  <dominio> para vincular" sin crear el intento. Ajustes muestra la dirección que devuelve el servidor
  (`recurso=cuenta`), no la variable del navegador.
- SUPUESTO: sumar una dirección de retorno a una aplicación en revisión no reinicia la revisión. [A CONFIRMAR] al
  hacerlo.

Cómo se protege (Mercado Libre devuelve el `state` tal cual y no lo valida):

1. `recurso=vincular` exige sesión de administrador. Crea un intento en `mercadolibre_intentos` y devuelve la
   dirección de Mercado Libre con un `state` firmado (HMAC) que lleva el usuario, el vencimiento a 10 minutos y el
   valor al azar. La lógica se porta de `apps/motor/src/dominios/mercadolibre/state.ts` del otro repositorio.
2. `recurso=retorno` es público: el navegador llega sin sesión. Comprueba la firma en tiempo constante y el
   vencimiento, marca el intento como usado en una sola sentencia (si ya estaba usado, rechaza) y comprueba que el
   usuario del `state` siga siendo administrador.
3. Refuerzo: `vincular` deja una cookie con el valor al azar (`__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`,
   `Path=/`, 10 minutos) y `retorno` exige que coincida y la borra siempre. Así el retorno solo vale en el navegador
   que lo pidió. SUPUESTO: es la primera cookie propia del servidor en este repositorio.
4. Recién ahí canjea el código, una sola vez, con la clave y la misma dirección de retorno en el cuerpo. Lee
   `/users/me` (puede venir incompleta, con 206: se acepta) y guarda la cuenta cifrada con los permisos devueltos.
   No guarda nada si la vuelta llega sin código (permiso rechazado, o entró un colaborador y no el titular), si la
   respuesta no trae token de renovación (a la aplicación le falta el acceso sin conexión), si el usuario de
   `/users/me` no es el del token o si el sitio no es `MLA`.
5. Anota en `activity_logs` quién vinculó, deja en `mercadolibre_intentos` cómo terminó y responde con una
   redirección a `/admin`, sin el código ni ningún dato de Mercado Libre en la dirección. Ajustes lee el resultado
   con `recurso=cuenta` y muestra el motivo si falló.

El código y el `state` llegan en la dirección. SUPUESTO: quedan en el registro de pedidos de Vercel (no se comprobó
qué guarda). Por eso el código se canjea en el acto y el intento sirve una sola vez.

### 3.5 Cómo se renueva el token sin crons frecuentes

LEÍDO. En Hobby cada cron corre una vez por día (`api/_tienda/sincronizacion.ts:30-33`, `.env.example:45-46`) y
hoy hay 20 entradas (`vercel.json:202-283`). Las tareas frecuentes se hacen desde la base con `pg_cron` y `pg_net`,
con una clave de un solo uso (`155_compras_sin_terminar.sql:29-59`, `:132-159`, `api/_tienda/recordatorios.ts:120-123`).

El token de acceso dura 6 horas y el de renovación es de un solo uso: cada renovación devuelve uno nuevo y solo
vale el último. No hace falta un cron cada 6 horas:

- **Se renueva al usar.** Antes de cada llamada, si al token le quedan menos de 10 minutos, el servidor lo renueva
  y sigue. Si Mercado Libre contesta 401, renueva una sola vez en ese pedido y repite la llamada una vez; si vuelve
  401 o llega 403, no insiste. SUPUESTO: la documentación no dice qué devuelve un token vencido (sin token se
  observó 403, y el 401 documentado es el de aplicación bloqueada). En la primera corrida real se anota. Ese rechazo
  no es de un producto: "Leer cargos" corta en el primero, no les escribe un error a los productos y dice que hay que
  revisar los permisos de la aplicación.
- **Con turno en la base.** Dos pedidos a la vez no pueden gastar el mismo token de renovación. Como acá cada
  llamada a la base es una transacción aparte, se usa un reclamo: una función marca "renovando hasta" por 30
  segundos solo si nadie lo tiene y devuelve un identificador de turno; la que guarda el par nuevo y libera exige
  ese identificador. Dentro del turno la renovación es un solo intento, con 10 segundos de espera y sin reintentos:
  termina antes de que el turno venza. Quien no consigue el turno espera y relee. No se empieza una renovación si al
  pedido le quedan menos de 13 segundos: tiene que entrar la espera y también el guardado.
- **Qué significa cada error de la renovación.**
  - `invalid_grant`: antes de marcar nada se relee la fila. Si el token de renovación guardado ya no es el que se
    mandó, otro pedido renovó: se usa el nuevo. Si es el mismo, la cuenta pasa a `caida` con una actualización
    condicionada a ese token, y el panel pide vincular de nuevo. `unauthorized_client` también es `caida`.
  - `invalid_client` y `unauthorized_application`: `aplicacion_bloqueada`. La aplicación está mal configurada o
    bloqueada; vincular de nuevo no sirve y el panel lo dice.
  - 429, 5xx y cortes de red: no cambian el estado. El pedido siguiente prueba con el mismo token.
- **Reintentos fuera del turno:** solo 429, 5xx y red. Repetir errores 4xx puede hacer que Mercado Libre bloquee la
  aplicación.
- **Una tarea diaria** (`recurso=mantener`) programada desde la base con `pg_cron` y clave de un solo uso, como
  recordatorios, y no con un cron de Vercel: no se pudo comprobar cuántos admite Hobby. Lee `/users/me` y la
  modalidad de envío de la cuenta, y guarda las dos cosas en `mercadolibre_cuenta`. Una respuesta incompleta no pisa
  lo guardado; una completa sin ninguna modalidad activa la borra. En `tienda_tareas` deja solo
  cuándo corrió y si salió bien o con qué código de error propio: LEÍDO, esa tabla la lee todo el equipo y no solo
  el administrador (`153_estado_de_tareas.sql:18-25`), así que nunca lleva un mensaje crudo de Mercado Libre.
  Mantiene viva la conexión: Mercado Libre la da de baja tras 4 meses sin llamadas y el token de renovación vence
  a los 6 meses.

Límite real: si la función se corta justo después de que Mercado Libre entregó el par nuevo y antes de guardarlo,
ese token de renovación se pierde y hay que vincular de nuevo. Se achica guardando en el paso siguiente, sin nada
en el medio, pero no se elimina.

### 3.6 Permisos, y costo y margen fuera de la API pública

LEÍDO. El panel entero es solo para administrador (`src/App.tsx:72-79`). En el servidor no hay un ayudante común:
cada módulo lee el rol (`api/_tienda/pagos.ts:119-126`, `api/_tienda/sincronizacion.ts:146-153`) y hay uno exportado
en `api/_tienda/andreani.ts:115-118`.

Cómo se cumple "costo y margen nunca salen por la API pública":

- Todos los recursos del módulo exigen administrador y responden 403 si no. Las dos excepciones no devuelven datos:
  `retorno` (público, protegido por el `state`, responde solo una redirección) y `mantener` (la base o un
  administrador, responde solo un resumen de la corrida).
- Las cuatro tablas no tienen permisos para `anon` ni `authenticated`, ni vista pública, y las funciones tampoco
  (3.2). Aunque alguien llame a la API de Supabase con la clave pública o con una cuenta de cliente, no las ve.
- Lo único que sale de esas tablas es el renglón de `tienda_tareas`, que no lleva costos, ganancia ni datos de la
  cuenta (3.5).
- La pantalla usa solo el módulo: no lee `product_suppliers` ni estas tablas desde el navegador.
- No se toca la vista `tienda_productos` ni ninguna ruta de la vidriera.
- La pestaña del panel va con `adminOnly`, como Dólar y margen
  (`src/components/admin/layout/adminNavConfig.ts:154`, `src/pages/Admin.tsx:1885-1890`).

## 4. El cálculo de la ganancia

La cuenta, por unidad y con el precio de venta en Mercado Libre:

```
ganancia = ingreso − cargo por venta − envío a cargo del vendedor − impuestos estimados − publicidad
           − costo de AIR − embalaje
```

El porcentaje es la ganancia sobre el ingreso. Con el criterio "con IVA", el ingreso es el precio de venta y todo
va en importes finales. Con "sin IVA", el ingreso es el precio sin el IVA del producto, y al cargo, al envío y al
embalaje se les quita un 21 % fijo, [A CONFIRMAR CON EL CONTADOR]: la documentación no dice si vienen con IVA. Los
impuestos estimados se calculan sobre el precio con IVA en los dos criterios. Así está en la función del otro
repositorio (`apps/motor/src/dominios/mercadolibre/ganancia.ts:18-22`, `:121`, `:128-129`). Cuál criterio vale es la
decisión 4. Los estados son cuatro: cumple, bajo el objetivo, bajo la mínima y pierde.

**Publicidad** (agregado del 30/12/2026). Es un renglón propio, no va dentro de los impuestos ni del embalaje:
`publicidad_pct` por el precio de venta. El porcentaje está en los ajustes, arranca en 0 y en la etapa 1 se carga a
mano: es lo que Nico piensa gastar en Product Ads por cada peso vendido. Es una estimación y la pantalla lo dice.
Mercado Libre cobra la publicidad por clic y no por venta, así que antes de vender no hay un dato que leer. Desde la
etapa 6, "Ver cuenta" muestra al lado el gasto real del producto. La función del otro repositorio no tiene este
término: es nuevo acá. Con el criterio "sin IVA" queda por definir si se le quita el 21 % como al cargo: la
documentación no dice si el gasto de publicidad se informa con IVA (decisión 18).

| Qué entra | De dónde sale | Estado |
| --- | --- | --- |
| Costo de AIR, sin IVA ni interno | `source_cost_price` menos `impuesto_interno`, en la moneda de la fila (`source_currency`). LEÍDO: si AIR lo informa en pesos, `cost_price` es ese precio pasado a dólares con la cotización de AIR (`api/_shared/airReglas.ts:171-172`); la cuenta usa el original en pesos y no lo pasa otra vez por el dólar | LEÍDO y nuevo |
| Impuesto interno de AIR | `impuesto_interno` (columna nueva, 3.2) | Nuevo |
| Multiplicadores | No se aplican. LEÍDO: la fila tiene `price_multiplier` (`013_product_suppliers.sql:18`, se edita en Stock) y la tienda arma su costo con `products.supplier_multiplier` (`108_precios_finales.sql:145`). Si alguno no vale 1, la pantalla lo avisa. [A CONFIRMAR] | LEÍDO |
| Qué fila es la de AIR | La del proveedor cuyo nombre normalizado es `air`, con código de AIR (`api/_tienda/sincronizacion.ts:487-508`, `:614-615`; el proveedor se crea en `118_proveedores_y_publicado.sql:22-29`). Una fila sin stock o inactiva conserva el último costo (`api/_shared/airReglas.ts:229-233`): se muestra igual, con stock cero y la fecha de su última lectura | LEÍDO |
| Cotización del dólar | `dolar_vigente()`, la de la tienda (`108_precios_finales.sql:69-75`), solo para costos en dólares. No es el dólar de la barra de arriba del panel | LEÍDO |
| IVA del producto | `products.iva_rate`, 21 si falta (`108_precios_finales.sql:152`) | LEÍDO |
| Stock publicable | Rosario según `stock_por_deposito`, menos `products.stock_reserved` (lo que la tienda ya vendió y todavía no se retiró: `110_checkout_de_invitado.sql:87`, `111_pagos.sql:104-110`), menos lo reservado en la fila (`132_sincronizacion_automatica.sql:34`), menos las unidades de seguridad; nunca menos de cero. Es cero si falta `stock_por_deposito` o si `last_synced_at` de la fila supera el tope de la decisión 9. LEÍDO: una fila de la que AIR no contesta conserva su stock hasta 48 horas (`api/_shared/airReglas.ts:222`, `:257-266`), y los fines de semana solo hay corridas a las 9 y a las 18, sin ninguna entre las 18 y las 9 (`api/_tienda/sincronizacion.ts:30-33`): un tope menor a 16 horas dejaría todo en cero cada noche | Nuevo |
| Peso | `products.weight_kg` (`040_product_cost_currency.sql:9`). LEÍDO: la migración 172 dejó sin peso a 56 de los 104 productos de AIR que completó, y en algunas memorias cargó el peso del módulo, no el del paquete (`172_contenido_de_los_productos_de_air.sql:12-15`). SUPUESTO: cuántos son hoy no sale del repositorio (la 172 nombra otros 4 y la 180 sumó uno); se cuenta en la base antes de la etapa 1 | LEÍDO |
| Medidas de la caja | Por categoría, en `envio_medidas`, y son estimadas (`136_envios_zipnova.sql:15-23`); no hay medidas por producto. LEÍDO: si la categoría no tiene fila, la tienda usa la de la categoría padre y después una caja por defecto de 15 × 25 × 30 (`:11-13`, `:78-104`). Para Mercado Libre valen la de la categoría o la del padre; con la caja por defecto no se cotiza (decisión 10) | LEÍDO |
| Modalidad de envío de la cuenta | Mercado Libre, `/users/{id}/shipping_preferences`: la logística activa y por defecto de Mercado Envíos. Se guarda en `mercadolibre_cuenta` al vincular y en la tarea diaria. La asigna Mercado Libre y no se cambia por API. Sin modalidad leída, ningún producto se cotiza | No está en el repo |
| Envío a cargo del vendedor y peso facturable | Mercado Libre, `/users/{id}/shipping_options/free`, con medidas en centímetros y peso en gramos enteros, precio, categoría, tipo de publicación, modo `me2`, la modalidad de la cuenta, condición nuevo, detalle del descuento y envío gratis. Un costo de envío en 0 es dato faltante, no envío sin costo | No está en el repo |
| Cargo por venta | Mercado Libre, `/sites/MLA/listing_prices`, con precio, moneda, categoría, tipo de publicación, la campaña de cuotas si el producto eligió una, modo `me2`, la modalidad de la cuenta y el peso facturable, obligatorio en Argentina. Incluye el costo fijo | No está en el repo |
| Ingresos Brutos, otros impuestos y embalaje | `mercadolibre_ajustes`, cargados a mano en el panel | Nuevo |
| Publicidad | `mercadolibre_ajustes.publicidad_pct`, porcentaje del precio de venta. Arranca en 0 y se carga a mano en la etapa 1. Desde la etapa 6 se muestra al lado el gasto real que informa Mercado Libre para esa publicación; el porcentaje cargado sigue siendo el que usa la cuenta hasta que Nico lo cambie | Nuevo |
| Ganancia objetivo y mínima | `mercadolibre_ajustes` (20 y 10 al crear) | Nuevo |
| Categoría de Mercado Libre | `mercadolibre_productos`, con la sugerencia de Mercado Libre por el nombre | No está en el repo |
| Modelo | `mercadolibre_productos`, confirmado por una persona. LEÍDO: el producto no tiene un campo de modelo: tiene marca (`src/models/products.ts:43-46`) y, en `specs`, el número de parte del fabricante (`src/lib/api/supplierSync.ts:938`) | Nuevo |

Lo que **no está** en este repositorio y la cuenta no inventa: flete de AIR a Teqo, costo fijo por producto, un
precio de venta único (LEÍDO: `precio_final_ars` no sirve, porque el margen lo pone cada medio de pago,
`124_margen_por_medio_de_pago.sql`) y un margen por canal. Si Nico quiere sumar el retiro en AIR como costo, entra
dentro del embalaje o como un ajuste más [A CONFIRMAR].

**Lecturas a Mercado Libre.** Primero el envío, que devuelve el peso facturable, y después el cargo, que en
Argentina pide ese peso: dos llamadas por cada precio probado. Se cotiza solo el tipo de publicación y la opción
de cuotas elegidos para el producto (decisión 7), y siempre con envío gratis (decisión 15); si Nico decide no
ofrecerlo bajo el monto en que es obligatorio, se suma una tercera llamada sin envío gratis. Ese monto no está
publicado en la documentación. Cada lectura guarda lo que se mandó además de lo que volvió: sin eso no se puede
saber por qué cambió un cargo. Se releen con el botón "Leer cargos", no en cada carga de la pantalla.

**La función pura se porta del otro repositorio**: `apps/motor/src/dominios/mercadolibre/ganancia.ts` (328 líneas)
y `apps/motor/src/__tests__/mercadolibre-ganancia.test.ts` (42 casos) pasan a `api/_shared/mercadolibreReglas.ts` y
`src/test/mercadolibreReglas.test.ts`. No es una copia: cinco adaptaciones, cada una con su prueba.

1. Allá depende de un paquete del otro repositorio para redondear y de un tipo de centavos. Acá usa un redondeo
   propio y sigue haciendo la cuenta en centavos enteros.
2. El paso del redondeo deja de ser uno de cuatro valores con nombre (peso, decena, centena, mil) y pasa a ser el
   número `redondeo_pesos` de la tienda, de 1 a 100.000 (`api/_tienda/precios.ts:159`). El redondeo hacia arriba se
   conserva: la función original ya redondea así. LEÍDO: la tienda redondea al más cercano
   (`108_precios_finales.sql:104-113`); en Mercado Libre se propone hacia arriba a propósito. Los casos que recorren
   los cuatro valores y el escalón de `proximoPrecio` se rehacen.
3. El costo conserva sus dos datos de entrada, costo e interno, y la regla original: con "con IVA", el IVA va solo
   sobre el costo del artículo y el interno se suma sin IVA, [A CONFIRMAR CON EL CONTADOR]. El costo fijo del
   mayorista no existe acá y entra siempre en cero. Se agrega la moneda: un costo en pesos no se multiplica por el
   dólar.
4. Allá recibe peso en gramos y medidas en milímetros por producto. Acá recibe el peso del producto en kilos y las
   medidas de la categoría en centímetros, y sabe cuándo las medidas son las de la caja por defecto.
5. Suma la publicidad: `publicidad_pct` del precio de venta, restada como un costo más y devuelta en su propio
   campo para que la pantalla la muestre en su renglón. Con 0, la cuenta da lo mismo que sin ella.

El precio sugerido hace una cotización de partida y hasta 3 más (el cargo y el envío cambian con el precio): hasta
4 precios y 8 llamadas por producto, 12 si se suma la tercera. Ese es el tope por producto. El costo salta en el
monto del envío gratis obligatorio y con el costo fijo, así que la búsqueda se queda con el menor precio cotizado
que cumple y, si ninguno cumple, lo dice. Con el precio encontrado se guardan sus cargos, y si todavía cumple se decide
con el dólar y los ajustes del día en que se mira: uno que dejó de llegar no se ofrece.

Lo que le falta a un producto se lista aparte: código de barras, fotos, peso, medidas de su categoría, marca,
modelo y categoría de Mercado Libre. LEÍDO: el código de barras se lee de `specs.ean` y se valida con `gtinValido`
(`api/_tienda/feed.ts:165-177`, `api/_tienda/feed.ts:394-404`); se reutiliza esa función. Esa lista alcanza para
cotizar; para publicar hace falta más (etapa 2).

LEÍDO. El repositorio ya trae una fuente que hoy solo se usa para las fotos: la ficha de AIR, que "tiene la forma
de una publicación de Mercado Libre: título, atributos, garantía" (`api/_shared/airReglas.ts:383-386`,
`api/_shared/airServidor.ts:298-303`). No se sabe qué atributos trae cada producto: el repositorio guarda solo la
forma de la respuesta, nunca los valores. La etapa 1 la releva, guardando otra vez solo la forma, para saber si
sirve para proponer el modelo y los atributos.

## 5. Pantallas del panel

LEÍDO. Para que una pestaña exista hay que tocar cuatro lugares: el tipo `Tab` y los módulos en
`src/components/admin/layout/adminNavConfig.ts:11-22` y `:42-180`, la lista de pestañas propias de la tienda
(`adminNavConfig.ts:195`), el renglón del módulo en `src/components/admin/layout/AdminSidebar.tsx:20-38` (sin eso
no aparece en la barra) y la carga con `lazy()` y `KeepAliveTab` en
`src/components/admin/layout/AdminCommercialTabs.tsx` (modelo: líneas 20 y 189). Un contador en el menú pide un
quinto: `navBadges` en `src/pages/Admin.tsx:1896-1903`, con un dato que trae la propia página (como el de
opiniones, `:999`). El contador se dibuja solo en las pestañas del módulo activo (`AdminSidebar.tsx:124-153`); el
renglón del módulo no tiene (`:85-105`).

Se suma un módulo "Mercado Libre" con estas pestañas. La maqueta
(`design/maquetas/panel-mercadolibre/` del otro repositorio) es oscura; acá se usan las piezas y los colores de
este panel, que es claro por defecto.

| Pantalla de la maqueta | Pestaña | Etapa | Con qué piezas de este panel |
| --- | --- | --- | --- |
| Ajustes | `ml_ajustes` | 1 | Tarjetas con un botón Guardar cada una, como `src/components/admin/DolarTab.tsx` y `TransferenciaTab.tsx`. Estado de la conexión, resultado del último intento y botón "Vincular cuenta" como `SincronizacionAutomatica.tsx`. Dirección de retorno para copiar, como `AndreaniConfiguracion.tsx` |
| Publicaciones y ganancia | `ml_publicaciones` | 1 (solo lectura), 2 (acciones) | Tabla con chips de filtro y fila que se abre, como `src/components/admin/OpinionesTab.tsx`. Edición por fila con botón, como `PreventaTab.tsx`. "Ver cuenta" se abre dentro de la fila, con un editor en línea como `EditarCostosDelPedido.tsx`. LEÍDO: el panel no tiene un panel lateral de detalle para copiar; `Sheet` solo lo usa la barra lateral (`AdminSidebar.tsx:2`) |
| Ventas | `ml_ventas` | 3 | Columnas por etapa como `src/components/admin/OrderKanban.tsx`; etiqueta en PDF con sesión, como `src/lib/api/envios.ts:104-107` |
| Preguntas y mensajes | `ml_preguntas` | 4 | Lista con respuesta en la fila. Contador en la pestaña y un renglón en "Para hacer" del tablero, que es lo que se ve desde otra sección |
| Resumen | `ml_resumen` | 3 | `Tarjeta` e `Indicador` de `src/components/admin/tablero/piezas.tsx`; un renglón en "Para hacer" (`src/components/admin/tablero/ParaHacer.tsx`) |
| Publicidad y promociones (no está en la maqueta) | `ml_promociones` | 6 | La misma tabla con chips y fila que se abre de Publicaciones y ganancia. La confirmación de lo que baja la ganancia de la mínima usa `AlertDialog`, como `src/components/admin/SalesDashboard.tsx:646` |

Reglas de las pantallas, tomadas de la maqueta:

- "Te queda" es la columna que manda: en pesos y en porcentaje, y con la palabra "Pierde" cuando es negativa. El
  estado nunca depende solo del color.
- El porcentaje se corta hacia abajo con dos decimales y el estado se decide contra los centavos, como en la
  función: 19,96 % no se muestra como 20 %. LEÍDO: los formatos del tablero redondean a peso entero y a un decimal
  (`src/lib/panel/formatos.ts:7-15`), así que el porcentaje lleva un formato propio. En la tabla los importes van en
  pesos enteros; en "Ver cuenta" van con centavos, para que los términos sumen "Te queda".
- Los precios no cambian solos: quedan "Desfasados" y se actualizan con un clic.
- Se guarda con botón por fila o por tarjeta, que es como guarda este panel (la maqueta guarda al salir del campo).
- Cada dato estimado lo dice: impuestos, embalaje y publicidad son los cargados a mano; las medidas son las de la
  categoría; cargo y envío llevan la fecha de lectura y el stock, la fecha del dato de AIR.
- La publicidad va en su propio renglón de "Ver cuenta", separada de los impuestos y del embalaje.
- Textos en español rioplatense con voseo, sin signos de exclamación en títulos.

## 6. Etapas

Una por commit de fase o PR, en orden, en la rama `teqo`.

### Etapa 1. Conexión y ganancia, en solo lectura

**Estado al 30/12/2026: publicada en la tienda, sin probar con la cuenta real.** Las pruebas usan una base y un
Mercado Libre simulados. La migración 183 está aplicada en la base de la tienda desde ese día. Falta registrar la
dirección de retorno en la aplicación de Mercado Libre, cargar las tres variables en Vercel, vincular la cuenta y comparar los cargos leídos
con el simulador de Mercado Libre. Siguen abiertas las decisiones [A CONFIRMAR] de la cuenta de ganancia.

Vincula la cuenta, lee los costos de vender y muestra la ganancia de cada producto de AIR. No publica ni cambia
nada en Mercado Libre. De la publicidad y las promociones entra una sola cosa: el porcentaje de publicidad de los
ajustes, que la cuenta resta (sección 4). No se lee ni se llama nada de publicidad ni de promociones.

**Archivos nuevos**

| Archivo | Para qué |
| --- | --- |
| `supabase/migrations/183_mercadolibre_conexion_y_ganancia.sql` | Las cuatro tablas, las tres columnas de `product_suppliers`, las funciones (turno de renovación, guardar el par, intento de un solo uso y disparo diario de `mantener`) con sus permisos, y la comprobación final |
| `api/_tienda/mercadolibre.ts` | El módulo y sus recursos |
| `api/_shared/mercadolibreReglas.ts` | Reglas puras: ganancia, precio sugerido, stock publicable, faltantes, `state`, lectores de las respuestas |
| `api/_shared/mercadolibreServidor.ts` | Cliente de la API: tokens, renovación, tiempos de espera, reintentos solo de 429, 5xx y red, de a 2 pedidos a la vez |
| `api/_shared/cifrado.ts` | AES-256-GCM |
| `src/lib/api/mercadolibre.ts` | Cliente del panel |
| `src/components/admin/MercadoLibreAjustes.tsx` | Pantalla Ajustes |
| `src/components/admin/MercadoLibrePublicaciones.tsx` | Pantalla Publicaciones y ganancia |
| `src/test/mercadolibreReglas.test.ts`, `mercadolibreCifrado.test.ts`, `mercadolibreServidor.test.ts`, `mercadolibreManejador.test.ts`, `mercadolibreDelPanel.test.tsx` | Pruebas |

**Archivos tocados**

| Archivo | Cambio |
| --- | --- |
| `api/tienda.ts` | Importar el módulo y sumarlo a `MODULOS` (línea 42) y al comentario |
| `vercel.json` | Rewrite del retorno antes de la línea 178. No se suma ningún cron |
| `api/_shared/airReglas.ts` | `CamposDeAir` (61-71) y `camposDeAir` (163-187) suman el stock por depósito y el impuesto interno con su alícuota; el camino "sin stock" de `cambiosDeAir` (236-286) vacía el stock por depósito |
| `src/lib/api/airSync.ts`, `src/lib/api/supplierSync.ts` | La importación del panel escribe las tres columnas (`airSync.ts:212-246`, `supplierSync.ts:971-1003` y `:1285`) |
| `src/test/airReglas.test.ts`, `airSync.test.ts`, `supplierSync.test.ts` | Casos de las tres columnas |
| `src/components/admin/layout/adminNavConfig.ts`, `AdminSidebar.tsx`, `AdminCommercialTabs.tsx` | Módulo y pestañas nuevas |
| `.env.example` y `README.md` | Variables y qué quedó hecho |

**Recursos del módulo** (`/api/tienda?modulo=mercadolibre&recurso=…`)

| Recurso | Método | Quién | Qué hace |
| --- | --- | --- | --- |
| `cuenta` | GET | Administrador | Estado de la conexión, apodo, reputación, modalidad de envío, dirección de retorno y resultado del último intento. Nunca los tokens |
| `vincular` | POST | Administrador | Crea el intento y devuelve la dirección de Mercado Libre. 409 si el panel está abierto en otro dominio |
| `retorno` | GET | Público, con `state` | Canjea el código, guarda la cuenta y redirige a `/admin` |
| `desvincular` | POST | Administrador | Revoca el permiso en Mercado Libre y borra los tokens de esa vinculación, no los de una hecha en el medio |
| `ajustes` | GET, PATCH | Administrador | Lee y guarda los ajustes, validados con zod |
| `productos` | GET | Administrador | Productos de AIR (decisión 8) con costo, stock publicable y fecha del dato de AIR, cargos leídos, ganancia y faltantes |
| `producto` | PATCH | Administrador | Guarda categoría, modelo, tipo de publicación, opción de cuotas y precio de un producto |
| `cotizar` | POST | Administrador | Lee envío y cargo de Mercado Libre para una lista corta de productos y los guarda |
| `calcular` | POST | Administrador | La cuenta para un precio de prueba, sin guardar (el simulador de "Ver cuenta") |
| `categoria` | GET | Administrador | Sugerencia de categoría de Mercado Libre por el nombre del producto |
| `mantener` | GET, POST | La base (clave de un solo uso) o administrador | Lee `/users/me` y la modalidad de envío, renueva si hace falta y anota en `tienda_tareas` |

**Variables de entorno** (se documentan en `.env.example`; los valores los carga Andrés en Vercel)

| Variable | Qué es |
| --- | --- |
| `MERCADOLIBRE_APP_ID` | Identificador de la aplicación de Mercado Libre (no es la de Mercado Pago) |
| `MERCADOLIBRE_CLIENT_SECRET` | Clave secreta de la aplicación |
| `MERCADOLIBRE_CLAVE_DE_CIFRADO` | 32 bytes al azar en base64, para cifrar los tokens |
| `MERCADOLIBRE_API_URL`, `MERCADOLIBRE_AUTH_URL` | Opcionales, con el valor de producción por defecto; sirven para las pruebas |

Sin las tres primeras, el módulo responde "falta configurar" y la pantalla lo dice; el resto de la tienda no cambia.
La dirección de retorno no lleva variable propia: sale de `VITE_SITE_URL` (3.4).

**Pruebas** (Vitest, en `src/test/`, con los patrones del repositorio: base simulada como en
`src/test/llegadasServidor.test.ts:63-70` y `fetch` simulado como en `src/test/airServidor.test.ts:35-70`)

- Ganancia: los casos portados, con los del redondeo rehechos; el interno sin IVA; el costo en pesos; las medidas
  por categoría y la caja por defecto; el porcentaje cortado hacia abajo; la publicidad en 0 no cambia nada y con
  un porcentaje se resta como un costo más, en su propio campo.
- Stock publicable: resta lo reservado y las unidades de seguridad; cero con el dato en nulo o vencido.
- Cifrado: ida y vuelta, texto tocado, clave equivocada, clave ausente o de otro largo.
- `state`: firmado, vencido, tocado, de otra clave, usado dos veces, de un usuario que dejó de ser administrador.
- Tokens: renueva cuando faltan menos de 10 minutos; ante un 401 renueva una sola vez; dos pedidos a la vez
  renuevan una sola vez y un turno ajeno no guarda; `invalid_grant` con el token ya cambiado por otro pedido no
  marca la cuenta, y con el mismo token la deja caída; `invalid_client` la deja como aplicación bloqueada; un 500
  no cambia nada.
- Cliente: reintenta 429, 5xx y red; no reintenta 4xx; no manda más de 2 pedidos a la vez.
- Lectores: un costo de envío en 0 es dato faltante; una forma inesperada falla con "respuesta inesperada".
- Manejador: cada recurso responde 403 sin administrador; ninguna respuesta trae tokens; `vincular` desde otro
  dominio responde 409 y no crea el intento; `retorno` rechaza sin `state` válido, sin cookie, sin código, sin
  token de renovación y con un usuario que no es el del token, acepta un 206 y no redirige con datos de Mercado
  Libre en la dirección.
- Migración: Vitest no llega a la base, así que el cierre lo garantiza la comprobación final de la 183. Además,
  una prueba lee el texto de la migración y exige el `REVOKE` y el `GRANT` de cada función que crea.
- Pantallas: la tabla muestra "Pierde" con texto, los faltantes, "Falta leer AIR" y el estado sin conexión.
- `npm run check` en verde antes del commit.

**Terminada cuando:** Nico vincula la cuenta desde el panel, ve cada producto de AIR con su stock publicable, su
costo, lo que cobra Mercado Libre y lo que le queda, y los números de dos o tres productos coinciden con la
calculadora de Mercado Libre para ese precio. En Mercado Libre no cambió nada.

### Etapa 2. Publicar, pausar, stock y precio

Publica desde el panel, pausa y reactiva, y mantiene stock y precio. Suma una tabla de publicaciones y un historial de
precios, la validación previa de Mercado Libre antes de publicar y el bloqueo de publicar bajo la ganancia mínima. El
stock se manda después de cada corrida de AIR. **Riesgos:**

- **Stock.** Entre corrida y corrida se puede vender algo que AIR ya no tiene: las unidades de seguridad y el tope
  de antigüedad del dato son el colchón, y una cancelación por falta de stock pega en la reputación.
- **Datos para publicar.** A muchos productos de AIR les falta peso, y código de barras o modelo no están
  garantizados. Para publicar, Mercado Libre pide las medidas del embalaje real de cada producto, no las de la
  categoría: [A CONFIRMAR] dónde se cargan. Cada categoría pide atributos obligatorios distintos (procesador y
  pulgadas en notebooks; pulgadas, resolución y si es curvo en monitores), el código de barras o el motivo por el
  que falta, el IVA y el impuesto interno en porcentaje, y fotos en JPG o PNG de 500 px o más.
- **Catálogo.** Si el producto o su categoría lo exigen, se publica contra el producto de catálogo de Mercado
  Libre, y puede haber dos publicaciones por producto: la tabla prevé un segundo identificador. Si la cuenta está
  en el modelo nuevo de publicación, hace falta un nombre genérico de hasta 60 caracteres por producto.
- **Cómo se prueba.** Publicar es lo primero que escribe en la cuenta real. Mercado Libre no tiene ambiente de
  prueba: los usuarios de prueba operan en producción y solo entre ellos. LEÍDO: acá la cuenta vinculada es una
  sola fila, la dirección de retorno es una sola, en local `/api/tienda` no se enruta (`vite.config.ts:118-137`) y
  hay un solo proyecto de base (`README.md:44-46`). Propuesta: antes de la primera publicación real, desvincular la
  cuenta de Nico en la tienda en línea, vincular un usuario de prueba, probar publicar, pausar y vender entre dos
  usuarios de prueba, y volver a vincular la cuenta real. Se puede porque hasta ahí la cuenta real no tiene nada
  publicado por el panel. La alternativa es un segundo despliegue con su propia base y su dirección de retorno.
  [A CONFIRMAR] con Andrés. SUPUESTO: un usuario de prueba puede autorizar la aplicación de Teqo.

### Etapa 3. Ventas y etiquetas

Recibe los avisos de ventas y envíos, muestra el tablero por etapa (retirar en AIR, preparar, llevar al correo,
despachadas), imprime etiquetas y calcula la ganancia real de cada venta con el cargo y el envío que cobró Mercado
Libre, guardando el costo, la cotización y el porcentaje de publicidad del momento (la publicidad no se cobra por
venta: en cada venta va el estimado, y el gasto real se ve por producto en la etapa 6). **Riesgos:** es la etapa
con más decisiones previas.

- **"Pagado"** (sección 7): la decide Andrés antes de empezar.
- **Dónde viven las ventas.** LEÍDO: `orders.origen` es texto libre (`110_checkout_de_invitado.sql:29`), pero el
  transporte y el proveedor del pago tienen listas cerradas (`157_transporte_entregar.sql:3-5`,
  `150_mobbex_y_openpay.sql:28-30`) y el panel separa las compras por el origen `tienda` (por ejemplo
  `src/lib/panel/ventas.ts:94`); meter ventas de otro canal en `orders` obliga a revisar cada uno de esos lugares.
  La propuesta es tablas propias y un resumen aparte, con una sola reserva de stock (decisión 11).
- **La venta puede dejar de estar pagada.** Una orden pagada se cancela si el pago se devuelve, y Mercado Libre
  marca las órdenes con riesgo de fraude, que no hay que despachar. La etapa define el camino de vuelta: liberar
  la reserva, sacar la venta del tablero de despacho y descontar su ganancia.
- **Avisos**: llegan sin firma, exigen respuesta en 500 ms y necesitan una tabla propia (sección 7).
- A AIR no se le compra por API (LEÍDO: `api/_proveedores/air.ts:20-27` solo admite consultas): el retiro lo sigue
  coordinando Nico. El comprador de Mercado Libre no deja su mail: no se le mandan los mails de la tienda.

### Etapa 4. Preguntas, mensajes, reclamos y devoluciones

Responde preguntas (con respuestas guardadas), mensajes de ventas y reclamos desde el panel, con el contador en la
pestaña y el renglón en "Para hacer" (suma `src/pages/Admin.tsx` a los archivos tocados). **Riesgos:** el tiempo de
respuesta cuenta para la reputación y los avisos pueden perderse, así que hace falta una relectura periódica desde
la base. Los mensajes tienen tope de largo y reglas de contenido de Mercado Libre (sin datos de contacto). Las
devoluciones son un tipo de reclamo sin mensajes, con revisión del producto y costo de devolución: tocan el stock
y la ganancia real de la venta. Algunos pasos de un reclamo solo se resuelven en Mercado Libre: el panel lo tiene
que decir y dar el enlace.

### Etapa 5. Facturación y conciliación

Trae lo que Mercado Libre informa por venta en su reporte de facturación (cargos, retenciones y fecha de
liberación), lo compara con lo calculado en cada venta y muestra las diferencias. Las liquidaciones quedan
[A CONFIRMAR]: las guías de liberación de pagos y de conciliación piden contraseña y no se pudieron leer.
**Riesgos:** ese reporte es para conciliación fiscal y Mercado Libre bloquea por abuso: se consulta poco y por
tandas. Lo que se acredita depende de retenciones y percepciones que cambian por provincia y por situación fiscal;
el panel muestra lo que informa Mercado Libre y no presenta nada. La factura al comprador sigue sin definir
(decisión 13): hoy se sube a mano. Las diferencias de centavos por redondeo son esperables y la pantalla las tiene
que tolerar.

### Etapa 6. Publicidad y promociones

Pedido de Nico del 30/12/2026. Muestra, por producto, cuánto se gasta en publicidad (Product Ads) y qué
promociones tiene o le ofrecen, con la ganancia que queda en cada caso, y deja manejarlas desde el panel. Necesita
los permisos de Publicidad y de Promociones, cupones y descuentos (decisión 17) y que haya publicaciones (etapa 2).
Lo que sigue sale de las guías de Mercado Libre para desarrolladores leídas el 30/12/2026
(`developers.mercadolibre.com.ar/es_ar/`: `permisos-funcionales`, `product-ads-para-catalogo-y-user-products-lectura`,
`bonificaciones-para-product-ads`, `central-de-promociones`, `descuento-individual`, `campanas-del-vendedor`,
`deals`, `campanas-co-fondeadas`, `campanas-smart`, `campana-dprecios-competitivos`, `ofertas-del-dia`,
`ofertas-relampago`, `api-de-precios`, `gestiona-ventas` y `reportes-de-facturacion`). Nada se probó con la cuenta
real: sin token, los dos recursos que se probaron (anunciantes y promociones de una publicación) responden 403.

**Regla que no se negocia.** Ninguna promoción ni presupuesto de publicidad deja la ganancia de un producto por
debajo de la mínima sin que el panel lo avise y pida confirmación. Vale para lo que se hace desde el panel (el
servidor rechaza el pedido si no trae la confirmación, y anota en `activity_logs` quién confirmó y con qué
números) y para lo que aparece sin pasar por el panel (una promoción activada en Mercado Libre o por Mercado
Libre): eso no se puede frenar, así que se marca en la tabla y en "Para hacer".

**6a. Solo lectura** (primero, y se puede entregar sola)

- **Gasto y resultado de publicidad por producto.** El anunciante de la cuenta (`/advertising/advertisers`), el
  grupo de anuncios de cada publicación (búsqueda por `item_ids`) y sus métricas por fechas: gasto (`cost`),
  clics, impresiones, unidades e importe vendidos con publicidad y sin ella. De cada campaña, el presupuesto (un
  promedio diario sobre el mes), el objetivo y el estado. Hasta 90 días hacia atrás; el día en curso se actualiza
  cada 15 minutos y el dato consolidado sale una vez por día.
- **El gasto real al lado del estimado.** En "Ver cuenta", junto al renglón de publicidad de la sección 4: el gasto
  del período dividido por todo lo vendido del producto en ese período, con publicidad o sin ella. SUPUESTO: es una
  cuenta propia; Mercado Libre informa el gasto contra lo vendido por publicidad (`acos`). Sin ventas en el
  período se muestra el gasto en pesos y no un porcentaje. La cuenta de ganancia sigue usando `publicidad_pct`
  hasta que Nico lo cambie: el panel sugiere, no pisa.
- **Promociones vigentes, programadas y ofrecidas por publicación** (`/seller-promotions/items/{id}`): tipo,
  estado, precio promocional y precio original, fechas, y qué parte del descuento pone Mercado Libre y qué parte
  Teqo cuando la promoción es co-fondeada. Las invitaciones de la cuenta, con su fecha límite para aceptar.
- **Cuánto baja la ganancia.** Para cada promoción, la cuenta de la sección 4 con el precio promocional como
  ingreso y el cargo y el envío cotizados a ese precio (2 llamadas, como cualquier precio probado). El resultado
  lleva los mismos cuatro estados; "bajo la mínima" y "pierde" se marcan con texto.
- **La venta con descuento.** La ganancia real de la etapa 3 suma lo que informa la orden: el descuento aplicado y
  la porción a cargo del vendedor (`/orders/{id}/discounts`). El cargo de publicidad del período sale del resumen
  de facturación de la etapa 5 (cargo "Campañas de publicidad - Product Ads").
- No suma avisos obligatorios: se lee con una tarea desde la base, como el resto. Mercado Libre tiene dos temas de
  avisos de promociones (ofertas y candidatos) que se pueden tildar para enterarse antes; de publicidad no hay.

**6b. Lo que cambia cosas** (después, con la confirmación de la regla en cada acción)

- **Promociones propias:** ofrecer o quitar un descuento individual en una publicación, y crear una campaña del
  vendedor y sumarle productos. Las dos piden reputación verde, publicación activa y producto nuevo; el descuento
  individual va de 5 % a menos de 80 % y dura hasta 30 días.
- **Promociones de Mercado Libre:** aceptar o dejar una invitación (campaña tradicional, co-fondeada, de precios
  competitivos, oferta del día, oferta relámpago). El panel propone el precio dentro del rango que informa Mercado
  Libre y no deja confirmar sin ver la ganancia.
- **Quedar afuera de las promociones automáticas:** la lista de exclusión de la cuenta o de una publicación
  (decisión 20). Si Nico decide arrancar excluido, esa única llamada se adelanta a la etapa 2, antes de la primera
  publicación; [A CONFIRMAR] si también se puede hacer desde el sitio de Mercado Libre.
- **Publicidad: crear o pausar campañas, cambiar el presupuesto y sumar o sacar publicaciones.** [A CONFIRMAR] que
  se pueda por API. La guía pública de Product Ads trae solo consultas; la que dice "lectura y escritura" pide
  contraseña y no se pudo leer. Hasta confirmarlo, el panel muestra la campaña y da el enlace a Mercado Libre. Si
  se puede, el presupuesto se compara contra la mínima con la regla de la decisión 19.

**Riesgos:**

- **La publicidad no es un porcentaje de la venta.** Se cobra por clic: hay gasto aunque no se venda, y Mercado
  Libre atribuye una venta a un anuncio hasta 14 días después del clic. `publicidad_pct` es un promedio esperado y
  el gasto real por producto se mueve. Cuánto cuesta un clic, si el gasto lleva IVA o percepciones y cómo se paga
  no está en la documentación para desarrolladores: [A CONFIRMAR] con la primera factura.
- **El cargo por venta con descuento.** La documentación no dice sobre qué precio se cobra el cargo cuando hay una
  promoción, ni cómo le llega a Teqo la parte que pone Mercado Libre en una promoción co-fondeada. La cuenta
  arranca prudente: ingreso al precio promocional, cargo cotizado a ese precio, y el aporte de Mercado Libre a la
  vista pero sin sumarlo a la ganancia. La primera venta con promoción se compara con el reporte de facturación.
- **Cambiar un precio puede sacar una promoción.** Si el precio sube, Mercado Libre quita el descuento individual,
  y la publicación sale de una promoción co-fondeada sin poder volver a entrar. "Actualizar" un precio desfasado
  (etapa 2) tiene que mirar antes si la publicación está en una promoción y decirlo.
- **Lo que no se puede deshacer.** Una oferta del día o relámpago activa no se puede quitar, solo pausar la
  publicación; la relámpago reserva unidades, y el stock de AIR es de pocas. En una campaña del vendedor ya
  iniciada el precio solo puede bajar. Un descuento individual no se edita: se quita y se crea de nuevo.
- **Cuenta nueva.** Sin reputación verde no hay descuento individual ni campaña del vendedor. La publicidad hay
  que activarla antes en la cuenta (Mi perfil › Publicidad): sin eso la API responde 404.
- **Promociones que nadie pidió.** Mercado Libre puede activar campañas automáticas y aplicar un descuento extra
  a su cargo sobre una promoción ya aceptada: el precio que ve el comprador no es siempre el que cargó el panel.
- **Cómo se prueba.** Mercado Libre asigna campañas de prueba a usuarios y publicaciones de prueba por un
  formulario, y el usuario de prueba necesita reputación verde y una venta al precio actual. Para publicidad, las
  guías leídas no dicen cómo se prueba. Vale lo dicho en la etapa 2 sobre la cuenta única.

## 7. Riesgos y límites reales

| Riesgo | Cómo se cubre |
| --- | --- |
| Hobby: crons una vez por día, y no se sabe cuántos admite | El token se renueva al usar. La tarea diaria y lo frecuente (releer avisos, stock) van con `pg_cron` y `pg_net` desde la base, como recordatorios (`155_compras_sin_terminar.sql:132-159`). No se suma ninguna entrada a `vercel.json` |
| Hobby: 12 funciones | El módulo entra en `api/tienda.ts`. Las etapas 1 y 2 no crean ninguna función. Los avisos pueden pedir una (fila siguiente) |
| Hobby: duración de 60 segundos (`vercel.json:18-25`, `api/tienda.ts:38`) | "Leer cargos" trabaja con un presupuesto de tiempo: cada llamada tiene 10 segundos de espera, van de a 2 a la vez y pasados 40 segundos no empieza otro producto; guarda lo que alcanzó y la pantalla pide el resto. Releer un precio son 2 llamadas; buscar el precio sugerido, hasta 8 por producto (12 con la tercera) |
| Avisos de Mercado Libre: exigen 200 en 500 ms. Con más de 80 % de errores o alta intermitencia los desactiva, y hay que editar la aplicación para reactivarlos | LEÍDO: `api/tienda.ts` carga los 16 módulos en una sola función (`api/tienda.ts:3-18`), con el cliente de Supabase y el de correo (`api/_shared/mailer.ts:1`); con poco tráfico, casi cada aviso la encuentra fría. No se pudo medir: no hay acceso a Vercel. Antes de la etapa 3 se mide en producción el arranque en frío de `/api/tienda` con una ruta que solo responde, y el número se anota acá. Si pasa de 300 ms, los avisos se reciben fuera del enrutador: una función mínima propia en `api/` (gasta el lugar 12) o una función de Supabase sin sesión, que ya hay (`supabase/config.toml:43-44`), que solo valida la clave e inserta. En los dos casos el aviso se guarda y se responde; se procesa después (`waitUntil` ya se usa así, `api/_shared/avisos.ts:254`). LEÍDO: el aviso de Mercado Pago consulta el pago antes de responder (`api/_tienda/pagos.ts:533-560`), así que responder primero es un camino nuevo |
| Avisos perdidos, o temas desactivados | La relectura desde la base es el camino principal y no el respaldo: cada pocos minutos lee la lista de avisos perdidos de Mercado Libre, que guarda 2 días, y busca las órdenes recientes. Si Mercado Libre desactiva los temas, lo de ese lapso no queda en esa lista: el panel avisa cuando deja de recibir avisos y Nico vuelve a tildar los temas en la aplicación, a mano |
| Dónde se guardan los avisos | En una tabla propia de la etapa 3, `mercadolibre_avisos`, solo para el servidor: identificador del aviso como clave única, tema, recurso, cuándo llegó y cuándo se procesó, con índice por pendientes. LEÍDO: `avisos_recibidos` no sirve para esto. Su fila se escribe después de procesar y la clave es "id:estado", que se conoce recién al consultar al proveedor (`111_pagos.sql:59-67`, `api/_tienda/pagos.ts:555-558`, `:618-621`); el aviso de Mercado Libre trae solo el recurso, y con esa clave los avisos siguientes de la misma orden se perderían. La idempotencia de la venta se da al procesar: se consulta la orden y se guarda por su identificador, comparando el estado |
| Avisos sin firma | El aviso nunca se cree: solo dispara una consulta a la API con el token propio. La dirección lleva una clave larga, guardada en una variable de entorno propia y comparada en tiempo constante. LEÍDO: no equivale al código de Mobbex y Openpay, que se deriva por pago (`api/_shared/cobros.ts:79-87`); esta es una sola por aplicación, fija, y queda escrita en el panel de desarrolladores. Segunda capa: las direcciones IP de origen que publica Mercado Libre; si llega un aviso de otra, el panel lo avisa, sin cortar hasta confirmar la lista. Si la clave se filtra, se cambia la variable y se edita la dirección en la aplicación. SUPUESTO: editarla no dispara otra revisión |
| Revisión de la aplicación | Mercado Libre puede tardar o rechazarla, y mientras tanto el ingreso y los tokens fallan. La etapa 1 se programa y se prueba con respuestas simuladas; vincular espera a la aprobación. Sumar los permisos de publicidad y de promociones (decisión 17) puede reiniciarla: la documentación no lo dice |
| Nada se probó con la cuenta real | Sin token, la API responde 403 a todo. Los lectores de respuestas aceptan las formas que muestra la documentación y fallan con "respuesta inesperada" en vez de poner un cero; un costo de envío en 0 también es dato faltante. La primera corrida real puede pedir ajustes |
| "Pagado solo por aviso firmado" frente a una venta que ya cobró Mercado Libre | LEÍDO: `CLAUDE.md` dice que un pedido se marca pagado solo por aviso firmado y verificado de Mercado Pago o por validación manual registrada; `tienda_marcar_pagado` (`111_pagos.sql:117-146`) se llama solo desde esos caminos y el panel no puede marcar "pagado" a mano (`api/_tienda/orders.ts:197`). Una venta de Mercado Libre llega cobrada y sin aviso firmado. Opciones: (a) confirmarla consultando la orden a la API con el token de la cuenta, que es lo que ya se hace con Mobbex y Openpay, y sumar la excepción a `CLAUDE.md`; (b) que alguien la valide a mano; (c) no convertirla en pedido de la tienda. **Decide Andrés antes de la etapa 3.** Las etapas 1 y 2 no tocan pedidos |
| Token de renovación de un solo uso | Turno en la base con identificador, renovación más corta que el turno y relectura antes de marcar la cuenta caída (3.5). Queda el caso del corte entre recibir y guardar: se vuelve a vincular |
| Pérdida de la clave de cifrado, o cambio de la clave secreta de la aplicación | Las dos cosas invalidan los tokens: se vuelve a vincular. La clave de cifrado se guarda solo en Vercel |
| El stock de AIR no es el que se puede vender | La cuenta resta lo que la tienda ya reservó y pone cero si el dato de AIR es viejo o falta (sección 4). La columna `stock_por_deposito` mantiene a Mercado Libre solo con Rosario aunque la tienda sume un depósito |
| El dólar de la tienda cambia | La ganancia se recalcula al abrir la pantalla; el precio en Mercado Libre no se mueve solo y queda "Desfasado" |
| Reputación de una cuenta nueva | Sin ventas no hay reputación y los límites son más bajos. El panel muestra lo que informa Mercado Libre; no se prometen plazos. Hasta tener reputación verde tampoco hay descuento individual ni campaña del vendedor (etapa 6) |
| La publicidad se cobra por clic y no por venta | El porcentaje de los ajustes es una estimación cargada a mano y la pantalla lo dice. Arranca en 0: mientras Nico no haga publicidad, la cuenta no cambia. Si la hace desde Mercado Libre antes de la etapa 6, el gasto real no se ve en el panel: hay que cargar el porcentaje mirando el gasto en Mercado Libre. Desde la etapa 6 el gasto real va al lado |
| Una promoción o un presupuesto de publicidad se come la ganancia | Regla de la etapa 6: nada baja la ganancia de la mínima sin aviso y confirmación, y lo que se activa fuera del panel se marca al leerlo. Hasta la etapa 6 el panel no lee promociones: un descuento puesto a mano en Mercado Libre no se ve en la cuenta de ganancia |
| Crear o pausar publicidad por API está sin confirmar | La guía pública de Product Ads es solo de consulta y la de escritura pide contraseña. La etapa 6 se parte en dos para que la lectura no dependa de eso; mientras tanto, esas acciones se hacen en Mercado Libre |

## 8. Lo que tienen que hacer Nico y Andrés

Para la etapa 1, en este orden:

1. **Andrés:** decidir la excepción de los tokens cifrados en la base (decisión 14) y confirmar cuánto vale
   `VITE_SITE_URL` en Vercel (decisión 2).
2. **Andrés:** leer en la base la clave `sincronizacion_air` de `tienda_configuracion` (qué depósitos cuentan hoy)
   y contar los productos de AIR sin peso y los de categorías sin medidas.
3. **Nico:** en la aplicación de Mercado Libre, sumar la dirección de retorno nueva,
   `https://<dominio de la tienda>/api/mercadolibre/retorno`, sin sacar la que ya está. Dejar PKCE desactivado y
   los permisos ya pedidos como están. En el mismo paso, si se confirma la decisión 17: pasar Publicidad y
   Promociones, cupones y descuentos de "Sin acceso" a lectura y escritura, y avisar si Mercado Libre muestra que
   la aplicación vuelve a revisión. La etapa 1 no usa esos permisos; hacerlo ahora evita autorizar dos veces.
4. **Nico:** avisar cuando Mercado Libre apruebe la aplicación. Hasta entonces no se puede vincular.
5. **Andrés:** aplicar la migración 183 en el proyecto `teqo` de Supabase, antes de publicar el código que la usa
   (`README.md:44-46`).
6. **Andrés:** cargar en Vercel, en Production, `MERCADOLIBRE_APP_ID`, `MERCADOLIBRE_CLIENT_SECRET` y
   `MERCADOLIBRE_CLAVE_DE_CIFRADO`, y volver a desplegar. Los valores van directo en Vercel: nunca por el chat ni
   al repositorio.
7. **Nico:** abrir el panel en el dominio de la dirección de retorno y, en Mercado Libre › Ajustes, tocar
   "Vincular cuenta", entrando con la cuenta titular de Mercado Libre de Teqo (un colaborador no sirve).
8. **Nico:** en Ajustes, cargar ganancia objetivo y mínima, impuestos estimados, embalaje y el porcentaje de
   publicidad (0 si todavía no hace publicidad). Los impuestos, con el contador.
9. **Nico:** cargar el peso de los productos de AIR que no lo tienen y las medidas de las categorías que falten;
   sin eso no se cotizan.
10. **Nico:** tocar "Leer cargos" y comparar dos o tres productos con la calculadora de Mercado Libre.
11. **Nico:** ver en la cuenta de Mercado Libre si deja elegir el horario de corte y avisar cuál informa
    (decisión 12).

Antes de la etapa 2: **Andrés** decide cómo se prueba con un usuario de prueba. Antes de la etapa 3: **Andrés**
decide la regla de "pagado" y dónde viven las ventas (decisiones 3 y 11) y mide el arranque en frío (sección 7), y
**Nico** suma en la aplicación la dirección de avisos y tilda los temas que indique esa etapa.

Antes de la etapa 6: **Nico** confirma que la aplicación tiene Publicidad y Promociones, cupones y descuentos en
lectura y escritura (decisión 17) y, si se cambiaron después de vincular, vuelve a tocar "Vincular cuenta"
(SUPUESTO: un permiso sumado después pide autorizar de nuevo; la documentación no lo dice). Activa Publicidad en su
cuenta de Mercado Libre (Mi perfil › Publicidad) si va a usarla, y decide cómo se mide un presupuesto contra la
ganancia mínima (decisión 19). **Andrés** le pide a Mercado Libre el acceso a la guía de escritura de Product Ads o
confirma con la cuenta real si se pueden crear y pausar campañas por API. La decisión 20, sobre las promociones
automáticas, se toma antes: con la primera publicación de la etapa 2.
