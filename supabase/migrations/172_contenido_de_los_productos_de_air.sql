-- =============================================================================
-- 172 · Contenido de los productos de AIR: nombre, descripción, ficha técnica y peso de envío
-- Pedido de Nico del 23/12/2026: completar la descripción, las especificaciones y el tamaño para envíos de todos
-- los productos de AIR.
--   · 104 productos de AIR estaban sin contenido: con el texto corto del mayorista como nombre, sin descripción
--     ni ficha, y casi todos sin categoría de la tienda. Los otros 4 ya lo tenían y no se tocan.
--   · Cada uno recibe nombre, marca, descripción corta y larga y ficha técnica, con el formato de los productos
--     ya publicados. Los datos salen de la hoja oficial de cada fabricante (ASUS, MSI, AMD, Intel, Kingston,
--     ADATA / XPG, Hiksemi, Hikvision, Philips, Lenovo, Dell, HP, Gigabyte, Biostar, Gamemax, Cooler Master y
--     Nexxt). En las marcas sin hoja oficial (Arkham, Performance, CX y Memox) va solo lo que dice el nombre del
--     mayorista: no se inventa ningún dato.
--   · Peso de envío (con caja) en 48 productos: el que publica el fabricante, el que declara el mayorista o el
--     que ya usa la tienda para el mismo modelo; en algunas memorias, el peso del módulo. Los otros 56 quedan
--     sin peso porque no hay una fuente, y la tienda les aplica el peso por defecto. Las medidas del paquete
--     son por categoría, no por producto.
--   · Categoría de la tienda en los 97 productos que no tenían o estaban en la categoría madre (Monitores): sin
--     ella no muestran los datos clave ni toman la regla de margen de su categoría. Al cambiar la categoría, la
--     tienda recalcula sola el precio con la regla que corresponda.
--   · Solo completa lo que está vacío: nunca pisa un nombre, una marca, un texto, una ficha, un peso ni una
--     categoría cargados desde el panel. El código del producto (sku) tiene que coincidir, por si el número
--     cambió de dueño; en los tres que no tienen sku se compara el nombre del mayorista.
--   · La dirección de la página (slug) se arma de nuevo con el nombre nuevo solo en los productos que no están
--     publicados; los publicados conservan la suya.
--   · El contenido va comprimido para que la carga entre en un solo paso: las frases que se repiten están una
--     sola vez en v_frases y cada producto las cita con "~" y dos caracteres. El mismo contenido, legible, está
--     en supabase/contenido/172_contenido_de_air.json.
--   · Se comprueba sola, y va en un solo bloque para que valga entera o no valga:
--       - el contenido ya armado y las operaciones llevan una huella: si no llegan como se revisaron, no se
--         cambia nada;
--       - en la base de la tienda, si alguno de los 104 productos no queda completo, falla entera, no cambia
--         nada y dice cuáles son. En una base que no tiene estos productos (una nueva o de pruebas) no hace nada.
-- Idempotente.
-- =============================================================================

DO $migracion$
DECLARE
  c_letras constant text := '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  -- Frases que se repiten en varios productos. En v_productos, "~xy" cita la frase número xy de esta lista (xy es
  -- el número en base 62, empezando por 00).
  v_frases constant jsonb := $d$[
    ". Tiene formato UDIMM: es para PC de escritorio.^Antes de comprarla, revisá que tu motherboard use memoria DDR4: DDR4 y DDR5 no son compatibles entre sí.",
    " y 4 puertos SATA. La ranura principal para la placa de video es ",
    " MT/s con perfiles de overclock.^Para almacenamiento tiene ",
    ", para procesadores AMD Ryzen de las series 7000, 8000 y 9000 (socket AM5). Tiene ",
    " para usar los gráficos integrados del procesador",
    ", que usa inteligencia artificial para subir los cuadros por segundo, y con trazado de rayos (ray tracing).^Tiene 3 DisplayPort 2.1b y 1 HDMI 2.1",
    "|Formato=Micro ATX|Memoria compatible=DDR5|Slots de memoria=", "|Velocidad máxima de memoria=",
    ".^Sirve para trabajar, estudiar y ver contenido", ". En el panel trasero tiene salidas HDMI",
    " GB a 3200 MHz, formato UDIMM para PC de escritorio.#Es una memoria DDR4 de ",
    " Hz. Tiene un tiempo de respuesta de ", ", resolución Full HD (1920 x 1080) y frecuencia de ",
    " Micro ATX con chipset AMD ", ". Tiene soporte VESA para colgarlo en la pared",
    "4 slots para memoria DDR5, hasta 256 GB, y admite velocidades de hasta ", "|Ranura para placa de video=",
    "#Formato=UDIMM (PC de escritorio)|Tipo=DDR4|Capacidad=",
    "esos cuadros por segundo. El panel IPS mantiene los colores al mirarlo de costado.^Conexiones",
    " mm (ancho × profundidad × alto)|Peso=", " x16.^Trae red cableada", ".#Es un monitor de 27 pulgadas con panel ",
    "|Salidas de video=HDMI", "panel VA tiene buen contraste, con negros más profundos.^Conexiones",
    "|M.2 PCIe 5.0=Sí|Puertos SATA=4|Red=2,5 Gb", " DDR5, Micro ATX#Motherboard", "|Tiempo de respuesta=",
    " slots de memoria DDR5", " ranuras M.2 (una de ellas PCIe 5.0)", "|Memoria compatible=DDR",
    " y DisplayPort|Garantía=12 meses", " mm de largo: revisá que entre en tu gabinete.#GPU",
    " pensada para jugar en 1080", "GB que trabaja a 3200 MHz", "|Resolución=1920 x 1080",
    "-M0EAY0##ASUS##46#Motherboard", " y admite velocidades de hasta ", "|Ángulo de visión=178°/178°",
    ".#Pantalla=27 pulgadas|Panel", " revisá que tu notebook use memoria DDR4: DDR4 y DDR5 no son compatibles entre sí.",
    " cd/m² y contraste de ", " para socket AM5, con ", " GB|Velocidad=3200 MHz",
    " ms|Soporte VESA=Sí|Puertos HDMI=1|Puertos VGA", ". El panel IPS mantiene los colores", " kg|Garantía=12 meses",
    "alimenta con 1 conector de 16 pines y el fabricante recomienda una fuente",
    ", para procesadores Intel Core Ultra serie 200 ", " slots para memoria DDR", " para placas madre con ",
    "|Salidas=3 DisplayPort 2.1b y 1 HDMI 2.1", " pulgadas Full HD 100 Hz#Monitor de",
    " GB a 3200 MHz, formato SODIMM para notebook.#Es una memoria DDR", "es una placa de video con chip",
    "|Bluetooth=Bluetooth 5,", "|Alimentación extra=1 conector de 16 pines|Fuente recomendada",
    "GB DDR4 3200 MHz para PC#Memoria DDR", " hilos, de arquitectura ", "Micro ATX con chipset Intel ",
    "Arquitectura=Blackwell|Núcleos CUDA", "|Medidas con la base", "|Conexiones de video", "NVIDIA GeForce RTX 5060",
    "la placa de video tiene que llegar", "|Gráficos integrados=", " es un procesador de ",
    "|Bus de memoria=128 bits|Velocidad de memoria",
    "alimenta con 1 conector de 8 pines y el fabricante recomienda una fuente", "Placa de video GeForce RTX",
    " pulgadas con panel ", "|Puertos SATA=4|Red=", "|Cooler incluido=No|Presentación", " GHz|Frecuencia máxima=",
    " 1440p. Es compatible con DLSS", " de costado.^Conexiones", " Gbps|Frecuencia máxima",
    "|Alimentación extra=1 conector de 8 pines|Fuente recomendada", " que hay que comprar aparte",
    " MSI GeForce RTX 5060", "|Parlantes integrados", " para socket LGA1851, con ", "Hz#Monitor de 27 pulgadas ",
    "OEM sin cooler#Procesador", "de arquitectura Blackwell", " o en un brazo.#Pantalla", "el movimiento más fluido",
    "SODIMM para notebook#Memoria DDR", "1 conector de 16 pines y una fuente de",
    " pulgadas VA Full HD a 100 Hz.#Es un monitor de ", " y red de 2,5 Gb.#La ASUS TUF Gaming",
    "un brazo. Tiene parlantes integrados", "Es un procesador para una", "la versión OEM (tray)",
    " con entradas VGA y HDMI.#Es un monitor de ", " con bus de 128 bits. Llega", "Sí|Gráficos=AMD Radeon ",
    "socket LGA1851). Tiene ", "PCI Express=PCIe 5.0", " MHz|Interfaz=PCIe 5.0", "(notebook)|Tipo=DDR4|Capacidad=",
    "##MSI##46#Motherboard MSI", "|Color=Negro|Garantía=12 meses",
    ", que usa inteligencia artificial para subir los cuadros por segundo, y con trazado de rayos (ray tracing).^",
    "45#Procesador AMD Ryzen ", "1 conector de 8 pines y una fuente de", "300 cd/m²|Contraste=", "Hz|Garantía=36 meses",
    ".^Antes de comprarla", "junto con una placa de video", "sirve para una PC de oficina", " que alcanzan para usar",
    " arranca sin placa de video", ". Tiene formato SODIMM", "Tiene gráficos integrados ", "45#Procesador Intel Core i",
    "PC sin placa de video", " GHz, para socket LGA1700", "23#Monitor Hikvision", "nm|Garantía=12 meses",
    " tiene 4608 núcleos CUDA", " DisplayPort|Frecuencia=", "Funciona con memoria DDR", "|Socket=LGA1700|Núcleos",
    "22#Monitor gamer Arkham", ", con gráficos Radeon ", "|Disipador=No|Módulos", "4608|Memoria de video",
    "ATX con chipset Intel Z890", "Memoria RAM Hiksemi Future", " tiene gráficos integrados", "Familia=Intel Core i",
    "No|Litografía=Intel ", " GHz, para socket AM", "|Puertos DisplayPort", "sumás una placa de video",
    "#48#Memoria RAM Kingston", " ms|Soporte VESA=Sí|Puertos HDMI=", "Arquitectura=Alder Lake", "de 27 pulgadas Full HD ",
    "NVIDIA GeForce RTX 5070", " revisá que entre en tu gabinete", " DDR5, ATX#Motherboard", " VGA|Garantía=12 meses",
    " VGA y HDMI.#Pantalla=", "|Velocidad de memoria", "#48#Memoria RAM ADATA", "Trae gráficos Intel ",
    "ATX con chipset AMD ", "#46#Motherboard ASUS Prime", "GB DDR4 3200 MHz para PC",
    ": DDR4 y DDR5 no son compatibles entre sí.", " para PC de escritorio", " almacenamiento tiene",
    "#Monitor Performance", ", para procesadores ", ". En el panel trasero tiene", "Está pensada para jugar",
    "Micro ATX#Motherboard", " compatible con DLSS", "#Monitor inteligente", ".#Es una memoria DDR"
  ]$d$;
  -- Un producto por línea, con los campos separados por "#": número, sku, nombre del mayorista (solo si no tiene
  -- sku), marca, peso en kg, categoría, nombre, descripción corta, descripción larga y ficha (clave=valor|clave=valor).
  -- "^" es un salto de línea y "`" una comilla doble. Un campo vacío quiere decir que ese dato no se toca.
  v_productos constant jsonb := $d$[
    "1000#MAM-T6HA-225PK-RB##Cooler Master#2.02#52#Cooler para procesador Cooler Master V8 ACE 3DHP, 2 ventiladores de 120 mm, para AMD#Cooler de aire en torre para procesadores AMD (sockets AM4 y AM5), con 2 ventiladores de 120 mm.#Es un cooler de aire en torre para el procesador, con 6 tubos de calor (2 del tipo 3DHP y 4 del tipo SCCHP), aletas de aluminio y 2 ventiladores de 120 mm. El ventilador delantero gira hasta 2500 rpm y el trasero hasta 2050 rpm.^Es compatible con los sockets AMD AM4 y AM5. Mide 138,95 × 136,47 × 167,3 mm: antes de comprarlo,~2g y que sea compatible con el socket de tu procesador. Es de color negro.#Tipo=Cooler de aire en torre|Tamaño del ventilador=120 mm|Sockets compatibles=AMD AM4 y AM5|Ventiladores=2|Velocidad=hasta 2500 rpm (delantero) y 2050 rpm (trasero)|Tubos de calor=6|Medidas=138,95 × 136,47 × 167,3 mm|Color=Negro",
    "1406#ASU650SS-512GT-R###0.051###Disco SSD de 512 GB, 2,5` SATA, lectura de hasta 520 MB/s.#Es un disco SSD de 512 GB en formato 2,5` con conexión SATA. Sirve~2r y notebooks con bahía de 2,5`. Lee hasta 520 MB/s y escribe hasta 450 MB/s.^Comparado con un disco rígido, hace que el sistema arranque y los programas abran más rápido.#Tipo=SSD|Formato=2,5`|Capacidad=512 GB|Interfaz=SATA 3.0|Lectura=520 MB/s|Escritura=450 MB/s|Disipador=No",
    "1678#KF432C16BB2A/8##Kingston#0.0574~2b Fury Beast RGB de 8 ~0U4 de 8~0a8 ~0x, con latencia CL16 y 1,35 V~00^Tiene disipador e iluminación RGB. Es de color negro.~0h8~0G|Latencia=CL16|Voltaje=1,35 V|Disipador=Sí|Módulos=1|Iluminación=RGB|Color=Negro",
    "1689#AD4S320016G22-SGN##ADATA#0.035~2l de 16 GB DDR4 3200 MHz ~1o4 de 16~0Q4 de 16 ~0x, con latencia CL22 y 1,2 V~1O: es para notebooks y mini PC~1J,~0D Es de color verde.#Formato=SODIMM ~1B16~0G|Latencia=CL22|Voltaje=1,2 V~21=1|Iluminación=No|Color=Verde",
    "1706#AD4U32008G22-SGN##ADATA#0.01~2l de 8 ~0U4 de 8~0a8 ~0x, con latencia CL22 y 1,2 V~00 Es de color verde.~0h8~0G|Latencia=CL22|Voltaje=1,2 V~21=1|Iluminación=No|Color=Verde",
    "2309#A520M-A PRO###0.7416###Motherboard~0dA520 para socket AM4, con 2 slots de memoria DDR4 y red de 1 Gb.#La MSI A520M-A PRO es una motherboard~0dA520~2uAMD Ryzen con socket AM4. Tiene 2~0M4~0A4600~021 ranura M.2~01PCIe 3.0~0k de 1 Gb~09 y DVI-D~04.#Chipset=AMD A520|Socket=AM4|Formato=Micro ATX~0t4|Slots de memoria=2~074600 MT/s~0gPCIe 3.0 x16|Ranuras M.2=1~181 Gb~0m y DVI-D",
    "2751#BX8071512400F##Intel#0.449#~1Q5-12400F, 6 núcleos, LGA1700#Procesador de 6 núcleos y 12 hilos, de 2,5 a 4,4~1S, con cooler incluido. No~25: necesita placa de video.#El Intel Core i5-12400F~136 núcleos y 12~0VAlder Lake,~0Nsocket LGA1700. Trabaja desde 2,5 GHz hasta 4,4 GHz y tiene 18 MB de caché.^~1t PC de juegos o de trabajo, ~1K.^~1X4 o DDR5, según la placa madre (hasta DDR4-3200 o DDR5-4800), y tiene PCIe 5.0. No~25: necesita una placa de video. Viene con cooler en la caja.#~2d|~265~1Y=6|Hilos=12|Frecuencia base=2,5~1a4,4 GHz|Caché=18 MB~0t4 y DDR5~07DDR4-3200 / DDR5-4800|~1z y 4.0~12No|Cooler incluido=Sí|Potencia base=65 W|Potencia turbo máxima=117 W|Desbloqueado=~277",
    "2764#BX80768265##Intel#0.5#45#Procesador Intel Core Ultra 7 265, 20 núcleos, LGA1851#Procesador de 20 núcleos y 20 hilos, de 2,4 a 5,3 GHz,~1igráficos Intel Graphics y cooler incluido.#El Intel Core Ultra 7 265~1320 núcleos (8 de rendimiento y 12 de eficiencia) y 20~0VArrow Lake,~0Nsocket LGA1851. Trabaja desde 2,4 GHz en los núcleos de rendimiento hasta 5,3 GHz y tiene 30 MB de caché.^~1t PC de juegos o de trabajo, ~1K. Con 20 núcleos también rinde en edición de video, render y otros programas que aprovechan muchos núcleos.^Usa memoria DDR5 (hasta 6400 MHz) y tiene PCIe 5.0. ~2mGraphics (4 núcleos Xe),~1M la ~1R; para jugar hace falta una. Viene con cooler en la caja.#Arquitectura=Arrow Lake|Familia=Intel Core Ultra 7|Socket=LGA1851|Núcleos=20 (8 de rendimiento y 12 de eficiencia)|Hilos=20|Frecuencia base=2,4 GHz (núcleos de rendimiento)|Frecuencia máxima=5,3 GHz|Caché=30 MB~0t5~07DDR5-6400|~1z y 4.0~12Sí|Gráficos=Intel Graphics (4 núcleos Xe)|Cooler incluido=Sí|Potencia base=65 W|Potencia turbo máxima=182 W|Desbloqueado=No|Litografía=TSMC N3B",
    "3016##CPU AMD RYZEN 7 5755G AM4 PRO MPK CON COOLER#####Procesador de 8 núcleos y 16 hilos, de 3,8 a 4,6~284~20y cooler incluido.#El AMD Ryzen 7 PRO 5755G~138 núcleos y 16~0VZen 3,~0Nsocket AM4. Trabaja de 3,8 a 4,6 GHz y tiene 16 MB de caché L3.^~1PRadeon:~1N y ~1L, de estudio o de juegos livianos. Si más adelante ~2a, el procesador sigue sirviendo.^Usa memoria DDR4 (hasta 3200 MHz) y tiene PCIe 3.0. Es la presentación MPK (multipack) de AMD e incluye cooler.#Arquitectura=Zen 3|Familia=AMD Ryzen 7 PRO|Socket=AM4|Núcleos=8|Hilos=16|Frecuencia base=3,8~1a4,6 GHz|Caché L3=16 MB~0t4~073200 MHz|PCI Express=PCIe 3.0~12~1xGraphics|Cooler incluido=Sí|Presentación=MPK (multipack)|TDP=65 W|Litografía=7 nm",
    "3018##GAB GAMEMAX NOVA N5 1*FAN FRGB ATX##4.8###Gabinete Mid Tower con panel lateral de vidrio templado y 1 ventilador RGB incluido.#Es un gabinete Mid Tower para armar una PC de escritorio. Admite motherboards ATX, Micro ATX y Mini-ITX. Tiene panel lateral de vidrio templado para ver los componentes y frente de malla. Trae 1 ventilador trasero de 120 mm con iluminación RGB fija, y tiene lugar para 2 ventiladores de 120 mm al frente.^Admite placas de video de hasta 360 mm de largo, coolers de hasta 156 mm de alto y fuentes ATX. También entra una refrigeración líquida de 240 mm al frente o de 120 mm atrás. Antes de comprarlo, revisá que entren la placa de video y el cooler que vas a usar.#Formato=Mid Tower|Motherboards compatibles=ATX, Micro ATX y Mini-ITX|Panel lateral=Vidrio templado|Ventiladores=1 trasero de 120 mm incluido|Iluminación=RGB fija (ventilador)|Largo máximo de placa de video=36 cm|Alto máximo del cooler=15,6 cm|Fuentes compatibles=ATX|Ranuras de expansión=7|Bahías=2 de 3,5` y 2 de 2,5`|Puertos frontales=1 USB 3.0, 1 USB 2.0 y audio|Medidas=200 × 430 × 437~0j4 kg",
    "3019##FUENTE 550W PERFORMANCE SATA*4 BOX#Performance####Fuente de alimentación de 550 W, con 4 conectores SATA.#Es una fuente de alimentación de 550 W, con 4 conectores SATA.^Alcanza para una PC de oficina o una de juegos con una placa de video de consumo bajo o medio. Antes de elegirla, revisá la fuente que recomienda el fabricante de tu placa de video.#Potencia=550 W",
    "3020#MMD416G32U######Memoria DDR4 de 16~0a16 ~0x~00~0h16~0G",
    "3021#912-V397-1008##MSI#1.03#47#Placa de video MSI GeForce RTX 3060 Ventus 2X OC de 12 GB GDDR6#~16 3060 con 12 GB GDDR6,~0wp. Usa ~1G 550 W.#La MSI GeForce RTX 3060 Ventus 2X OC ~0R NVIDIA GeForce RTX 3060, de arquitectura Ampere: tiene 3584 núcleos CUDA y 12 GB de memoria GDDR6 con bus de 192 bits. Llega a 1807 MHz.^Está~0wp. Es~2y~1ETiene 3 DisplayPort 1.4 y 1 HDMI 2.1. Se ~15 de 550 W o más. Mide 235~0v=NVIDIA GeForce RTX 3060|Arquitectura=Ampere|Núcleos CUDA=3584|Memoria de video=12 GB GDDR6|Bus de memoria=192 bits~2k=15~1d=1807 MHz|Interfaz=PCIe 4.0|Salidas=3 DisplayPort 1.4 y 1 HDMI 2.1~1e=550 W|Consumo=170 W|Largo=235 mm|Medidas=235 x 124 x 42 mm|Ventiladores=2|Garantía=12 meses",
    "3022#317500670##Hikvision#3.16#~1T DS-D5022F2-1V2 de 21,5~0P 21,5~1q21,5~17VA~0c100~0b7 ms, brillo de 250~0E3000:1~08. El ~0n: 1 HDMI, 1 VGA~0e~1m=21,5 pulgadas|Panel=VA~0y|Brillo máximo=250 cd/m²|Contraste=3000:1~0q7~0H=1|Frecuencia=100 Hz~0B~0Y=493,3 × 185,7 × 393,5~0j2,02~0J",
    "3023#271E1SCA/55##Philips#6.7#24#Monitor curvo Philips 271E1SCA ~2e75 Hz#Monitor curvo de 27 pulgadas VA Full HD a 75 Hz.#Es un monitor curvo de 27~17VA~0c75~0b4 ms y contraste de 3000:1. La curvatura es 1500R~08. El ~0n: VGA y HDMI~0e o en ~1s~0C=VA~0y|Contraste=3000:1~0q4 ms|Soporte VESA=Sí~0Z=VGA y HDMI|Frecuencia=75 Hz|Diseño=Curvo|Curvatura=1500R|Color=Negro~1h=Sí~0B~0Y=611 × 202 × 462~0j4,5~0J",
    "3024#241V8L/77##Philips#4.85#23#Monitor Philips 241V8L de 23,8 pulgadas Full HD#Monitor de 23,8 pulgadas VA Full HD.#Es un monitor de 23,8~17VA y resolución Full HD (1920 x 1080). Tiene brillo de 250 cd/m²~08. El ~0n: VGA y HDMI~0e~1m=23,8 pulgadas|Panel=VA~0y|Brillo máximo=250 cd/m²|Soporte VESA=Sí~0Z=VGA y HDMI~0B~0Y=540 × 220 × 416~0j3,03~0J",
    "3025#317500609##Hikvision#2.4#~1T DS-D5019S0-1P0 de 18,5 pulgadas HD 75 Hz#Monitor de 18,5 pulgadas HD a 75 Hz.#Es un monitor de 18,5 pulgadas con resolución HD (1366 x 768) y frecuencia de 75~0b14 ms, brillo de 200~0E1000:1~08.^Conexiones: 1 HDMI, 1 VGA~0e~1m=18,5 pulgadas|Resolución=1366 x 768|Brillo máximo=200 cd/m²|Contraste=1000:1~0q14~0H=1|Frecuencia=75 Hz~0B~0Y=447 × 200,2 × 351~0j1,9~0J",
    "3026#90LM05L1-B013Y0##ASUS#10.74#23#Monitor ASUS ProArt PA278QV de 27 pulgadas QHD 75 ~1jIPS QHD a 75 Hz~0lIPS, resolución QHD (2560 x 1440) y frecuencia de 75~0b5 ms, brillo de 350~0E1000:1. Cubre el 100 % del espacio de color sRGB.^La línea ProArt de ASUS está pensada para diseño, fotografía y edición de video~0I al mirarlo~1c: 1 HDMI, 1 DisplayPort, 1 Mini DisplayPort, 1 DVI. Suma 4 puertos USB-A para conectar periféricos~0e o en ~1s. La base regula altura, inclinación y giro, y permite rotar la pantalla a vertical~0C=IPS|Resolución=2560 x 1440|Brillo máximo=350 cd/m²|Contraste=1000:1~0q5~2c1~29=1|Puertos Mini DisplayPort=1|Puertos DVI=1|Puertos USB-A=4|Frecuencia=75 Hz|Diseño=Plano~1h=Sí~0B|Línea=ProArt|Ajuste=Altura, inclinación, giro y pivote~0Y=615 × 226 × 532~0j7,56~0J",
    "3027#NHC-B100##Nexxt##~2z Wi-Fi para bebé Nexxt NHC-B100~2z para bebé con conexión Wi-Fi.#Es un monitor inteligente para bebé con conexión Wi-Fi: sirve para ver a distancia la habitación del bebé.#Tipo=Monitor para bebé|Conexión=Wi-Fi|Garantía=6 meses",
    "3028#P2425H##Dell#6.78#23#Monitor Dell P2425H de 23,8~0P 23,8 pulgadas IPS Full HD a 100 Hz.#Es un monitor de 23,8~17IPS~0c100~0b5 ms, brillo de 250~0E1500:1~08~0I al mirarlo~1c: 1 HDMI, 1 DisplayPort, 1 VGA.#Pantalla=23,8 pulgadas|Panel=IPS~0y|Brillo máximo=250 cd/m²|Contraste=1500:1~0q5 ms|Puertos HDMI=1~29=1|Puertos VGA=1|Frecuencia=100 Hz~0B|Garantía=36 meses",
    "3029#317500671##Hikvision#3.85#~1T DS-D5024F2-AV2 de 23,8~0P 23,8~1q23,8~17VA~0c100~0b7 ms, brillo de 250~0E4000:1~08. El ~0n: 1 HDMI, 1 VGA~0e~1m=23,8 pulgadas|Panel=VA~0y|Brillo máximo=250 cd/m²|Contraste=4000:1~0q7~0H=1|Frecuencia=100 Hz~0B~0Y=539,7 × 185,7 × 427,3~0j2,85~0J",
    "3030#912-V812-201##MSI#0.61#47#Placa de video MSI GeForce RTX 3050 Ventus 2X OC de 6 GB GDDR6#~16 3050 con 6 GB GDDR6,~0wp. No necesita alimentación extra; fuente recomendada de 300 W.#La MSI GeForce RTX 3050 Ventus 2X OC ~0R NVIDIA GeForce RTX 3050, de arquitectura Ampere: tiene 2304 núcleos CUDA y 6 GB de memoria GDDR6 con bus de 96 bits. Llega a 1492 MHz.^Está~0wp. Es~2y~1ETiene 1 DisplayPort 1.4a y 2 HDMI 2.1. No necesita alimentación extra: toma la energía de la placa madre. El fabricante recomienda una fuente de 300 W. Mide 189~0v=NVIDIA GeForce RTX 3050|Arquitectura=Ampere|Núcleos CUDA=2304|Memoria de video=6 GB GDDR6|Bus de memoria=96 bits~2k=14~1d=1492 MHz|Interfaz=PCIe 4.0 x8|Salidas=1 DisplayPort 1.4a y 2 HDMI 2.1|Alimentación extra=No necesita|Fuente recomendada=300 W|Consumo=70 W|Largo=189 mm|Medidas=189 x 109 x 42 mm|Ventiladores=2|Garantía=12 meses",
    "3031#GMX27F100##Gamemax#4.75#23#Monitor Gamemax GMX27F100 de 27~0P 27 pulgadas Fast IPS Full HD a 100 Hz~0lFast IPS~0c100~0b14 ms, brillo de 250~0E1000:1~08~0I al mirarlo~1c: HDMI y VGA~0e o en un brazo~0C=Fast IPS~0y|Brillo máximo=250 cd/m²|Contraste=1000:1~0q14 ms|Soporte VESA=Sí~0Z=HDMI y VGA|Frecuencia=100 Hz|Color=Negro~1h=No|Peso=3,4~0J",
    "3032#ARK27220FI8##Arkham##~1Z ARK27220FI8 ~2e220 ~1jFast IPS Full HD a 220 Hz~0lFast IPS~0c220~0b1 ms.^La frecuencia de 220 Hz muestra ~1n en juegos rápidos; para aprovecharla, ~11 a ~0i: HDMI y DisplayPort~0C=Fast IPS~0y~0q1 ms~0Z=HDMI y~1W220 ~1I",
    "3033#90YV0MR0-M0AA00##ASUS##47#Placa de video ASUS TUF Gaming GeForce RTX 5060 Ti OC de 8 GB GDDR7#~16 5060 Ti con 8 GB GDDR7,~0wp y 1440p. Usa ~1p 550 W.#La ASUS TUF Gaming GeForce RTX 5060 Ti OC ~0R ~10 Ti, ~1l:~1V y 8 GB de memoria GDDR7~1w a 2692 MHz.^Está~0wp y~1b 4~05b. Se ~0K de 550 W o más. Mide 302 mm de largo y ocupa 3,1 slots:~2g.#GPU=~10 Ti|~0X=~22=8 GB GDDR7~14=28~1d=2692~1A~0Ob~0T=550 W|Largo=302 mm|Ancho=3,1 slots|Medidas=302 x 133,5 x 62 mm|Iluminación=ARGB|Garantía=12 meses",
    "3034#912-V532-289##MSI#1.149#47#Placa de video MSI GeForce RTX 5070 Ventus 2X OC de 12 GB GDDR7#~16 5070 con 12 GB GDDR7, pensada para jugar en 1440p. Usa ~1p 650 W.#La MSI GeForce RTX 5070 Ventus 2X OC ~0R ~2f, ~1l: tiene 6144 núcleos CUDA y 12 GB de memoria GDDR7 con bus de 192 bits. Llega a 2557 MHz.^~2w en~1b 4~05b. Se ~0K de 650 W o más. Mide 236~0v=~2f|~0X=6144|Memoria de video=12 GB GDDR7|Bus de memoria=192 bits~2k=28~1d=2557~1A~0Ob~0T=650 W|Consumo=250 W|Largo=236 mm|Medidas=236 x 126 x 50 mm|Ventiladores=2|Garantía=12 meses",
    "3035#317500674##Hikvision#6.1#~1T DS-D5032F3-1V0S de 32 pulgadas Full HD 75 Hz#Monitor de 32 pulgadas VA Full HD a 75 Hz.#Es un monitor de 32~17VA~0c75~0b8 ms, brillo de 300~0E4000:1~08. El ~0n: 1 HDMI, 1 VGA~0e o en ~1s.#Pantalla=32 pulgadas|Panel=VA~0y|Brillo máximo=~1H4000:1~0q8~0H=1|Frecuencia=75 Hz~1h=Sí~0B~0Y=735,1 × 208 × 489,2~0j4,55~0J",
    "3036#912-V535-084##MSI#0.862#47#Placa de video~1g Ti Ventus 2X OC Plus de 16 GB GDDR7#~16 5060 Ti con 16 GB GDDR7,~0wp y 1440p. Usa ~1G 600 W.#La~1g Ti Ventus 2X OC Plus ~0R ~10 Ti, ~1l:~1V y 16 GB de memoria GDDR7~1w a 2617 MHz.^Está~0wp y~1b 4~05b. Se ~15 de 600 W o más. Mide 227~0v=~10 Ti|~0X=~22=16 GB GDDR7~14=28~1d=2617~1A x8~0Ob~1e=600 W|Consumo=180 W|Largo=227 mm|Medidas=227 x 126 x 41 mm|Ventiladores=2|Garantía=12 meses",
    "3037#912-V536-022##MSI#1.345#47#Placa de video~1g Ti Gaming Trio OC de 8 GB GDDR7#~16 5060 Ti con 8 GB GDDR7,~0wp y 1440p. Usa ~1p 600 W.#La~1g Ti Gaming Trio OC ~0R ~10 Ti, ~1l:~1V y 8 GB de memoria GDDR7~1w a 2662 MHz.^Está~0wp y~1b 4~05b. Se ~0K de 600 W o más. Mide 300~0v=~10 Ti|~0X=~22=8 GB GDDR7~14=28~1d=2662~1A x8~0Ob~0T=600 W|Consumo=180 W|Largo=300 mm|Medidas=300 x 125 x 44 mm|Ventiladores=3|Garantía=12 meses",
    "3038#912-V536-026##MSI#1.219#47#Placa de video~1g Ti Gaming OC de 8 GB GDDR7#~16 5060 Ti con 8 GB GDDR7,~0wp y 1440p. Usa ~1p 600 W.#La~1g Ti Gaming OC ~0R ~10 Ti, ~1l:~1V y 8 GB de memoria GDDR7~1w a 2662 MHz.^Está~0wp y~1b 4~05b. Se ~0K de 600 W o más. Mide 247~0v=~10 Ti|~0X=~22=8 GB GDDR7~14=28~1d=2662~1A x8~0Ob~0T=600 W|Consumo=180 W|Largo=247 mm|Medidas=247 x 135 x 51 mm|Garantía=12 meses",
    "3039#GV-N5070EAGLE OC-12GD##Gigabyte##47#Placa de video Gigabyte GeForce RTX 5070 Eagle OC SFF de 12 GB GDDR7#~16 5070 con 12 GB GDDR7, pensada para jugar en 1440p. Usa ~1p 750 W.#La Gigabyte GeForce RTX 5070 Eagle OC SFF ~0R ~2f, ~1l: tiene 6144 núcleos CUDA y 12 GB de memoria GDDR7 con bus de 192 bits. Llega a 2587 MHz.^~2w en~1b 4~05b. Se ~0K de 750 W o más. Mide 290~0v=~2f|~0X=6144|Memoria de video=12 GB GDDR7|Bus de memoria=192 bits~2k=28~1d=2587 MHz~0Ob~0T=750 W|Largo=290 mm|Medidas=290 x 120 x 50 mm|Garantía=12 meses",
    "3040#PF185R##Performance##23~2t PF185R de 19 pulgadas#Monitor de 19 pulgadas~1v19 pulgadas~08.^Conexiones:~2j19 pulgadas~0Z=VGA y HDMI|Garantía=12 meses",
    "3041#ARK25320FI8##Arkham##~1Z ARK25320FI8 de 25 pulgadas Full HD 320 Hz#Monitor de 25 pulgadas Fast IPS Full HD a 320 Hz.#Es un monitor de 25~17Fast IPS~0c320~0b1 ms.^La frecuencia de 320 Hz muestra ~1n en juegos rápidos; para aprovecharla, ~11 a ~0i: HDMI y DisplayPort.#Pantalla=25 pulgadas|Panel=Fast IPS~0y~0q1 ms~0Z=HDMI y~1W320 ~1I",
    "3042#90LM0880-B01OY1##ASUS#4.1#23#Monitor ASUS VP227HF de 21,45~0P 21,45~1q21,45~17VA~0c100~0b1 ms (MPRT), brillo de 250~0E4000:1~08. El ~0n: 1 HDMI, 1 VGA~0e~1m=21,45 pulgadas|Panel=VA~0y|Brillo máximo=250 cd/m²|Contraste=4000:1~0q1 ms (MPRT)|Soporte VESA=Sí|Puertos HDMI=1|Puertos VGA=1|Frecuencia=100 Hz|Diseño=Plano~1h=No~0B|Ajuste=Inclinación~0Y=492,7 × 204,4 × 363,8~0j2,6~0J",
    "3043#CX185M##CX##23#Monitor CX CX185M de 20 pulgadas 100 Hz#Monitor de 20 pulgadas IPS a 100 Hz~1v20~17IPS y frecuencia de 100 Hz~08~0I al mirarlo~1c:~2j20 pulgadas|Panel=IPS~0Z=VGA y HDMI|Frecuencia=100 ~1I",
    "3044#216863##Performance##23~2t PF215R de 22 pulgadas#Monitor de 22 pulgadas~1v22 pulgadas~08.^Conexiones:~2j22 pulgadas~0Z=VGA y HDMI|Garantía=12 meses",
    "3045#ARK27210QI8P##Arkham##~1Z ARK27210QI8P de 27 pulgadas QHD 210 ~1jFast IPS QHD a 210 Hz~0lFast IPS, resolución QHD (2560 x 1440) y frecuencia de 210~0b0,5 ms.^La frecuencia de 210 Hz muestra ~1n en juegos rápidos; para aprovecharla, ~11 a ~0i: HDMI y DisplayPort~0C=Fast IPS|Resolución=2560 x 1440~0q0,5 ms~0Z=HDMI y~1W210 ~1I",
    "3046#ARK34200WI8P##Arkham##24#Monitor gamer curvo Arkham ARK34200WI8P de 34 pulgadas UWQHD 200 Hz#Monitor curvo de 34 pulgadas VA UWQHD a 200 Hz.#Es un monitor curvo de 34~17VA, resolución UWQHD (3440 x 1440) y frecuencia de 200~0b1 ms. La curvatura es 1500R.^La frecuencia de 200 Hz muestra ~1n en juegos rápidos; para aprovecharla, ~11 a esos cuadros por segundo. El panel VA tiene buen contraste, con negros más profundos. El formato ultrawide (21:9) da más ancho para jugar y para trabajar con varias ventanas.#Pantalla=34 pulgadas|Panel=VA|Resolución=3440 x 1440~0q1 ms|Frecuencia=200 Hz|Diseño=Curvo|Curvatura=1500R|Garantía=36 meses",
    "3047#PF236U##Performance##23~2t PF236U de 24 pulgadas#Monitor de 24 pulgadas~1v24 pulgadas~08.^Conexiones:~2j24 pulgadas~0Z=VGA y HDMI|Garantía=12 meses",
    "3048#317500672##Hikvision#5.36#~1T DS-D5027F2-1P2 de 27~0P 27 pulgadas IPS Full HD a 100 Hz~0lIPS~0c100~0b14 ms, brillo de 300~0E1300:1~08~0I al mirarlo~1c: 1 HDMI, 1 VGA~0e o en un brazo~0C=IPS~0y|Brillo máximo=~1H1300:1~0q14~0H=1|Frecuencia=100 Hz|Peso=3,93~0J",
    "3049#9S6-3CE51T-049##MSI#6.2#22#Monitor gamer MSI MAG 272F X24 ~2e240 ~1jRapid IPS Full HD a 240 Hz~0lRapid IPS~0c240~0b0,5 ms, brillo de 300~0E1000:1.^La frecuencia de 240 Hz muestra ~1n en juegos rápidos; para aprovecharla, ~11 a ~0i: 2 HDMI, 1 DisplayPort~0e o en un brazo~0C=Rapid IPS~0y|Brillo máximo=~1H1000:1~0q0,5~2c2~29=1|Frecuencia=240 Hz|Diseño=Plano~1h=No~0B|HDR=HDR Ready|Ajuste=Inclinación~0Y=612,6 × 249,7 × 439,9~0j3,9~0J",
    "3050#9U5C1AA##HP#5.54#23#Monitor HP Series 3 Pro 324pv de 23,8~0P 23,8~1q23,8~17VA~0c100~0b5 ms, brillo de 250~0E3000:1~08. El ~0n: 1 HDMI, 1 VGA~0e~1m=23,8 pulgadas|Panel=VA~0y|Brillo máximo=250 cd/m²|Contraste=3000:1~0q5~0H=1|Frecuencia=100 Hz|Peso=3,56~0J",
    "3051#ARK27275QI8P##Arkham##~1Z ARK27275QI8P de 27 pulgadas QHD 275 ~1jFast IPS QHD a 275 Hz~0lFast IPS, resolución QHD (2560 x 1440) y frecuencia de 275~0b0,5 ms.^La frecuencia de 275 Hz muestra ~1n en juegos rápidos; para aprovecharla, ~11 a ~0i: HDMI y DisplayPort~0C=Fast IPS|Resolución=2560 x 1440~0q0,5 ms~0Z=HDMI y~1W275 ~1I",
    "3052#ARK27340QI8P##Arkham##~1Z ARK27340QI8P de 27 pulgadas QHD 340 ~1jFast IPS QHD a 340 Hz~0lFast IPS, resolución QHD (2560 x 1440) y frecuencia de 340~0b0,5 ms.^La frecuencia de 340 Hz muestra ~1n en juegos rápidos; para aprovecharla, ~11 a ~0i: HDMI y DisplayPort~0C=Fast IPS|Resolución=2560 x 1440~0q0,5 ms~0Z=HDMI y~1W340 ~1I",
    "3053#90LM02W0-B011Y1##ASUS#4.95#23#Monitor ASUS VA249HG de 23,8 pulgadas Full HD 120 Hz#Monitor de 23,8 pulgadas IPS Full HD a 120 Hz.#Es un monitor de 23,8~17IPS~0c120~0b1 ms (MPRT), brillo de 300~0E1500:1~08~0I al mirarlo~1c: 1 HDMI, 1 VGA~0e~1m=23,8 pulgadas|Panel=IPS~0y|Brillo máximo=~1H1500:1~0q1 ms (MPRT)|Soporte VESA=Sí|Puertos HDMI=1|Puertos VGA=1|Frecuencia=120 Hz|Diseño=Plano~1h=No~0B|Ajuste=Inclinación~0Y=540 × 191 × 408~0j3,2~0J",
    "3054#CX270K##CX##23#Monitor CX CX270K de 27 pulgadas 120 ~1jIPS a 120 Hz con entradas VGA y HDMI~0lIPS y frecuencia de 120 Hz~08~0I al mirarlo~1c: VGA y HDMI~0C=IPS~0Z=VGA y HDMI|Frecuencia=120 ~1I",
    "3055#912-V535-218##MSI#0.851#47#Placa de video~1g Ti Shadow 2X Plus de 16 GB GDDR7#~16 5060 Ti con 16 GB GDDR7,~0wp y 1440p. Usa ~1G 600 W.#La~1g Ti Shadow 2X Plus ~0R ~10 Ti, ~1l:~1V y 16 GB de memoria GDDR7~1w a 2587 MHz.^Está~0wp y~1b 4~05b. Se ~15 de 600 W o más. Mide 226~0v=~10 Ti|~0X=~22=16 GB GDDR7~14=28~1d=2587~1A x8~0Ob~1e=600 W|Consumo=180 W|Largo=226 mm|Medidas=226 x 126 x 41 mm|Ventiladores=2|Garantía=12 meses",
    "3056#221V8LB3/55##Philips#4.35#23#Monitor Philips 221V8LB3 de 21,5 pulgadas Full HD 120 Hz#Monitor de 21,5 pulgadas VA Full HD a 120 Hz.#Es un monitor de 21,5~17VA~0c120~0b4 ms, brillo de 250~0E3000:1~08. El ~0n: VGA y HDMI~0e~1m=21,5 pulgadas|Panel=VA~0y|Brillo máximo=250 cd/m²|Contraste=3000:1~0q4 ms|Soporte VESA=Sí~0Z=VGA y HDMI|Frecuencia=120 Hz|Color=Negro~0B~0Y=493 × 220 × 369~0j2,63~0J",
    "3057#317500738##Hikvision#4.9#~1T DS-D5027F3-2P2 de 27~0P 27 pulgadas IPS Full HD a 100 Hz~0lIPS~0c100~0b14 ms, brillo de 300~0E1300:1~08~0I al mirarlo~1c: 1 HDMI, 1 VGA~0e o en un brazo~0C=IPS~0y|Brillo máximo=~1H1300:1~0q14~0H=1|Frecuencia=100 Hz~0B|Peso=3,45~0J",
    "3058#64BEKAR1AR##Lenovo#6.4#23#Monitor Lenovo ThinkVision S27-4e de 27~0P 27 pulgadas IPS Full HD a 100 Hz~0lIPS~0c100~0b4 ms, brillo de 300~0E1500:1~08~0I al mirarlo~1c: 1 HDMI, 1 VGA~0e o en un brazo~0C=IPS~0y|Brillo máximo=~1H1500:1~0q4~0H=1|Frecuencia=100 Hz|Diseño=Plano|Color=Negro~1h=No~0Y=611,9 × 210 × 443,5~0j4,1 kg|Garantía=36 meses",
    "3059#90LM0C20-B011Y1##ASUS#7.9#22#Monitor gamer ASUS TUF Gaming VG279QML5A ~2e240 ~1jFast IPS Full HD a 240 Hz~0lFast IPS~0c240~0b1 ms, brillo de 300~0E1000:1.^La frecuencia de 240 Hz muestra ~1n en juegos rápidos; para aprovecharla, ~11 a ~0i: 2 HDMI, 1 DisplayPort~0e o en ~1s. La base regula altura, inclinación y giro, y permite rotar la pantalla a vertical~0C=Fast IPS~0y|Brillo máximo=~1H1000:1~0q1~2c2~29=1|Frecuencia=240 Hz|Diseño=Plano~1h=Sí~0B|HDR=HDR10|Ajuste=Altura, inclinación, giro y pivote~0Y=615 × 215 × 547~0j5,8~0J",
    "3060#90LM0AL0-B01KY1##ASUS#8.73#23#Monitor ASUS ProArt PA27JCV de 27 pulgadas 5K#Monitor de 27 pulgadas IPS 5K~0lIPS, resolución 5K (5120 x 2880) y frecuencia de 60~0b5 ms, brillo de 400~0E1500:1. Cubre el 99 % del espacio de color DCI-P3.^La línea ProArt de ASUS está pensada para diseño, fotografía y edición de video~0I al mirarlo~1c: 1 HDMI, 1 DisplayPort, 1 USB-C. El puerto USB-C lleva video y carga una notebook con hasta 96 W. Suma 3 puertos USB-A para conectar periféricos~0e o en ~1s. La base regula altura, inclinación y giro, y permite rotar la pantalla a vertical~0C=IPS|Resolución=5K|Brillo máximo=400 cd/m²|Contraste=1500:1~0q5 ms|Soporte VESA=Sí|Puertos USB-C=1|Puertos HDMI=1~29=1|Puertos USB-A=3|Frecuencia=60 Hz|Diseño=Plano~1h=Sí~0B|HDR=HDR10|Línea=ProArt|Ajuste=Altura, inclinación, giro y pivote~0Y=612,2 × 215 × 538,1~0j5,91~0J",
    "3061#912-V550-012##MSI#0.829#47#Placa de video~1g Ventus 2X OC de 8 GB GDDR7#~16 5060 con 8 GB GDDR7,~0wp y 1440p. Usa ~1G 550 W.#La~1g Ventus 2X OC ~0R ~10, ~1l: tiene 3840 núcleos CUDA y 8 GB de memoria GDDR7~1w a 2535 MHz.^Está~0wp y~1b 4~05b. Se ~15 de 550 W o más. Mide 197~0v=~10|~0X=3840|Memoria de video=8 GB GDDR7~14=28~1d=2535~1A x8~0Ob~1e=550 W|Consumo=145 W|Largo=197 mm|Medidas=197 x 120 x 41 mm|Ventiladores=2|Garantía=12 meses",
    "3062#YD3400C5FHSBX##AMD##~1F5 3400G, 4 núcleos, AM4#Procesador de 4 núcleos y 8 hilos, de 3,7 a 4,2~284~20RX Vega 11 y cooler incluido.#El AMD Ryzen 5 3400G~134 núcleos y 8~0VZen+,~0Nsocket AM4. Trabaja de 3,7 a 4,2 GHz y tiene 4 MB de caché L3.^~1PRadeon RX Vega 11:~1N y ~1L, de estudio o de juegos livianos. Si más adelante ~2a, el procesador sigue sirviendo.^Usa memoria DDR4 y tiene PCIe 3.0. Viene con cooler en la caja.#Arquitectura=Zen+|Familia=AMD Ryzen 5|Socket=AM4|Núcleos=4|Hilos=8|Frecuencia base=3,7~1a4,2 GHz|Caché L3=4 MB~0t4|PCI Express=PCIe 3.0~12~1xRX Vega 11|Cooler incluido=Sí|TDP=65 W|Litografía=12 ~1U",
    "3063#YD3200C5M4MFH##AMD##~1F3 3200G, 4 núcleos, AM4, ~1k de 4 núcleos y 4 hilos, de 3,6 a 4,0~284~20Vega 8. Versión OEM (tray), sin cooler.#El AMD Ryzen 3 3200G~134 núcleos y 4~0VZen+,~0Nsocket AM4. Trabaja de 3,6 a 4,0 GHz y tiene 4 MB de caché L3.^~1PRadeon Vega 8:~1N y ~1L, de estudio o de juegos livianos. Si más adelante ~2a, el procesador sigue sirviendo.^Usa memoria DDR4 (hasta 2933 MHz) y tiene PCIe 3.0. Es ~1u: viene sin la caja de venta al público y sin cooler,~1f.#Arquitectura=Zen+|Familia=AMD Ryzen 3|Socket=AM4|Núcleos=4|Hilos=4|Frecuencia base=3,6~1a4,0 GHz|Caché L3=4 MB~0t4~072933 MHz|PCI Express=PCIe 3.0~12~1xVega 8~19=OEM (tray), sin caja|TDP=65 W|Litografía=12 ~1U",
    "3064#KVR32N22S8/16##Kingston#~2b KVR de 16 ~0U4 de 16~0a16 ~0x, con latencia CL22 y 1,2 V~00~0h16~0G|Latencia=CL22|Voltaje=1,2 V~21=1|Iluminación=No",
    "3065#90MB1500-M0EAY0##ASUS#0.85~2o A520M-K, AM4, DDR4, ~2x~0dA520 para socket AM4, con 2 slots de memoria DDR4 y red de 1 Gb.#La ASUS Prime A520M-K es una motherboard~0dA520~2uAMD Ryzen con socket AM4. Tiene 2~0M4, hasta 64 GB,~0A5100~021 ranura M.2~01PCIe 3.0~0k de 1 Gb~09 y VGA~04.#Chipset=AMD A520|Socket=AM4|Formato=Micro ATX~0t4|Slots de memoria=2|Memoria máxima=64 GB~075100 MT/s~0gPCIe 3.0 x16|Ranuras M.2=1~181 Gb~0m y~2i",
    "3066#911-7C96-067~1C B550M-A PRO, AM4, DDR4, ~2x~0dB550 para socket AM4, con 2 slots de memoria DDR4 y red de 1 Gb.#La MSI B550M-A PRO es una motherboard~0dB550~2uAMD Ryzen con socket AM4. Tiene 2~0M4~0A4600~021 ranura M.2~01PCIe 4.0~0k de 1 Gb~09 y DVI-D~04.#Chipset=AMD B550|Socket=AM4|Formato=Micro ATX~0t4|Slots de memoria=2~074600 MT/s~0gPCIe 4.0 x16|Ranuras M.2=1~181 Gb~0m y DVI-D|Garantía=12 meses",
    "3068#SIGMA 540 BK##Gamemax#0.93#52#Cooler para procesador Gamemax Sigma 540, torre con ventilador de 130 mm, negro#Cooler de aire en torre para procesador, con 6 tubos de calor y un ventilador de 130 mm. Disipa hasta 200 W.#Es un cooler de aire en torre para el procesador, con 6 tubos de calor (heat pipes) de contacto directo, 54 aletas de aluminio y un ventilador de 130 mm con conexión PWM de 4 pines. Disipa hasta 200 W. El ventilador gira de 600 a 1500 rpm y llega a 37,2 dB(A) como máximo.^Es compatible con los sockets Intel LGA1700 y LGA115x y con AMD AM4 y AM5. Mide 157 mm de alto: antes de comprarlo,~2g y que sea compatible con el socket de tu procesador. Es de color negro.#Tipo=Cooler de aire en torre|Tamaño del ventilador=130 mm|TDP=200 W|Ventiladores=1|Velocidad=600 a 1500 rpm|Ruido máximo=37,2 dB(A)|Tubos de calor=6|Sockets compatibles=Intel LGA1700 y LGA115x; AMD AM4 y AM5|Conector=PWM de 4 pines|Medidas=130 × 73 × 157 mm (largo × ancho × alto)|Peso=656 g~1D",
    "3069#324101122##Hiksemi#0.008#48#Memoria RAM Hiksemi de 16 GB DDR4 3200 MHz ~1o4 de 16~0Q4 de 16 ~0x~1O: es para notebooks y mini PC~1J,~0D#Formato=SODIMM ~1B16~0G|Disipador=No|Garantía=12 meses",
    "3070#YD3000C6M2OFH##AMD##45#Procesador AMD Athlon 3000G, 2 núcleos, AM4, ~1k de 2 núcleos y 4 hilos, a 3,5~284~20Vega 3. Versión OEM (tray), sin cooler.#El AMD Athlon 3000G~132 núcleos y 4 hilos~0Nsocket AM4. Trabaja a 3,5 GHz y tiene 4 MB de caché L3.^~1PRadeon Vega 3:~1N y ~1L o de estudio.^Usa memoria DDR4 (hasta 2667 MHz) y tiene PCIe 3.0. Es ~1u: viene sin la caja de venta al público y sin cooler,~1f.#Familia=AMD Athlon|Socket=AM4|Núcleos=2|Hilos=4|Frecuencia base=3,5 GHz|Caché L3=4 MB~0t4~072667 MHz|PCI Express=PCIe 3.0~12~1xVega 3~19=OEM (tray), sin caja|TDP=35 W|Litografía=14 ~1U",
    "3071#324102482##Hiksemi##48#Memoria RAM Hiksemi de 32 ~0U4 de 32~0a32 ~0x~00~0h32~0G|Módulos=1|Garantía=12 meses",
    "3072#KVR32S22S8/16##Kingston#0.05~2b KVR de 16 GB DDR4 3200 MHz ~1o4 de 16~0Q4 de 16 ~0x, con latencia CL22 y 1,2 V~1O: es para notebooks y mini PC~1J,~0D#Formato=SODIMM ~1B16~0G|Latencia=CL22|Voltaje=1,2 V~21=1|Iluminación=No",
    "3073#KVR32S22D8/32##Kingston#~2b KVR de 32 GB DDR4 3200 MHz ~1o4 de 32~0Q4 de 32 ~0x, con latencia CL22 y 1,2 V~1O: es para notebooks y mini PC~1J,~0D#Formato=SODIMM ~1B32~0G|Latencia=CL22|Voltaje=1,2 V~21=1|Iluminación=No",
    "3074#324102111##Hiksemi#0.07#48#~24 de 16 ~2p, negra#Memoria DDR4 de 16~0a16 ~0x~00^Tiene disipador. Es de color negro.~0h16~0G|Disipador=Sí|Iluminación=No~1D",
    "3075#324102114##Hiksemi#0.07#48#~24 de 32 ~2p, negra#Memoria DDR4 de 32~0a32 ~0x~00^Tiene disipador. Es de color negro.~0h32~0G|Disipador=Sí|Iluminación=No~1D",
    "3076#324102043##Hiksemi#0.07#48#~24 RGB de 32 ~0U4 de 32~0a32 ~0x~00^Tiene disipador e iluminación RGB.~0h32~0G|Disipador=Sí|Iluminación=RGB|Garantía=12 meses",
    "3077#90MB1IM0~0z ASUS ROG Strix Z890-E Gaming WiFi, LGA1851,~2h ~23~1i4~0r, Wi-Fi 7 y red de 5 Gb.#La ASUS ROG Strix Z890-E Gaming WiFi es una motherboard ~23~0L(~1y~0f9200~027 ranuras M.2 (3 de ellas PCIe 5.0)~01PCIe 5.0~0k de 5 Gb, Wi-Fi 7 y Bluetooth 5,4~09, DisplayPort y Thunderbolt 4 (USB-C)~04.#Chipset=Intel Z890|Socket=LGA1851|Formato=ATX~0t5|Slots de memoria=4|Memoria máxima=256 GB~079200 MT/s~0gPCIe 5.0 x16|Ranuras M.2=7|M.2 PCIe 5.0=Sí~185 Gb|Wi-Fi=Wi-Fi 7~0S4~0m, DisplayPort y Thunderbolt 4 (USB-C)|Garantía=12 meses",
    "3078#90MB1I70~0z ASUS Prime Z890-P WiFi, LGA1851,~2h ~23~1i4~0r, Wi-Fi 7 y red de 2,5 Gb.#La ASUS Prime Z890-P WiFi es una motherboard ~23~0L(~1y~0f8666~024~0s~01PCIe 5.0~0k de 2,5 Gb, Wi-Fi 7 y Bluetooth 5,4~09, DisplayPort y Thunderbolt 4 (USB-C)~04.#Chipset=Intel Z890|Socket=LGA1851|Formato=ATX~0t5|Slots de memoria=4|Memoria máxima=256 GB~078666 MT/s~0gPCIe 5.0 x16|Ranuras M.2=4~0o|Wi-Fi=Wi-Fi 7~0S4~0m, DisplayPort y Thunderbolt 4 (USB-C)|Garantía=12 meses",
    "3079#90MB1JV0~0z ASUS TUF Gaming B860M-Plus WiFi, LGA1851,~0p ~0WB860~1i4~0r, Wi-Fi 7~1r B860M-Plus WiFi es una motherboard ~0WB860~0L(~1y~0f8800~023~0s~01PCIe 5.0~0k de 2,5 Gb, Wi-Fi 7 y Bluetooth 5,4~09 y DisplayPort~04.#Chipset=Intel B860|Socket=LGA1851~064|Memoria máxima=256 GB~078800 MT/s~0gPCIe 5.0 x16|Ranuras M.2=3~0o|Wi-Fi=Wi-Fi 7~0S4~0m~0u",
    "3080#90MB1K00~0z ASUS Prime B860M-A, LGA1851,~0p ~0WB860~1i4~0r y red de 2,5 Gb.#La ASUS Prime B860M-A es una motherboard ~0WB860~0L(~1y~0f8666~022~0s~01PCIe 5.0~0k de 2,5 Gb~09 y DisplayPort~04.#Chipset=Intel B860|Socket=LGA1851~064|Memoria máxima=256 GB~078666 MT/s~0gPCIe 5.0 x16|Ranuras M.2=2~0o~0m~0u",
    "3081#90MB1J10~0z ASUS Prime B840M-A, AM5,~0p~0dB840~0F4~0r y red de 2,5 Gb.#La ASUS Prime B840M-A es una motherboard~0dB840~03~0f7600~023 ranuras M.2~01PCIe 4.0~0k de 2,5 Gb~09 y DisplayPort~04.#Chipset=AMD B840|Socket=AM5~064|Memoria máxima=256 GB~077600 MT/s~0gPCIe 4.0 x16|Ranuras M.2=3~182,5 Gb~0m~0u",
    "3082#90MB1IY0~0z ASUS TUF Gaming B850M-Plus WiFi, AM5,~0p~0dB850~0F4~0r, Wi-Fi 6E~1r B850M-Plus WiFi es una motherboard~0dB850~03~0f8000~023~0s~01PCIe 5.0~0k de 2,5 Gb, Wi-Fi 6E y Bluetooth 5,3~09 y DisplayPort~04.#Chipset=AMD B850|Socket=AM5~064|Memoria máxima=256 GB~078000 MT/s~0gPCIe 5.0 x16|Ranuras M.2=3~0o|Wi-Fi=Wi-Fi 6E~0S3~0m~0u",
    "3083#90MB1N10~0z ASUS Prime H810M-K, LGA1851,~0p ~0WH810~1i2~0r y red de 1 Gb.#La ASUS Prime H810M-K es una motherboard ~0WH810~0L(~1y2~0M5, hasta 128 GB,~0A7200 MT/s.^Para~2s 1 ranura M.2~01PCIe 4.0~0k de 1 Gb~09 y VGA~04.#Chipset=Intel H810|Socket=LGA1851~062|Memoria máxima=128 GB~077200 MT/s~0gPCIe 4.0 x16|Ranuras M.2=1~181 Gb~0m y~2i",
    "3084#A620MH AURORA##Biostar##46#Motherboard Biostar A620MH Aurora, AM5,~0p~0dA620A~0F2~0r y red de 1 Gb.#La Biostar A620MH Aurora es una motherboard~0dA620A~032~0M5.^Para~2s 1 ranura M.2~01PCIe 4.0~0k de 1 Gb~09 y VGA~04.#Chipset=AMD A620A|Socket=AM5~062~0gPCIe 4.0 x16|Ranuras M.2=1~181 Gb~0m y~2i",
    "3085#90MB1J20~0z ASUS Prime B840M-A WiFi, AM5,~0p~0dB840~0F4~0r, Wi-Fi 6E y red de 2,5 Gb.#La ASUS Prime B840M-A WiFi es una motherboard~0dB840~03~0f7600~023 ranuras M.2~01PCIe 4.0~0k de 2,5 Gb, Wi-Fi 6E y Bluetooth 5,3~09 y DisplayPort~04.#Chipset=AMD B840|Socket=AM5~064|Memoria máxima=256 GB~077600 MT/s~0gPCIe 4.0 x16|Ranuras M.2=3~182,5 Gb|Wi-Fi=Wi-Fi 6E~0S3~0m~0u",
    "3086#324102037##Hiksemi#0.07#48#~24 RGB de 8 ~0U4 de 8~0a8 ~0x~00^Tiene disipador e iluminación RGB.~0h8~0G|Disipador=Sí|Iluminación=RGB|Garantía=12 meses",
    "3087#AX4U32008G16A-SBKD35##ADATA#0.027~2l XPG Gammix D35 de 8 ~2p, negra#Memoria DDR4 de 8~0a8 ~0x, con latencia CL16 y 1,35 V~00^Tiene disipador. Es de color negro.~0h8~0G|Latencia=CL16|Voltaje=1,35 V|Disipador=Sí|Módulos=1|Iluminación=No~1D",
    "3088#90MB1LP0-M0EAY0##ASUS#1.28~2o B650EM-A, AM5,~0p~0dB650~0F4~0r y red de 2,5 Gb.#La ASUS Prime B650EM-A es una motherboard~0dB650~03~0f8000~023~0s~01PCIe 5.0~0k de 2,5 Gb~09 y DisplayPort~04.#Chipset=AMD B650|Socket=AM5~064|Memoria máxima=256 GB~078000 MT/s~0gPCIe 5.0 x16|Ranuras M.2=3~0o~0m~0u",
    "3089#911-7E64-001~1C PRO H810M-B, LGA1851,~0p ~0WH810~1i2~0r y red de 2,5 Gb.#La MSI PRO H810M-B es una motherboard ~0WH810~0L(~1y2~0M5~0A7200 MT/s.^Para~2s 1 ranura M.2~01PCIe 5.0~0k de 2,5 Gb~09 y DisplayPort~04.#Chipset=Intel H810|Socket=LGA1851~062~077200 MT/s~0gPCIe 5.0 x16|Ranuras M.2=1~182,5 Gb~0m~0u",
    "3090#911-7E76-002~1C PRO B840M-B, AM5,~0p~0dB840~0F2~0r y red de 2,5 Gb.#La MSI PRO B840M-B es una motherboard~0dB840~032~0M5~0A8000~022 ranuras M.2~01PCIe 4.0~0k de 2,5 Gb~09 y VGA~04.#Chipset=AMD B840|Socket=AM5~062~078000 MT/s~0gPCIe 4.0 x16|Ranuras M.2=2~182,5 Gb~0m y~2i",
    "3091#90MB1LV0-M0EAY0##ASUS#1.1~2o B850M-K, AM5,~0p~0dB850~0F2~0r y red de 2,5 Gb.#La ASUS Prime B850M-K es una motherboard~0dB850~032~0M5, hasta 128 GB,~0A9600~022~0s~01PCIe 5.0~0k de 2,5 Gb~09 y DisplayPort~04.#Chipset=AMD B850|Socket=AM5~062|Memoria máxima=128 GB~079600 MT/s~0gPCIe 5.0 x16|Ranuras M.2=2~0o~0m~0u",
    "3092#90MB1LU0~0z ASUS TUF Gaming B650EM-Plus WiFi, AM5,~0p~0dB650~0F4~0r, Wi-Fi 6E~1r B650EM-Plus WiFi es una motherboard~0dB650~03~0f8000~023~0s~01PCIe 5.0~0k de 2,5 Gb, Wi-Fi 6E y Bluetooth 5,3~09 y DisplayPort~04.#Chipset=AMD B650|Socket=AM5~064|Memoria máxima=256 GB~078000 MT/s~0gPCIe 5.0 x16|Ranuras M.2=3~0o|Wi-Fi=Wi-Fi 6E~0S3~0m~0u",
    "3093#324102196##Hiksemi##48#Memoria RAM Hiksemi Sword RGB de 16 ~0U4 de 16~0a16 ~0x~00^Tiene iluminación RGB.~0h16~0G|Iluminación=RGB|Garantía=12 meses",
    "3094#MMD432G32U##Memox##48#Memoria RAM Memox de 32 ~0U4 de 32~0a32 ~0x~00~0h32~0G",
    "3095#MMD432G32S##Memox##48#Memoria RAM Memox de 32 GB DDR4 3200 MHz ~1o4 de 32~0Q4 de 32 ~0x~1O: es para notebooks y mini PC~1J,~0D#Formato=SODIMM ~1B32~0G",
    "3097#MMD532G56S##Memox##48#Memoria RAM Memox de 32 GB DDR5 5600 MHz ~1o5 de 32 GB a 5600 MHz, formato SODIMM para notebook~2A5 de 32 GB que trabaja a 5600 MHz~1O: es para notebooks y mini PC~1J, revisá que tu notebook use memoria DDR5~2q#Formato=SODIMM (notebook)|Tipo=DDR5|Capacidad=32 GB|Velocidad=5600 MHz",
    "3098#90MB1LC0~0z ASUS Prime B850-Plus, AM5,~2h ~2nB850~0F4~0r y red de 2,5 Gb.#La ASUS Prime B850-Plus es una motherboard ~2nB850~03~0f8000~023~0s~01PCIe 5.0~0k de 2,5 Gb~09 y DisplayPort~04.#Chipset=AMD B850|Socket=AM5|Formato=ATX~0t5|Slots de memoria=4|Memoria máxima=256 GB~078000 MT/s~0gPCIe 5.0 x16|Ranuras M.2=3~0o~0m~0u",
    "3099#90MB1LW0~0z ASUS B850M AYW Gaming WiFi, AM5,~0p~0dB850~0F2~0r, Wi-Fi 6 y red de 2,5 Gb.#La ASUS B850M AYW Gaming WiFi es una motherboard~0dB850~032~0M5, hasta 128 GB,~0A9600~022~0s~01PCIe 5.0~0k de 2,5 Gb, Wi-Fi 6 y Bluetooth 5,3~2v una salida HDMI~04.#Chipset=AMD B850|Socket=AM5~062|Memoria máxima=128 GB~079600 MT/s~0gPCIe 5.0 x16|Ranuras M.2=2~0o|Wi-Fi=Wi-Fi 6~0S3~0m|Garantía=12 meses",
    "3100#100-000000158##AMD##~1F5 3500X, AM4, ~1k AMD Ryzen 5 3500X para socket AM4, de 65 W. Versión OEM (tray), sin cooler.#El AMD Ryzen 5 3500X es un procesador~0Nsocket AM4, con un consumo (TDP) de 65 W.^Es ~1u: viene sin la caja de venta al público y sin cooler,~1f.#Familia=AMD Ryzen 5|Socket=AM4|TDP=65 W~19=OEM (tray), sin caja|Garantía=12 meses",
    "3102#100-000001277##AMD##~1F9 9950X, 16 núcleos, AM5, ~1k de 16 núcleos y 32 hilos, de 4,3 a 5,7 GHz,~0Fgráficos Radeon. Versión OEM (tray), sin cooler.#El AMD Ryzen 9 9950X~1316 núcleos y 32~0VZen 5,~0Nsocket AM5. Trabaja de 4,3 a 5,7 GHz y tiene 64 MB de caché L3.^~1t PC de juegos o de trabajo, ~1K. Con 16 núcleos también rinde en edición de video, render y otros programas que aprovechan muchos núcleos.^Usa memoria DDR5 y tiene PCIe 5.0. Trae gráficos Radeon básicos,~1M la ~1R; para jugar hace falta una. Es ~1u: viene sin la caja de venta al público y sin cooler,~1f.#Arquitectura=Zen 5|Familia=AMD Ryzen 9|Socket=AM5|Núcleos=16|Hilos=32|Frecuencia base=4,3~1a5,7 GHz|Caché L3=64 MB~0t5|~1z~12~1xGraphics~19=OEM (tray), sin caja|TDP=170 W|Litografía=4 ~1U",
    "3103#90MB1MZ0~0z ASUS TUF Gaming A620AM-Plus WiFi, AM5,~0p~0dA620A~0F4~0r, Wi-Fi 6~1r A620AM-Plus WiFi es una motherboard~0dA620A~03~0f7600~022 ranuras M.2~01PCIe 4.0~0k de 2,5 Gb, Wi-Fi 6 y Bluetooth 5,3~09 y DisplayPort~04.#Chipset=AMD A620A|Socket=AM5~064|Memoria máxima=256 GB~077600 MT/s~0gPCIe 4.0 x16|Ranuras M.2=2~182,5 Gb|Wi-Fi=Wi-Fi 6~0S3~0m~0u",
    "3104#911-7E76-001~1C B840M Gaming WiFi 6E, AM5,~0p~0dB840~0F2~0r, Wi-Fi 6E y red de 2,5 Gb.#La MSI B840M Gaming WiFi 6E es una motherboard~0dB840~032~0M5~0A8000~022 ranuras M.2~01PCIe 4.0~0k de 2,5 Gb, Wi-Fi 6E y Bluetooth 5,3~09 y DisplayPort~04.#Chipset=AMD B840|Socket=AM5~062~078000 MT/s~0gPCIe 4.0 x16|Ranuras M.2=2~182,5 Gb|Wi-Fi=Wi-Fi 6E~0S3~0m~0u",
    "3105#BX8071514100F##Intel##~1Q3-14100F, 4 núcleos, LGA1700#Procesador de 4 núcleos y 8 hilos, de 3,5 a 4,7~1S, con cooler incluido. No~25: necesita placa de video.#El Intel Core i3-14100F~134 núcleos y 8~0VRaptor Lake Refresh,~0Nsocket LGA1700. Trabaja desde 3,5 GHz hasta 4,7 GHz y tiene 12 MB de caché.^~1t PC de oficina, de estudio o de juegos de entrada.^~1X4 o DDR5, según la placa madre (hasta DDR4-3200 o DDR5-4800), y tiene PCIe 5.0. No~25: necesita una placa de video. Viene con cooler en la caja.#Arquitectura=Raptor Lake Refresh|~263~1Y=4|Hilos=8|Frecuencia base=3,5~1a4,7 GHz|Caché=12 MB~0t4 y DDR5~07DDR4-3200 / DDR5-4800|~1z y 4.0~12No|Cooler incluido=Sí|Potencia base=58 W|Potencia turbo máxima=110 W|Desbloqueado=~277|Garantía=12 meses",
    "3106#90MB1JS0~0z ASUS B860M AYW Gaming WiFi, LGA1851,~0p ~0WB860~1i2~0r, Wi-Fi 6 y red de 2,5 Gb.#La ASUS B860M AYW Gaming WiFi es una motherboard ~0WB860~0L(~1y2~0M5, hasta 128 GB,~0A8800~022~0s~01PCIe 4.0~0k de 2,5 Gb, Wi-Fi 6 y Bluetooth 5,3~2v una salida HDMI~04.#Chipset=Intel B860|Socket=LGA1851~062|Memoria máxima=128 GB~078800 MT/s~0gPCIe 4.0 x16|Ranuras M.2=2~0o|Wi-Fi=Wi-Fi 6~0S3~0m|Garantía=12 meses",
    "3107#CM8071504651012 (I)##Intel##~1Q3-12100, 4 núcleos, LGA1700, ~1k de 4 núcleos y 8 hilos, de 3,3 a 4,3~1S, con gráficos UHD 730. Versión OEM (tray), sin cooler.#El Intel Core i3-12100~134 núcleos y 8~0VAlder Lake,~0Nsocket LGA1700. Trabaja desde 3,3 GHz hasta 4,3 GHz y tiene 12 MB de caché.^~1t PC de oficina, de estudio o de juegos de entrada.^~1X4 o DDR5, según la placa madre (hasta DDR4-3200 o DDR5-4800), y tiene PCIe 5.0. ~2mUHD Graphics 730,~1M la ~1R; para jugar hace falta una. Es ~1u: viene sin la caja de venta al público y sin cooler,~1f.#~2d|~263~1Y=4|Hilos=8|Frecuencia base=3,3~1a4,3 GHz|Caché=12 MB~0t4 y DDR5~07DDR4-3200 / DDR5-4800|~1z y 4.0~12Sí|Gráficos=Intel UHD Graphics 730~19=OEM (tray), sin caja|Potencia base=60 W|Potencia turbo máxima=89 W|Desbloqueado=~277|Garantía=12 meses",
    "3108#100-000001404##AMD##~1F7 9700X, 8 núcleos, AM5, ~1k de 8 núcleos y 16 hilos, de 3,8 a 5,5 GHz,~0Fgráficos Radeon. Versión OEM (tray), sin cooler.#El AMD Ryzen 7 9700X~138 núcleos y 16~0VZen 5,~0Nsocket AM5. Trabaja de 3,8 a 5,5 GHz y tiene 32 MB de caché L3.^~1t PC de juegos o de trabajo, ~1K.^Usa memoria DDR5 (hasta 5600 MHz) y tiene PCIe 5.0. Trae gráficos Radeon básicos,~1M la ~1R; para jugar hace falta una. Es ~1u: viene sin la caja de venta al público y sin cooler,~1f.#Arquitectura=Zen 5|Familia=AMD Ryzen 7|Socket=AM5|Núcleos=8|Hilos=16|Frecuencia base=3,8~1a5,5 GHz|Caché L3=32 MB~0t5~075600 MHz|~1z~12~1xGraphics~19=OEM (tray), sin caja|TDP=65 W|Litografía=4 ~1U",
    "3109#911-7E70-011~1C X870E Gaming Plus WiFi, AM5,~2h ~2nX870E~0F4~0r, Wi-Fi 7 y red de 5 Gb.#La MSI X870E Gaming Plus WiFi es una motherboard ~2nX870E~034~0M5~0A8200~023~0s~01PCIe 5.0~0k de 5 Gb, Wi-Fi 7 y Bluetooth 5,4~09 y USB4 (USB-C)~04.#Chipset=AMD X870E|Socket=AM5|Formato=ATX~0t5|Slots de memoria=4~078200 MT/s~0gPCIe 5.0 x16|Ranuras M.2=3|M.2 PCIe 5.0=Sí~185 Gb|Wi-Fi=Wi-Fi 7~0S4~0m y USB4 (USB-C)|Garantía=12 meses",
    "3110#CM8071504650608 (I)##Intel##~1Q5-12400, 6 núcleos, LGA1700, ~1k de 6 núcleos y 12 hilos, de 2,5 a 4,4~1S, con gráficos UHD 730. Versión OEM (tray), sin cooler.#El Intel Core i5-12400~136 núcleos y 12~0VAlder Lake,~0Nsocket LGA1700. Trabaja desde 2,5 GHz hasta 4,4 GHz y tiene 18 MB de caché.^~1t PC de juegos o de trabajo, ~1K.^~1X4 o DDR5, según la placa madre (hasta DDR4-3200 o DDR5-4800), y tiene PCIe 5.0. ~2mUHD Graphics 730,~1M la ~1R; para jugar hace falta una. Es ~1u: viene sin la caja de venta al público y sin cooler,~1f.#~2d|~265~1Y=6|Hilos=12|Frecuencia base=2,5~1a4,4 GHz|Caché=18 MB~0t4 y DDR5~07DDR4-3200 / DDR5-4800|~1z y 4.0~12Sí|Gráficos=Intel UHD Graphics 730~19=OEM (tray), sin caja|Potencia base=65 W|Potencia turbo máxima=117 W|Desbloqueado=~277|Garantía=12 meses",
    "3111#AX5U5600C4616G-SLABRBK##ADATA#0.044~2l XPG Lancer Blade RGB de 16 GB DDR5 5600 MHz para PC, negra#Memoria DDR5 de 16 GB a 5600 MHz, formato UDIMM~2r~2A5 de 16 GB que trabaja a 5600 MHz, con latencia CL46. Tiene formato UDIMM: es~2r~1J, revisá que tu motherboard use memoria DDR5~2q^Tiene iluminación RGB. Es de color negro.#Formato=UDIMM (PC de escritorio)|Tipo=DDR5|Capacidad=16 GB|Velocidad=5600 MHz|Latencia=CL46|Módulos=1|Iluminación=RGB~1D",
    "3112#90MB1FV0~0z ASUS TUF Gaming B650M-E WiFi, AM5,~0p~0dB650~0F4~0r, Wi-Fi 6~1r B650M-E WiFi es una motherboard~0dB650~034~0M5, hasta 192 GB,~0A7600~022~0s~01PCIe 4.0~0k de 2,5 Gb, Wi-Fi 6 y Bluetooth 5,2~09 y DisplayPort~04.#Chipset=AMD B650|Socket=AM5~064|Memoria máxima=192 GB~077600 MT/s~0gPCIe 4.0 x16|Ranuras M.2=2~0o|Wi-Fi=Wi-Fi 6~0S2~0m~0u",
    "3113#CM8071504650506##Intel##~1Q5-12400T, 6 núcleos, LGA1700, ~1k de 6 núcleos y 12 hilos, de 1,8 a 4,2~1S, con gráficos UHD 730. Versión OEM (tray), sin cooler.#El Intel Core i5-12400T~136 núcleos y 12~0VAlder Lake,~0Nsocket LGA1700. Trabaja desde 1,8 GHz hasta 4,2 GHz y tiene 18 MB de caché.^Es un procesador de bajo consumo, con 35 W de potencia base, para una PC de oficina o de estudio.^~1X4 o DDR5, según la placa madre (hasta DDR4-3200 o DDR5-4800), y tiene PCIe 5.0. ~2mUHD Graphics 730,~1M la ~1R; para jugar hace falta una. Es ~1u: viene sin la caja de venta al público y sin cooler,~1f.#~2d|~265~1Y=6|Hilos=12|Frecuencia base=1,8~1a4,2 GHz|Caché=18 MB~0t4 y DDR5~07DDR4-3200 / DDR5-4800|~1z y 4.0~12Sí|Gráficos=Intel UHD Graphics 730~19=OEM (tray), sin caja|Potencia base=35 W|Potencia turbo máxima=74 W|Desbloqueado=~277|Garantía=12 meses",
    "3114#911-7E81-002~1C B850M Gaming Plus WiFi 6E, AM5,~0p~0dB850~0F4~0r, Wi-Fi 6E y red de 2,5 Gb.#La MSI B850M Gaming Plus WiFi 6E es una motherboard~0dB850~034~0M5~0A8200~022~0s~01PCIe 4.0~0k de 2,5 Gb, Wi-Fi 6E y Bluetooth 5,3~09 y DisplayPort~04.#Chipset=AMD B850|Socket=AM5~064~078200 MT/s~0gPCIe 4.0 x16|Ranuras M.2=2~0o|Wi-Fi=Wi-Fi 6E~0S3~0m~0u",
    "3115#YD3400C5FHSPK##AMD##~1F5 3400G, 4 núcleos, AM4, MPK con cooler#Procesador de 4 núcleos y 8 hilos, de 3,7 a 4,2~284~20RX Vega 11 y cooler incluido.#El AMD Ryzen 5 3400G~134 núcleos y 8~0VZen+,~0Nsocket AM4. Trabaja de 3,7 a 4,2 GHz y tiene 4 MB de caché L3.^~1PRadeon RX Vega 11:~1N y ~1L, de estudio o de juegos livianos. Si más adelante ~2a, el procesador sigue sirviendo.^Usa memoria DDR4 y tiene PCIe 3.0. Es la presentación MPK (multipack) de AMD e incluye cooler.#Arquitectura=Zen+|Familia=AMD Ryzen 5|Socket=AM4|Núcleos=4|Hilos=8|Frecuencia base=3,7~1a4,2 GHz|Caché L3=4 MB~0t4|PCI Express=PCIe 3.0~12~1xRX Vega 11|Cooler incluido=Sí|Presentación=MPK (multipack)|TDP=65 W|Litografía=12 ~1U"
  ]$d$;
  -- Las operaciones van como texto para poder comprobar su huella antes de correrlas. $1 es el contenido ya armado.
  v_contenido constant text := $pasos$
    UPDATE public.products p
       SET name_custom = CASE WHEN d.nombre IS NOT NULL AND coalesce(btrim(p.name_custom), '') = ''
                              THEN d.nombre ELSE p.name_custom END,
           slug = CASE WHEN d.nombre IS NOT NULL AND coalesce(btrim(p.name_custom), '') = '' AND p.publicado IS NOT TRUE
                       THEN NULL ELSE p.slug END,
           brand_name = CASE WHEN d.marca IS NOT NULL AND coalesce(btrim(p.brand_name), '') = ''
                             THEN d.marca ELSE p.brand_name END,
           description_short = CASE WHEN coalesce(btrim(p.description_short), '') = '' THEN d.corta ELSE p.description_short END,
           description_full = CASE WHEN coalesce(btrim(p.description_full), '') = '' THEN d.larga ELSE p.description_full END,
           ficha = CASE WHEN p.ficha IS NULL OR p.ficha = '[]'::jsonb THEN d.ficha ELSE p.ficha END,
           weight_kg = CASE WHEN d.peso IS NOT NULL AND coalesce(p.weight_kg, 0) = 0 THEN d.peso::numeric ELSE p.weight_kg END
      FROM jsonb_to_recordset($1) AS d(id integer, sku text, air text, marca text, peso text, nombre text,
                                       corta text, larga text, ficha jsonb)
     WHERE p.id = d.id
       AND coalesce(p.sku, '') = coalesce(d.sku, '')
       AND (d.air IS NULL OR p.name = d.air)
       AND (   (d.nombre IS NOT NULL AND coalesce(btrim(p.name_custom), '') = '')
            OR (d.marca IS NOT NULL AND coalesce(btrim(p.brand_name), '') = '')
            OR coalesce(btrim(p.description_short), '') = ''
            OR coalesce(btrim(p.description_full), '') = ''
            OR p.ficha IS NULL OR p.ficha = '[]'::jsonb
            OR (d.peso IS NOT NULL AND coalesce(p.weight_kg, 0) = 0))
  $pasos$;
  v_categorias constant text := $pasos$
    UPDATE public.products p
       SET category_id = c.id,
           category = c.name
      FROM jsonb_to_recordset($1) AS d(id integer, sku text, air text, cat integer)
      JOIN public.categories c ON c.id = d.cat
     WHERE p.id = d.id
       AND coalesce(p.sku, '') = coalesce(d.sku, '')
       AND (d.air IS NULL OR p.name = d.air)
       AND (p.category_id IS NULL OR p.category_id = 13 OR (p.category_id = c.id AND p.category IS DISTINCT FROM c.name))
  $pasos$;
  v_control constant text := $pasos$
    SELECT count(*) FILTER (WHERE e.presente),
           string_agg(e.id::text || ' (' || e.falta || ')', ', ' ORDER BY e.id) FILTER (WHERE e.falta <> '')
      FROM (
        SELECT d.id,
               p.id IS NOT NULL AS presente,
               CASE WHEN p.id IS NULL THEN 'falta o tiene otro sku'
                    ELSE concat_ws(' ',
                           CASE WHEN coalesce(btrim(p.name_custom), '') = '' THEN 'nombre' END,
                           CASE WHEN coalesce(btrim(p.brand_name), '') = '' THEN 'marca' END,
                           CASE WHEN coalesce(btrim(p.description_short), '') = '' THEN 'corta' END,
                           CASE WHEN coalesce(btrim(p.description_full), '') = '' THEN 'larga' END,
                           CASE WHEN p.ficha IS NULL OR p.ficha = '[]'::jsonb THEN 'ficha' END,
                           CASE WHEN d.peso IS NOT NULL AND coalesce(p.weight_kg, 0) = 0 THEN 'peso' END,
                           CASE WHEN d.cat IS NOT NULL AND (p.category_id IS NULL OR p.category_id = 13) THEN 'rubro' END,
                           CASE WHEN coalesce(p.slug, '') = '' THEN 'slug' END)
               END AS falta
          FROM jsonb_to_recordset($1) AS d(id integer, sku text, air text, peso text, cat integer)
          LEFT JOIN public.products p
            ON p.id = d.id AND coalesce(p.sku, '') = coalesce(d.sku, '') AND (d.air IS NULL OR p.name = d.air)
      ) e
  $pasos$;
  v_huella_pasos constant text :=
    md5(btrim(regexp_replace(v_contenido || ' ' || v_categorias || ' ' || v_control, '[[:space:]]+', ' ', 'g')));
  v_filas jsonb;
  v_huella_contenido text;
  v_cuantos integer;
  v_presentes integer;
  v_faltan text;
BEGIN
  -- 1. Arma el texto de cada producto (cada "~xy" se cambia por la frase número xy) y separa sus campos.
  SELECT jsonb_agg(jsonb_build_object(
           'id', split_part(y.t, '#', 1)::integer,
           'sku', nullif(split_part(y.t, '#', 2), ''),
           'air', nullif(split_part(y.t, '#', 3), ''),
           'marca', nullif(split_part(y.t, '#', 4), ''),
           'peso', nullif(split_part(y.t, '#', 5), ''),
           'cat', nullif(split_part(y.t, '#', 6), '')::integer,
           'nombre', nullif(split_part(y.t, '#', 7), ''),
           'corta', split_part(y.t, '#', 8),
           'larga', split_part(y.t, '#', 9),
           'ficha', (SELECT jsonb_agg(jsonb_build_object('clave', split_part(f.par, '=', 1),
                                                         'valor', substr(f.par, strpos(f.par, '=') + 1)) ORDER BY f.o)
                       FROM unnest(string_to_array(split_part(y.t, '#', 10), '|')) WITH ORDINALITY AS f(par, o))))
    INTO v_filas
    FROM jsonb_array_elements_text(v_productos) AS x(t0)
    CROSS JOIN LATERAL (
      SELECT replace(replace(string_agg(
               CASE WHEN u.o = 1 THEN u.s
                    ELSE (v_frases ->> ((strpos(c_letras, substr(u.s, 1, 1)) - 1) * 62 + strpos(c_letras, substr(u.s, 2, 1)) - 1))
                         || substr(u.s, 3)
               END, '' ORDER BY u.o), '^', chr(10)), '`', '"')
        FROM unnest(string_to_array(x.t0, '~')) WITH ORDINALITY AS u(s, o)) AS y(t);

  -- 2. Huella del contenido ya armado: tiene que ser la del contenido que se revisó.
  SELECT md5(string_agg(
           d.id::text || '#' || coalesce(d.sku, '') || '#' || coalesce(d.air, '') || '#' || coalesce(d.marca, '') || '#' ||
           coalesce(d.peso, '') || '#' || coalesce(d.cat::text, '') || '#' || coalesce(d.nombre, '') || '#' || d.corta || '#' ||
           d.larga || '#' ||
           (SELECT string_agg((z.par ->> 'clave') || '=' || (z.par ->> 'valor'), '|' ORDER BY z.o)
              FROM jsonb_array_elements(d.ficha) WITH ORDINALITY AS z(par, o)),
           '@' ORDER BY d.id)),
         count(*)
    INTO v_huella_contenido, v_cuantos
    FROM jsonb_to_recordset(v_filas) AS d(id integer, sku text, air text, marca text, peso text, cat integer, nombre text,
                                          corta text, larga text, ficha jsonb);

  IF v_huella_pasos <> '2c561a153b07be371c831302cde04e15' OR v_huella_contenido IS DISTINCT FROM 'd9a1f68f29eaaa18ae26640b40821c81'
     OR v_cuantos IS DISTINCT FROM 104 THEN
    RAISE EXCEPTION 'Migración 172: el contenido o las operaciones no llegaron como se revisaron (huellas % y %, % productos). No se cambia nada.',
      v_huella_pasos, v_huella_contenido, v_cuantos;
  END IF;

  -- Si otra operación tiene tomadas las filas de estos productos, no se queda esperando: a los 8 segundos falla y no
  -- cambia nada.
  PERFORM set_config('lock_timeout', '8s', true);

  EXECUTE v_contenido USING v_filas;
  EXECUTE v_categorias USING v_filas;

  -- En la base de la tienda todos tienen que quedar completos, con lo de esta migración o con lo que ya tenían.
  EXECUTE v_control INTO v_presentes, v_faltan USING v_filas;
  IF v_presentes > 0 AND v_faltan IS NOT NULL THEN
    RAISE EXCEPTION 'Migración 172: estos productos no quedaron completos: %. No se cambia nada.', v_faltan;
  END IF;
END;
$migracion$;
