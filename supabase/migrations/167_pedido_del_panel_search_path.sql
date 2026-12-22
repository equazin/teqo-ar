-- =============================================================================
-- 167 · Arreglo de 166: tienda_crear_pedido_panel no encontraba gen_random_bytes
-- La función se creó con search_path = public, y gen_random_bytes (pgcrypto) vive en el esquema extensions. Al
-- guardar un pedido desde el panel fallaba con "function gen_random_bytes(integer) does not exist" (22/12/2026).
-- Se suma extensions al search_path; la función no cambia. Idempotente.
-- =============================================================================

ALTER FUNCTION tienda_crear_pedido_panel(jsonb, jsonb, jsonb, text, numeric, numeric, integer, integer, numeric, uuid, numeric, text)
  SET search_path = public, extensions;
