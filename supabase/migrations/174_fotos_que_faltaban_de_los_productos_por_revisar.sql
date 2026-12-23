-- =============================================================================
-- 174 · Las dos fotos que faltaban de los productos por revisar (tercera tanda)
-- Pedido de Nico del 23/12/2026: después de la 173 quedaban 2 productos sin foto porque el fabricante no publica
-- una foto de buena calidad del modelo exacto. Nico eligió cargarlas igual ("Cargar ambas fotos"):
--   · Monitor Hikvision DS-D5027F2-1P2: la única foto oficial, que es la que el panel ya sugería. Mide 416 px de
--     ancho en el original y va agrandada 1,6 veces, así que se ve menos nítida que las demás.
--   · AMD Ryzen 9 9950X OEM: AMD solo publica la foto de la caja y este producto viene sin caja. Lleva la imagen
--     oficial de AMD del chip de la serie Ryzen 9000 (dice "9000 Series", no el modelo), en la línea de la imagen
--     de marca que lleva el Ryzen 7 PRO 5755G. Conviene reemplazarla si aparece una foto del chip.
--   · Es la misma operación que la 171 y la 173, con otra lista:
--       - solo si el producto sigue sin foto: nunca pisa una foto cargada desde el panel ni una que haya traído
--         AIR. El código del producto (sku) tiene que coincidir, por si el número cambió de dueño;
--       - en los productos que reciben foto la lista para revisar queda resuelta como lo hace el panel: la
--         sugerencia que se usó queda aprobada y las demás descartadas, con su anotación en el registro;
--       - la lista y la operación llevan una huella (no cuenta espacios ni saltos de línea): si no llegan como
--         se escribieron, no se cambia nada;
--       - en la base de la tienda, si alguno de los 2 productos no queda con foto, falla entera, no cambia
--         nada y dice cuáles son. En una base que no tiene estos productos (una nueva o de pruebas) no hace nada.
-- Se aplica después de publicar los archivos en la tienda. Idempotente.
-- =============================================================================

DO $migracion$
DECLARE
  -- Carpeta de cada producto en public/fotos/ y cuántas fotos tiene: 1.jpg es la principal.
  v_fotos constant jsonb := '[
    {"id": 3048, "sku": "317500672", "carpeta": "hikvision-ds-d5027f2-1p2", "fotos": 1},
    {"id": 3102, "sku": "100-000001277", "carpeta": "amd-ryzen-9-9950x", "fotos": 1}
  ]';
  -- Sugerencias del panel que se usaron como foto: quedan aprobadas.
  v_usadas constant jsonb := '[
    {"id": 3048, "url": "https://assets.hikvision.com/prd/normal/all/image/m000124861/%E6%AD%A3%E8%A7%86%E5%9B%BE-DS-D5027F2-1P2-1.png"}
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
  IF v_huella <> '84b545a7bf7273a043b2e35dbe73298a' THEN
    RAISE EXCEPTION 'Migración 174: la lista de fotos o la operación no llegaron como se escribieron (huella %). No se cambia nada.', v_huella;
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
    RAISE EXCEPTION 'Migración 174: estos productos no quedaron con foto porque no existen o cambió su código: %. No se cambia nada.', v_faltan;
  END IF;
END;
$migracion$;
