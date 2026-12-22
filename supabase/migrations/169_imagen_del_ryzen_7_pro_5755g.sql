-- =============================================================================
-- 169 · Imagen del procesador AMD Ryzen 7 PRO 5755G (producto 3016, artículo 219400 de AIR)
-- Pedido de Nico del 22/12/2026.
--   · AIR no publica fotos de este artículo: en la actualización automática del 22/12 quedó anotado como
--     "sin fotos en AIR", y la tienda le vuelve a preguntar sola cada 7 días.
--   · AMD tampoco publica una foto del chip de este modelo. La imagen es la de la página oficial del producto
--     en amd.com (el logo AMD Ryzen PRO), llevada a cuadrado como las demás fotos propias, en public/fotos/.
--   · Solo si el producto sigue sin foto: nunca pisa una foto cargada desde el panel ni una que haya traído AIR.
-- Se aplica después de publicar el archivo en la tienda. Idempotente.
-- =============================================================================

UPDATE public.products SET image = 'https://teqo.com.ar/fotos/amd-ryzen-7-pro-5755g/1.jpg',
  images = '["https://teqo.com.ar/fotos/amd-ryzen-7-pro-5755g/1.jpg"]'::jsonb
WHERE id = 3016
  AND EXISTS (SELECT 1 FROM public.product_suppliers ps WHERE ps.product_id = products.id AND ps.external_id = '219400')
  AND NOT public.tienda_tiene_foto(image, images);
