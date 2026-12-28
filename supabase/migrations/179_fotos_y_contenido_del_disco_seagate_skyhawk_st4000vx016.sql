-- =============================================================================
-- 179 · Fotos, descripción y ficha del disco Seagate SkyHawk de 4 TB (ST4000VX016)
-- Pedido de Nico del 28/12/2026: cargó el producto desde el panel y pidió subirle las fotos y la descripción.
-- El producto vino del mayorista ELIT y ya está publicado: tiene una sola foto, servida desde el sitio del
-- mayorista, y el nombre del mayorista; no tiene descripción, ficha, peso ni categoría de la tienda.
--   · Fotos: las tres que Seagate publica para este modelo en su página (frente y los dos perfiles, con la
--     etiqueta de 4 TB). Están en public/fotos/seagate-skyhawk-st4000vx016, preparadas como las demás fotos
--     propias de la tienda (1000 x 1000 sobre blanco). Se ponen si el producto no tiene foto o si todas las que
--     tiene son del sitio del mayorista: una foto cargada a mano no se toca.
--   · Nombre, marca, descripción corta y larga, ficha técnica y peso de envío, con el formato de los otros discos
--     publicados. Los datos salen de la hoja de datos de Seagate para la línea SkyHawk (DS1902.18) y del manual
--     del producto (201370100, Rev. H). La garantía es la que informa el mayorista en la descripción del producto
--     y va en la ficha solo si sigue figurando ahí. La ficha no lleva peso: las publicaciones de Seagate no
--     coinciden (426 g y 490 g).
--   · El producto se busca por su código (sku), sin distinguir mayúsculas; si no tiene sku, por el código dentro
--     del nombre con que lo manda el mayorista. Si el mismo modelo está cargado más de una vez, se completan
--     todos y no se publica ninguno que no lo esté. Si en la base de la tienda no hay ninguno, falla sin cambiar
--     nada y dice qué encontró. La base de la tienda se reconoce por un producto que ya estaba publicado.
--   · Solo completa lo que está vacío: nunca pisa un nombre, una marca, un texto, una ficha, un peso ni una
--     categoría que ya estén cargados. La categoría que le pone es Discos internos. Como ya está publicado, la
--     dirección de su página no cambia. Si tenía fotos sugeridas pendientes, quedan descartadas.
--   · Si no estuviera publicado, lo publica con las mismas condiciones de la 175, la 176 y la 177: que haya
--     quedado con la foto de esta carga y esté activo, con categoría y con precio. No toca precio ni stock.
--   · El contenido lleva una huella: si no llega como se revisó, no se cambia nada. Si otra operación tiene tomada
--     la fila, a los 8 segundos falla sin cambiar nada.
-- Idempotente. En una base que no es la de la tienda (una nueva o de pruebas) no hace nada.
-- =============================================================================

DO $migracion$
DECLARE
  c_codigo    constant text := 'ST4000VX016';
  c_carpeta   constant text := 'seagate-skyhawk-st4000vx016';
  c_fotos     constant integer := 3;
  c_marca     constant text := 'Seagate';
  c_peso      constant text := '0.49';
  c_categoria constant integer := 49;
  -- Las fotos que llegan con el producto desde el mayorista se sirven desde esta dirección.
  c_foto_mayorista constant text := 'https://images.elit.com.ar/';
  -- La garantía, como la informa el mayorista en la descripción del producto, y como va en la ficha.
  c_garantia_si constant text := 'Garantia: 24 -';
  c_garantia    constant text := 'Garantía=24 meses';
  c_nombre    constant text := $t$Disco rígido Seagate SkyHawk de 4 TB, 3,5", 5400 rpm$t$;
  c_corta     constant text := $t$Disco rígido de 4 TB, 5400 rpm, 256 MB de caché, para videovigilancia.$t$;
  -- "^" separa los dos párrafos.
  c_larga     constant text := $t$Es un disco rígido de 4 TB en formato 3,5", con interfaz SATA 3.0 (6 Gb/s), que gira a 5400 rpm y tiene 256 MB de caché. Transfiere hasta 180 MB/s y usa grabación CMR.^La línea SkyHawk de Seagate está pensada para grabadoras de videovigilancia (DVR y NVR), que graban las 24 horas: admite hasta 64 cámaras HD y equipos de hasta 16 discos. Va en una bahía de 3,5" de la grabadora o del gabinete y se conecta con un cable SATA y la alimentación de la fuente.$t$;
  -- Cada dato va como clave=valor, separados por "|".
  c_ficha     constant text := $t$Tipo=Disco rígido (HDD)|Formato=3,5"|Capacidad=4 TB|Uso=Videovigilancia (DVR y NVR)|Interfaz=SATA 3.0|Velocidad de rotación=5400 rpm|Caché=256 MB|Transferencia=180 MB/s|Grabación=CMR|Cámaras=Hasta 64 cámaras HD|Carga de trabajo=180 TB por año|Consumo=3,7 W en uso|Medidas=101,6 × 146,99 × 20,2 mm (ancho × profundidad × alto)$t$;
  c_huella    constant text := '56bf07d68003cf61a3b7d9fd29c86ba7';
  v_huella    text;
  v_ids       integer[];
  v_lista     jsonb;
  v_ficha     jsonb;
  v_garantia  jsonb;
  v_larga     text;
  v_parecidos text;
  v_falta     text;
  v_publicados integer;
BEGIN
  v_huella := md5(concat_ws('#', c_codigo, c_carpeta, c_fotos::text, c_marca, c_peso, c_categoria::text,
                            c_foto_mayorista, c_garantia_si, c_garantia, c_nombre, c_corta, c_larga, c_ficha));
  IF v_huella <> c_huella THEN
    RAISE EXCEPTION 'Migración 179: el contenido no llegó como se revisó (huella %). No se cambia nada.', v_huella;
  END IF;

  -- 1. El producto.
  SELECT array_agg(p.id ORDER BY p.id)
    INTO v_ids
    FROM public.products p
   WHERE upper(btrim(p.sku)) = c_codigo
      OR upper(btrim(p.sku)) LIKE c_codigo || ' %'
      OR (coalesce(btrim(p.sku), '') = '' AND upper(p.name) LIKE '%' || c_codigo || '%');

  IF v_ids IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.products p WHERE p.sku = 'WD23PURZ') THEN
      SELECT string_agg(x.id::text || ' [' || coalesce(x.sku, 'sin sku') || '] ' || left(x.name, 60), '; ' ORDER BY x.id)
        INTO v_parecidos
        FROM (SELECT p.id, p.sku, p.name
                FROM public.products p
               WHERE concat_ws(' ', p.sku, p.name, p.name_custom) ILIKE '%ST4000VX%'
                  OR concat_ws(' ', p.sku, p.name, p.name_custom) ILIKE '%SKYHAWK%'
               ORDER BY p.id DESC
               LIMIT 8) x;
      RAISE EXCEPTION 'Migración 179: no hay ningún producto con el código %. Parecidos: %. No se cambia nada.',
        c_codigo, coalesce(v_parecidos, 'ninguno');
    END IF;
    RAISE NOTICE 'Migración 179: esta base no tiene el producto %; no hace nada.', c_codigo;
    RETURN;
  END IF;

  PERFORM set_config('lock_timeout', '8s', true);

  SELECT jsonb_agg('https://teqo.com.ar/fotos/' || c_carpeta || '/' || n || '.jpg' ORDER BY n)
    INTO v_lista
    FROM generate_series(1, c_fotos) AS n;
  SELECT jsonb_agg(jsonb_build_object('clave', split_part(f.par, '=', 1),
                                      'valor', substr(f.par, strpos(f.par, '=') + 1)) ORDER BY f.o)
    INTO v_ficha
    FROM unnest(string_to_array(c_ficha, '|')) WITH ORDINALITY AS f(par, o);
  v_larga := replace(c_larga, '^', chr(10));
  v_garantia := jsonb_build_array(jsonb_build_object('clave', split_part(c_garantia, '=', 1),
                                                         'valor', split_part(c_garantia, '=', 2)));

  -- 2. Las fotos, si no tiene ninguna o si todas las que tiene son del sitio del mayorista. Las sugeridas que
  --    estuvieran pendientes quedan descartadas.
  WITH puestas AS (
    UPDATE public.products p
       SET image = v_lista ->> 0,
           images = v_lista
     WHERE p.id = ANY (v_ids)
       AND (NOT public.tienda_tiene_foto(p.image, p.images)
            OR ((coalesce(p.image, '') = '' OR p.image LIKE c_foto_mayorista || '%')
                AND NOT EXISTS (
                  SELECT 1
                    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p.images) = 'array' THEN p.images
                                                        ELSE '[]'::jsonb END) AS u(url)
                   WHERE u.url NOT LIKE c_foto_mayorista || '%')))
    RETURNING p.id
  ),
  descartadas AS (
    UPDATE public.image_suggestions s
       SET status = 'rejected', updated_at = now()
     WHERE s.status = 'pending'
       AND s.product_id IN (SELECT id FROM puestas)
    RETURNING s.product_id, s.source, s.image_url, s.score
  )
  INSERT INTO public.image_processing_log (product_id, source, image_url, score, action)
  SELECT product_id, source, image_url, score, 'rejected' FROM descartadas;

  -- 3. Nombre, marca, textos, ficha y peso: solo lo que está vacío. La dirección de la página (slug) se arma de
  --    nuevo con el nombre nuevo solo si todavía no está publicado: la de un producto publicado no cambia.
  UPDATE public.products p
     SET name_custom = CASE WHEN coalesce(btrim(p.name_custom), '') = '' THEN c_nombre ELSE p.name_custom END,
         slug = CASE WHEN coalesce(btrim(p.name_custom), '') = '' AND p.publicado IS NOT TRUE THEN NULL ELSE p.slug END,
         brand_name = CASE WHEN coalesce(btrim(p.brand_name), '') = '' THEN c_marca ELSE p.brand_name END,
         description_short = CASE WHEN coalesce(btrim(p.description_short), '') = '' THEN c_corta
                                  ELSE p.description_short END,
         description_full = CASE WHEN coalesce(btrim(p.description_full), '') = '' THEN v_larga
                                 ELSE p.description_full END,
         ficha = CASE WHEN p.ficha IS NULL OR p.ficha = '[]'::jsonb
                      THEN v_ficha || CASE WHEN position(c_garantia_si in coalesce(p.description, '')) > 0
                                           THEN v_garantia ELSE '[]'::jsonb END
                      ELSE p.ficha END,
         weight_kg = CASE WHEN coalesce(p.weight_kg, 0) = 0 THEN c_peso::numeric ELSE p.weight_kg END
   WHERE p.id = ANY (v_ids);

  -- 4. La categoría, solo si no tiene.
  UPDATE public.products p
     SET category_id = c.id,
         category = c.name
    FROM public.categories c
   WHERE c.id = c_categoria
     AND p.id = ANY (v_ids)
     AND (p.category_id IS NULL OR (p.category_id = c.id AND p.category IS DISTINCT FROM c.name));

  -- 5. La publicación, con las condiciones de siempre y solo si el producto es uno solo.
  UPDATE public.products p
     SET publicado = true
   WHERE p.id = ANY (v_ids)
     AND array_length(v_ids, 1) = 1
     AND p.image = v_lista ->> 0
     AND p.active IS TRUE
     AND p.publicado IS NOT TRUE
     AND p.category_id IS NOT NULL
     AND p.precio_final_ars > 0
     AND public.tienda_tiene_foto(p.image, p.images);

  -- 6. Control: tiene que quedar completo, con lo de esta migración o con lo que ya tenía.
  SELECT string_agg(x.id::text || ' (falta: ' || x.falta || ')', '; ' ORDER BY x.id)
    INTO v_falta
    FROM (SELECT p.id,
                 concat_ws(', ',
                   CASE WHEN NOT public.tienda_tiene_foto(p.image, p.images) THEN 'foto' END,
                   CASE WHEN coalesce(btrim(p.name_custom), '') = '' THEN 'nombre' END,
                   CASE WHEN coalesce(btrim(p.brand_name), '') = '' THEN 'marca' END,
                   CASE WHEN coalesce(btrim(p.description_short), '') = '' THEN 'descripción corta' END,
                   CASE WHEN coalesce(btrim(p.description_full), '') = '' THEN 'descripción' END,
                   CASE WHEN p.ficha IS NULL OR p.ficha = '[]'::jsonb THEN 'ficha' END,
                   CASE WHEN coalesce(p.weight_kg, 0) = 0 THEN 'peso' END,
                   CASE WHEN p.category_id IS NULL THEN 'categoría' END,
                   CASE WHEN coalesce(p.slug, '') = '' THEN 'dirección de la página' END) AS falta
            FROM public.products p
           WHERE p.id = ANY (v_ids)) x
   WHERE x.falta <> '';

  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'Migración 179: quedó incompleto el producto %. No se cambia nada.', v_falta;
  END IF;

  SELECT count(*) INTO v_publicados FROM public.products p WHERE p.id = ANY (v_ids) AND p.publicado IS TRUE;

  RAISE NOTICE 'Migración 179: quedó completo el producto %; publicados: % de %.',
    array_to_string(v_ids, ', '), v_publicados, array_length(v_ids, 1);
END;
$migracion$;
