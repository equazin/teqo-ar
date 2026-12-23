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
--   · Se comprueba sola: en la base de la tienda, si alguno de los 42 productos no queda con foto, la migración
--     falla entera, no cambia nada y dice cuáles son.
-- Se aplica después de publicar los archivos en la tienda. Idempotente.
-- =============================================================================

-- Si otra operación tiene tomadas las filas de estos productos, la migración no se queda esperando: a los 8 segundos
-- falla y no cambia nada.
SET LOCAL lock_timeout = '8s';

WITH fotos (id, sku, lista) AS (
  VALUES
    (3065, '90MB1500-M0EAY0', '["https://teqo.com.ar/fotos/asus-prime-a520m-k/1.jpg","https://teqo.com.ar/fotos/asus-prime-a520m-k/2.jpg","https://teqo.com.ar/fotos/asus-prime-a520m-k/3.jpg"]'::jsonb),
    (3081, '90MB1J10-M0EAY0', '["https://teqo.com.ar/fotos/asus-prime-b840m-a/1.jpg","https://teqo.com.ar/fotos/asus-prime-b840m-a/2.jpg","https://teqo.com.ar/fotos/asus-prime-b840m-a/3.jpg"]'::jsonb),
    (3091, '90MB1LV0-M0EAY0', '["https://teqo.com.ar/fotos/asus-prime-b850m-k/1.jpg","https://teqo.com.ar/fotos/asus-prime-b850m-k/2.jpg","https://teqo.com.ar/fotos/asus-prime-b850m-k/3.jpg"]'::jsonb),
    (3085, '90MB1J20-M0EAY0', '["https://teqo.com.ar/fotos/asus-prime-b840m-a-wifi/1.jpg","https://teqo.com.ar/fotos/asus-prime-b840m-a-wifi/2.jpg","https://teqo.com.ar/fotos/asus-prime-b840m-a-wifi/3.jpg"]'::jsonb),
    (3092, '90MB1LU0-M0EAY0', '["https://teqo.com.ar/fotos/asus-tuf-gaming-b650em-plus-wifi/1.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-b650em-plus-wifi/2.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-b650em-plus-wifi/3.jpg"]'::jsonb),
    (3099, '90MB1LW0-M0EAY0', '["https://teqo.com.ar/fotos/asus-b850m-ayw-gaming-wifi/1.jpg","https://teqo.com.ar/fotos/asus-b850m-ayw-gaming-wifi/2.jpg","https://teqo.com.ar/fotos/asus-b850m-ayw-gaming-wifi/3.jpg"]'::jsonb),
    (3078, '90MB1I70-M0EAY0', '["https://teqo.com.ar/fotos/asus-prime-z890-p-wifi/1.jpg","https://teqo.com.ar/fotos/asus-prime-z890-p-wifi/2.jpg","https://teqo.com.ar/fotos/asus-prime-z890-p-wifi/3.jpg"]'::jsonb),
    (3082, '90MB1IY0-M0EAY0', '["https://teqo.com.ar/fotos/asus-tuf-gaming-b850m-plus-wifi/1.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-b850m-plus-wifi/2.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-b850m-plus-wifi/3.jpg"]'::jsonb),
    (3103, '90MB1MZ0-M0EAY0', '["https://teqo.com.ar/fotos/asus-tuf-gaming-a620am-plus-wifi/1.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-a620am-plus-wifi/2.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-a620am-plus-wifi/3.jpg"]'::jsonb),
    (3077, '90MB1IM0-M0EAY0', '["https://teqo.com.ar/fotos/asus-rog-strix-z890-e-gaming-wifi/1.jpg","https://teqo.com.ar/fotos/asus-rog-strix-z890-e-gaming-wifi/2.jpg","https://teqo.com.ar/fotos/asus-rog-strix-z890-e-gaming-wifi/3.jpg"]'::jsonb),
    (3098, '90MB1LC0-M0EAY0', '["https://teqo.com.ar/fotos/asus-prime-b850-plus/1.jpg","https://teqo.com.ar/fotos/asus-prime-b850-plus/2.jpg","https://teqo.com.ar/fotos/asus-prime-b850-plus/3.jpg"]'::jsonb),
    (3106, '90MB1JS0-M0EAY0', '["https://teqo.com.ar/fotos/asus-b860m-ayw-gaming-wifi/1.jpg","https://teqo.com.ar/fotos/asus-b860m-ayw-gaming-wifi/2.jpg","https://teqo.com.ar/fotos/asus-b860m-ayw-gaming-wifi/3.jpg"]'::jsonb),
    (3083, '90MB1N10-M0EAY0', '["https://teqo.com.ar/fotos/asus-prime-h810m-k/1.jpg","https://teqo.com.ar/fotos/asus-prime-h810m-k/2.jpg","https://teqo.com.ar/fotos/asus-prime-h810m-k/3.jpg"]'::jsonb),
    (3079, '90MB1JV0-M0EAY0', '["https://teqo.com.ar/fotos/asus-tuf-gaming-b860m-plus-wifi/1.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-b860m-plus-wifi/2.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-b860m-plus-wifi/3.jpg"]'::jsonb),
    (3080, '90MB1K00-M0EAY0', '["https://teqo.com.ar/fotos/asus-prime-b860m-a/1.jpg","https://teqo.com.ar/fotos/asus-prime-b860m-a/2.jpg","https://teqo.com.ar/fotos/asus-prime-b860m-a/3.jpg"]'::jsonb),
    (3088, '90MB1LP0-M0EAY0', '["https://teqo.com.ar/fotos/asus-prime-b650em-a/1.jpg","https://teqo.com.ar/fotos/asus-prime-b650em-a/2.jpg","https://teqo.com.ar/fotos/asus-prime-b650em-a/3.jpg"]'::jsonb),
    (3112, '90MB1FV0-M0EAY0', '["https://teqo.com.ar/fotos/asus-tuf-gaming-b650m-e-wifi/1.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-b650m-e-wifi/2.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-b650m-e-wifi/3.jpg"]'::jsonb),
    (3042, '90LM0880-B01OY1', '["https://teqo.com.ar/fotos/asus-vp227hf-j/1.jpg","https://teqo.com.ar/fotos/asus-vp227hf-j/2.jpg","https://teqo.com.ar/fotos/asus-vp227hf-j/3.jpg"]'::jsonb),
    (3059, '90LM0C20-B011Y1', '["https://teqo.com.ar/fotos/asus-tuf-gaming-vg279qml5a-j/1.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-vg279qml5a-j/2.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-vg279qml5a-j/3.jpg"]'::jsonb),
    (3026, '90LM05L1-B013Y0', '["https://teqo.com.ar/fotos/asus-proart-pa278qv-j/1.jpg","https://teqo.com.ar/fotos/asus-proart-pa278qv-j/2.jpg","https://teqo.com.ar/fotos/asus-proart-pa278qv-j/3.jpg"]'::jsonb),
    (3060, '90LM0AL0-B01KY1', '["https://teqo.com.ar/fotos/asus-proart-pa27jcv-j/1.jpg","https://teqo.com.ar/fotos/asus-proart-pa27jcv-j/2.jpg","https://teqo.com.ar/fotos/asus-proart-pa27jcv-j/3.jpg"]'::jsonb),
    (3033, '90YV0MR0-M0AA00', '["https://teqo.com.ar/fotos/asus-tuf-gaming-rtx-5060-ti-8gb-oc/1.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-rtx-5060-ti-8gb-oc/2.jpg","https://teqo.com.ar/fotos/asus-tuf-gaming-rtx-5060-ti-8gb-oc/3.jpg"]'::jsonb),
    (3037, '912-V536-022', '["https://teqo.com.ar/fotos/msi-rtx-5060-ti-8g-gaming-trio-oc/1.jpg","https://teqo.com.ar/fotos/msi-rtx-5060-ti-8g-gaming-trio-oc/2.jpg","https://teqo.com.ar/fotos/msi-rtx-5060-ti-8g-gaming-trio-oc/3.jpg"]'::jsonb),
    (3036, '912-V535-084', '["https://teqo.com.ar/fotos/msi-rtx-5060-ti-16g-ventus-2x-oc-plus/1.jpg","https://teqo.com.ar/fotos/msi-rtx-5060-ti-16g-ventus-2x-oc-plus/2.jpg","https://teqo.com.ar/fotos/msi-rtx-5060-ti-16g-ventus-2x-oc-plus/3.jpg"]'::jsonb),
    (3021, '912-V397-1008', '["https://teqo.com.ar/fotos/msi-rtx-3060-ventus-2x-12g-oc/1.jpg","https://teqo.com.ar/fotos/msi-rtx-3060-ventus-2x-12g-oc/2.jpg","https://teqo.com.ar/fotos/msi-rtx-3060-ventus-2x-12g-oc/3.jpg"]'::jsonb),
    (3055, '912-V535-218', '["https://teqo.com.ar/fotos/msi-rtx-5060-ti-16g-shadow-2x-plus/1.jpg","https://teqo.com.ar/fotos/msi-rtx-5060-ti-16g-shadow-2x-plus/2.jpg","https://teqo.com.ar/fotos/msi-rtx-5060-ti-16g-shadow-2x-plus/3.jpg"]'::jsonb),
    (3061, '912-V550-012', '["https://teqo.com.ar/fotos/msi-rtx-5060-8g-ventus-2x-oc/1.jpg","https://teqo.com.ar/fotos/msi-rtx-5060-8g-ventus-2x-oc/2.jpg","https://teqo.com.ar/fotos/msi-rtx-5060-8g-ventus-2x-oc/3.jpg"]'::jsonb),
    (3034, '912-V532-289', '["https://teqo.com.ar/fotos/msi-rtx-5070-12g-ventus-2x-oc/1.jpg","https://teqo.com.ar/fotos/msi-rtx-5070-12g-ventus-2x-oc/2.jpg","https://teqo.com.ar/fotos/msi-rtx-5070-12g-ventus-2x-oc/3.jpg"]'::jsonb),
    (3114, '911-7E81-002', '["https://teqo.com.ar/fotos/msi-b850m-gaming-plus-wifi6e/1.jpg","https://teqo.com.ar/fotos/msi-b850m-gaming-plus-wifi6e/2.jpg","https://teqo.com.ar/fotos/msi-b850m-gaming-plus-wifi6e/3.jpg"]'::jsonb),
    (3090, '911-7E76-002', '["https://teqo.com.ar/fotos/msi-pro-b840m-b/1.jpg","https://teqo.com.ar/fotos/msi-pro-b840m-b/2.jpg","https://teqo.com.ar/fotos/msi-pro-b840m-b/3.jpg"]'::jsonb),
    (3109, '911-7E70-011', '["https://teqo.com.ar/fotos/msi-x870e-gaming-plus-wifi/1.jpg","https://teqo.com.ar/fotos/msi-x870e-gaming-plus-wifi/2.jpg","https://teqo.com.ar/fotos/msi-x870e-gaming-plus-wifi/3.jpg"]'::jsonb),
    (3089, '911-7E64-001', '["https://teqo.com.ar/fotos/msi-pro-h810m-b/1.jpg","https://teqo.com.ar/fotos/msi-pro-h810m-b/2.jpg","https://teqo.com.ar/fotos/msi-pro-h810m-b/3.jpg"]'::jsonb),
    (3049, '9S6-3CE51T-049', '["https://teqo.com.ar/fotos/msi-mag-272f-x24/1.jpg","https://teqo.com.ar/fotos/msi-mag-272f-x24/2.jpg","https://teqo.com.ar/fotos/msi-mag-272f-x24/3.jpg"]'::jsonb),
    (3104, '911-7E76-001', '["https://teqo.com.ar/fotos/msi-b840m-gaming-wifi6e/1.jpg","https://teqo.com.ar/fotos/msi-b840m-gaming-wifi6e/2.jpg"]'::jsonb),
    (2522, '21SD0007AR', '["https://teqo.com.ar/fotos/lenovo-thinkpad-l16-gen-2-amd/1.jpg","https://teqo.com.ar/fotos/lenovo-thinkpad-l16-gen-2-amd/2.jpg","https://teqo.com.ar/fotos/lenovo-thinkpad-l16-gen-2-amd/3.jpg"]'::jsonb),
    (2521, '21S7000HAR', '["https://teqo.com.ar/fotos/lenovo-thinkpad-l14-gen-6/1.jpg","https://teqo.com.ar/fotos/lenovo-thinkpad-l14-gen-6/2.jpg","https://teqo.com.ar/fotos/lenovo-thinkpad-l14-gen-6/3.jpg"]'::jsonb),
    (3058, '64BEKAR1AR', '["https://teqo.com.ar/fotos/lenovo-thinkvision-s27-4e/1.jpg","https://teqo.com.ar/fotos/lenovo-thinkvision-s27-4e/2.jpg","https://teqo.com.ar/fotos/lenovo-thinkvision-s27-4e/3.jpg"]'::jsonb),
    (3087, 'AX4U32008G16A-SBKD35', '["https://teqo.com.ar/fotos/xpg-gammix-d35-ddr4-8gb-3200/1.jpg","https://teqo.com.ar/fotos/xpg-gammix-d35-ddr4-8gb-3200/2.jpg","https://teqo.com.ar/fotos/xpg-gammix-d35-ddr4-8gb-3200/3.jpg"]'::jsonb),
    (3111, 'AX5U5600C4616G-SLABRBK', '["https://teqo.com.ar/fotos/xpg-lancer-blade-rgb-ddr5-16gb-5600/1.jpg","https://teqo.com.ar/fotos/xpg-lancer-blade-rgb-ddr5-16gb-5600/2.jpg","https://teqo.com.ar/fotos/xpg-lancer-blade-rgb-ddr5-16gb-5600/3.jpg"]'::jsonb),
    (3039, 'GV-N5070EAGLE OC-12GD', '["https://teqo.com.ar/fotos/gigabyte-rtx-5070-eagle-oc-sff-12g/1.jpg"]'::jsonb),
    (3050, '9U5C1AA', '["https://teqo.com.ar/fotos/hp-324pv/1.jpg","https://teqo.com.ar/fotos/hp-324pv/2.jpg","https://teqo.com.ar/fotos/hp-324pv/3.jpg"]'::jsonb),
    (3027, 'NHC-B100', '["https://teqo.com.ar/fotos/nexxt-nhc-b100/1.jpg","https://teqo.com.ar/fotos/nexxt-nhc-b100/2.jpg"]'::jsonb)
),
usadas (id, image_url) AS (
  VALUES
    (3079, 'https://uk.store.asus.com/media/catalog/product/9/0/90MB1JV0-M0EAY0-Main.jpg?width=1000&height=450&store=en_UK&image-type=image'),
    (3104, 'https://storage-asset.msi.com/global/picture/image/feature/mb/B840/b840m-gaming-wifi6e/kv/msi-mb-b840-gaming-wifi-kv.png'),
    (3104, 'https://storage-asset.msi.com/global/picture/product/product_17453847925d171cd654a3d6f72b70af9c39bd94ae.webp'),
    (3039, 'https://static.gigabyte.com/StaticFile/Image/Global/d38acaa97e6c8d3b407ad3cef00e2650/ProductRemoveBg/43931'),
    (3050, 'https://hp.widen.net/content/fcrloqb86b/webp/fcrloqb86b.png?w=573&h=430&dpi=72&color=ffffff00'),
    (3050, 'https://hp.widen.net/content/yaby4jpccf/webp/yaby4jpccf.png?w=573&h=430&dpi=72&color=ffffff00'),
    (3050, 'https://hp.widen.net/content/v1r0rs31x0/png/v1r0rs31x0.png?w=800&h=600&dpi=72&color=ffffff00'),
    (3027, 'https://nexxt-connectivity-frontend.s3.amazonaws.com/media/img/NHC-B100_Land.jpg'),
    (3027, 'https://nexxt-connectivity-frontend.s3.amazonaws.com/media/img/NHC-B100_carrusel_web_ENG_JD_VF-1.jpg')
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
SELECT product_id, source, image_url, score, 'rejected' FROM descartadas;

-- Comprobación. En la base de la tienda (la que tiene estos productos) los 42 tienen que quedar con foto, sea la de
-- esta migración o una que ya tenían. Si alguno no existe o cambió de código, la migración falla entera, no cambia
-- nada y dice cuáles son. En una base que no tiene estos productos (una nueva o de pruebas) no hay nada que comprobar.
DO $$
DECLARE
  v_presentes integer;
  v_faltan    text;
BEGIN
  WITH esperados (id, sku) AS (
    VALUES
      (3065, '90MB1500-M0EAY0'),
      (3081, '90MB1J10-M0EAY0'),
      (3091, '90MB1LV0-M0EAY0'),
      (3085, '90MB1J20-M0EAY0'),
      (3092, '90MB1LU0-M0EAY0'),
      (3099, '90MB1LW0-M0EAY0'),
      (3078, '90MB1I70-M0EAY0'),
      (3082, '90MB1IY0-M0EAY0'),
      (3103, '90MB1MZ0-M0EAY0'),
      (3077, '90MB1IM0-M0EAY0'),
      (3098, '90MB1LC0-M0EAY0'),
      (3106, '90MB1JS0-M0EAY0'),
      (3083, '90MB1N10-M0EAY0'),
      (3079, '90MB1JV0-M0EAY0'),
      (3080, '90MB1K00-M0EAY0'),
      (3088, '90MB1LP0-M0EAY0'),
      (3112, '90MB1FV0-M0EAY0'),
      (3042, '90LM0880-B01OY1'),
      (3059, '90LM0C20-B011Y1'),
      (3026, '90LM05L1-B013Y0'),
      (3060, '90LM0AL0-B01KY1'),
      (3033, '90YV0MR0-M0AA00'),
      (3037, '912-V536-022'),
      (3036, '912-V535-084'),
      (3021, '912-V397-1008'),
      (3055, '912-V535-218'),
      (3061, '912-V550-012'),
      (3034, '912-V532-289'),
      (3114, '911-7E81-002'),
      (3090, '911-7E76-002'),
      (3109, '911-7E70-011'),
      (3089, '911-7E64-001'),
      (3049, '9S6-3CE51T-049'),
      (3104, '911-7E76-001'),
      (2522, '21SD0007AR'),
      (2521, '21S7000HAR'),
      (3058, '64BEKAR1AR'),
      (3087, 'AX4U32008G16A-SBKD35'),
      (3111, 'AX5U5600C4616G-SLABRBK'),
      (3039, 'GV-N5070EAGLE OC-12GD'),
      (3050, '9U5C1AA'),
      (3027, 'NHC-B100')
  ),
  estado AS (
    SELECT e.id,
           EXISTS (SELECT 1 FROM public.products p WHERE p.id = e.id AND p.sku = e.sku) AS presente,
           EXISTS (SELECT 1 FROM public.products p
                    WHERE p.id = e.id AND p.sku = e.sku AND public.tienda_tiene_foto(p.image, p.images)) AS con_foto
    FROM esperados e
  )
  SELECT count(*) FILTER (WHERE presente), string_agg(id::text, ', ' ORDER BY id) FILTER (WHERE NOT con_foto)
    INTO v_presentes, v_faltan
  FROM estado;

  IF v_presentes > 0 AND v_faltan IS NOT NULL THEN
    RAISE EXCEPTION 'Migración 171: estos productos no quedaron con foto porque no existen o cambió su código: %. No se cambia nada.', v_faltan;
  END IF;
END;
$$;
