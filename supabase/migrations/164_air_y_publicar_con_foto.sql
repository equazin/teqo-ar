-- =============================================================================
-- 164 · AIR en la sincronización automática y traba para no publicar sin foto
-- Pedido de Nico del 22/12/2026: sumar el mayorista AIR a la tienda. AIR no manda fotos de ningún producto.
--   · AIR entra en la corrida automática (api/_tienda/sincronizacion.ts): costos y stock de los productos
--     vinculados, con su interruptor y los depósitos que cuentan como stock en Precios › Dólar.
--   · Lo que entra de AIR llega sin foto y sin publicar. Para que nada salga a la tienda sin foto, la base no
--     deja pasar un producto a publicado si no tiene una foto de verdad. No saca de la tienda nada de lo que ya
--     está publicado ni frena otros cambios (precio, stock, textos) de un producto ya publicado.
--   · El único producto que estaba publicado sin foto (113, motherboard ASUS PRIME B760M-A AX6 II) recibe las
--     fotos oficiales de ASUS, servidas desde la propia tienda (public/fotos/asus-prime-b760m-a-ax6-ii/).
-- =============================================================================

-- ── 1. AIR en la corrida automática ──────────────────────────────────────────
-- depositos: los que cuentan como stock para vender (ros Rosario, lug Lugano, cba Córdoba, mza Mendoza).
insert into public.tienda_configuracion (clave, valor, descripcion)
values (
  'sincronizacion_air',
  '{"activa": true, "depositos": ["ros"]}'::jsonb,
  'Costos y stock de AIR en cada corrida automática. depositos: los que cuentan como stock (ros, lug, cba, mza).'
)
on conflict (clave) do nothing;

-- ── 2. Qué es una foto de verdad ─────────────────────────────────────────────
-- El panel viejo guarda "/placeholder.png" cuando un producto no tiene imagen: eso no es una foto.
-- src/lib/tienda/fotoDelProducto.ts hace la misma cuenta en el panel: si cambia acá, tiene que cambiar allá.
CREATE OR REPLACE FUNCTION public.tienda_es_foto(p_url text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT coalesce(
    btrim(split_part(split_part(p_url, '?', 1), '#', 1)) <> ''
    AND lower(btrim(split_part(split_part(p_url, '?', 1), '#', 1))) !~ '(^|/)placeholder[^/]*$',
    false
  );
$$;

COMMENT ON FUNCTION public.tienda_es_foto(text) IS 'Si una dirección es una foto de verdad: no vacía y no la imagen de relleno (placeholder).';

CREATE OR REPLACE FUNCTION public.tienda_tiene_foto(p_image text, p_images jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  IF public.tienda_es_foto(p_image) THEN
    RETURN true;
  END IF;
  IF p_images IS NULL OR jsonb_typeof(p_images) <> 'array' THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_images) AS f(valor)
    WHERE jsonb_typeof(f.valor) = 'string' AND public.tienda_es_foto(f.valor #>> '{}')
  );
END;
$$;

COMMENT ON FUNCTION public.tienda_tiene_foto(text, jsonb) IS 'Si un producto tiene al menos una foto de verdad, en image o en images.';

REVOKE ALL ON FUNCTION public.tienda_es_foto(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tienda_tiene_foto(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tienda_es_foto(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tienda_tiene_foto(text, jsonb) TO authenticated, service_role;

-- ── 3. La traba ──────────────────────────────────────────────────────────────
-- Solo mira el paso a publicado: un alta que ya viene publicada, o un producto que pasa de no publicado a
-- publicado. El panel reconoce el error por su código (TQ001) y muestra el mensaje tal cual.
CREATE OR REPLACE FUNCTION public.tienda_no_publicar_sin_foto()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.publicado IS TRUE
     AND (TG_OP = 'INSERT' OR OLD.publicado IS NOT TRUE)
     AND NOT public.tienda_tiene_foto(NEW.image, NEW.images) THEN
    RAISE EXCEPTION 'No se puede publicar "%": no tiene foto.',
      left(coalesce(nullif(btrim(NEW.name_custom), ''), nullif(btrim(NEW.name), ''), 'el producto'), 90)
      USING ERRCODE = 'TQ001',
            HINT = 'Cargale una foto desde Editar producto y volvé a publicarlo.';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.tienda_no_publicar_sin_foto() IS 'No deja pasar un producto a publicado si no tiene foto (error TQ001). No toca lo que ya está publicado.';

DROP TRIGGER IF EXISTS trg_tienda_no_publicar_sin_foto ON public.products;
CREATE TRIGGER trg_tienda_no_publicar_sin_foto
  BEFORE INSERT OR UPDATE OF publicado ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.tienda_no_publicar_sin_foto();

-- ── 4. Las fotos del producto que estaba publicado sin foto ──────────────────
-- Solo si sigue siendo ese modelo y sigue sin foto: nunca pisa una foto cargada desde el panel.
UPDATE public.products
SET image  = 'https://teqo.com.ar/fotos/asus-prime-b760m-a-ax6-ii/1.jpg',
    images = '[
      "https://teqo.com.ar/fotos/asus-prime-b760m-a-ax6-ii/1.jpg",
      "https://teqo.com.ar/fotos/asus-prime-b760m-a-ax6-ii/2.jpg",
      "https://teqo.com.ar/fotos/asus-prime-b760m-a-ax6-ii/3.jpg",
      "https://teqo.com.ar/fotos/asus-prime-b760m-a-ax6-ii/4.jpg",
      "https://teqo.com.ar/fotos/asus-prime-b760m-a-ax6-ii/5.jpg"
    ]'::jsonb
WHERE id = 113
  AND upper(btrim(sku)) = 'PRIME B760M-A AX6 II'
  AND NOT public.tienda_tiene_foto(image, images);
