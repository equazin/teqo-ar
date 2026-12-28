-- =============================================================================
-- 182 · Contenido, categoría y publicación de 261 productos: gabinetes, fuentes, periféricos, monitores, notebooks, mini PC, gaming y sim racing
-- Pedido de Nico del 28/12/2026: publicar los 445 productos que estaban cargados sin publicar y convenía publicar,
-- completándoles antes el nombre, la descripción, el peso de envío y la categoría de la tienda. Va en dos
-- migraciones (181 y 182) porque el contenido no entra en un solo paso; esta es la segunda.
--   · Son productos de ELIT y New Bytes que estaban con el texto del mayorista como nombre, sin descripción ni
--     ficha y casi todos sin categoría de la tienda.
--   · Cada uno recibe nombre, marca, descripción corta y larga y ficha técnica, con el formato de los productos ya
--     publicados. Los datos salen del nombre, los atributos y la garantía que manda el mayorista: no se inventa
--     ningún dato. Donde el mayorista manda solo el nombre, el texto dice solo lo que dice el nombre.
--   · Peso de envío: el que declara el mayorista cuando es creíble para ese tipo de producto. En 31 de
--     estos productos no lo era (por ejemplo, una notebook de 8.404 kg o un teclado de 35 gramos) y va un peso
--     estimado para ese tipo de producto. El peso solo se usa para cotizar el envío.
--   · Categoría de la tienda: la que corresponde a cada producto. Reemplaza la que tenían, que salía del texto del
--     mayorista. Ninguna regla de precio depende de la categoría de estos productos: el precio no cambia.
--   · Nombre, marca, textos, ficha y peso solo se completan donde están vacíos: no pisa nada cargado desde el panel.
--   · Publica los que están activos, con foto, con precio y con su categoría. La traba de la foto sigue valiendo.
--   · El código del producto (sku) tiene que coincidir. Un producto que ya no está o cambió de sku se saltea.
--   · La dirección de la página (slug) se arma de nuevo con el nombre nuevo, porque todavía no estaban publicados.
--   · El contenido va comprimido: las frases que se repiten están una sola vez en v_frases, cada producto las cita
--     con "~" y dos caracteres, y una frase puede citar a las anteriores. El mismo contenido, legible, está en
--     supabase/contenido/182_gabinetes_fuentes_perifericos_y_monitores.json, que marca con "peso_estimado" los pesos estimados.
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
" de ","Garantía="," para "," con ","Color=","~00color","|~04"," meses",". Es",".#Es un "," que ","|~0112~07",
"~00video","~00alimentación","placa~0c",". Tiene"," gamer","Conexión=",", sin "," pulgadas","#Auriculares","~06Negro",
"negro.#",", revisá","~0g "," la "," Plus",". Antes~00","~0hInalámbrica","80~0q ",".^Sirve~02","~08~05 ","#Mouse",
"~0oinalámbrico","~0v~0m"," W, ~0t","512 GB","|~0124~07","#Teclado",", negro"," los "," inalámbricos","##Logitech",
" Tower","comprarlo~0n~0a","~0f ","Iluminación=","~0G#0.","#Monitor","Cooler Master",". La "," y la ","~03panel",
"~02jugar"," del ","blanco.#"," el ",".#Es una ","~06Blanco","~0ifuente#Gabinete","~0l~0b","certificación ",
"~0ifuente~09gabinete","iluminación "," inalámbrico","~11RGB","Potencia="," más ","#Notebook","|Resolución","#Parlante",
"Logitech ","~00850","Formato=","##ASUS","|Panel","|~0136~07","Pantalla=","~09mouse","Ryzen 5"," Full HD","#Fuente~0d",
"~0Vfuente~0d","Certificación=",".^Sirven"," W~03~0Z~0t","~0zGold"," y ~0A"," ~19","|~0s","~09teclado","#26~0C",
"~0Q~00vidrio","~00respuesta","15,6~0j",", 16 GB","|~0KRGB","Intel ","~02ver~0Ecomponentes"," lateral=Vidrio","~1zCore",
"~0Jpanel lateral~00vidrio","~00750"," incluida=No","uso~00todos~0Edías","~0027~0j","|Fuente~1F","1920 x ",", modular",
"~1D~1A","sistema operativo",", con ","~0J~13",". Se conecta",".#Son unos auriculares","~02videollamadas, clases y ",
" sin ","AMD ~1h","|Memoria","Mini~0H","~03Bluetooth","ASUS ",", 8 GB",".#Procesador=","#28~0k~0F",". Son~05 ",
"|Sistema operativo","~0k~0F~1Q~0F","#51#Gabinete ","~02armar una PC~00escritorio",
".^No incluye fuente~0d: hay~0acomprarla aparte~0r~0Ientren~0p~0e y el cooler~0avas a usar: el largo~0Paltura máximos dependen~0Smodelo",
"~09monitor","~0v~0T",".#~1f","~0D~0X","~26~0y","~00~1w","Cables=","##JBL#0."," portátil",", blanco","|Puertos","#910-",
"~0ula oficina, el estudio y el ~1G"," por Bluetooth"," botones","#50#Fuente ","~0Ecables","~24~0N ",".#~0s",
"#27~0w~0x",", videollamadas y ","##Corsair",
"~0O~0Zindica su eficiencia: cuanto~15alta, menos energía se pierde en calor",
"~0relegirla~0n~0pfuente~0arecomienda~0Ufabricante~00tu ~0e","Windows "," Mid~0H","#28~0k","~0oinalámbricos",
"~0zPlatinum","~2u.#~1l~0t","~1o~1K","~00memoria","#Webcam","~1Rstreaming","~0l~0B","~00120 mm","música~2rclases",
"es una notebook~03","frecuencia~00","~1t~0o","~2H~21","##~0N#2.","~2m~0N ","~00almacenamiento",".^Viene",". Trae",
"~09parlante","|Almacenamiento=","~0uuna PC~00juegos~03una ~0e~00gama "," Pro"," ventiladores",", blancos","~1c#",
"~001000","Ultra 5","pensada~02",". Se conectan","Botones=","~12~1q",". El ","|Sensor=Óptico","|Tipo~00conexión=",
" en un ","~1XROG ","~2Talta","~1nGold","~1u~10","~1bMid~0H","~1m~02escuchar","Gold|~14","resolución~1i (~1J1080",
"~2C~1p~2O","#920-","~00teclado y mouse","|Ventiladores"," a 12000 DPI","~0hBluetooth","|Frecuencia=","procesador ",
"Klip Xtreme",": se conecta al celular, la tablet o~0pcomputadora~1Scables",", negros"," Hz~0M","~17=~1J1080",
" por USB","~0W~0b","ventilador~2G"," JBL "," Hz~27","|Tiempo~1v","~0W~0B","~17~0Ssensor="," templado~1I",
" Hz~0f un tiempo~1v~00","~2Tmedia","~2dModulares","~3f) y ","~03~11ARGB","-S00##~0N#",", que ",".^Está pensado~0R",
"Corsair ","~0024~0j","~2v11~2U","##Redragon#0.","~20~3w","~1d~1B~3B","|~0KARGB","#MPE-","~30oficina y trabajo",
": viene~1Smemoria","~0D~0C","#16~16 ","~00650","23,8~0j","~1r~36Receptor USB","100 a 25600 DPI","simulador~00manejo",
"~1k~1a","~0Q IPS","~1d=IPS",", ~0A~16","~2S~0A~22=","~2c, ","~1P~03un receptor USB","~25~1L~2Q","~2a~2w","~2b~3c",
"~2q~1qG"," un adaptador~02el enchufe","Distribución=Español","#981-"," e ~11ARGB~10"," RGB"," integrados",
"~03sensor óptico","~2Ipantalla","~1U=16 GB","~1P~3t"," música y hacer ","Uso=Gaming","Panel~1B~3B","~0i~1M.#La ",
"~1u~4f","~0w~0x~1g~0x",", 6~2l","~1O~3J","#27~0w","#29~18~2f"," curvo","~4mllamadas~21","FreeDOS (sin Windows)",
" Hz|Diseño="," y 6~2l","~23~31~2k~3d~4x","~1S~1M (FreeDOS): hay~0ainstalar","##Lenovo","~1zCeleron N","compatible~03",
"~1nPlatinum","~1j~1E","~2g~0X","~26~28","~3b~25~1L","~2927~0j","~23~1m","##~3o#0.",".^Tiene ","##Thermaltake",
"Platinum|~14","~1k~1E","~3C1 ms","~3y=1 ms","~2E~0Vwebcam","falta~4c","~00~3X","~1g~0x~4i",
"~4Odistribución en español~1Nla tecla","#30~2D",", brillo~00"," cd/m² y contraste","~0w~0x, ","~12~1s~12~2j","#23~0M ",
"#TE-",".^Conexiones: "," cd/m²|Contraste=","|Soporte VESA","~18~2f~1W~2R~2f~1W~3p","~02montar","~04Negro","~1c#0.",
"~2Y~2z","~3D~2A","~0zBronze","~3e850 W|","~06Azul","~2I~3n","~1U=8 GB","~3VLenovo","~0k~1Q","#Combo~3i~0F",
"~0f un ~3v","~0utrabajar, estudiar y ver contenido","Thermaltake ","##Teros","~0l|Parlantes~4h","3000:1","~326~35~3A",
"256 GB","|Ángulo~00visión=178°/178°","31,5~0j",".#~3l","~0omecánico","Ventilador=120 mm|","#22~0M~0o",
" modular: conectás solo~2n~0ausás, y el gabinete queda~15ordenado"," instalados"," compatibles=","~3a~2t~08~5B",
" ROG ","~1i ","~2NMWE Gold",".^Es~00una línea ","~1C ~2Z 125"," ~3o ","#Mini PC ","#Soporte"," IPS~1i a ","~3VHP ",
"~1x~3g",".#Tipo=","~0s~3u",".#~0112~07","~1T 220",".^La ~2J","~34panel IPS mantiene~0Ecolores al mirarlo~00costado",
"~03cable","Fuentes~5DATX~1I","~2h DisplayPort","~1y~0B","~0w~12","~59~0v","#29~18","~2KRedragon ","~5o~5V",
"~58=Sí~2h HDMI","~4d~1y"," ARGB","Advance ","~0Jsoporte VESA~02colgarlo en~0ppared o~37brazo"," Hero",
", distribución español~1s","~1O~4Y ñ","~4n~1r","~2dFijos",", gris","~06Gris","~2c~03","|~1f~1w","-GAMING-","~001200",
"~1a~2B~1j~1a~2B","#Joystick",", Core","~1Rmúsica~21","-NA~2s#0.","~2u~0y~1l~0t","~0l~1e",
".^Están pensados~0R en~0pPC o~0pconsola, y también sirven~02","~0016~0j","ATX 3.1","~1bATX|~5z","~3j=3","~1b~1V",
"ATX, Micro","~2oElite ","~0k~2y~1Q~2y","~0uestudio, oficina y ~1G~2P",", 4~2V","memoria ","-WW~2s",", 3~2V",
"HDMI, 1 DisplayPort","4500~1Y","AMD Ryzen 7","~0G#1.","~0C~0g","~0omagnético",", barebone~5Lbarebone~03","##Advance",
"400 a 4000 DPI","~0014~0j"," cuadros por segundo","~0060"," ~2vu otro "," Redragon ","~6Ssistema~1Z","~5I~3S~2P~4C~6U",
" ThinkPad ","~6WE14 Gen",".^Es~05 ","~0w pad",". Tienen ","Teros TE-"," viene~03ficha tipo USA: puede hacer ",
"|Brillo máximo=","~34cable~0d~72","~2v11 Home"," ~5pGR","~74~4V~29"," Gaming","~02simulador","~1c#1.","~39~2A~4Q",
"Bronze~2t~08","~3e750 W|","~6l~41~5E","Fuente~1F","~06Rosa","frecuencia~00120","~6Y~0m","#GSC-",".#La HP ",", ~3n",
"~1p~4pLenovo","~4D#1.","~4k~45~4y","~0s~3z","Batería="," 7 horas","~4j~46~3n","~02~40","~3q~4B~0m~0s~0Y",
"##Redragon#1.","|Switches","BAR~2M","=4~3P~3Q","~10~2w~25","#E302",", rosa","Incluye=Teclado y mouse"," (2 ranuras",
"~5r=No~5v","~4zCurvo","parlantes~4h"," y Bluetooth","~0D~52","~1g~12~4i","~1x~44~03","~65=2~5Y","~1t~33MX","hasta ",
"##Gigabyte","NV-9857","SP~3N9"," Wireless","~0R, escuchar ","~7S~2L~0T","##MSI","tiene ","##AOC#",
". Admite motherboards",
" Hz muestra~0Umovimiento~15fluido en juegos rápidos;~02aprovecharla, la ~0e tiene~0allegar a esos~6Q","SSD PCIe NVMe",
" Bluetooth","~3a~2t~0f~2n fijos","protección contra~0Uagua ",". Usa switches","-01~4P#","~09soporte","~6s~2L~0T",
", blanca","~1c#2.","~2NMWE Bronze","~39~2A~5g","rosa.#","PC y Xbox","~42, ~3F~7h","~54~1X","~5JU~1Y","~0vgris",
"~2W~4M~7T","~3q~5l"," USB-C","-WGNN~3H","~6z302, ~1V","~67~49~4q~2w~48","~4E4505","250~51~00","23,6~0j"," VA~1i a ",
"~3x~4w~00","~0J~7G","~4u~33MX","~2q ~3K","##HP#1.","AMD Radeon","~5P~6V","~82IPX7","~2Kmecánico","~63Eisa","~6b~0g~6c",
"sea ~4Ftu ","~5a~0Uvolante~00un ~40","~0r~0Itu volante","~2u~28~1l~0t","~4G~2t~08~5B","-S01##~0N#","~43~3s~4T~3m",
"~0Opantalla es~1i","~5I~3S~2P~03~3M~1Z",".#Resolución","~2D~4U~2E~4l","~2a~4K","~2b~4o~0Y","-KGNN~3H"," 3~2V~3G~5C",
"~3J~2p","~1XPN54-S1~03","~42, ~3F~2J","~43~3s~73","250~57","~3y=4 ms","~3r~4w~00","2560 x 1440","~4t~0y",
", ~0A SSD~16","~1p SSD","Tensión~00entrada=230 V","#CA-1Z1-00",".^Antes~00~0I~8C","~0k~0g~1Q~0g","|Protección=",
" es~00","~1C i5-13420H","~0Q VA, ~3F~2J","~1d=VA~3s~73","~4zPlano~5r=Sí~5v~1e","~3211~35~6a",
"200~3k~4s~4X~00200~3k~4A~47","Ultra 7 255","~2e96~4v~3wCharge 6","~5t200~3k~3Y","WUXGA (~1J1200","#JBLCHARGE6",
"|~0hCon cable","~00~3Z y 11~2l","~2S~0A|Tipo~00disco=~7Z~22=","magnéticos~00efecto Hall","~80~00","~1C i7-13620H",
"~00tarjetas","~1d~1B templado|Motherboards~5D","~3T y sin disco~0Vmini PC ",
". Ocupa muy poco lugar: se puede poner detrás~0Smonitor o~37estante.^Es un equipo barebone~3T RAM~0idisco y sin ~1M~3Ise compran e instalan aparte",
"|Presentación=Barebone (sin ~6Dni disco)~1U~1F|Disco incluido=No~22=No incluye"," DDR5-5600 MHz","~0X~4K~26~0v",
"~09joystick","##HP#2.","~4D#2.3","|~0hUSB","~3d~4x~0m","|~7qHasta","~82IPX5","hasta~7r",", carbón","-NA~2s#1.",
"~5n~39~6q~5g","~24~3KFrame"," y dorado","ATX~1L~2Q","~2w~25~7X ","#44~5L~68MP","~3C4 ms~50","~7F~7E~0b","~4S~50300",
"26000 DPI","~0L22~4b305","~0o~19G","~1C 7 150U","~1T 7520","BLKAM##JBL"," W, con ","~5QMecánico","~2Kmagnético",
"~3U~0g~1s~0g","~2NElite ","~1j~5d~1k~2Y~4G~2t","#ROG-THOR-","~0uequipos~00gama","~1XTUF~78","~4H~2B~4R~5E",
"~0M~1H~27~1H~5o","~70cancelación~00ruido","Cancelación~00ruido=Sí","~04Blanco~0B","~00juegos~12","~0Juna pantalla",
"ATX, Mini-ITX|","~9r~68MP","~51~2Y:1","100 a 44000 DPI","|Placa~0c=","~1E~1o~4H~1o~4R","~9ZPlatinum",
"~1a~2z~1K~1j~1a~2z~1K~41","~94consola o tu PC","~0L425~20~1qZone 2 ES","~2W~4B~0T~5R","~2x~1qH390","~6s~2Lcarbón.#",
"~06Carbón~0B","#32~5m~1qMK","ATX y Mini-ITX","=1~2h VGA=1~3m","~9c 25K~3A~3Z","512 a 2048 DPI","~4r~4t~2p~5Z",
" y resolución","~3g (~7Z). Usa~0Egráficos~4h~0Sprocesador (","~1T 230",", azul~61azul~5x~5h~0b",
"~18~02fiestas~1W~2R~02fiestas~1W~3p"," W~3p~0J","Kumara K552"," horas","#Q300LV3","~2oQ300L V3","~6n ~2Z 125",
"~0021,45~0j","~0l~1y~0b","~6B~03~75~1Z","~3U~53~0y~0s~0Y",", grafito~0C~53~0vgrafito~2p~06Grafito~0b",
" las dos cosas en~0pmisma ","~83 ~9m~3Ipermiten","~5Acurvo ","~5m~09combo~3i~0F: trae~aLcaja~2j","MSI MAG ",
" monitores","~aNAOC C"," atornillar","AA##HyperX#0.",
"~1n~7c~0pversión~00230 V, apta~02la red eléctrica argentina~5eBronze|~14","-00~4P#12.0~24~5pThe~0H 600 ","ProBook ",
"~0Obatería dura ","~3OSense Lite","~2e053~3OSoundgear Clips","Cybenetics ","~2mGigabyte ","UD750GM PG5 V",
" 4~2V~3G~5C"," ~1V~48 "," instalado","E-ATX, ~6y ","AMD Ryzen 3 210",
"~7Y~34panel VA ~7Vbuen contraste~1Nnegros~15profundos~562 ~6G","~002,4 GHz","~00tamaño extragrande (XL)",
"~1C ~2Z 225U","~1T PRO 215","~2924~0j~8I","~1C 5 120U~1Y","~5k V15, ~1h","~00efecto Hall","~7e~8a~3E~1e","~6x~3j=1~3P",
"~67~2a ~1V~4q","~51~00~5s~5U","300~571000:1","~91~1N~75~7k"," W|~3l~96IPX7","~4Y ñ~0yTipo="," ~3KVanguard",
"~2m~38Thor ","~2W~6A~86~6d~0W","#A701~5FDELTA II","#ROG-STRIX-1000P","~ah~ai~8G~7b850 W|","~3R6501-ACABW",
"~8K~5JU|~1f","~00privacidad","~2W~4M~6o~0T~7p","~2x~2y ~3KHS80~4g~7R","~95~31~3t~70~13","~5n~3D~6q~7d","~3W~0zSilver",
"~2u~74~4V.#~1l~0t","1600TS PCIE5","ATX|~5X~3Q~2F","ATX~4a~3j~7y~0Y","~1XPN41-S1~03","#PN54-S1-BB","~3r~1H IPS QHD a ",
"~4A~47~b9 o~2k","~60~4s~7J~4A~1P~2k~2j","~326~35~1r~36Bluetooth","~3Z, 11~2l~4X~6a 25K~9k~47","~4k~45~3M~1e",
"#K616-RGB-SP","Magnético~7w=Magnéticos","~0M~3L~27~3L~5o",".0#71~5M~02volante~00simulador~76","~7a1~2x~2y ~38Delta II",
"~2m~38Strix 1000P","~bq1200P3~78~6k~2z","~3R7501-ACABW","#MPM-85F4-AFG","~0X~10~25~26.#~7f","~2a~10~25~2b~7f",
"|Cuadros por segundo=","~2e1~3OSense~2U","~0L517~2x~1qG335","~2x~0o~3KHS80~4g USB","~0D~aO~0y~7C~1r~0Y",
"~78~5d~a0~7b1000 W~1e","~001600~0zTitanium","~7z~aa LCD integrada","~b44~2V~2G~3G~5C","~0R en~0Ucelular","plegable~02",
"~b8~69~77~5w","~5s~8W~7L=1~3m","~4L~43~17=~8Y","~9j~36Cable USB","~1x~1p~1N~3M.#La Lenovo~6WL","~7n42~5k~6X 7 AMD",
"~1x~7m~6X 7 AMD ~5i","56~4v~3wFlip 7","~0D~59~0y~3l~0Y","231~4v~3wGo 5","~2g~0C~53~28~5R","~2g~6K~1s~0g~6Y~0T~a8",
"~4g~9Y~1O~7i~0KRGB~0Y","~8D~85 (stand)~8D~8E se pueda~aS al soporte~0y~5b","~89 750 V3~1E~5f~4H~5f~4R~aU750 W|~92",
"~3R7506-ACAG","~1a~1o~1j~1a~1o~41~81","~1H~5G120~3r~1H~5N120~3x~1H","~1H~6f plata~a5~6Ygris plata~4L~6g plata",
".0#71#Cockpit~79~76","~09cockpit~7t: una estructura~5a~0Uvolante, la pedalera~0Ppalanca~00cambios",
", azules~4Bazul~2p~5h~0b","A850GL PCIE5","~2X7.8~24~1XPrime AP303","~5t~6O~3Y~7H","~1Z~4E4500~6i~5j~2S~5u~22=~4y",
"8K (2880 x 1800","~0D~az~0y~3l~0Y","~0x~6b~0x~6c","~3U~0g~8B~0y~66~0Y"," alta~03placas~0c~00alto consumo",
"~3R8506-ACAG","#Cockpit~76","~8E y tu pedalera se puedan~aS a~0pestructura~5QCockpit~79"," W, ~b0Bronze, semimodular",
", norma ~6u","~16~6h~4E~6H y ~5u~4p~68~7P ~7s~4E~6H~2C y ~5u~2O~6B~4C~6Ssistema","rojo~61rojo~5x~06Rojo~0b",
"~3N7~1t~0x~6TFizz~2U K616","1R-~7Q~63~aB~4g","~02conferencias","~6k~2z~1k~6k~4G~2t~a2~cF","##Genius#0.",
"~0Jdetalles~00madera en~0Ufrente",".#Tamaño=XL","|Lector~9p=","TF (microSD)",", vidrio~4w","~0L21~4u~33Lift",
"#Controlador~a9","~0L38#31~6Z~1qXL","300 x 700 x 2 mm","celulares, tablets y monitores","streaming, ",
"ventilador~00140 mm","~1C ~9eH y 16 GB","~6J2~2K~19G512 X 75","~60, ~6O~4s~7J~00~6O~4A~47 o~2k~2j","~00batería~2R",
"~0L508~1t~33Pebble 2 K380"," ultraliviano, para moverlo","~3x~1H~42, resolución QHD (~8Y) y ~2J",
"~00parlantes 2.1~02PC","~9s. Lleva ~6DSO-DIMM ","#MPX-8505-AFAG","-SAZ##~0N#6.5~8l~6C~2G",
"~0w~0g~5W, ~3Z, 11~2l~1g~0g~5W~4i~6a"," DDR5-5500 MHz","~6N#2.3~3V~68~7P~46Celeron N~6H, ~5u"," LPDDR5X-6400 MHz",
"X1T-ARG~5c62#44~5L~8S",", Bluetooth","~62~3wPartyBox ","#Pedalera~1qRS",
" ajustar desde~0Usoftware a qué profundidad se activa cada tecla","~5a tres~aQ","~6b~6L~aM~dn",
"~89 650 V3~3W~5f~1j~3W~5f~1k~3W~aU650 W|~92","Compatible con=",
"~8d~4S~64~4Oentradas HDMI y VGA~0Jtecnología Eye Care~3Ireduce~0Uparpadeo~0Pluz azul","##BenQ#7.0~54BenQ MA270",
"~1XVivobook 15 X1504VA","~3g~8J y trae Wi-Fi 6","500 Premium","~4Z Genius Facecam ","~70~13 y audio espacial",
". Cumple~0pnorma ~6u, ~30soportar~0Epicos~00consumo~00las placas~0c actuales","UD850GM PG5","#PRIME AP303 TG ",
"~6E#12.36~9H 4000D LCD ","G~6C~8m~b3~7X~00~7Ntamaño ","~2q Lenovo Legion M600","~dcDDR5~7D) y discos M.2 PCIe~7D)~1Z",
". Incluye~4c argentino","~aT3~2q HyperX ","~0L24~8t Anywhere 3S"," Lightspeed","~4b~2U X Superlight",
"~0D~4r~08~d9 rápido~3J~0y~0s~2F","~6Z~ba~1g pad~ba~3Icubre también~0Ulugar~0Steclado"," (72% caucho natural)",
" y lector~9p "," 5 en 1~03reloj despertador","FALCHION ACE","Falchion Ace",
" en formato 75 %: es compacto~0iteclado numérico, pero~03fila~00funciones y flechas","~0L7~7M Keys Mini",
"~00perfil bajo"
]$d$;
  -- Un producto por línea: número # sku # # marca # peso # categoría # nombre # corta # larga # ficha (clave=valor|...).
  -- "^" es un salto de línea y "`" una comilla doble.
  v_productos constant jsonb := $d$[
"452#24MS500##LG#6.0~54LG 24MS500~3L~bR~2924~0j",
"857~7jMSP-MDSLBB~8421.0#77#Accesorio~79 ~5psoporte~02tres~aQ~0D~5M Thermaltake~do~37~40~85~do frente a un ~40~0r~0I~8Ccockpit y que tus~aQ tengan montaje VESA~0y~5b",
"858~7jGR1-CPSLBB~849~bS1~0D~5M~761~co",
"859~7jGR3-CPSLBB-01~4P#16~bS3~0D~5M~763~co",
"861#A501~5FPELTA/WHT~5c9~2x~2y ~38Pelta~br",
"862~bs/BLK~bT~3q~6A~6s~2L~0m~6d~0l",
"863~bs/WHT~bT~br",
"870~bt~6jWHITE~2X3.56~bU~78~5d~87~a0~39~8F~4Q1000 W~0W",
"871~a11200P3~6jE~2X4.88~bV~1j~cQ~2A~4Q1200 W",
"872~a11200P3-WHITE~6jE~2X5.1~bV~87~1j~cQ~8F~4Q1200 W~0W",
"874#TUF~6j750G-EVO~8827~2m~a3 750G Evo~ag~3a~2t~5e~3e750 W",
"875~3RA0F1-AFP~2M1~ah~5d~1K~1j~5d~1K~1k~2Y~8G~7b1000 W|~3E",
"876~3R85F1-AFP~2M0~bu~3E",
"877~bv~2M05~dq",
"878~bW~2M15~cp",
"879~3R6502-ACAAG~2M2~5H 650 V3~3W~1o~1j~3W~1o~1k~3W~81~5e~3e650 W|~6e",
"880~cq~2M35~5H 750 V3~ag~81~5e~7d~6e",
"881~cG~2M3~5H 850 V3~cr~8a~6e",
"882#MPM-75F4-AFG~2M2~5H V4~1E~2B~a4~5e~7d~3E",
"883~bX~2M31~5H V4~7e~8a~3E",
"885#E481-KHNN~3H7.6~6z481~bY",
"886~aD-KGNN~8H7.5~aE~bZ~0l",
"887~aD-WGNN~8H7.5~aE~4I~10~25~4J~7f~0W",
"888#Q540-MGNN~3H9.0~2oQube 540 Stardust Iron~bY",
"889~93MAWN~aVBubble Pink~9v~8b~4o~7g",
"890~93M4WN~aVBumblebee~0X~4K~26~08~0pedición Bumblebee, en amarillo y ~0m~4o",
"891~93MFWN~aVHydrangea Blue~9vazul.#~4o~5h",
"892~93MEWN~aVMatcha Green~9vverde.#~4o~06Verde",
"894#GX501~5FRAIKIRI II XBOX WL~7a25#20~6m~12 ~38Raikiri II~02~8c~6m~12 ~4F~8c~9w~12 ~4F~8c~aj~2p|~dr~8c",
"895#VA249HG-J~2X5.0~54~1XVA249HG-J~3L~5G120~3r~3L~5N120~3x~3L~ds~bd120 Hz",
"896#9H.LMELJ.LBE##BenQ#5.6~54BenQ GW2490E~3L~0D~bR~7i~1f24~0j~0l",
"899#VA279HG-J~2X6.2~8eVA279HG-J~cs~ds~4L~8I120 Hz",
"900#9H.LNYLA.TBL~dtS~ct",
"901#9H.LP8LB.QBA~dtUP~ct",
"927#GP-AORUS P7~7O#0.5#31~6Z Gigabyte AORUS P7~6Z~1g pad~00la línea AORUS~00Gigabyte.#Línea=AORUS",
"930#X1504VA-BQ5744~885~3V~du~6n 5 120U~1Y~44~03~be~1p~4p~du ~5i~be~3g~8J~0P~6Des DDR5~6B~4C~6U~1C 5 120U~5j~45~4y",
"931#B0FX4LT~9x63~5O~aW460 G11~6t~aFU~1Y~44~6t~03~8f~1p~1N~3M~7k~aW460 G11 ~4j~6t~7l~8f~dvE~bw16~0j~5j~45~3M",
"932#82YU0101AR~9y~bf~1Y~44~03~1T~1Y~7m V15 ~5i~1T~1Y~dv~6V~1T~5j~45~4y",
"933#82YY0074AR~7n9~5k V15 G4~46~1h~1x~44~6h~1T~1x~7m V15 G4 ~7s~1T~5P~8J~6V~1T~6i~7o~0b",
"946~7jR30-CPASBB~8444~cu300~cH300~7t~cv~cI",
"947~7jR50-CPASBB~8449~cu~dw~4g~cH~dw~7t~1N~13~cv~1O~cI~1y",
"969#32200013400~cR18~dx2010~1i~6f~2D~1i~4U~1i~2E~4l-C o USB-A~8g~8L=Full HD~9z-C y USB-A~6g",
"970#32200012400~cR28~dx3000AF 2K QHD~03tapa, negra~2D QHD (2K)~4U QHD (2K)~2E. Graba ~7N60~6Q~0Jtapa~bx~4l~0yResolución=QHD (2K)~c060|Tapa~bx=Sí~0l",
"1010#A302 TUF H1 GEN II HEADSET NA~5c508~2x~0o~a3 H1 Gen II~95~6s~2H.#~4n~0b",
"1019#4P5J1~aT57~20 HyperX Cloud Stinger Core~7R~8h~5R",
"1022~4e001568~0L43~20~1qG321~8h~7p",
"1024~4e001549~0L62~20~1qG522~8h~7p",
"1026~4e001596~ak~by",
"1027~4e001504~ak~3q~4M~6o~0m~0s~2F",
"1028~4e001597~ak~7B~4M~6orosa~2p~7g~0B",
"1029~4e001416~0L253~20~1qZone 300~by",
"1033#H610G~3N5~20~6TVibecore H610~8h~5R",
"1036#H510-PRO~3N06~20~6TZeus~2U H510~3q~4M~7S~2L~0m~0s~0Y",
"1037#JBLENDUZONEBLKLAM~2e15~3OEndurance Zone~7u",
"1039#JBLLIVE780NCWHTAM~2e26~3OLive 780NC~2W~23~31~2k~a6~3d~4x~0T~0s|~a7~3u",
"1041#JBLSENSEPROWHTAM~c1~al",
"1042#JBLSENSEPROBLKAM~c1~7u",
"1044#KTE-800BK~4N29~2x~5KDynaBuds KTE-800~8i~a6~9A~a7~0Y",
"1047#KTE-850BK~4N15~20~5KKTE-850~3q~23. Son in-ear: van dentro~0Soído~a6 y controles táctiles~aX~7N26~aC~9A~0s|Tipo=In-ear|~a7~9B 26~aC~0Y",
"1049#KBC-500~4N15~20~5KKBC-500~23~70~9C~aX~9D~3d~4mllamadas~2p~96IPX5~9B~7r~0b",
"1054~4e001017~c2~2W~5l~1m~7T~a8",
"1055~4e000977~c2~8i~1m~7S~2L~0m~5b~0B",
"1060~4e000014~0L335~am~8i~1m~6o~0m~5b~0b",
"1061~4e001280~0L33~am~7B~5l~1m~6o~8b~04Rosa~0B",
"1066#H510W-RGB~3N35~2x~6TZeus X H510~4g~2W~5l~70~13~1m~7T~0KRGB~3u",
"1073#JBLLIVEBUDS4BLKAM~2e082~3OLive Buds 4~7u",
"1074#JBLSENSELITEBLUAM~2e08~aY~cw",
"1075#JBLSENSELITEWHTAM~2e083~aY~al",
"1076#JBLSENSELITEBLKAM~2e083~aY~7u",
"1077#JBLSNDGEARCLBLUAM~aZ~cw",
"1078#JBLSNDGEARCLWHTAM~aZ~al",
"1079#JBLSNDGEARCLCOPAM~aZ, cobre~4Bcobre~2p~06Cobre~0b",
"1080#JBLSNDGEARCLBLKAM~aZ~7u",
"1085#KOE-750BK~4N15~2x~5KOpen Air KOE-750~8i~9A~5b~0b",
"1086~4e001575~0L26~am~8j~5l~31~3t-C~1m~1Rmúsica.#~0hCon cable~8j~0b",
"1089#CA-9011285-NA2~2s#0.591~2x~2y ~3KHS65~7R~9E~6A~an~6d~ao",
"1091#CA-9011236~9F12~bz~2W~6A~dy~86~6d~1y~3z",
"1092#CA-9011235~6p933~bz~9E~6A~dy~an~6d~1y~ao",
"1095#CA-9011377~6p47~2x~0o~3KHS35 v2~3q~95~31~5W. Son multiplataforma: sirven~02PC y consolas~6s~2L~0m~4n~9j~2F",
"1099#CA-9011238~6p961~c3~2W~bA~86~4n~9j USB~1y~3z",
"1100#CA-9011237~6p916~c3~9E~bA~an~4n~9j USB~1y~ao",
"1310~3h009792~0L85~ap295~c4",
"1312~3h009266~0L953~ap470~c4",
"1314#S136~7v05#32~5m~6TS136~aO.#~7C~1r~0b",
"1315~3h011312~0L861~ap470~7B~aO~0v~8b~7C~1r~7g~0b",
"1326#CH-963B01G~6E#2.216#20~cY ~3KNovablade~2U~0D~cY~1Spalanca~1Nswitches~bg~09controlador~a9~0Stipo leverless: no ~7Vpalanca, las direcciones se manejan~03botones~83 ~9m (MGX v2) y ~7V~13~aj~0yTipo=Controlador~1Spalanca (leverless)~1r~7w=MGX v2,~bg~1y~0Y",
"1328#KWC-500~4N12~4Z~5KLaguham KWC-500~8M~5S",
"1330#960-001586~0L13~4Z~1qBrio 100, negra~8M~0y~5b~0B",
"1334#960-001548~0L381~4Z~1qMX Brio~8M~5S",
"1335#GW911~3N2~4Z~6TGW911 4K~2D 4K~4U 4K~2E~4l~8L=4K~0b",
"1336#GW800-1 V1~3N2~4Z~6THitman GW800-1~8M~5S",
"1338~559073N~5q#0.5~4Z ~719073N 4K UHD~2D 4K UHD~4U 4K UHD~2E. Graba a 30~6Q y ~7Vmicrófono integrado~4l 2.0~8L=4K UHD~c030|Micrófono=Sí~9z 2.0~0b",
"1451~a11000P3~6jE~8837~bq1000P3~c5",
"1452~bt~6jE~2X3.76~bU~c5",
"1458#CP-9020311-AR~2s#2.62~2m~3KCX750M~1E~cJ~4H~cJ~cK~4R W~03~0Z~b0~7c semimodular: los cables principales vienen fijos y el resto se conecta según lo~0auses~dz~5n~3D~2u~0y~1l~b0Bronze|~14750 W|~1b~6u|~5z~2dSemimodulares~0l|~0160~07",
"1463~dd-~7x529~9ZGold~bh",
"1464~dd-BWO~2M375~9ZGold~6l~cK~41~5E~dz~9G~1b~6u|~5z~3E~6r",
"1465~bW-3~7x151~cp~1e",
"1466~cq-~7x21~5H 750~ag~81~bB~6v~6e~6r",
"1467~cG-~7x21~5H 850~cr~9G~6v~6e~6r",
"1469~bX-C3B0CAR~2M31~5H V4~bh",
"1475#GP-P650SS ICE~7O#2.25~b1P650SS Ice~bC~87~1j~bC~1k~3W~1nSilver~2t~0f~2n fijos~5n~3D~8FSilver|~14650 W|~6v~6e~0W~1e",
"1481#GP-~b22~7O#2.0~b1~b22~1E~2B~a4~bB~6v~3E~6r",
"1482#GP-~b22 ICE~7O#1.44~b1~b22 Ice~1E~2B~87~a4~3D~8F~7d~3E~0W~1e",
"1483#GP-~dA~7O#2.75~b1~dA~7e~9G~6v~3E~6r",
"1487#MAG ~cx~7U#2.7~2m~aP~cx~7e~39~bD~5g~3E|~0160~07",
"1488#MPG AI~bE~7U#2.0~2mMSI MPG Ai~bE~c6~1j~c6~1k~001600~1nTitanium~2t~a2~cF~bDTitanium|~141600 W~1e",
"1490~551320S~5q#2.38~2m~711320S~ai~8G~5n~39~6q~4Q850 W|~6v~3E~0Y",
"1494#A31/BK/TG/NO FAN~2X8.2~24~1XA31~8N. No trae~2V~5C~8O",
"1495#GR701 /BK/PWM FAN~2X20.8~24~38Hyperion GR701~bZ~0Y",
"1496~dBBLACK~cy~8N~8O",
"1497~dBWHITE~cy~4I~4K~4J~4o~3u",
"1498#PA602/WOOD/BLK/TG~2X15.8~24~1XProArt PA602 Wood~8N~cS~8O",
"1499#GR801/BTF/BK//CRVTG/4ARGB/MIR/SCN~2X19.0~24~38Cronox GR801~cW~6C~67~2a~1u~4w~4f~25~1D~4w~1A~2Q~b3~aa integrada~2bVentiladores~7y~0Y",
"1501#GX601S/BK/TG~2X18.0~24~38Strix Helios II GX601S~8N~8O",
"1504#GT502 FV/ARGB FANS/WHT/TG~2X11.0~24~a3 GT502 Horizon~4I~4q~48~2V~3G~4J~4o~3Q~3u",
"1522#CC-9011327~dCRS~4I~2w~c7~4J~3c~1I~3z",
"1523#CC-9011326~dCRS~49~c7~4a~1I~2F",
"1527#CC-9011312~6E#10.38~9H 4000D RS~49~7z~4a~1I~2F",
"1536#CC-9011298~6E#14.04~24~3KiCUE Link 5000T LX~4g~49~03~13~7z~1O~4a~1I~1y~2F",
"1537#C700-GGNN~3H31.0~2oCosmos Alpha Gold, Full~0H~6F~4g~0D~9I~0X Full~0H~1u e ~13~10 Full~0H~25~7X E-~9J 3~2V~03~13~5C~34logo está bañado en oro~0024 quilates~26~0vnegro~9I.#~1bFull~0H~6w~9qE-ATX|~5X~1y~0l~9I~0B",
"1538~7AL~8k6.01~6z302 Lite, ~1V, 1 ~3v~4I ~1V~3b~b41 ~3v~b5~4J~bi~3z",
"1539~7A~8P6.3~8l~6F~bj ~1V~25~7X Micro ~9J~8Q~2b~6x~6w~9qMicro ~bF",
"1540~7A-KGNN~de~bj~c8~2b~6x~3j~7y~2F",
"1541~7A-WGNN~de~67~4I ~1V~4q~c8~4J~6x~3j~7y~3z",
"1542~7A~8k6.3~8l~6F~67~4I ~1V~3G~10 ~1V~25~2Q~8Q~4J~6x~6w|~5X~3Q~3z",
"1545#E502~8k9.4~6z502~6F~67~4I~2w~4q~9K~b6~aq~1L~2Q~8Q~4J~3c~6w~9q~b6~ab~5X~3Q~3z",
"1546#E600-KGNN~8H9.15~6z600~6C~67~49~4q~9K~9J~b3~4a~3j=4~9q~bF",
"1548#E600~8k8.5~6z600~cW~4I~2w~1u~4w~7z~7X ~b6~aq~1D~4w~1A~4J~3c~9q~b6~ab~5X~3z",
"1551#E690-KHNN~3H7.83~6z690 Wood~6F~8m~8Q~cS~4a~6w~3P~3Q~2F",
"1552#H500G2~8P17.12~2oHAF II 500~6F~49~3b~2w~48 3~2V~5C~4a~6w~3P~2F",
"1553#MB540~8P9.0~2oMasterBox 540, 1 ~3v~8m 1 ~3v~3G~b5~4a~3j=1~3P~3Q~2F",
"1556#MF360-KHNN~8H18.23~2oMasterFrame 360 Stage Mirror~49~3b~2w~25~1L~4a~3P~2F",
"1559#Q540-SGNN~3H8.87~2oQube 540, 1 ~3v, plateado~0X~2w~3b~2w~48 1 ~3v~b5~34exterior~97acero inoxidable~03terminación espejada~26~0vplateado.#~3c~3j=1~3P~06Plateado~0B",
"1561#MAG FORGE 120A AIRFLOW~7U#7.25~24~aPForge 120A Airflow~49~3b~9K~6y ~aq~1L~4a~9q~6y ~ab~5X~2F",
"1564~551330G~5q#6.8~24~711330~dDE-~bG",
"1565~551332G~5q#5.9~24~711332~dD~bG",
"1639#FORCE GC300 W~7U#0.22#20~6m MSI Force GC300 W~6m~9w~aj~5S",
"1640#GU200A~5FTESSEN/BK/WW//~5c136#20~6m~02celular ~38Tessen~0D~6m~c9~9w~c9~94celular~0y~drCelulares~0Y",
"1654#KMM-100~4N61#72~5M plegable~5KKMM-100~02celular, tablet y monitor~5M ~ca~d1~85 ~caapoyar ~d1. Se pliega~02guardarlo o llevarlo~5S",
"1659#GY50X79385~4D#0.242~dE~4r~8R~0b",
"1660#GY51H47355~4D#0.26~dEs Qi~4r. Se carga~00forma inalámbrica~03cargadores Qi~8R~0b",
"1759#C501~5FCARNYX/WHT/NA~7a2#21#Micrófono ~38Carnyx C501~2g#Micrófono~02~d2podcasts y videollamadas~09micrófono~0u~d2grabar podcasts~2rjugar online~28Línea=ROG~3u",
"1765#PN41-S1-BBN4000XFV~5c55#44~5L~bH~8n~6M~8n~9r~bH~3n~8n~dcDDR4~7D) y un disco M.2 PCIe o SATA~002,5`~1Z~8n~9t~1e",
"1767~bI3000~dj~b7~6M~b7~9r~8S~3n~b7~dF~b7~9t~1e",
"1768~bI5000~dj~5T~6M~5T~9r~8S~3n~5T~dF~5T~9t~1e",
"1770#MP3155~6N#0.32~9L3155~03~4E95~6M~4E95~ac3155~03~3n~4E95~9s~1Z~4E95~9t~0b",
"1771#MP6650~6N#0.65~9L6650~03~98~6M~98~ac6650~03~3n~98~9s~1Z~98~9t~0b",
"1772#MP6770~6N#0.65~9L6770~03~9o~6M~9o~ac6770~03~3n~9o~9s~1Z~9o~9t~0b",
"1786#24G4~7W3.96~5AAOC 24G4~3L~5G180~3r~3L~5N180~3x~3L~8T180~4S~5U180~7Y~5V~bd180 Hz~0b",
"1788#24B30H2##AOC#2.54~54AOC 24B30H2~4W~5G100~3r~4W~5N100~3x~4W~8T100~9M~8o1300:1~64~561 HDMI, 1 VGA~69~77~3X~8U~8V1300:1~8W~65~ar100~4zPlano~7E~0b",
"1789#C24G2~7W4.35~aR24G2~00~8p~5G165~8X~8p~8q165~8r~8p~99165~4S~50~8o~5s~5U165~b8, 1 VGA~69~77~8p~9a~8V~5s~4T~7L~ar165~9N",
"1790#C32G2ZE~7W6.83~aR32G2ZE~00~5w~5G240~8X~5w~8q240~8r~5w~99240~9M300~bk240~cb~9a300~57~cc240~9N",
"1791#C32G3E~7W10.22~aR32G3E~00~5w~5G165~8X~5w~8q165~8r~5w~99165~9M~8o~5s~5U165~cb~9a~8V~cc165~9N",
"1792#Q27P3CW~7W6.91~54AOC Q27P3CW~1H QHD 75~bJ75~da75~3C4 ms~64~4Owebcam y ~7G~cd~8W~3m75 Hz~0b",
"1797#PA27JCV-J~2X8.73~8eProArt PA27JCV-J~1H~a5.^La línea ProArt~00~1Xestá ~30diseño, fotografía y edición~0c~4L~1e",
"1803#VA279HG~2X3.74~8eVA279HG~1H~1i~0M~1H IPS~1i~27~1H~42 y ~3f)~64.^El cable~0d~72~4V~4L~43~3s~1e",
"1804#VY229HF-J~8872~8eVY229HF-J~aG~5G100~3r~aG~5N100~3x~aG~8T100~4S~64~2921,45~0j~8I100 Hz~1e",
"1805#ADV-2457S~6N#4.7~54~68ADV-2457S~4W~0M~4W~27~4W~5o~29~3X~1e",
"1815#MAG 32C6X~7U#5.4~aN~aP32C6X~0032~0j~5G250~8X32~0j~1i a 250~8r32~0j~03~3F~2J250 Hz~5U250~7Y.^Es ~4FHDR~7732~0j~3s~3m250~7F~0B",
"1817~551501S~5q#1.5#23~0M~2f ~711501S~2c~1i~0M~2f~2c IPS~1i~27~2f~2c~8T60~3C5 ms~50270~ad.^Sirve como segunda pantalla~02la notebook, en casa o~00viaje~5V~562~8j~8s~29~1w~8U270~571000:1~3y=5 ms~58=No~2h~8j=2~3m60~9b",
"1818~552415S~5q#3.7~5A~712415S~4W~5G120~3r~4W~5N120~3x~4W~8d~9O~ad.^La ~7h~7Y~5V~561 ~6G~8s~77~3X~8U~bl~4T~58=No~2h HDMI=1~5Y=1~3m120~9b",
"1824~552754G~5q#7.14~5A~712754G~1H QHD 200~bJ200~da200~9O~ad~5U200~7Y~5V~562 HDMI, 2 DisplayPort~69~8s~dG~cd~73~bl~4T~7L=2~3m200~9b",
"1825~552766G~5q#8.2~aN~712766G~1H~5G180~3r~4w~1H~8q180~3x~4w~1H~99180~9O~bk180~b8, 1 USB-A~69~0Obase regula~0paltura y permite rotar~0ppantalla a vertical~dG~4L~9a300~57~5s~4T~7L=1~2h USB-A=1~3m180~7F~7E~1e",
"1831#VA270A-H##ViewSonic#6.0~54ViewSonic VA270A-H~cs~8d~4S~50~8o1500:1~64~561 ~6G, 1 VGA~69~8s~4L~8U~8V1500:1~4T~65=1~5Y~ar120~9b",
"2063~3R85F1-AFP-C3B0CAR~2M759~bu~3E~1e",
"2064~bv-3~7x051~dq~1e",
"2105~aD~8P7.13~aE, ~1V, 1 ~d3~2a ~1V~3b~b41 ~d3~b5~2b~bi~2F",
"2363#8R2E6~dHHaste 2 Core~7R~521000~3k~4s~4X~2Y~3k~bK~4t.#~5t1000~3k~3Y~b9~7H~5Z",
"2364#6N0B0~dHPulsefire Haste 2~7I~7N~9P~4s~4X~00~7N~9P~bK~8Z~5tHasta ~9P~3Y~b9~7H~0l~5Z",
"2367~2i006932~dI~0D~bL~0y~bM~0Y",
"2368~2i007502~0L2~8t Master 3S~60~1g~12~1P~2k~2j~2p~0B",
"2387~2i006170~0L39~4b502 X~2g~52~bN~4t~28~as~3Y~0W~5Z",
"2395~2i007294~0L28~4b~2U 2~7I~ae, 8~2l~4X~6a 2~00~ae y 8~2l~47~3J~0y~328~35~6a 2~3A~ae~3Y~2F",
"2397~2i006013~9Q, azul~52~9d~3J~0vazul.#~9g~5h~0B",
"2398~2i005290~9Q~2g~52~9d~3J~28~9g~3z",
"2399~2i005281~9Q~7I~9d~3J~0y~9g~0Y",
"2400~2i007746~0L15~4b305 X~2g~4r~3J~28~7p",
"2401~2i005639~0L22~4b703~dJ~7I~9d~8Z~9g~aH",
"2402~2i005671~0L5~4b903~dJ~7I~bN~8Z~as~3Y~aH",
"2404~2i006469~cX~2g~d6~28~cz~3u",
"2405~2i006466~cX~0D~d6~0y~cz~0Y",
"2424~2i006934~dI~7B~bL~0v~8b~bM~7g~0b",
"2425~2i007261~0L358~8t Ergo S~60, ~at, 8~2l~7J~00~at y 8~2l~47 o~2k~2j.#~328~35~3A~at~3Y~7H~0B",
"2427~2i007648~0L28~dK 2 SE~4r~08~d9 rápido~8R~0B",
"2428~2i007775~0L351~4b~2U X2 Superstrike~4r~8R~0B",
"2429~2i007530~0L32~dK 2c~dL",
"2436~2i007733~0L2~4u~33Signature Confort~0q M850 L~60~1g~12~2j~2p~0b",
"2438#KMB-550~4N096~4u~5KThumbGlide KMB-550~0w~1g~08 recargable~2j~5S",
"2454#956-000047~cZ~6f~dM~0Osuperficie~97tejido~00poliéster 100% reciclado~0Obase~97goma natural antideslizante~dN. Mide ~d0~8g~cT|Superficie=Tejido~00Poliéster 100% Reciclado|Base=Goma Natural Antideslizante~dN|Dimensiones=~d0~6g~0b",
"2455#956-000148~cZ, lila~dM~0vlila~cT~06Lila~0b",
"2471~2i005550~0L26~4u~9R502~6a~5W~0D~df~9k~8Z~9c~3A~3Z~ce~aH",
"2481~2i006145~0L17~4u~9R502 X~5W~2g~df 25K~9k~4t~28~as~ce~0W~5Z",
"2488#CH-9311011~6p217~8uHarpoon~4g~7R~au",
"2489#CH-9317011~6p229~8uIronclaw~4g~7R~au",
"2493#CH-931G000~6E#0.167~8uSabre v2~2U Ultralight~dL",
"2494#CH-9319411-NA2~2s#0.27~8uM65~4g Ultra~7R~au",
"2504#~7P~dh, azul~cL~0vazul~cA~5h~0b",
"2505#BBNV9857GRY~dh~6f~cL~8g~cA~6g~0b",
"2508#D61MCAT~8v7~5O200 G2a~6t, ~1h 220~1x~90~6t~03~5T~1x~9u~91~4pHP 200 G2a ~4j~6t~av ~9h)~7l~5T~1x~9u~aw~8w 740M)~6V~5T|~1f16~0j~17=~9h)~4k~9u~9l~4y~af~8w 740M~0b",
"2509#DB9S3AT~8v59~5O250R G10~46Core 7 150U~1x~44~6h~9S~1x~1p~4pHP 250R G10 ~7s~9S~8x~9S~6i~7o~0b",
"2512#C92PXLA~8v59~5O15-fc0287la~46Ryzen 7~1Y~44~6h~6I~1Y~1p~1N~75~7k15-fc0287la ~7s~6I~1Y~3g~aI~6I~6i~5j~45~75~0b",
"2513#B9TP2LA~9x29~5O15~46~1h 7520U~1Y~90~6h~9TU~1Y~dg~bm15 ~4j~2c y ~3f)~7l~9TU~1Y~dg~aw~8w)~aI~9TU~6i~17=Full HD (~1J1080)~5j~dg~9l~75~af~8w~0b",
"2515#B0FW8LT~8v39~5O~aW440 G11~6P~aFU~1Y~90~6P~03~8f~9u~91~1N~3M~7k~aW440 G11 ~4j~6P~av ~9h)~7l~8f~9u~3g (~7Z)~bw14~0j~17=~9h)~5j~9u~9l~3M~0b",
"2518#A1UC7LA~9x28~5OPavilion~0q~6P~aFH~1x~90~6P~03~5JH~1x~di~bmPavilion~0q ~4j~6P~av 2.~cB)~7l~5JH~1x~di~aw~1zArc)~aI~5JH|~1f14~0j~17=2.~cB)~4k~di~9l~75~af~1zArc~0b",
"2521#21S7000HAR~9y~5k~6WL14 Gen 6~6n ~2Z 225U~7K~bb~cf14 Gen 6 ~5i~bb~5P~8K~bb~bO",
"2522#21SD0007AR~9y~5k~6WL16 Gen 2, ~1h PRO 215~7K~bc~cf16 Gen 2 ~5i~bc~5P~8K~bc~bO",
"2529#21SY002UAC~7n9~5k~6X 7~6n ~9eH~1x~16~03~d4.#La Lenovo~6X 7 ~5i~d4~2C~5I~3S~1Z~1C ~9eH~4k~1e",
"2530#21T1000DAC~cg, ~1h 230~7K~ax~ch~ax~8x~ax~7o~1e",
"2531#21T1000BAC~cg, Ryzen 7~7K~6I~ch~6I~8x~6I~7o~1e",
"2535#82YU012PAR~7n7~bf~7K~1T~1x~7m V15 ~5i~1T~8x~1T~7o~0b",
"2554~9iBLUAM~9f~ay",
"2557~9iPURAM~9f, púrpura~61púrpura~5x~06Púrpura~0b",
"2558~9iREDAM~9f, ~cM",
"2559~9iPINKAM~9f~7B~61rosa~5x~7g~0b",
"2560#JBLFLIP7BLUAM~2e~ci~ay",
"2561#JBLFLIP7BLKAM~2e~ci~cj",
"2562#JBLGO5BLUAM~2e~ck~ay",
"2564#JBLGO5REDAM~2e~ck, ~cM",
"2565#JBLPB130~9U#11.3~dl130~az~5x~0b",
"2566#JBLPB330~9U#17.1~dl330~cC",
"2567#JBLPBOTG2PLBAM##JBL#6.25~dlOn-The-Go 2~cC",
"2569#JBLXTREME4~9U#2.13~4v JBL Xtreme 4~cj",
"2570#KBB-500##~3o#2.9~62~5KWaveRider~2U KBB-500~6R W~18~6R W~03~9D~d7~6R W~03batería~aX~9D.#~1460 W|~7qHasta~7r~0b",
"2571#KBB-250##~3o#1.5~62~80~5KKBB-250~0040 W, IPX7~18~9n40~9V~8y~2R~9n40~aA~8y~dOmicroSD.#~1440~bn~cUmicroSD~0b",
"2572#KBS-030BK~4N3~62~80~5KKBS-030~006 W, IPX7~0D~18~9n6~9V~8y y ~7N12~aC~d7~9n6~aA~8y~aX~7N12~aC~0y~146~bn~9B 12~aC~0Y",
"2573#980-001310~6J0#29#Parlantes~9R560 2.1~03~13#Sistema~db,~00120 W RMS~1N~13~09sistema~db~1N120 W RMS~00potencia~4l~dk o cable~003,5 mm~1O Lightsync~5Q2.1|~14120 W RMS~9z~dk 4.1 y 3,5 mm~1y Lightsync~0b",
"2575~556045N~5q#1.8~4v ~716045~6R W, Bluetooth, IPX5~18~2f~80~6R~9V~9C y radio FM~2R~2f~80~6R~aA~9C, radio FM~dO~cV~0Obatería~973600 mAh y se carga~3t-C.#~1460 W|~3l~96IPX5|~7q3600 mAh|Carga=USB-C|Radio FM=Sí~cU~cV~0b",
"2577#XTS-622##Xtech#0.5~62 Xtech XTS-622 5 en 1~03despertador~18~dP~2R~dP~5S",
"2586#941-000309~0G#4.94#74~dm~dm~7t.#Es~0ppedalera~1qRS~02simuladores~00manejo~0rcomprarla~0n~0a~8Cvolante o tu base.#~0124~07",
"2866#M701~5FAZOTH/NXSW/ES~7a177~8z ~1XM701~5FAzoth, español~0C~5y~6b~5y~4Y ñ~9W|~4d~0b",
"2867#M605~5F~dQ HFX/HFX/ES~5c994~2K~1XM605~5F~dR HFX, español~6K~6b~0g~83~5FHFX~4Y ñ.#Switches=ROG HFX|~4d~0b",
"2869#M705~5F~dQ 75HE/BK/V2/ES/ABS~5c722~9X ~38~dR 75 HE~3U~6L 75 %~6b~6L~dS~aM~dn~boMagnético|~1b75 %|~4d~6r",
"2875~bP GW~cN~6f y blanco~0C~cD~8g y ~0T~66~1r~6g y blanco~0b",
"2876~bP B~cN~3U~cD~0y~66~1r~0Y",
"2878~3h010477~dT~cl",
"2879~3h010476~dT~aJ",
"2880~3h010846~0L52~7M Mini~aK",
"2884~3h007123~0L53~1t~33K400~0q~aJ",
"2885~3h010910~0L953~1t~33K650~aK",
"2888~3h010845~6J16~7M~aK",
"2889~3h011561~6J12~7M Keys S~0C~53~2p~0B",
"2890~3h011784~d8~cl",
"2891~3h011783~d8~aJ",
"2905~3h013948~d5~cm",
"2906~3h013926~d5~9Y~7i~5b~0B",
"2907~3h011921~6J38~2K~19PRO X 60~cm",
"2912#K686-RGB~7v0~8A K686~cn",
"2913#K686WB-RGB-PRO-~7Q~8A~2U K686~2g y azul~6K~8B~0vblanco y azul.#~66~0W y azul~0b",
"2914#K686RGB-PRO ~7Q~8A~2U K686~cE",
"2915#K762RGB-PRO~7v0~8A XL~2U K762~4g~6K~1s~0g~1O.#~0KRGB~0b",
"2918#K552RGB-M SP~7v1~9X~6T~aB Rainbow~3U~6L~dp~0Jiluminación~00colores (Rainbow)~bo~bQ|~4d|~0KRainbow~0Y",
"2919#K552W-RGB-~cO~2g~6K~8B~28~66~3u",
"2920#K552RGB-~cO~cE",
"2922#K673RGB-M ~7Q~9X~6TUCAL K673~0C~6L~dp~6c~5Q~bQ|~66~0b",
"2924#K673-RGB~7v0~63UCAL K673~cn",
"2935#CH-91HA01B-NA~2s#2.5~8z~12~bp Air 99~3U~5y~12~1s~5y~12~08~dU y usa switches óptico-mecánicos~1O~7iTipo=Mecánico~7w=Óptico-mecánicos~dU~1y~1r~2F",
"2939#CH-91D401L~9F224~8z~12 ~3KK65~0q Wireless 75 %~4g~0C~5y~12 75 %~1s~5y~12~dS~1O~9W|~1b75 %~1y~1r~0B",
"2940#CH-91E901E~9F594~8z~bp 96~0C~5y 96 %~1s~5y en formato 96 %: ~7Vteclado numérico~37espacio~15compacto~0auno completo~83 MLX Plasma~9W|~1b96 %~7w=MLX Plasma~0B",
"2944#KBK-850~4N65#32#Combo~3i~5KKBK-850, recargable#Combo~3i~09combo~3i: trae~aLcaja. Los dos son recargables~2j.#~7C|Recargable=Sí~0b",
"3014#KWC-950##~3o#1.0~4Z~5KKWC-950 4K~cP~2D 4K~4U 4K~2E~08~0Stipo PTZ: gira, se inclina y hace zoom, y está ~30salas~00reunión~0Jfunciones~03inteligencia artificial~4l~8L=4K|Tipo=PTZ~cP~0b"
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

  IF v_huella_pasos <> '6f1322338d497c40a933356a0049f81a' OR v_huella_contenido IS DISTINCT FROM '02847aa2f4c33a7cdd411738af4387dc'
     OR v_cuantos IS DISTINCT FROM 261 THEN
    RAISE EXCEPTION 'Migración 182: el contenido o las operaciones no llegaron como se revisaron (huellas % y %, % productos). No se cambia nada.',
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
    RAISE EXCEPTION 'Migración 182: estos productos no quedaron completos: %. No se cambia nada.', v_faltan;
  END IF;
END;
$migracion$;
