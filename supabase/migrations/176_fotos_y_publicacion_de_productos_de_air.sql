-- =============================================================================
-- 176 · Fotos de 20 productos de AIR que no se podían publicar por falta de foto, y su publicación
-- Pedido de Nico del 23/12/2026 ("Buscar las fotos"): de los 28 productos de AIR que la 175 no pudo publicar por
-- no tener foto, 20 tienen ahora la suya en public/fotos (29 archivos de 1000 x 1000 sobre blanco, vistos uno por
-- uno). Esta migración se las pone y, con la foto puesta, los publica.
--   · De dónde sale cada foto:
--       - monitor ASUS VA249HG (3053): galería oficial de ASUS;
--       - monitor Philips 221V8LB3 (3056): fotos oficiales de Philips. El modelo figura en su sitio con la
--         terminación /27; la /55 que trae AIR es la misma serie para esta región;
--       - memorias Hiksemi (3069, 3071, 3074, 3075, 3076, 3086 y 3093): sitio oficial de Hiksemi, páginas de las
--         líneas Hiker (SODIMM y UDIMM), Future, Future RGB y Sword RGB. Las dos Future comparten fotos, y las dos
--         Future RGB también: el módulo es el mismo y solo cambia la capacidad;
--       - memoria Kingston KVR32S22S8/16 (3072): la imagen del módulo KVR de 16 GB SODIMM que la tienda ya muestra
--         en el producto 79 (KVR32S22D8/16);
--       - procesadores AMD Ryzen AM4 (3062, 3063, 3100 y 3115): la imagen del chip Ryzen AM4 que la tienda ya
--         muestra en el Ryzen 3 3200G en caja (producto 163);
--       - AMD Ryzen 7 9700X OEM (3108): la imagen oficial de AMD del chip de la serie Ryzen 9000, la misma del
--         Ryzen 9 9950X OEM (migración 174);
--       - AMD Athlon 3000G OEM (3070): imagen de marca de AMD. AMD ya no publica una imagen de ese chip;
--       - Intel Core i3 (3105 y 3107) e Intel Core i5 (3110 y 3113): la insignia oficial de cada familia, la misma
--         que la tienda ya muestra en otros procesadores Intel (productos 168 y 2751).
--   · Quedan sin foto, y por eso sin publicar, 8 productos de marcas propias de AIR, que no tienen fotos oficiales
--     publicadas: los monitores Performance PF185R (3040), PF215R (3044) y PF236U (3047), los monitores CX CX185M
--     (3043) y CX270K (3054) y las memorias Memox de 32 GB (3094, 3095 y 3097).
--   · La foto se pone solo si el producto sigue siendo el mismo (coincide su código) y sigue sin foto: nunca pisa
--     una foto que ya esté. Si tenía fotos sugeridas pendientes, quedan descartadas, como en las tandas anteriores.
--   · Se publica solo el que quedó con la foto de esta tanda y sigue activo, sin publicar, con categoría y con
--     precio (las mismas condiciones de la 175). El que no cumpla algo queda como estaba.
--   · La lista y las dos operaciones llevan una huella (no cuenta espacios ni saltos de línea): si no llegan como
--     se escribieron, no se cambia nada. Si otra operación tiene tomadas las filas, a los 8 segundos falla sin
--     cambiar nada.
--   · No toca precios, stock ni textos. Para sacar uno de la tienda: panel, Productos, "Sacar de la tienda".
-- Idempotente. En una base que no tiene estos productos (una nueva o de pruebas) no hace nada.
-- =============================================================================

DO $migracion$
DECLARE
  v_fotos constant jsonb := '[
    {"id": 3053, "sku": "90LM02W0-B011Y1", "carpeta": "asus-va249hg", "fotos": 5},
    {"id": 3056, "sku": "221V8LB3/55", "carpeta": "philips-221v8lb3", "fotos": 5},
    {"id": 3062, "sku": "YD3400C5FHSBX", "carpeta": "amd-ryzen-am4", "fotos": 1},
    {"id": 3063, "sku": "YD3200C5M4MFH", "carpeta": "amd-ryzen-am4", "fotos": 1},
    {"id": 3069, "sku": "324101122", "carpeta": "hiksemi-hiker-sodimm", "fotos": 3},
    {"id": 3070, "sku": "YD3000C6M2OFH", "carpeta": "amd-athlon-3000g", "fotos": 1},
    {"id": 3071, "sku": "324102482", "carpeta": "hiksemi-hiker-udimm", "fotos": 3},
    {"id": 3072, "sku": "KVR32S22S8/16", "carpeta": "kingston-kvr-ddr4-sodimm-16gb", "fotos": 1},
    {"id": 3074, "sku": "324102111", "carpeta": "hiksemi-future", "fotos": 2},
    {"id": 3075, "sku": "324102114", "carpeta": "hiksemi-future", "fotos": 2},
    {"id": 3076, "sku": "324102043", "carpeta": "hiksemi-future-rgb", "fotos": 2},
    {"id": 3086, "sku": "324102037", "carpeta": "hiksemi-future-rgb", "fotos": 2},
    {"id": 3093, "sku": "324102196", "carpeta": "hiksemi-sword-rgb-ddr4", "fotos": 3},
    {"id": 3100, "sku": "100-000000158", "carpeta": "amd-ryzen-am4", "fotos": 1},
    {"id": 3105, "sku": "BX8071514100F", "carpeta": "intel-core-i3", "fotos": 1},
    {"id": 3107, "sku": "CM8071504651012 (I)", "carpeta": "intel-core-i3", "fotos": 1},
    {"id": 3108, "sku": "100-000001404", "carpeta": "amd-ryzen-serie-9000", "fotos": 1},
    {"id": 3110, "sku": "CM8071504650608 (I)", "carpeta": "intel-core-i5", "fotos": 1},
    {"id": 3113, "sku": "CM8071504650506", "carpeta": "intel-core-i5", "fotos": 1},
    {"id": 3115, "sku": "YD3400C5FHSPK", "carpeta": "amd-ryzen-am4", "fotos": 1}
  ]';
  v_poner constant text := $poner$
    WITH fotos AS (
      SELECT f.id, f.sku,
             (SELECT jsonb_agg('https://teqo.com.ar/fotos/' || f.carpeta || '/' || n || '.jpg' ORDER BY n)
                FROM generate_series(1, f.fotos) AS n) AS lista
        FROM jsonb_to_recordset($1) AS f(id integer, sku text, carpeta text, fotos integer)
    ),
    puestas AS (
      UPDATE public.products p
         SET image = f.lista ->> 0,
             images = f.lista
        FROM fotos f
       WHERE p.id = f.id
         AND p.sku = f.sku
         AND NOT public.tienda_tiene_foto(p.image, p.images)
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
    SELECT product_id, source, image_url, score, 'rejected' FROM descartadas
  $poner$;
  v_publicar constant text := $publicar$
    WITH lista AS (
      SELECT l.id, l.sku, 'https://teqo.com.ar/fotos/' || l.carpeta || '/1.jpg' AS primera
        FROM jsonb_to_recordset($1) AS l(id integer, sku text, carpeta text)
    ),
    publicados AS (
      UPDATE public.products p
         SET publicado = true
        FROM lista l
       WHERE p.id = l.id
         AND p.sku = l.sku
         AND p.image = l.primera
         AND p.active IS TRUE
         AND p.publicado IS NOT TRUE
         AND p.category_id IS NOT NULL
         AND p.precio_final_ars > 0
         AND public.tienda_tiene_foto(p.image, p.images)
      RETURNING p.id
    )
    SELECT count(*)::integer FROM publicados
  $publicar$;
  v_huella constant text := md5(
       v_fotos::text
    || btrim(regexp_replace(v_poner, '[[:space:]]+', ' ', 'g'))
    || btrim(regexp_replace(v_publicar, '[[:space:]]+', ' ', 'g')));
  v_nuevos integer;
  v_presentes integer;
  v_con_foto integer;
  v_publicos integer;
BEGIN
  IF v_huella <> 'd9a8b55cef9ace4225a82b499c9c3040' THEN
    RAISE EXCEPTION
      'Migración 176: la lista de fotos o las operaciones no llegaron como se escribieron (huella %). No se cambia nada.',
      v_huella;
  END IF;

  PERFORM set_config('lock_timeout', '8s', true);
  EXECUTE v_poner USING v_fotos;
  EXECUTE v_publicar INTO v_nuevos USING v_fotos;

  SELECT count(*),
         count(*) FILTER (WHERE public.tienda_tiene_foto(p.image, p.images)),
         count(*) FILTER (WHERE p.publicado IS TRUE)
    INTO v_presentes, v_con_foto, v_publicos
    FROM jsonb_to_recordset(v_fotos) AS l(id integer, sku text)
    JOIN public.products p ON p.id = l.id AND p.sku = l.sku;

  IF v_con_foto < v_presentes THEN
    RAISE EXCEPTION 'Migración 176: de la lista hay % productos en la base y % quedaron sin foto. No se cambia nada.',
      v_presentes, v_presentes - v_con_foto;
  END IF;
  IF v_presentes > 0 AND v_publicos = 0 THEN
    RAISE EXCEPTION
      'Migración 176: de la lista hay % productos en la base y no quedó publicado ninguno. No se cambia nada.',
      v_presentes;
  END IF;

  RAISE NOTICE 'Migración 176: % productos publicados ahora; de la lista quedan con foto % y publicados % de %.',
    v_nuevos, v_con_foto, v_publicos, v_presentes;
END;
$migracion$;
