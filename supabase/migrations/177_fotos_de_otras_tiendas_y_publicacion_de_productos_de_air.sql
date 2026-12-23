-- =============================================================================
-- 177 · Fotos de los 8 productos de marcas propias de AIR que seguían sin foto, y su publicación
-- Pedido de Nico del 23/12/2026 ("Usar fotos de tiendas"): Performance, CX y Memox son marcas propias de AIR y
-- no tienen fotos oficiales publicadas, así que estos 8 productos llevan las fotos que publican otras tiendas
-- para el mismo artículo. Están en public/fotos (25 archivos de 1000 x 1000 sobre blanco, vistos uno por uno; no
-- se usó ninguna con marca de agua ni armada por la tienda). Esta migración se las pone y, con la foto puesta,
-- los publica.
--   · De dónde sale cada foto y qué tan segura es:
--       - monitores Performance PF185R (3040) y PF236U (3047): publicación de Megatone. La etiqueta trasera que
--         se ve en las fotos dice el modelo;
--       - monitores CX CX185M (3043) y CX270K (3054): publicación de Megatone, que lleva el código de AIR de cada
--         artículo. Se ve la marca CX; el modelo no figura en las fotos;
--       - monitor Performance PF215R (3044): fotos de HyperGaming para ese modelo. No se ve marca ni etiqueta; el
--         marco y el pie coinciden con lo que muestran NerdStore y Qos para el mismo modelo y con los otros
--         Performance. Es la menos segura de las ocho;
--       - memoria Memox de 32 GB DDR4 para PC (3094): foto de Katech;
--       - memorias Memox de 32 GB SODIMM, DDR4 (3095) y DDR5 (3097): fotos de Enjoy Computer.
--         Las tres de Memox son las fotos de la línea: muestran la marca y el tipo de módulo, no la capacidad.
--   · No se usaron las fotos de otra marca o de otro modelo que algunas tiendas muestran para estos artículos
--     (módulos Lexar o Team, un monitor genérico de base ovalada) ni las de sitios que bloquean el acceso
--     automático.
--   · La foto se pone solo si el producto sigue siendo el mismo (coincide su código) y sigue sin foto: nunca pisa
--     una foto que ya esté. Si tenía fotos sugeridas pendientes, quedan descartadas, como en las tandas anteriores.
--   · Se publica solo el que quedó con la foto de esta tanda y sigue activo, sin publicar, con categoría y con
--     precio (las mismas condiciones de la 175 y la 176). El que no cumpla algo queda como estaba. El que no
--     tiene stock se muestra como "Sin stock", con el aviso de llegada.
--   · La lista y las dos operaciones llevan una huella (no cuenta espacios ni saltos de línea): si no llegan como
--     se escribieron, no se cambia nada. Si otra operación tiene tomadas las filas, a los 8 segundos falla sin
--     cambiar nada.
--   · No toca precios, stock ni textos. Para sacar uno de la tienda: panel, Productos, "Sacar de la tienda".
-- Idempotente. En una base que no tiene estos productos (una nueva o de pruebas) no hace nada.
-- =============================================================================

DO $migracion$
DECLARE
  v_fotos constant jsonb := '[
    {"id": 3040, "sku": "PF185R", "carpeta": "performance-pf185r", "fotos": 5},
    {"id": 3043, "sku": "CX185M", "carpeta": "cx-cx185m", "fotos": 3},
    {"id": 3044, "sku": "216863", "carpeta": "performance-pf215r", "fotos": 3},
    {"id": 3047, "sku": "PF236U", "carpeta": "performance-pf236u", "fotos": 5},
    {"id": 3054, "sku": "CX270K", "carpeta": "cx-cx270k", "fotos": 6},
    {"id": 3094, "sku": "MMD432G32U", "carpeta": "memox-ddr4-32gb-udimm", "fotos": 1},
    {"id": 3095, "sku": "MMD432G32S", "carpeta": "memox-ddr4-32gb-sodimm", "fotos": 1},
    {"id": 3097, "sku": "MMD532G56S", "carpeta": "memox-ddr5-32gb-sodimm", "fotos": 1}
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
  IF v_huella <> '4d795dbd87acdaa558de56dfb4eef450' THEN
    RAISE EXCEPTION
      'Migración 177: la lista de fotos o las operaciones no llegaron como se escribieron (huella %). No se cambia nada.',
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
    RAISE EXCEPTION 'Migración 177: de la lista hay % productos en la base y % quedaron sin foto. No se cambia nada.',
      v_presentes, v_presentes - v_con_foto;
  END IF;
  IF v_presentes > 0 AND v_publicos = 0 THEN
    RAISE EXCEPTION
      'Migración 177: de la lista hay % productos en la base y no quedó publicado ninguno. No se cambia nada.',
      v_presentes;
  END IF;

  RAISE NOTICE 'Migración 177: % productos publicados ahora; de la lista quedan con foto % y publicados % de %.',
    v_nuevos, v_con_foto, v_publicos, v_presentes;
END;
$migracion$;
