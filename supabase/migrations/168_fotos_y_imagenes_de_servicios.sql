-- =============================================================================
-- 168 · Fotos de tres productos de AIR e imágenes de los servicios
-- Pedido de Nico del 22/12/2026, al cargar el pedido ORD-0026.
--   · servicios_tienda.imagen: una imagen para cada servicio (armado, sistema). Las dos son genéricas, hechas para
--     Teqo, y viven en public/servicios/.
--   · tienda_pedido: la línea de un servicio muestra la imagen del servicio (antes quedaba el cuadro vacío).
--   · Las fotos de 3018 (gabinete Gamemax Nova N5), 3019 (fuente 550 W Performance) y 3020 (memoria Memox DDR4
--     16 GB), en public/fotos/. Solo si el producto sigue sin foto: nunca pisa una foto cargada desde el panel.
-- Se aplica después de publicar los archivos en la tienda. Idempotente.
-- =============================================================================

ALTER TABLE public.servicios_tienda ADD COLUMN IF NOT EXISTS imagen text;
COMMENT ON COLUMN public.servicios_tienda.imagen IS 'Imagen del servicio para las líneas de una compra (dirección completa).';

UPDATE public.servicios_tienda SET imagen = 'https://teqo.com.ar/servicios/armado-y-prueba.jpg'
WHERE id = '504cd221-bf89-410c-be09-c87b1a507a4b' AND imagen IS NULL;
UPDATE public.servicios_tienda SET imagen = 'https://teqo.com.ar/servicios/sistema-y-drivers.jpg'
WHERE id = '168554f1-bace-4222-8d6d-b5be0bbd98d1' AND imagen IS NULL;

-- tienda_pedido: la misma función, con la imagen del servicio cuando la línea no es un producto.
DO $$
DECLARE
  v_def text := pg_get_functiondef('public.tienda_pedido(bigint, text)'::regprocedure);
BEGIN
  IF position('s.imagen' in v_def) > 0 THEN
    RETURN; -- ya aplicada
  END IF;
  IF position('''imagen'', p.image' in v_def) = 0
     OR position('LEFT JOIN public.categories c ON c.id = p.category_id' in v_def) = 0 THEN
    RAISE EXCEPTION 'tienda_pedido cambió: revisar la migración 168 a mano.';
  END IF;
  v_def := replace(v_def, '''imagen'', p.image', '''imagen'', COALESCE(p.image, s.imagen)');
  v_def := replace(v_def, 'LEFT JOIN public.categories c ON c.id = p.category_id',
                          'LEFT JOIN public.categories c ON c.id = p.category_id' || E'\n      LEFT JOIN public.servicios_tienda s ON s.id = i.servicio_id');
  EXECUTE v_def;
END;
$$;

UPDATE public.products SET image = 'https://teqo.com.ar/fotos/gamemax-nova-n5/1.jpg',
  images = '["https://teqo.com.ar/fotos/gamemax-nova-n5/1.jpg"]'::jsonb
WHERE id = 3018 AND external_id = '38283' AND NOT public.tienda_tiene_foto(image, images);

UPDATE public.products SET image = 'https://teqo.com.ar/fotos/fuente-550w-performance/1.jpg',
  images = '["https://teqo.com.ar/fotos/fuente-550w-performance/1.jpg"]'::jsonb
WHERE id = 3019 AND external_id = '35865' AND NOT public.tienda_tiene_foto(image, images);

UPDATE public.products SET image = 'https://teqo.com.ar/fotos/memox-ddr4-16gb-3200/1.jpg',
  images = '["https://teqo.com.ar/fotos/memox-ddr4-16gb-3200/1.jpg"]'::jsonb
WHERE id = 3020 AND sku = 'MMD416G32U' AND NOT public.tienda_tiene_foto(image, images);
