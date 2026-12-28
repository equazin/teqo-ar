-- =============================================================================
-- 181 · Contenido, categoría y publicación de 184 productos: motherboards, procesadores, memorias, discos, placas de video y refrigeración
-- Pedido de Nico del 28/12/2026: publicar los 445 productos que estaban cargados sin publicar y convenía publicar,
-- completándoles antes el nombre, la descripción, el peso de envío y la categoría de la tienda. Va en dos
-- migraciones (181 y 182) porque el contenido no entra en un solo paso; esta es la primera.
--   · Son productos de ELIT y New Bytes que estaban con el texto del mayorista como nombre, sin descripción ni
--     ficha y casi todos sin categoría de la tienda.
--   · Cada uno recibe nombre, marca, descripción corta y larga y ficha técnica, con el formato de los productos ya
--     publicados. Los datos salen del nombre, los atributos y la garantía que manda el mayorista: no se inventa
--     ningún dato. Donde el mayorista manda solo el nombre, el texto dice solo lo que dice el nombre.
--   · Peso de envío: el que declara el mayorista cuando es creíble para ese tipo de producto. En 25 de
--     estos productos no lo era (por ejemplo, un procesador de 4,92 kg o una motherboard de 450 gramos) y va un peso
--     estimado para ese tipo de producto. El peso solo se usa para cotizar el envío.
--   · Categoría de la tienda: la que corresponde a cada producto. Reemplaza la que tenían, que salía del texto del
--     mayorista. Ninguna regla de precio depende de la categoría de estos productos: el precio no cambia.
--   · Nombre, marca, textos, ficha y peso solo se completan donde están vacíos: no pisa nada cargado desde el panel.
--   · Publica los que están activos, con foto, con precio y con su categoría. La traba de la foto sigue valiendo.
--   · El código del producto (sku) tiene que coincidir. Un producto que ya no está o cambió de sku se saltea.
--   · La dirección de la página (slug) se arma de nuevo con el nombre nuevo, porque todavía no estaban publicados.
--   · El contenido va comprimido: las frases que se repiten están una sola vez en v_frases, cada producto las cita
--     con "~" y dos caracteres, y una frase puede citar a las anteriores. El mismo contenido, legible, está en
--     supabase/contenido/181_componentes_de_pc.json, que marca con "peso_estimado" los pesos estimados.
--   · Se comprueba sola, y va en un solo bloque para que valga entera o no valga:
--       - el contenido ya armado y las operaciones llevan una huella: si no llegan como se revisaron, no se
--         cambia nada;
--       - si alguno de los productos presentes no queda completo y publicado, falla entera, no cambia nada y dice
--         cuáles son. En una base que no tiene estos productos (una nueva o de pruebas) no hace nada.
-- Idempotente.
-- =============================================================================

DO $migracion$
DECLARE
  c_letras constant text := '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  -- Frases repetidas: "~xy" cita la frase número xy (base 62, desde 00). Una frase puede citar a las anteriores.
  v_frases constant jsonb := $d$[
" de ","DDR5"," para "," con ","DDR4",", con ","~00video","memoria ","~07~01","Wi-Fi"," en ","|Garantía=",
"#Motherboard","~03chipset"," que "," MHz","Formato=",", para ","radiador~00","Micro ATX","placa~06","PC~00escritorio",
"socket ","=No|","Memoria ",". Tiene","16 GB","3200~0f","~00memoria"," una ","LGA1851","Intel ",", revisá~0e",
".^Antes~00","|Socket=","=Sí|","comprarla~0w"," meses","~0ocompatible=","LGA1700"," B850","~0b36~0B","~07~04"," SATA",
"8 GB","~0mAM5","~0x~0Atu ","Color=","tiene ","Refrigeración líquida","PCIe 5.0","~0vCore"," es~0tmotherboard",
"~0hprocesadores","formato ",".#Chipset=",".#Tipo=","procesador~05","~0i360 mm","Capacidad=",".#Es un ","|Velocidad",
"~00~0q","|Puertos","5600~0f","Es~00color","~0C~01|","el panel trasero"," núcleos","PCIe 4.0","~0p ","~0Z=","~0i240 mm",
"32 GB","gráficos ","~0LNegro",".#La ","~1cintegrados","X870","#Procesador","=1|Puertos"," AMD "," ARGB","~1jRyzen",
"compatible~03","~0m~0u"," a ~0r"," HDMI"," WiFi"," un procesador","~00~0I","4 slots","hilos,~00","Cooler Master",
"la ~0k","~0etrabaja"," GeForce RTX ","~0Q ~0j~0d","~0m~0D","~16 y ","#46~0c ","~0j~0c ~0j~0d",". Viene","~1y5060",
"hasta ","|~0g~0j|","|Voltaje=1","~00la ","ASUS ","~00~1b","~02el ",", que ","iluminación~1k","~0yAM5","Módulos=1|",
"Ranuras M.2",", ~01, ~1D","|Latencia=CL","Iluminación=",", AM5","puertos~0H. La","USB-A~0a~15=","=1|Botón","##ASUS",
"~11~0H=4|~1R","Formato~0s=UDIMM|Slots~0s=","PCI Express=~0O"," MB/s","Usa ~08","~0Ykit~00","Trae ~09","sirve~02",
", ~0SUDIMM~02~0l.#Es~0t","~15 ~0Msalidas~1p","#Disco ","~02PC#~0o","~0SUDIMM: es~02~0l~0Kmotherboard",
".#~0gUDIMM (~0l)|Tipo=","|~1UARGB","##Gigabyte","~02~0J","#Placa~06","#52#~0N ","Interfaz=",". ~13 negro",
"#~0N todo~0auno~02~0V","~25refrigeración líquida","~27procesadores~00"," rpm","~02usar los ~1f del procesador~0T",
"7000, 8000 y 9000 (~0J","~0U~0N|Radiador="," AMD~0E","~1eGigabyte","2,5`~0H","V|Disipador"," a ~12","2 slots",
" ranura","#1.3~1C","##MSI"," M.2 y 4 ~1W~2y"," entre ","Frecuencia "," Gaming","#48#~0oRAM ","V~18~2c use",
": ~04 y ~01 no son compatibles~2Csí","|~1d","~1eMSI","Arquitectura=","~1e~1K","Intel B860"," es~1r","Familia=","~0012",
"~04|~0X"," y 1,","~1HOverclock","DisplayPort~1i","~0b24~0B","~05latencia CL","incluye cooler",", ~0u","~00120 mm",
"PCI Express="," ATX~0d","una PC~00","Cooler incluido","~0y~0u","~1QIluminación~0n"," WIFI","##Kingston#0.",
"tu gabinete","=Sí~0F","~2Dbase=","|Gráficos"," almacenamiento ~0M",". Trabaja~00","Núcleos=","~02~08.^Para~3b",
" W|Litografía="," principal~02~1w es ","GHz|~2Dmáxima="," x16.^","ranuras~2B~3g"," Flash BIOS"," ~04","~2T~1p~1Y~3k",
"~0TAMD","~1x~1o~2V",", ~0D","Intel B760","~2S~0n","~0mAM4"," y ~09","~1q 6E"," a 5,","bloque~1Jbomba",
"SODIMM~02notebook","~0y~0D"," y Bluetooth. En","Bluetooth~0z~1X","sea ~1mel socket~00tu procesador"," Ultra","|Hilos=",
"~02~1n","~0tpantalla","|~2jSATA","~05~1t~00~08","~14~214|","entre~0a~37",")~18~1t~3e","~2A~2zMSI","~1F Ti",". ~26",
"~2g y ~08","~1C~1K"," B860","~0ael ~3w"," y ~0M","~34~1d"," ~08~2H","~01|~0X","~2Z~17"," GHz~0h","~00aire","~2aSSD~00",
"~03conexión","~1o~28~0G","6000~0f"," B760","~0Kgabinete tenga lugar~02un ",
".^Es~1r~02~31juegos o~00trabajo, junto~03una ~0k","~0Ydisco SSD~00"," todo~0auno (AIO)~1M~0V","rápido~0USSD|~0g",
"~0R~1l~00las series ","e ~1O~2m~47","~49~2q). ~24","~1E armado y cargado: no hace falta rellenarlo. El ",
" y que el kit ~3B","~2f#1."," TB, ","=No~0F","~3j~0O","~3H~3t","~2J PRO","~4c~0W ~2nalto","~44~0W~4d","#PRO",
". No ~0M~1f: necesita",". No ~2W","~0hplacas madre~03","1##~1v","~14~09","~1k, ","ventiladores~2Y"," GB~0a~0S",
"~1A~05","integrados~0z"," ~0G~2H","~3l ~0r~2b~04"," es~0t~0k~03chip",".#GPU=NVIDIA","~2l~0W ~4a~0W","~2G~4x",
"|Memoria~06=","~09~0nBluetooth~0n~1X","ROG Strix","~0E~1P","Plus~1q","~1CGigabyte","tracing)",". ~13 blanco",
"|~0LBlanco","7200~2o"," ~29 y DisplayPort~2p","~28~08","~2G~3U","~2d~3V","5200~0f","~3i~26~3z","~0C~04",
"Ventiladores=","~3o22 y 1,2 ","~09~0z~3A","~3L PRO","sin ~0k","2,5`~40~0H. Sirve~02~0l y notebooks~03bahía~002,5`",
"~19~0r~1T22~1I,2 ","~4wGráficos=","690 a 2500~2o","~2E ","Alder Lake"," 360~1k"," ~1gE","~2r360 mm~2e"," la placa",
"~0016","~23~46","PCIe 3.0",". Lee ~1G","|Lectura=","~1x~2w~2V","~19~12~1T","~3I~22~20=",".^Tiene ",
"~3J y la fuente~0erecomienda el fabricante~4A","##Intel#0.",", lectura~00~1G","|USB-C~0a~15~1i ",", sin cooler~1h",
"~5hdisipador","~4o: hay~0ecomprarlo"," ~1uarquitectura "," GAMING","~1Z#1."," B650","~0d~1j~1gE","~1y5080",
"#45~1h ~0P","consumo~0p~3F"," GB, ~2u~3Z"," GB~3G III","~2x~00~08",")~18~2x~3e","~4E6~11",".#El ~0P","LC III~55",
"Tamaño del ventilador=120 mm","~3r~14~212|"," B550","~4S~4N","~1y3050","#45~1h~1l","~008~1B16"," a 4,",
"~0R ~0P~3C serie 200 (~1n",", ~01, ATX~0c~30","#100-",".#El~1l","~0O. Trae ~1c","hace falta una","~2FKingston ",
"|~0gATX|Overclock~0z","##AMD#0.","~4q#1.","~1z AMD B"," B840","~2e~2I","~50~2v~0n","49~2aSSD ","M D3HP","~0b60~0B",
" a ~42","=~09 6E","~2OAMD Ryzen","~3h5,","~2i~1v MasterLiquid ",", ~0S~3x.#Es~0t","~0SSODIMM: es~02notebooks y mini",
"~1I,35 ","1~2y~2B~3g","|~2O~0P",".#~0gSODIMM (notebook)|Tipo=",
".^Comparado~03un disco rígido, hace~0eel sistema arranque y los programas abran más ","~6e~482,5`|~0X"," Graphics",
" Z890","Cooler~3Y","~3O~05~09","~2LPrime","~2i~1K","2 ~4t"," del gabinete"," ~01 ~12~2b~01","~17~3iEn","~20=2|",
"#47~2h ","#PRIME","~4b~3n","~44~1a~4d~2k~2r240 mm","~2k~4Q"," ~0vH610","~20=1|~5B","~2g~4i","~49~2q~3K","~356E",
"~5pZen ","##~1v","Disipa ~1G"," OC~4z NVIDIA"," W~2U","~1E~03cooler~0ala caja.#~2K","##Corsair#0.","~22~3a ",
"Western Digital","~6I~51",
"~0s~06.^Es ~1mDLSS~1Nusa inteligencia artificial~02subir los cuadros por segundo, y con trazado~00rayos (ray ",
"~6L~4J~0x~0A~5i"," máxima~0s=","GHz|~14Velocidad~6N","ventiladores ","~0vUHD~6g 770","#ROG STRIX","~1H~4r","~3PPrime",
"~1V~1S~2s","~2M~33","~6rGigabyte","~5w LCD~3R"," TB~0a~0S","~23|Disipador","~5Z~3T","~6Pgiran~00","~1z~2s","~1Z#3.",
"~0b12~0B","32~36","iluminación RGB","~2v~0z~3T","V|~1Q","2 ~3j","~5l~3m~38"," ~1u4,","~2N~00","~4B~4k ","#GV-N",
"|USB-C~0a~15=2~11","|~32~0n","~4n ~0k","madre, y ~0M","~3y|~3d","##Lexar#0.","~4n~0t~0k","~4p~1A~3c",
"GHz|~0C~04 y ~01|","~4c~1a ~2nconsumo medio y alto","integrados~0n~32","Funciona~03~0G o ~01, según~58",
"~5SFury Beast","~0R ~0P~2P.ª, 13.ª y 14.ª generación (~1A"," H610"," aparte.#~2K",
"~16 también rinde~0aedición~06, render y otros programas~0eaprovechan muchos~16.^","~02procesador"," ~0vZ890~3E",
"~1V~1S AMD B","~0EM-A","~1H~0C~01","~1V, ~01~0c","~1Z#2.","PLUS~35","~1Z#0.","~2X~1S ~2M~3E","~1z ~2M~5M",
", blanca~7d","~5D LCD","#MLX-D24M-A","~0xcomprarlo~0w","~02gabinete"," ~0vZ890~5M","~0vZ890~33","~0EM-E",
"~4l~4K~57~4L","~4snegra~2l~1a ~4a~1a","~2arígido","~1Nalcanzan~02usar la PC ~4Y;~02jugar ","Potencia base=","~6n y se",
" GB, ~2u~5k","~4u~4Z~5c","~4V~4C~2d~2Q","~1URGB~2I","~7S~5R~5o~7u","~0Ydisco rígido","3,5`~05interfaz~0H 3.0",
". Va~0auna bahía~003,5`","~23 y escribe ~1G","~23|Escritura="," ~3q~02","~3q~3y","~1p~1i VGA~1Y~3k"," 240",
"~19~0r~1T16~6a","~2R25 ~4P","~1I,25 "," ~3q~7s","~5T~5g3|","~0E-S"," ~1u3,","~10~4y~10~41~10",", ~04, ~1D",
"~3i~26 6E~3z~4N","~09~64|~3A","~3D16|~39","~0v7~0F","~59~1B24","~0vGraphics","500 GB, M.2 NVMe ~17","M Gaming",
"2 a 5,2 GHz"," PC~0Knotebook use","V~18~69~8r"," y cooler incluido","~00calor"," y ~08~05~09","~2L~4F","~0Q~0d",
"). ~24~3N","~4b~3N~3n","~56~1P|","Windforce OC","~03~0q","~4z NVIDIA","#TUF~5q ","~7o~0p~3F","|~2j~17"," MB~00caché",
"~2f~2zGigabyte","~2f#0.","~81~1Ngira a ","pensada~02","~1Jmotherboard","~4D~0q","##~6J#0.","~3l ~0r ~3x#~0o~04",
"~7r RGB","~2k~2d~2Q","-16~36","~1b~5f","~5A~6b~6p","~5F~3W~6x",".^~13 negro","~3G 3.0~0Z~00rotación="," TB|Uso=",
"~5e46~2R1 ","~0yAM4","~4h~5HAMD~4G"," 6E~2t","~2h~3M","~1y3060","WOF~5U","Usa ~0G","##ADATA#0.","~8W~2d~2Q",
"~0R~1l~03~3s","~1V~5N~2s~6y","~0Q~30~2s","~6E~3M","~03~0I","~05~1cRadeon"," GHz~45.^","~1P|~3d","~5J 7 ","~3h4,",
"|~32~0z"," GDDR7","##Oreton#0."," GeForce GT 710","AMD Radeon","~5P 7 ",")~3S~17","~7v~24 (~1G","~5p~54~7m","~5Y|TDP=",
" GHz~45. Con ","~4p~0J~3c4,","~3D24|~39","~7T125~3f"," W. Los ","AORUS ","~2FCorsair Vengeance","~7f ~3m~38",
"-A~2E~1q","~6U~6j","~3P~4F"," y ~0q~6M","~6lTUF~53","~6C#1.","~2e~4L","ventilador~2Y","5400~2o","256~8H",
"línea empresarial"," GB, ~2u~46","~4u~4Z~6f","~4V~8s~4x~6d~2Q","46~1I,1 ~2v~0n","#KF556C40","~5e40~8a","3200C16~6H",
"2400~0f","~3p~1S~85","~1z~8c","~87~4g","~1jA520","~43~53~4H","~4D~0I~0F","TDP=65~3f","~2P~1B24","~16~3p~1h",
"~3X~4v~1cUHD","~7i~5Q~6Q","~7Q y ~6m","~7J25SZ"," IV~55","#52#Cooler~7w","~0Ycooler~3Y","~7K~3J y que ~3B",
"~67Core LCD 6","|Caché=","5640~2o",".^Es~00una ","~4f~2u","~7k05~2FLexar","~3o16~2R35 ~4C~5n","~34~0LVerde",
" ~01 ~12 ~3x#~0o~01","~2w~68~08","~0vH610~3y","~2X~5N~7x","~0Q~30~7M~3K","3 DisplayPort y 1~1p"," y ~0I~6M","~7T65~3f",
"300~9x~71~52~6u|~4U2|~5E~19~52","#49~2arígido ","~1z~6w~7s","~02~0G.^Para~3b"," EVO~1q","GHz|~4T~0Z~6N~0r",
"~1s~4y~1s~41~1s","~1L~6o~1L~2w~4O~1L","650 a 1750~2o",
" conecta~03un cable~0H y la alimentación~1Jfuente~0UDisco rígido (HDD)|~0g3,5`|~0X"," H810M-E","7 nm~0F"," i9-12900",
"~3C 5 245","~67240 Atmos II","~a8 ~1v","#~6i~02~0V","~a9~1M~0V","Kit~003 ",", ~01~0c~0d","~7B~5t~3O","-16GD~4e",
"#MLX-D36M-A","#MLW-D24M-A","~8F LCD~3R",", negro","40~8b~77","~3U~6d~3V","~1p~1Y~3k","~4h~5H~7N","~5T~3I~22","A520M H",
" y ~0G~05~09","~3iEn~4N","~5q ~7D","~7O EVO","el procesador","~16~1V~5m","~24 (~1G~4R","básicos~7Z",", 8~16, AM4",
"~2N~5K~6B3~4p~3s~3c3,","~3X~3s~4o~7h","4 nm~0F","~a3 770","~5j215~5v","#BX8071512900","Soporte~02","~as~6J ",
"6 tubos~8u","~7L~05~1O","~0Q~5t~6t~8A~0C~01","~3C 7 270K Plus","~1a~2m~47~1a","~44~1a~4d~4K~2r240 mm","#MLW-D36M-A",
"~4f3,5`, ~4M~7R","240~5x240","~6Z=No~62","~8g~7X~0q","~1L~4y~1L~41~1L","~2v~0z~1Q~7Y"," ~01 ~42~2b~01","~18~2c use~4x",
"~3p~1S~6w~02~4v~5z","~5GM-A AC",", AM4~8h AMD B550~02~3s","~2X~1S ~0vH810~3E~05~5z","~0vH810~33","~9b~6z3 ~91~8d",
"-8GD~4e","~3X~0J~9e~4o~5P","|~6K~9n~6g~7gTDP=","~96 (~1G~0r~9p~7l~5o~7u","cooler incluido~7h","2 núcleos",
"~5pArrow Lake~4p~1n"," y 3 ~4t~4k","~2r360 mm|~4U3|",". ~6D~ar~9s300~6F","~0UVentilador~7L|","~7H~6X~7P","~4f~4M, ",
"~23. En~0tranura","|~0X500 GB~8G","G-B3200GSST~ag","~1x~63~2V","~1z ~0vH810~5M","A520M S2H","#B860M ","H810M-B",
". Antes~00~0A","Zen 3|~65 7~0yAM4|~3d8~8k3,","Arrow Lake~6c~3C 5~33|~3d","~5V974~aF","~7v~7q ",
"~5a500~4uM.2~40 NVMe ~17. Va~0ala ranura M.2~8M o~1Jnotebook~5c","~1s~8P~1s~1o~68~0G~1s~9O~0I","~10~6o~10~2w~4O~10",
"~2R35 ~4P. Para~0efuncione~63","M GAMING",
"~1Mgabinete. Mejora la circulación~3Y y ayuda a bajar la temperatura~00los componentes~18~1O","~00~8o~3Z~8o~5k",
", negra~2l","##TeamGroup#0.038~2FTeamGroup","Cable riser"," y funcionan todo el día~82~7U~aA","~9z LPX",
" ~29 y VGA~2p","Pasta térmica","conector~008 pines","|Alimentación extra","6 GB GDDR6","vidrio templado","Pixel LED",
"ventiladores~00140 mm","~56-A~53Neo","~7d~6X~4l~57"," WHT~735~9F","Tamaño=120 mm","~6v~0q~19~42~1T","~0E-G~2E~1q",
"~7G~3K2 ~4h","~3QM Eagle Plus~3u","~0vUHD~6g 710","#BX80768245","~67Core Nex Digital","~bJCantidad=3|",
"ASUS~5sM-AYW~1q","~72~6t~4G~7A","~56-E~53Neo","~4b~3N 7~3n","~56 Eagle~1q 7","~2N~02placas madre~03","#ROG RYUO~a7",
"~4sblanca~2l~1a ~4a~1a","~aa~2k~0U~6i|~5E",". Transfiere ~1G","~8O58~bdRed"," TB~3G III~5d","~19~0r~1I,2 ~78~1d~0F",
"~bv~05~1t~00~0G~3t","TUF~53~1g-~4H","~6V~3r~5g2|","~3l~3p, ~04~0c~0d","ASUS~9m EVO","~31oficina o~00estudio",
"-RTX5060TI-O","Dual~3M Evo","~6B4~9u7~3v","~2N~5K~6B4~9u","~6O~4R|~3W~3a","~3X~4v~bD~5C","~bY~7i~0O~7l","~7n~6I~7p~0z",
"~7n~6K~6Q~7g~9w~8l","~bY~a4~7S~5R~6G~54~6c","~2N~8m~9r2,4~3v1~9t16","~05~1c~8n~4o~5C","~3C 5 250K Plus",
"#2.544~67360 Atmos II"," ~17 x16~00300 mm","~5W650~6t~5s~1P~7A","~5u ~8B V2 SFF","22~6lROG Ryuo~a7",
" MB|Transferencia=","~23~6f240~5y~5d","480~5x480~7V560~5a480~7W","~23~6f480~5y~5d560","~ax~7X~0I~70","#KF432C16BB",
"46BD8-~7506~5SKVR","G~9l02~2FOreton","~1x~1o, a 1,2 ~4C","~at~8U~cb~al~8V","~5W550~99~18~1t~au~79~17",
"AMD~5G~90~2S~0z~4T|~214|~3W~6q","~1p~1i VGA~1i DVI-D~1Y~3k","~3r~4T|~212|","~5b~8iAMD~5X~1P","~2Z~5b~6q~8j5~7a",
"~86~3r~3I~3W~6q","~3M Eagle Max","MPK (multipack)","~b5~5m~5K~8f4","~9f~bC~bV4 ",", 8~16~1V~1h~5K~7b",
"~6GZen 4|~65 7~9g8~8k","~7n~6K~6Q~9j~aq~8l",", 16~a2~8m ~1u2,4~3v1",")~3S~5Q~8n~7Z~bW",
"320~9x~71~52~4l~2k~bH~5E~19~52","~1q~72~8z~4G~6S=Sí","~0aposición vertical","~8YServidores y centros~00datos~8X~4M~62",
"~23~6e~482,5`|Capacidad=1","256~5x256~7V"," (DVR y NVR","~10~8P~10~1o~68~0G~10","~1L~aj~1L~ak~1L","32GX4M2E~9S",
"ProArt~6h-Creator~1q","~6hM ~9yElite~1q 7","~0E~8p Plus~3u","~1F~ap~1F~9Z","~9c~9E~3M~8N~0F","-A##Thermaltake",
"120~5x120~9M120~9N120"," ~29, VGA y DVI-D~2p"," ~5b también funciona, a menor ","~23~6f256~5y~5d","~3QM Eagle~1q 6",
"~6p ~29, DisplayPort y VGA~2p","~c55000~bZ5000~833000~bM~dO","~10~br~10~63~4O~10",
", 14~16~2X~5m~0014~1B14~7b~8q~0h~1n","14~3D14|~394,2 ~3h5,2 ~6O6400~0f","~9l07#~60Oreton S500~00","G~361#~60Kingston ",
"~dXDC600M~00","G3200C22-S01~c7 Elite",
" hay~0eactivar el perfil~00overclock~00~07(XMP o EXPO)~0ael BIOS; si~58 no lo admite, trabaja a una velocidad ",
"~e0menor~5h~76"," ~15 tiene~0tsalida~1p~2p","~5GM DS3H AC R2","~56 ~9yXtreme AI TOP",")~3S~5QRadeon "," 5 PRO 8500G",
"~aw|~3W~3a ","~e7~7p~0nTDP=105~3f~aC","|~6K~8n~7g~9wTSMC N3B~0F","Thermaltake ",
"~aelínea ~8Lequipos NAS~1Nguardan archivos~0ared~c9","~8O45~bdUltrastar ",
"~6Y~8K~4M~ae~9L, ~8Lservidores y equipos~0eguardan muchos datos~c9"," NVMe~5d5000~843000","RNNNG~7k1#~60Lexar ",
"velocidad~6e~48M.2 2280~bN","Acer SA100~00"," e ~76~8R~1b~89",
"~1L (2 x ~0q)~4y~1L (2 x ~0q)~41~1L~3o16~2R35 V~1E~0aun kit~00dos módulos~10~0husar~0adoble canal~bs",
"Módulos=2 x ~0q","Z890 AYW~2E~1q W","~3QM ~9yElite~3u Ice","~7tM K Gen5"," MAG~0E Tomahawk Max~1q II",
"~9k~6L~4J~5h~ao. Se alimenta~031 ~cd. El fabricante recomienda~0tfuente~00650 W o más~bU~3J~4A~3M|~2KBlackwell",
"~9k|~2j~0O|Salidas=~ao~ce=1 ~cd|Fuente recomendada=650 W|~4U","Inno3D~94 Twin X2","~5I Ventus 2X",
" GHz~5h~1f Radeon: arranca ~4Y y ~27~31oficina,~00estudio o~00juegos livianos. Si más adelante sumás~0t~0k, ~b1 sigue sirviendo.^",
"Raptor Lake Refresh"," i9~7j16~9v2,4 ~661 "," ~0vPentium Gold G7400","~7c14~1B14~bF~3c4,~8q~45. Con 14~9q6400~0f",
" ~1w dentro~6n",". El ~3w tiene~3F~00LED (~ch). ~6D"
]$d$;
  -- Un producto por línea: número # sku # # marca # peso # categoría # nombre # corta # larga # ficha (clave=valor|...).
  -- "^" es un salto de línea y "`" una comilla doble.
  v_productos constant jsonb := $d$[
"864#MAY-D6PN-220PK-R~5V31~aG DT621#~6i~7w~a9~1Mprocesador~aa~0U~6i",
"867#CL-P121-CA12SW~dL#1.2~a8 ~eaAstria 600, ~be~aH~be~aI~be~aa~0U~6i|Tubos~8u=6",
"868#CL-F222-PL14RG~dL#0.97#52#~aJ~6P~eaCT140 EX~1k~00140 mm, verdes#~aJ~ci~bf~253 ~ci~c4. ~13 verde~cuTamaño=140 mm~2e|~0LVerde",
"906~6R~6h-A~5q~35~1Z~2z~1K~4F~6h~9B~2X~aK~7x~8v~8w~6h~9B~8x~7M~8y~0T~7N|~4r=Sí",
"908#B650M-AYW~35~5r34~1C~cv~7y650~6j~1e~cv~5W650~8z~5s~1P~6S=Sí",
"912~6s~7z~5r5~6T~7z~6U~3O~6k~7z~cw",
"913~6s~7z~35~5r47~6T~7z~1q~9C~6k~7z~dx",
"914~6s ~1g-P~35~1Z~2z~1KPrime ~1g-P~1q~7B~0d~1j~1g~6j~6k ~1g-P~1q~0Q~0d~1j~1g~8z ~1g~1P|~4r=Sí",
"915~6R~56-A~5q NEO~7C5~9D~cj~aL~8w~cj~bg",
"916~6R~56-E~5q NEO~7C95~9D~cx~aL~8w~cx~bg",
"919#TUF~5q~7O~35~5r59~3PTUF~2E~7O~1q~9C~2LTUF~2E~7O~dx",
"920#TUF~5q~0EM-~7D7~5r72~3PTUF~2E~0EM-~4H 7~9C 7~2LTUF~2E~0EM-~4H 7~72~cy~4G~6S=~09 7",
"922~6s~3QM-K~7E98~6T~3QM-K~7F y ~08~6k~3QM-K~7G). ~24~0T~6V~7A",
"923#B650~61~8I~5s~61~7y650~3O~2t~5s~61~d3",
"924#B840M H~8J85~4I~5XM H~7y840~3O~2t~5XM H~5W840~6t~5X~1P~7A",
"926#~1gE EAGLE~357~4e1~4I~cz~7B~5t~6j 7~2t~cz~0Q~5t~cy~8A~4r=~09 7",
"941~7e5080WF3OCV2~aM95~6W~d4~10~2h~5u~8C~2t~d4~8D~5u~9E~5u~8N",
"945#BX80768270K~5j09~5v~bh~2X~1h ~0P~bh~3E~5C~bh~cA~1n~1Nusa ~08.#~2O~0P~3C 7~33|~0C~01",
"952~cB~73~d5~7d~5w AMOLED~3R~4l~57",
"953~cB WHT~73~d5~7H~5w AMOLED~3R~7P",
"955~6R LC~a7 LCD~738~6l~4F LC~a7 LCD~ck",
"956~8E~5D~735~9F~5D~7dconsumo~4l~57",
"957~8E~7I~7353~9F~7I~ck",
"958~8E~7I~cl~7I~bK",
"959~8E~5D~cl~5D~7Hconsumo~7P",
"960#GP-GIGABYTE GME~88I~2f#2.0~2iGigabyte~53GME~88I, blanca~2l~bi~7o~bj~4L",
"961~aN18PW-RD~9G8~ct~55~7H~5w~3R~7P",
"962~aO24PA-L~4q#1.2~ab~88~7Q~aP~6u~5Y",
"963~aO24PA-LW~9G1~ab~88~cC~aP~bj~9H",
"964~bk24PA-L~5V9~ab~55, negra~7d~6X~4l~2k~57~2I",
"965~bk24PA-LW~9G9~ab~55~bK",
"966~7J18PA-RD~9G985~ct~88~7Q~8F~3R~6u~5Y",
"967~7J18PW-RD~6C#1.2~ct~88~cC~8F~3R~bj~9H",
"997#MAY-T2HP-217PA-R~5V25~aG Hyper 212 3DHP~4s~9I~aQ~aHun ~9I e ~1O~aIun ~9I. El ventilador gira ~1G2000~2o~18~1O~cD|Ventiladores=1|Velocidad=~1G2000~2o~5Y~2U",
"999#MAZ-T2HP-217PK-R~5V593~aG V4 Alpha 3DHP, ~6m~aQ~aH~6m~aI~6m. Los ~6Pgiran ~1G2050~2o~cD|~4U2~19~1G2050~2o~2I~2U",
"1182#MCA-U002R-WPCI40-300~6C#0.1#47#~c8 ~1v~d2 V2, blanco#~c8~d2~02montar ~1w~dy. Color blanco~0Ycable riser~d2: conecta ~1w~03la motherboard cuando~58 se monta~dy~4K~7K~37 admita el montaje vertical~00~1w~0U~c8~8G x16|Largo=300 mm~4L~74",
"1353#WD40EZZX~8O65~bdBlue~004 TB, 3,5`, ~9J~7R~004 TB, ~9J, 128~8H~80~004 TB~0a~0S~8K~9J~3S128~8H~cE185~23.^Sirve~02sumar espacio~00guardado a una ~0l~82~7U~aA4 TB~8X~9J~ac128~d6185~23~2U",
"1360#WD80EFPX~cF~008~4f3,5`, ~ad~7R~008~4f~ad, ~9K~0hNAS~80~008~6Y~8K~ad~3S~9K~cE215~23~eb8~8YNAS~8X~ad~ac256~d6215~23~0F",
"1365#WD181KFGX~cF Pro~0018~bl~0018~bL512~8H~0hNAS~80~0018~6Y~8K~4M~3S512~8H~eb18~8YNAS~8X~4M~ac512 MB~62",
"1366#0B47063~ecDC HA340~2P~bl~2P~bL~9L~80~2P~ed12~dz",
"1368#0B48722~ecHC555~59~bl~59~bL~9L~80~59~ed16~dz",
"1372#SLEG-860-500GCS~97095#~60ADATA Legend 860~dSvelocidad. Trae disipador: revisá~0eentre~0ael lugar donde lo vas a instalar~6e~48M.2~bN~ee~6Z~38",
"1381#SKC600/1024G~36137#~60Kingston KC600~001~af~3Z1~af~5k550~5a1~6Y~4Z~5c550~83520~dA~cG550~84520~6Z~4g",
"1384#LNF100X120G- ~efNF100~00~dM~5y~0F",
"1385#LNQ100X256G-~efNQ100~00~dB550~5a256~7W550~dP550~6Z~4g",
"1389#SPATIUM S270~0H 2.5”~88GB~2A#0.08#~60MSI Spatium S270~00~bm~7V500~5a240~7W500~d7500~23~62",
"1391#S500-120~dW~dM~5y~74",
"1392#S500-240~dW~bm~9M240~9N240~5y~74",
"1393#S500-480~dW480~5x480~9M480~9N480~5y~74",
"1395#SDSP51500GAN-000E0##SanDisk#0.1#~60SanDisk Optimus 5100~c56600~bZ6600~bM~dO~eg NVMe~5d6600~23~0F",
"1404#SNV3S/500~dXNV3~dS~eg~ee~bn",
"1405#ASU650SS-256GT-R~97051#~60ADATA SU650~00~dB520~5a256~7W520~83450~dP520~84450~6Z~4g",
"1408#BL.9BWWA.102##Acer#0.06#~60~eh~bm~7V549~5a240~7W549~d7549~23~74",
"1409#BL.9BWWA.103##Acer#0.1#~60~eh~d8560~d9~23~74",
"1411#SEDC600M/1920~dY1,92~af~3Z1,92~af~5k560~5a1,92~6Y~4Z~5c560~83530~dA,92~cG560~84530~bn",
"1412#SEDC600M/480~dY~d8560~83470~d9~84470~bn",
"1425#ST6000VX009##Seagate#0.63~asSeagate SkyHawk AI~006~4f3,5`~7R~006~4f~9K~0hvideovigilancia~80~006~6Y~81, y ~0M~9K.^La línea SkyHawk AI~00Seagate está ~8Lgrabadoras~00videovigilancia~dC)~1Ngraban las 24 horas~82~1Jgrabadora o~7U~aA6~8YVideovigilancia~dC)|~2jSATA 3.0~ac256 MB~2U",
"1444#MFZ-P2NA-25NPK-R~4q#0.508#52#Ventilador ~1v MasterFan A120~1k~2Y~aQ#Ventilador~2Y~bf~0Y~9I~c4~2k~bJ~cm~5Y~2U",
"1445#GP-GBT EZFAN1203 ICE~8J75#52#~aJ~6PGigabyte ~9yEZ Chain Fan 120~1k~2Y, blancos#Kit~003 ~4t~bf~253 ~4t~c4~4K~cu~cm~9H~74",
"1668#LD4AS008~bO~c0~70",
"1670#LD4U16G32C22ST-BGS~7k02~2FLexar~bo~70",
"1671#LD4AU032~bO~bp~7X~1b~70",
"1672#LD4AU008~bO~da",
"1673#LD5U16G56C46ST-BGS~ag~c1~8Z~4P~4Q~0q~5f~9P~3T",
"1677~db2A/~75082~8Q~bp~ah~ei~bq",
"1681~9QBB~8S054~7r~c1~9R~5n~6v~0q~5f~aR",
"1684~9QBB-~75054~7r~ay~9R~5n~6v~8T~aR",
"1685~9QBBA-~75064~8Q~ay~9R~5n e ~76~6v~8T40~8b~bq",
"1688#BMU41632UD-S22BG##Biwin#0.06~2FBiwin~bo~50V",
"1693#AD4S32008G22-SGN~97035~2FADATA~c0~5Z~ai",
"1695#CMSX16GX4M1A3200C22~6H03~9z~dD~4V~8s~4x~8W~6d~2Q~0q~70",
"1698#KVR56S~dc~dE~1x~2w~18~69~8r~aS~1b~19~12",
"1699#KVR56S46BS6-8~3606~5SKVR~1s~aj~1s~ak~1s~8Z~8s~aS~0I~5f~9P~ai",
"1700#TED416~dZ~dD~9O~0q~50V",
"1701#TED48~dZ~c0~50V",
"1702#AD4U320016G22-SGN~9706~2FADATA~bo~5Z~ai",
"1704#AD5U560032G-S~9706~2FADATA~ay~8Z~4P~4Q~8T~9P~3T",
"1717#CMH16GX5M1D6000Z38~6H13~9z RGB~dT~bP38~c2~e1~cn38~6a~78~7Y",
"1718#CMG~dF15~9z RGB~ej~5n~ei~2v~0z~ek|~1URGB~2I",
"1727#CMK16GX4M1E~9S065~ca~8g~ah~8R~0q~89~77",
"1728#CMK~dF11~ca~ej~98~1b~89V|~ek~2I",
"1729#CMK8GX4M1A2400C16~6H065~ca~1s~3l ~9T~2b~04~1s a ~9T~28~0G~1s~1x a ~9T~2V16~bs~98~0I~19~9T~1T16|~1Q~1d",
"1730#CMK8GX4M1Z~9S1~ca~ax~ah~8R~0I~89~77",
"1734~db12A/16WP~36051~8Q~8g~ah e ~76~8R~0q~89~bq",
"1736#KF552C40BB~8S05~7r~10 ~01 ~4R~2b~01~10 a ~4R~4O~10~1x a ~4R~2V40~8a~5n~6v~0q~19~4R~1T~aR~62",
"1738#KF556C36BBEA~8S05~8Q~c1~5e36~8a~5h~76~6v~0q~5f36~8b~78~7Y",
"1739#KF560C36BBE2~8S05~7r~dT~bP36~c2~e0menor~5n~cn36~6a~77",
"1743~9QBB-8~3605~7r~1s~6o~1s~2w~4O~1s~9R~8W~4Q~0I~5f40~8b~78~1d",
"1745#KF560C36BBEA-8~3605~8Q~1s~br~1s~63~4O~1s~bP36~c2~e1~6v~0I~19~42~1T36~6a~78~7Y",
"1747#KVR32N22D8/~75029~5SKVR~bp~4V~4C~98~1b~70",
"1748#KVR56U~dc~ay~8Z~4P~8W~4Q~8T46~1I,1 ~78~1d",
"1750#R3200D4P12016~dd~8g~de~98~0q~cH",
"1752#R3200D4P12008~dd~ax~de~98~0I~cH",
"1753#TED48G3200C2201~c7 Elite~da",
"1756#KF556S40IB-~75027~5SFury Impact~dE~5e40~2R1 ~8s~3U~5n~2k~6d~3V~8T40~1I,1 ~77",
"1757#KCP556SS8~8S06~5SKCP~10~aj~10~ak~10~8Z~8s~aS~0q~5f~9P~ai",
"1844~6s~43M-K~5r016~6T~43M-K~9U~4v~5z~6k~43M-K~9V~5A~79~6p~cb~86~5F~3W~6q~5B~9W",
"1850~6s~7tM-K~7E85~6T~7tM-K~bt~6k~7tM-K~df~9W",
"2230~6s~bu~5r261~6T~bu~cI~6k~bu~dg~4S~dN~dh~4W6~11~di~4g",
"2242~6s~aB~7E747~6T~aB~bw~6k~aB~bQ~5A2 ~4h~3iEn~e2~bx~5F~22~6q~5B~aT~4g",
"2247#PROART~6h-CREATOR~35~7C427~3P~dG~am~4i~2L~dG~an5 ~aU~5T~5g5|~4W6~9A",
"2250~6R~0E-A~5q~35~5r76~9D~0E~9B~9a~8w~0E~9B~9b~6z4 ~91~aV~20=4|~4W8~9A",
"2254~6R~0E-G~5q~35~7C056~9D~co~6U~6y~8w~co~72~6z3 ~91~2S~0z~5g3|~4W7~9A",
"2268~8E~1g-~7D~7C13~3P~cJ~1V~5N~1j~1g~6y~2L~cJ~0Q~30~1j~1g~6z4 ranuras M.2 y 2 ~1W~2y~3g~0O~4S~e2AMD ~1g~1P~aV~11~0H=2|~1R=4|~4W8~7f~aT~38",
"2271#Z890 AYW~5q~35 W~5r893~3P~el~am~4i~2L~el~an4 ~aU~aV~20=4|~4W7~7a",
"2273#~aW~1k~8I ~aW~4sAM4~8h~9X~02~3s y ~0G~2t ~aW~1k~1z~9X~99. ~96~3n A520~90~1H~4T~0F",
"2274#~bR~4e29~4I ~bR, AM4~8h~9X~02~3s~05~2x~00~0G~2t ~bR~1z~9X~99~18~2x~au~6b~5b~3iEn~dNAMD A520~90~dj~2Z~5b~6x~di~38",
"2277#B550M DS3H AC R2~4e65~4I~e3~cI~2t~e3~dg~5H~dh~4W8~11 ~3m~38",
"2278#B550M K~6A~8I~5GM K~3u~bv~aX~92~5GM K~3u~5W550~99. ~96~3N 6E~3n~5G~90~1H~4T|~09~64~0F",
"2283#B840~61 WF6E~2f#2.17~4I~5X~61~3u~7y840~6y~92~5X~61~3u~5W840~6z~79~dk~3r~3I~dl",
"2289#B860~5q X~6A~4e41~4I~3Q~53X~3u~2X~aK ~2M~3E~8v~92~3Q~53X~3u~8x ~2M~5M~8y 6E~0T~6V|~4r~64~0F",
"2290~bSA ELITE~6A ICE~8I~em~7F~4i~92~em~7G~3K3 ~4h~8i~6V~3r~5g3|~8j7~7a",
"2291#B860~61~8J69~4I~3Q~61~7F~3H~2t~3Q~61~cp~aY~cK~4E5~5l~3m~4g",
"2294~bSEAGLE P~6A~8J8~4I~cq~7F~4i~92~cq~cp~8i~cK~8j6~7a",
"2295~bSEAGLE~356~4e05~4I~dQ~7F~8v 6~2t~dQ~7G~8y 6~0T~6V~6S=~09 6~0F",
"2299#H610M K GEN5~4e44~4I~en~bt~2t~en~at~8U~e2~al~8V~aT~4g",
"2302#~1gE A XTREME AI TOP~4e43~4I~e4~aL~2t~e4~bg~0F",
"2306#Z890 UD~4e43~4I~6h UD~am~3H~2t~6h UD~an3 ~4h~aY~7N~8d~4E9~9A",
"2308#Z890M A ELITE~357~8I~dH~2X~1S~7x~8v 7~2t~dH~1z~7M~8y 7~0T~7N~6S=~09 7~0F",
"2313#B760~aZ~3L~9Y~3p~aK~85~1A~8v~2J~9Y~8x~8c~8y~0T~86|~4r~38",
"2314#B760~aZ~3l~3L~9Y~cL~85~1A~aX~2J~9Y~3l~8x~8c). ~96~3N~0T~86|~4T|~09=Sí~2U",
"2315#B760~c3 ~7D~2A#1.2~1CMSI~43~8p ~4H~9U~1A~4i~2J~43~8p ~4H~9V~3K~79~17~5H~dm~4W5~5lDisplayPort=2~11~1p=2|Botón~3k~4g",
"2317#B840~c3~6A~3L~5X~8p~3u~7y840~2g~05~5z~3t 6E~2J~5X~8p~3u~5W840~49~2q~5A~79~dk~5F~dl",
"2318#B850~aZ~3L~0E~53~4H~9a~2J~0E~53~4H~by~4W6~9A",
"2319#B850~c3 PLUS~6A~3L~dI~9C 6E~2J~dI~72~4b~3N 6E~3n~4G~6S~64~2U",
"2323#MAG~0E TOMAHAWK MAX~35 II~2A#1.4~1CMSI~eo~9a~2J~eo~by~4W8~9A",
"2332~4m~5sM-B~4X~5sM-B~7y650~3O~4j~5sM-B~d3~0F",
"2334~4m~43M-E~4X~43M-E~9U~4v~5z~4j~43M-E~9V~8U~cb~86~8V~9W",
"2336~4m~43M-P~4X~43M-P~9U~1A~3H~4j~43M-P~9V~3K~79~dR~dm~4E5~5l~2T~9W",
"2339~4m~8e EVO~35~4X~8e~av~9a~4j~8e~av~by~4W7~7a",
"2340~4m~8e~6A~4X~8e~3u~9a 6E~4j~8e~3u~9b~6z3 ~4h~8iAMD~4G~8d~8j7~5l~3m=Sí~2U",
"2341~4m~b0~4X~b0~6U~3O~4j~b0~cw~0F",
"2342~4m~3QM-E~2A#1.2~1CMSI PRO~3QM-E~7F~05~5z~4j~3QM-E~7G~5A~6b~0O~aY~6V~5F~22~6x ~3m~4g",
"2343~4m~7tM-A~3l~4X~7tM-A~3l~3p~8h~6w~02~4v~2x~00~0G~4j~7tM-A~3l~at)~18~2x~au~6b~dR~al~dj~3W~6x ~2T~87=No~2U",
"2344~4m~7tM-B~4X~7tM-B~bt~4j~7tM-B~df~87=No~2U",
"2349~4m ~bT~6A~4X ~bT~3u~bw~3t 6E~4j ~bT~3u~bQ~5A~6b~0O~8i~bx~5F~22~20=1|~8j6~11 ~3m=No~2U",
"2350~4m~aB~4X~aB~bw~4j~aB~bQ~8U~4N~bx~8V ~3m~4g",
"2352~4m~56-S EVO~35~2A#1.7~1CMSI PRO~56-S~av~7B~5t~6j~4j~56-S~av~0Q~5t~8z~8A~4r=Sí~2U",
"2353~4m Z790-P~35~3l~4X Z790-P~1q~cL ~0vZ790~02~1A~aX~4j Z790-P~1q~3l~8x ~0vZ790~7s). ~96~3N~0T~0vZ790~3y|~4T|~09~38",
"2356~4m~6h-S~35~4X~6h-S~1q~am~4i~4j~6h-S~1q~an3 ~aU~8d~4W6~7a",
"2583#CT-9010010-WW~6H05#52#~cc Corsair XTM70#~cc~7w.#Es pasta térmica~02aplicar~2C~b1 y el cooler: llena las imperfecciones~2Clas dos superficies y mejora la transferencia~8u.^Conviene cambiarla cada vez~0ese desarma el cooler~0U~cc",
"2663#GT710-SL-2GD5-BRK-EVO~7E254~6r~cM~002 GB~2h~9m~032 GB~1e~cM~8D~9m y 2 GB~0s~06.^Es~0tplaca~00entrada: ~27sumar salidas~06 a ~cN, no~02jugar~0x~0A~5i~9m~4D2 GB~0F",
"2665#DUAL~cO16G-EVO~7E9~6r~1K~cP OC~10~9k~93~8C~9k~2L~cP~9c y ~0q~ep~8N~eq2~0F",
"2671#PROART-RTX5080-O16G~5r39~6r~1KProArt~5u OC~10~2h~5u~8C~2LProArt~5u~6E~5u~9E~5u~8N~0F",
"2673#T1~cO8G-GAMING~7E9~6r~1KT1~2E~3M OC~1s~93~9d~2LT1~2E~3M~9c~ap~3M~9Z",
"2681~7e3050WF2OCV2-8GD~8J78~6W~5I ~8B V2~1s~2h~5I~9d~2t~5I ~8B V2~8D~5I~ap~5I~9Z",
"2682~7e5060AERO OC~bz16~6W~1F Aero OC~1s~2h~1F~9d~2t~1F Aero~6E~dJ",
"2684~7e5060GAMING OCV2~bz97~6W~1F~2E OC V2~1s~2h~1F~9d~2t~1F~2E OC V2~8D~dJ",
"2685~7e506TEAGLEMAX OC~aM98~6W~dn OC~10~93~8C~2t~dn~dK",
"2688~7e506TGAMING OC~bz38~6W~3M~2E OC~1s~9k~93~9d~9k~2t~3M~2E~9c y ~0I~ep~4D~0I~eq3~0F",
"2690~7e506TWF2OC~aM97~6W~3M ~8B~10~93~8C~2t~3M Windforce~dK",
"2696#N30602-12D6-119032AH##Inno3D#1.05~6r~er~2P GB~2h~94~0312 GB~1e~er~8D~94 y 12 GB~6M~94~4D12 GB~0F",
"2698#RTX 3050 VENTUS 2X 6G OC~2A#0.6~6rMSI~es OC~006 GB GDDR6~2h~5I~03~cf~2J~es~6E~5I y ~cf~6L~4J.^No necesita alimentación extra: toma la energía~8M~bU~5i~5I|~2KAmpere~4D~cf~8G~ce=No necesita|~4U2~0F",
"2722~5O100000593~95475~5J 5 7600X, 6~b2~006~1B12~7b7~3v3~bA 5 7600X~7c6~1B12~cQ3~9f~b3~e5~b4Zen 4|~65 5~9g6~3D12|~394,7 ~663 ~6O~4R~bB105~3f5 nm~0F",
"2725~5O100001183MPK~5U4~5J~e6~1V, MPK~03cooler~1h~1l~e6~2g~05~1f~8t~5P~e6~cA~0J~1Nusa ~08~18~1f: arranca ~4Y.^Es la presentación ~do~00AMD: viene sin la caja~00venta al público e ~2W.#~65 5 PRO~1P|~14Gráficos ~4w~32~0zPresentación=~do, sin caja~0F",
"2727~5O100000263BOX~5U425~9h5700G~b5~1h~5K~8f8~5L6~3X~3s~9e~8t~9o5700G~b68~5L6~et~96 (~1G~0r)~3S~5b~6G~bV8 ~9i6 ~aw|~2Z~5b~3a ~51~9n~6g~9j~a0~aC",
"2728~5O100000926~95475~9h5700X~dp~5L6~b7~9o5700X~b64~5L6~dq~9i6 ~e7~7p~0n~a0~aC",
"2729~5O100000651POF~5U12~9h5800X3D~dp a 4,5~b7~9o5800X3D~b64 a 4,5~dq~3h4,5 ~e8",
"2732~5O100001590BOX~5U8~9h8700F~dr1~3v0~3X~0J~05~bD~9o8700F~cR1~3v0~9f~b3~9p~7l~ds4,1 ~660 ~cS ~7p~0z~a0~b8",
"2733~5O100001236SBX~5U51~9h8700G~dr2~3v1~3X~0J~9e~8t~9o8700G~cR2~3v1~et~b3~9p~ds4,2 ~661 ~cS ~51~9n 780M~9j~a0~b8",
"2736~5O100001581~9515~5J 9 5900XT, 16~16, AM4~5m~59~1B32~8f3~5L8~b7~5P 9 5900XT~2N~59~1B32~6B3~4p~3s~3c3,3~5L8~9t16~7v~bCZen 3|~65 9~0yAM4|~3d16~3D32|~393,3 ~9i8 ~e8",
"2737~5O100000589~95325~5J 9 7900X, 12~b2~a1~7b7~3v6~bA 9 7900X~2N~a1~cQ6~9t12~9q~4R~e5~b4Zen 4|~65 9~9g12~9v4,7 ~666 ~6O~4R~bB170~3f5 nm~0F",
"2738~5O100000662~9511~5J 9 9900X, 12~b2~a1~7b4~3v6~bA 9 9900X~2N~a1~5pZen 5~9u4~3v6~9t12~9q~12~e5~b4Zen 5|~2OAMD Ryzen 9~9g12~9v4,4 ~666 ~6O~12~bB120~3f~b8",
"2746#BX8071514900F~5j53~5v i9-14900F, 24~a2~0024~1B32 ~1u2,0~3v8~cT i9-14900F~7c24~1B32~5p~eu~7m2,0~3v8~9t24~cU~6G~eu~6c i9~7j24~3D32|~392,0 ~668 ~cV~aq~0v7~62",
"2752#BX8071512600K~5j08~5v i5-12600K, 10~16~3p~5m~0010~1B16 ~1u3,7~5L9~b9~4o~5C i5-12600K~7c10~1B16~9r3,7~5L9~9f~7q ~a4~7Z~54~6c i5~7j10~8k3,7 ~9i9 ~cW",
"2753#BX8071512700~ba i7-12700, 12~a2~2P~1B20 ~1u2,1~5L9~b9~8t~5C i7-12700~2N~2P~1B20~9r2,1~5L9~9t12~cX i7~7j12~3D20|~392,1 ~9i9 ~dt",
"2755~bb~ba~aD~du~b9~8t~5C~aD~cY~cX~ev~dt",
"2756~bbF~ba~aDF~du~cT~aDF~cY~cU~6G~54~6c~ev~cV~aq~8l",
"2757~bbK~5j215~5v~aDK, 16~16~3p~5m~8m~8f~8q~0h~4v~1cUHD 770~4o~5C~aDK~2N~8m~9r3,~8q~45. Con 16~bY~a4~7Z~54~6c i9~7j16~9v3,2 ~3h5,2 ~cW",
"2758#BX80715G7400~5j37#45~1h~ew, ~bE~3p~1h~00~bE y 4 ~1u3,7 a 3,7~a3 710~8t.#El~ew~7c~bE y 4 ~1uarquitectura ~54~7m3,7 a 3,7 GHz.^Es~1r~00entrada~0h~cN.^~7q ~7i~5Q~cr~7S~5R~6G~54|~2O~0vPentium Gold~7j2|Hilos=4|~393,7 ~3h3,7 ~7n~6K~cr~9j~7T46~3f~8l",
"2760~csK~5j095~5v~aEK~dU~cZ~aEK~ex~dv~dV~e9",
"2761~csKF~5j45~5v~aEKF~dU~4o~7h~5C~aEKF~ex)~3S~0O~7l~5o~7u~bW~dV|~6I~7p~0n~9wTSMC N3B~0F",
"2762#BX80768250K~5j3~5v~d0, 18~16~2X~5m~0018~1B18~8f3~3v3~3X~1n~cZ~d0~7c18~1B18~bF~3c3,3~3v3~9t18~9q7200~0f~dv18~3D18|~393,3 ~663 ~6O7200~0f~e9",
"2800#MCA-U000R-AGSBTG-00~6C#0.5#47#~bc~0k ~1v Atlas~4s~cg#~bcsostener~ey,~00~cg y con ~1O~0Ysoporte~0esostiene~ey~0hque no se incline por su peso. Es~00~cg~3S~1O~7K~37 tenga lugar debajo~00~1w~0U~bc~0k|Material=Vidrio templado~2e~2U",
"2988~6R ~7I WHT~7C4~6l~4F ~7I~bK~0F",
"2993~bk18PA-RW~6C#2.725~67360 Core II~4sblanca~4B~bG consumo. ~6D290~9x~71~az~4l~4K~bH~5E~19~az~9H|TDP=290~6F",
"2994~aO18PA-R~5V45~67240 Core II~a5~7o. ~6D270~9x~71~az~6u|~4U2|~5E~19~az~9s270~6F",
"2995~a6-L~bX LCD~a5~aP~bI",
"2996~a6-P~bX ~ch~c6~bi y ~6m~7o~ez~ar~2I|TDP=300~6F",
"2997~a6-V~bX VRM Fan~a5~7o. Suma un ventilador~3R~0henfriar la zona~8M~0erodea al procesador~bI",
"2998~aN25SZ-L~4q~d1 LCD~4snegra~4B~bG ~6X. ~6D~dw~9s320~6F",
"2999~aN25SZ-P~4q~d1 ~ch~c6~0W~2m~47~0W~bG consumo~ez~dw~2I|TDP=320~6F",
"3008~a6-R~5V41~aF~a5~7o~bI",
"3009#MAG CORELIQUID A12~88~2A#1.6~2iMSI MAG CoreLiquid A12~88~c6~bi~7o~6u~2I~0F"
]$d$;
  -- Las operaciones van como texto para comprobar su huella antes de correrlas. $1 es el contenido ya armado.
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
       AND (p.category_id IS DISTINCT FROM c.id OR p.category IS DISTINCT FROM c.name)
  $pasos$;
  v_publicar constant text := $pasos$
    UPDATE public.products p
       SET publicado = true
      FROM jsonb_to_recordset($1) AS d(id integer, sku text, air text, cat integer)
     WHERE p.id = d.id
       AND coalesce(p.sku, '') = coalesce(d.sku, '')
       AND (d.air IS NULL OR p.name = d.air)
       AND p.active IS TRUE
       AND p.publicado IS NOT TRUE
       AND p.category_id = d.cat
       AND p.precio_final_ars > 0
       AND public.tienda_tiene_foto(p.image, p.images)
  $pasos$;
  v_control constant text := $pasos$
    SELECT count(*) FILTER (WHERE e.presente),
           string_agg(e.id::text || ' (' || e.falta || ')', ', ' ORDER BY e.id) FILTER (WHERE e.falta <> '')
      FROM (
        SELECT d.id,
               p.id IS NOT NULL AS presente,
               CASE WHEN p.id IS NULL THEN ''
                    ELSE concat_ws(' ',
                           CASE WHEN coalesce(btrim(p.name_custom), '') = '' THEN 'nombre' END,
                           CASE WHEN coalesce(btrim(p.brand_name), '') = '' THEN 'marca' END,
                           CASE WHEN coalesce(btrim(p.description_short), '') = '' THEN 'corta' END,
                           CASE WHEN coalesce(btrim(p.description_full), '') = '' THEN 'larga' END,
                           CASE WHEN p.ficha IS NULL OR p.ficha = '[]'::jsonb THEN 'ficha' END,
                           CASE WHEN coalesce(p.weight_kg, 0) = 0 THEN 'peso' END,
                           CASE WHEN p.category_id IS DISTINCT FROM d.cat THEN 'rubro' END,
                           CASE WHEN coalesce(p.slug, '') = '' THEN 'slug' END,
                           CASE WHEN p.publicado IS NOT TRUE AND p.active IS TRUE AND p.precio_final_ars > 0
                                     AND public.tienda_tiene_foto(p.image, p.images) THEN 'sin publicar' END)
               END AS falta
          FROM jsonb_to_recordset($1) AS d(id integer, sku text, air text, peso text, cat integer)
          LEFT JOIN public.products p
            ON p.id = d.id AND coalesce(p.sku, '') = coalesce(d.sku, '') AND (d.air IS NULL OR p.name = d.air)
      ) e
  $pasos$;
  v_huella_pasos constant text :=
    md5(btrim(regexp_replace(v_contenido || ' ' || v_categorias || ' ' || v_publicar || ' ' || v_control, '[[:space:]]+', ' ', 'g')));
  v_armadas jsonb := '[]'::jsonb;
  v_frase text;
  v_armada text;
  v_filas jsonb;
  v_huella_contenido text;
  v_cuantos integer;
  v_presentes integer;
  v_faltan text;
BEGIN
  -- 0. Arma las frases en orden: cada "~xy" se cambia por la frase número xy, que ya está armada.
  FOR v_frase IN SELECT f.t FROM jsonb_array_elements_text(v_frases) WITH ORDINALITY AS f(t, o) ORDER BY f.o LOOP
    SELECT string_agg(
             CASE WHEN u.o = 1 THEN u.s
                  ELSE (v_armadas ->> ((strpos(c_letras, substr(u.s, 1, 1)) - 1) * 62 + strpos(c_letras, substr(u.s, 2, 1)) - 1))
                       || substr(u.s, 3)
             END, '' ORDER BY u.o)
      INTO v_armada
      FROM unnest(string_to_array(v_frase, '~')) WITH ORDINALITY AS u(s, o);
    v_armadas := v_armadas || to_jsonb(v_armada);
  END LOOP;

  -- 1. Arma el texto de cada producto y separa sus campos.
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
                    ELSE (v_armadas ->> ((strpos(c_letras, substr(u.s, 1, 1)) - 1) * 62 + strpos(c_letras, substr(u.s, 2, 1)) - 1))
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

  IF v_huella_pasos <> '6f1322338d497c40a933356a0049f81a' OR v_huella_contenido IS DISTINCT FROM 'bd3196db7257d1ca111e5070ba15ad58'
     OR v_cuantos IS DISTINCT FROM 184 THEN
    RAISE EXCEPTION 'Migración 181: el contenido o las operaciones no llegaron como se revisaron (huellas % y %, % productos). No se cambia nada.',
      v_huella_pasos, v_huella_contenido, v_cuantos;
  END IF;

  -- Si otra operación tiene tomadas las filas de estos productos, no se queda esperando: a los 8 segundos falla.
  PERFORM set_config('lock_timeout', '8s', true);

  EXECUTE v_contenido USING v_filas;
  EXECUTE v_categorias USING v_filas;
  EXECUTE v_publicar USING v_filas;

  -- Los que están en la base tienen que quedar completos y publicados.
  EXECUTE v_control INTO v_presentes, v_faltan USING v_filas;
  IF v_presentes > 0 AND v_faltan IS NOT NULL THEN
    RAISE EXCEPTION 'Migración 181: estos productos no quedaron completos: %. No se cambia nada.', v_faltan;
  END IF;
END;
$migracion$;
