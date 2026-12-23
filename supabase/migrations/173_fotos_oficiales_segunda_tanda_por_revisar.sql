-- =============================================================================
-- 173 · Fotos oficiales para los productos por revisar que habían quedado sin foto (segunda tanda)
-- Pedido de Nico del 23/12/2026: buscar los productos con fotos para revisar y completarles fotos de buena calidad.
--   · La 171 dejó 9 productos sin foto porque no había aparecido una foto de buena calidad del modelo exacto.
--     En esta segunda pasada aparecieron para 7 (14 archivos), siempre de fuentes oficiales del fabricante:
--       - MSI B550M-A PRO, GeForce RTX 3050 VENTUS 2X 6G OC y GeForce RTX 5060 Ti 8G GAMING OC: las fotos que
--         trae la hoja de datos oficial de cada modelo;
--       - Biostar A620MH AURORA: la galería del sitio oficial de Biostar para Europa;
--       - monitores Hikvision DS-D5032F3-1V0S, DS-D5024F2-AV2 y DS-D5027F3-2P2: la foto oficial que el panel ya
--         sugería. Hikvision solo las publica en 800 px, así que el monitor ocupa menos lugar en el cuadro que en
--         las demás fotos.
--     Van a 1000 × 1000 sobre blanco, como las demás fotos propias, en public/fotos/.
--   · Siguen sin foto, con sus sugerencias pendientes: el monitor Hikvision DS-D5027F2-1P2 (la única foto oficial
--     mide 416 px de ancho y agrandada se ve borrosa) y el Ryzen 9 9950X OEM (AMD solo publica la foto de la caja,
--     y este producto viene sin caja).
--   · Es la misma operación que la 171, con otra lista:
--       - solo si el producto sigue sin foto: nunca pisa una foto cargada desde el panel ni una que haya traído
--         AIR. El código del producto (sku) tiene que coincidir, por si el número cambió de dueño;
--       - en los productos que reciben fotos la lista para revisar queda resuelta como lo hace el panel: las
--         sugerencias que se usaron quedan aprobadas y las demás descartadas, con su anotación en el registro;
--       - la lista y la operación llevan una huella (no cuenta espacios ni saltos de línea): si no llegan como
--         se escribieron, no se cambia nada;
--       - en la base de la tienda, si alguno de los 7 productos no queda con foto, falla entera, no cambia
--         nada y dice cuáles son. En una base que no tiene estos productos (una nueva o de pruebas) no hace nada.
-- Se aplica después de publicar los archivos en la tienda. Idempotente.
-- =============================================================================

DO $migracion$
DECLARE
  -- Carpeta de cada producto en public/fotos/ y cuántas fotos tiene: 1.jpg es la principal.
  v_fotos constant jsonb := '[
    {"id": 3066, "sku": "911-7C96-067", "carpeta": "msi-b550m-a-pro", "fotos": 1},
    {"id": 3030, "sku": "912-V812-201", "carpeta": "msi-rtx-3050-ventus-2x-6g-oc", "fotos": 3},
    {"id": 3038, "sku": "912-V536-026", "carpeta": "msi-rtx-5060-ti-8g-gaming-oc", "fotos": 3},
    {"id": 3084, "sku": "A620MH AURORA", "carpeta": "biostar-a620mh-aurora", "fotos": 3},
    {"id": 3035, "sku": "317500674", "carpeta": "hikvision-ds-d5032f3-1v0s", "fotos": 2},
    {"id": 3029, "sku": "317500671", "carpeta": "hikvision-ds-d5024f2-av2", "fotos": 1},
    {"id": 3057, "sku": "317500738", "carpeta": "hikvision-ds-d5027f3-2p2", "fotos": 1}
  ]';
  -- Sugerencias del panel que se usaron como foto: quedan aprobadas.
  v_usadas constant jsonb := '[
    {"id": 3035, "url": "https://assets.hikvision.com/prd/normal/all/image/m000118490/%E6%AD%A3%E8%A7%86%E5%9B%BE.png"},
    {"id": 3035, "url": "https://assets.hikvision.com/prd/normal/all/image/m000118490/%E5%90%8E%E8%A7%86%E5%9B%BE.png"},
    {"id": 3029, "url": "https://assets.hikvision.com/prd/normal/all/image/m000152920/%E6%AD%A3%E8%A7%86%E5%9B%BE.png"},
    {"id": 3057, "url": "https://assets.hikvision.com/prd/normal/all/image/m000168125/%E4%B8%BB%E8%A7%86%E5%9B%BE1.png"}
  ]';
  -- La operación va como texto para poder comprobar su huella antes de correrla. $1 es v_fotos y $2 es v_usadas.
  v_pasos constant text := $pasos$
    WITH fotos AS (
      SELECT f.id, f.sku,
             (SELECT jsonb_agg('https://teqo.com.ar/fotos/' || f.carpeta || '/' || n || '.jpg' ORDER BY n)
                FROM generate_series(1, f.fotos) AS n) AS lista
        FROM jsonb_to_recordset($1) AS f(id integer, sku text, carpeta text, fotos integer)
    ),
    usadas AS (
      SELECT u.id, u.url AS image_url
        FROM jsonb_to_recordset($2) AS u(id integer, url text)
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
    aprobadas AS (
      UPDATE public.image_suggestions s
         SET status = 'approved', updated_at = now()
        FROM usadas u
       WHERE s.product_id = u.id
         AND s.image_url = u.image_url
         AND s.status = 'pending'
         AND s.product_id IN (SELECT id FROM puestas)
      RETURNING s.product_id, s.source, s.image_url, s.score
    ),
    descartadas AS (
      UPDATE public.image_suggestions s
         SET status = 'rejected', updated_at = now()
       WHERE s.status = 'pending'
         AND s.product_id IN (SELECT id FROM puestas)
         AND NOT EXISTS (SELECT 1 FROM usadas u WHERE u.id = s.product_id AND u.image_url = s.image_url)
      RETURNING s.product_id, s.source, s.image_url, s.score
    )
    INSERT INTO public.image_processing_log (product_id, source, image_url, score, action)
    SELECT product_id, source, image_url, score, 'approved' FROM aprobadas
    UNION ALL
    SELECT product_id, source, image_url, score, 'rejected' FROM descartadas
  $pasos$;
  v_huella constant text :=
    md5(v_fotos::text || v_usadas::text || btrim(regexp_replace(v_pasos, '[[:space:]]+', ' ', 'g')));
  v_presentes integer;
  v_faltan    text;
BEGIN
  IF v_huella <> '69b9d9f0cdb3b7644c14ca61bae941c0' THEN
    RAISE EXCEPTION 'Migración 173: la lista de fotos o la operación no llegaron como se escribieron (huella %). No se cambia nada.', v_huella;
  END IF;

  -- Si otra operación tiene tomadas las filas de estos productos, no se queda esperando: a los 8 segundos falla y no
  -- cambia nada.
  PERFORM set_config('lock_timeout', '8s', true);

  EXECUTE v_pasos USING v_fotos, v_usadas;

  -- En la base de la tienda todos tienen que quedar con foto, sea la de esta migración o una que ya tenían.
  SELECT count(*) FILTER (WHERE e.presente), string_agg(e.id::text, ', ' ORDER BY e.id) FILTER (WHERE NOT e.con_foto)
    INTO v_presentes, v_faltan
    FROM (
      SELECT f.id,
             EXISTS (SELECT 1 FROM public.products p WHERE p.id = f.id AND p.sku = f.sku) AS presente,
             EXISTS (SELECT 1 FROM public.products p
                      WHERE p.id = f.id AND p.sku = f.sku AND public.tienda_tiene_foto(p.image, p.images)) AS con_foto
        FROM jsonb_to_recordset(v_fotos) AS f(id integer, sku text)
    ) e;
  IF v_presentes > 0 AND v_faltan IS NOT NULL THEN
    RAISE EXCEPTION 'Migración 173: estos productos no quedaron con foto porque no existen o cambió su código: %. No se cambia nada.', v_faltan;
  END IF;
END;
$migracion$;
