-- =============================================================================
-- 171 · Fotos oficiales para los productos que tenían fotos para revisar
-- Pedido de Nico del 23/12/2026: buscar los productos con fotos para revisar y completarles fotos de buena calidad.
--   · Había 51 productos con sugerencias pendientes en el panel (143 en total), todos sin foto. Muchas
--     sugerencias eran banners o fotos de otro modelo, así que las fotos se tomaron de la galería oficial de
--     cada fabricante para el modelo exacto (ASUS, tiendas oficiales de MSI, Lenovo PSREF, XPG, Gigabyte, HP y
--     Nexxt) y se llevaron a 1000 × 1000 sobre blanco, como las demás fotos propias, en public/fotos/.
--   · 42 productos reciben fotos (122 archivos). Los otros 9 quedan como estaban, con sus sugerencias
--     pendientes, porque no apareció una foto de buena calidad del modelo exacto.
--   · Solo si el producto sigue sin foto: nunca pisa una foto cargada desde el panel ni una que haya traído AIR.
--     El código del producto (sku) tiene que coincidir, por si el número cambió de dueño.
--   · En los productos que reciben fotos la lista para revisar queda resuelta como lo hace el panel: las
--     sugerencias que se usaron quedan aprobadas y las demás descartadas, con su anotación en el registro.
--   · Se comprueba sola, y va en un solo bloque para que valga entera o no valga:
--       - la lista y la operación llevan una huella (no cuenta espacios ni saltos de línea): si no llegan como
--         se probaron, no se cambia nada;
--       - en la base de la tienda, si alguno de los 42 productos no queda con foto, falla entera, no cambia nada
--         y dice cuáles son. En una base que no tiene estos productos (una nueva o de pruebas) no hace nada.
-- Se aplica después de publicar los archivos en la tienda. Idempotente.
-- =============================================================================

DO $migracion$
DECLARE
  -- Carpeta de cada producto en public/fotos/ y cuántas fotos tiene: 1.jpg es la principal.
  v_fotos constant jsonb := '[
    {"id": 3065, "sku": "90MB1500-M0EAY0", "carpeta": "asus-prime-a520m-k", "fotos": 3},
    {"id": 3081, "sku": "90MB1J10-M0EAY0", "carpeta": "asus-prime-b840m-a", "fotos": 3},
    {"id": 3091, "sku": "90MB1LV0-M0EAY0", "carpeta": "asus-prime-b850m-k", "fotos": 3},
    {"id": 3085, "sku": "90MB1J20-M0EAY0", "carpeta": "asus-prime-b840m-a-wifi", "fotos": 3},
    {"id": 3092, "sku": "90MB1LU0-M0EAY0", "carpeta": "asus-tuf-gaming-b650em-plus-wifi", "fotos": 3},
    {"id": 3099, "sku": "90MB1LW0-M0EAY0", "carpeta": "asus-b850m-ayw-gaming-wifi", "fotos": 3},
    {"id": 3078, "sku": "90MB1I70-M0EAY0", "carpeta": "asus-prime-z890-p-wifi", "fotos": 3},
    {"id": 3082, "sku": "90MB1IY0-M0EAY0", "carpeta": "asus-tuf-gaming-b850m-plus-wifi", "fotos": 3},
    {"id": 3103, "sku": "90MB1MZ0-M0EAY0", "carpeta": "asus-tuf-gaming-a620am-plus-wifi", "fotos": 3},
    {"id": 3077, "sku": "90MB1IM0-M0EAY0", "carpeta": "asus-rog-strix-z890-e-gaming-wifi", "fotos": 3},
    {"id": 3098, "sku": "90MB1LC0-M0EAY0", "carpeta": "asus-prime-b850-plus", "fotos": 3},
    {"id": 3106, "sku": "90MB1JS0-M0EAY0", "carpeta": "asus-b860m-ayw-gaming-wifi", "fotos": 3},
    {"id": 3083, "sku": "90MB1N10-M0EAY0", "carpeta": "asus-prime-h810m-k", "fotos": 3},
    {"id": 3079, "sku": "90MB1JV0-M0EAY0", "carpeta": "asus-tuf-gaming-b860m-plus-wifi", "fotos": 3},
    {"id": 3080, "sku": "90MB1K00-M0EAY0", "carpeta": "asus-prime-b860m-a", "fotos": 3},
    {"id": 3088, "sku": "90MB1LP0-M0EAY0", "carpeta": "asus-prime-b650em-a", "fotos": 3},
    {"id": 3112, "sku": "90MB1FV0-M0EAY0", "carpeta": "asus-tuf-gaming-b650m-e-wifi", "fotos": 3},
    {"id": 3042, "sku": "90LM0880-B01OY1", "carpeta": "asus-vp227hf-j", "fotos": 3},
    {"id": 3059, "sku": "90LM0C20-B011Y1", "carpeta": "asus-tuf-gaming-vg279qml5a-j", "fotos": 3},
    {"id": 3026, "sku": "90LM05L1-B013Y0", "carpeta": "asus-proart-pa278qv-j", "fotos": 3},
    {"id": 3060, "sku": "90LM0AL0-B01KY1", "carpeta": "asus-proart-pa27jcv-j", "fotos": 3},
    {"id": 3033, "sku": "90YV0MR0-M0AA00", "carpeta": "asus-tuf-gaming-rtx-5060-ti-8gb-oc", "fotos": 3},
    {"id": 3037, "sku": "912-V536-022", "carpeta": "msi-rtx-5060-ti-8g-gaming-trio-oc", "fotos": 3},
    {"id": 3036, "sku": "912-V535-084", "carpeta": "msi-rtx-5060-ti-16g-ventus-2x-oc-plus", "fotos": 3},
    {"id": 3021, "sku": "912-V397-1008", "carpeta": "msi-rtx-3060-ventus-2x-12g-oc", "fotos": 3},
    {"id": 3055, "sku": "912-V535-218", "carpeta": "msi-rtx-5060-ti-16g-shadow-2x-plus", "fotos": 3},
    {"id": 3061, "sku": "912-V550-012", "carpeta": "msi-rtx-5060-8g-ventus-2x-oc", "fotos": 3},
    {"id": 3034, "sku": "912-V532-289", "carpeta": "msi-rtx-5070-12g-ventus-2x-oc", "fotos": 3},
    {"id": 3114, "sku": "911-7E81-002", "carpeta": "msi-b850m-gaming-plus-wifi6e", "fotos": 3},
    {"id": 3090, "sku": "911-7E76-002", "carpeta": "msi-pro-b840m-b", "fotos": 3},
    {"id": 3109, "sku": "911-7E70-011", "carpeta": "msi-x870e-gaming-plus-wifi", "fotos": 3},
    {"id": 3089, "sku": "911-7E64-001", "carpeta": "msi-pro-h810m-b", "fotos": 3},
    {"id": 3049, "sku": "9S6-3CE51T-049", "carpeta": "msi-mag-272f-x24", "fotos": 3},
    {"id": 3104, "sku": "911-7E76-001", "carpeta": "msi-b840m-gaming-wifi6e", "fotos": 2},
    {"id": 2522, "sku": "21SD0007AR", "carpeta": "lenovo-thinkpad-l16-gen-2-amd", "fotos": 3},
    {"id": 2521, "sku": "21S7000HAR", "carpeta": "lenovo-thinkpad-l14-gen-6", "fotos": 3},
    {"id": 3058, "sku": "64BEKAR1AR", "carpeta": "lenovo-thinkvision-s27-4e", "fotos": 3},
    {"id": 3087, "sku": "AX4U32008G16A-SBKD35", "carpeta": "xpg-gammix-d35-ddr4-8gb-3200", "fotos": 3},
    {"id": 3111, "sku": "AX5U5600C4616G-SLABRBK", "carpeta": "xpg-lancer-blade-rgb-ddr5-16gb-5600", "fotos": 3},
    {"id": 3039, "sku": "GV-N5070EAGLE OC-12GD", "carpeta": "gigabyte-rtx-5070-eagle-oc-sff-12g", "fotos": 1},
    {"id": 3050, "sku": "9U5C1AA", "carpeta": "hp-324pv", "fotos": 3},
    {"id": 3027, "sku": "NHC-B100", "carpeta": "nexxt-nhc-b100", "fotos": 2}
  ]';
  -- Sugerencias del panel que se usaron como foto: quedan aprobadas.
  v_usadas constant jsonb := '[
    {"id": 3079, "url": "https://uk.store.asus.com/media/catalog/product/9/0/90MB1JV0-M0EAY0-Main.jpg?width=1000&height=450&store=en_UK&image-type=image"},
    {"id": 3104, "url": "https://storage-asset.msi.com/global/picture/image/feature/mb/B840/b840m-gaming-wifi6e/kv/msi-mb-b840-gaming-wifi-kv.png"},
    {"id": 3104, "url": "https://storage-asset.msi.com/global/picture/product/product_17453847925d171cd654a3d6f72b70af9c39bd94ae.webp"},
    {"id": 3039, "url": "https://static.gigabyte.com/StaticFile/Image/Global/d38acaa97e6c8d3b407ad3cef00e2650/ProductRemoveBg/43931"},
    {"id": 3050, "url": "https://hp.widen.net/content/fcrloqb86b/webp/fcrloqb86b.png?w=573&h=430&dpi=72&color=ffffff00"},
    {"id": 3050, "url": "https://hp.widen.net/content/yaby4jpccf/webp/yaby4jpccf.png?w=573&h=430&dpi=72&color=ffffff00"},
    {"id": 3050, "url": "https://hp.widen.net/content/v1r0rs31x0/png/v1r0rs31x0.png?w=800&h=600&dpi=72&color=ffffff00"},
    {"id": 3027, "url": "https://nexxt-connectivity-frontend.s3.amazonaws.com/media/img/NHC-B100_Land.jpg"},
    {"id": 3027, "url": "https://nexxt-connectivity-frontend.s3.amazonaws.com/media/img/NHC-B100_carrusel_web_ENG_JD_VF-1.jpg"}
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
  IF v_huella <> 'cdd128d9972a51047daaaf53d125a17a' THEN
    RAISE EXCEPTION 'Migración 171: la lista de fotos o la operación no llegaron como se probaron (huella %). No se cambia nada.', v_huella;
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
    RAISE EXCEPTION 'Migración 171: estos productos no quedaron con foto porque no existen o cambió su código: %. No se cambia nada.', v_faltan;
  END IF;
END;
$migracion$;
