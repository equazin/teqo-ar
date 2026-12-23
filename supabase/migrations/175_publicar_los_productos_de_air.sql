-- =============================================================================
-- 175 · Publicar los productos de AIR que ya están listos
-- Pedido de Nico del 23/12/2026 ("publicalos vos"): publicar en la tienda los productos de AIR, que entran sin
-- publicar. Hace lo mismo que la acción "Publicar en la tienda" del panel (products.publicado = true), para
-- 67 productos.
--   · Antes se revisaron uno por uno los 108 productos vinculados a AIR:
--       - 8 ya estaban publicados;
--       - 67 se publican acá: activos, con foto, con nombre, descripción y ficha técnica, con categoría de la
--         tienda y con el precio calculado por la regla de siempre, la misma que usa el resto del catálogo.
--         Cuatro están sin stock hoy (3016, 3020, 3029 y 3114): salen como "Sin stock", con el botón
--         Avisame cuando llegue;
--       - 4 no se publican porque el mismo modelo ya está publicado con otro proveedor, más barato y con stock:
--         3021 (es el 158), 3065 (el 480), 3088 (el 112) y 3091 (el 484). Publicarlos mostraría el producto dos
--         veces;
--       - 1 no se publica porque no entra en ninguna categoría de la tienda: 3027, un monitor para bebé;
--       - 28 no se pueden publicar porque no tienen foto (la base no deja publicar sin foto, migración 164):
--         3040, 3043, 3044, 3047, 3053, 3054, 3056, 3062, 3063, 3069, 3070, 3071, 3072, 3074, 3075, 3076,
--         3086, 3093, 3094, 3095, 3097, 3100, 3105, 3107, 3108, 3110, 3113, 3115.
--   · Cada producto se publica solo si sigue siendo el mismo (coincide su código; el que no tiene código, por el
--     nombre con que lo manda AIR) y sigue activo, sin publicar, con categoría, con precio y con foto. El que haya
--     dejado de cumplir algo queda como estaba.
--   · La lista y la operación llevan una huella (no cuenta espacios ni saltos de línea): si no llegan como se
--     escribieron, no se cambia nada. Si otra operación tiene tomadas las filas, a los 8 segundos falla sin cambiar
--     nada.
--   · No toca precios, stock, fotos ni textos. Para sacar uno de la tienda: panel, Productos, "Sacar de la tienda".
-- Idempotente. En una base que no tiene estos productos (una nueva o de pruebas) no hace nada.
-- =============================================================================

DO $migracion$
DECLARE
  v_lista constant jsonb := '[
    {"id": 1000, "sku": "MAM-T6HA-225PK-RB"},
    {"id": 1678, "sku": "KF432C16BB2A/8"},
    {"id": 1689, "sku": "AD4S320016G22-SGN"},
    {"id": 1706, "sku": "AD4U32008G22-SGN"},
    {"id": 2751, "sku": "BX8071512400F"},
    {"id": 2764, "sku": "BX80768265"},
    {"id": 3016, "air": "CPU AMD RYZEN 7 5755G AM4 PRO MPK CON COOLER"},
    {"id": 3020, "sku": "MMD416G32U"},
    {"id": 3022, "sku": "317500670"},
    {"id": 3023, "sku": "271E1SCA/55"},
    {"id": 3024, "sku": "241V8L/77"},
    {"id": 3025, "sku": "317500609"},
    {"id": 3026, "sku": "90LM05L1-B013Y0"},
    {"id": 3028, "sku": "P2425H"},
    {"id": 3029, "sku": "317500671"},
    {"id": 3030, "sku": "912-V812-201"},
    {"id": 3031, "sku": "GMX27F100"},
    {"id": 3032, "sku": "ARK27220FI8"},
    {"id": 3033, "sku": "90YV0MR0-M0AA00"},
    {"id": 3034, "sku": "912-V532-289"},
    {"id": 3035, "sku": "317500674"},
    {"id": 3036, "sku": "912-V535-084"},
    {"id": 3037, "sku": "912-V536-022"},
    {"id": 3038, "sku": "912-V536-026"},
    {"id": 3039, "sku": "GV-N5070EAGLE OC-12GD"},
    {"id": 3041, "sku": "ARK25320FI8"},
    {"id": 3042, "sku": "90LM0880-B01OY1"},
    {"id": 3045, "sku": "ARK27210QI8P"},
    {"id": 3046, "sku": "ARK34200WI8P"},
    {"id": 3048, "sku": "317500672"},
    {"id": 3049, "sku": "9S6-3CE51T-049"},
    {"id": 3050, "sku": "9U5C1AA"},
    {"id": 3051, "sku": "ARK27275QI8P"},
    {"id": 3052, "sku": "ARK27340QI8P"},
    {"id": 3055, "sku": "912-V535-218"},
    {"id": 3057, "sku": "317500738"},
    {"id": 3058, "sku": "64BEKAR1AR"},
    {"id": 3059, "sku": "90LM0C20-B011Y1"},
    {"id": 3060, "sku": "90LM0AL0-B01KY1"},
    {"id": 3061, "sku": "912-V550-012"},
    {"id": 3064, "sku": "KVR32N22S8/16"},
    {"id": 3066, "sku": "911-7C96-067"},
    {"id": 3068, "sku": "SIGMA 540 BK"},
    {"id": 3073, "sku": "KVR32S22D8/32"},
    {"id": 3077, "sku": "90MB1IM0-M0EAY0"},
    {"id": 3078, "sku": "90MB1I70-M0EAY0"},
    {"id": 3079, "sku": "90MB1JV0-M0EAY0"},
    {"id": 3080, "sku": "90MB1K00-M0EAY0"},
    {"id": 3081, "sku": "90MB1J10-M0EAY0"},
    {"id": 3082, "sku": "90MB1IY0-M0EAY0"},
    {"id": 3083, "sku": "90MB1N10-M0EAY0"},
    {"id": 3084, "sku": "A620MH AURORA"},
    {"id": 3085, "sku": "90MB1J20-M0EAY0"},
    {"id": 3087, "sku": "AX4U32008G16A-SBKD35"},
    {"id": 3089, "sku": "911-7E64-001"},
    {"id": 3090, "sku": "911-7E76-002"},
    {"id": 3092, "sku": "90MB1LU0-M0EAY0"},
    {"id": 3098, "sku": "90MB1LC0-M0EAY0"},
    {"id": 3099, "sku": "90MB1LW0-M0EAY0"},
    {"id": 3102, "sku": "100-000001277"},
    {"id": 3103, "sku": "90MB1MZ0-M0EAY0"},
    {"id": 3104, "sku": "911-7E76-001"},
    {"id": 3106, "sku": "90MB1JS0-M0EAY0"},
    {"id": 3109, "sku": "911-7E70-011"},
    {"id": 3111, "sku": "AX5U5600C4616G-SLABRBK"},
    {"id": 3112, "sku": "90MB1FV0-M0EAY0"},
    {"id": 3114, "sku": "911-7E81-002"}
  ]';
  v_pasos constant text := $pasos$
    WITH lista AS (
      SELECT l.id, l.sku, l.air
        FROM jsonb_to_recordset($1) AS l(id integer, sku text, air text)
    ),
    publicados AS (
      UPDATE public.products p
         SET publicado = true
        FROM lista l
       WHERE p.id = l.id
         AND coalesce(p.sku, '') = coalesce(l.sku, '')
         AND (l.air IS NULL OR p.name = l.air)
         AND p.active IS TRUE
         AND p.publicado IS NOT TRUE
         AND p.category_id IS NOT NULL
         AND p.precio_final_ars > 0
         AND public.tienda_tiene_foto(p.image, p.images)
      RETURNING p.id
    )
    SELECT count(*)::integer FROM publicados
  $pasos$;
  v_huella constant text :=
    md5(v_lista::text || btrim(regexp_replace(v_pasos, '[[:space:]]+', ' ', 'g')));
  v_nuevos    integer;
  v_presentes integer;
  v_publicos  integer;
BEGIN
  IF v_huella <> '733c7fa1c9bbed4eae642aa01b80dc56' THEN
    RAISE EXCEPTION 'Migración 175: la lista de productos o la operación no llegaron como se escribieron (huella %). No se cambia nada.', v_huella;
  END IF;

  -- Si otra operación tiene tomadas las filas de estos productos, no se queda esperando: a los 8 segundos falla y no
  -- cambia nada.
  PERFORM set_config('lock_timeout', '8s', true);

  EXECUTE v_pasos INTO v_nuevos USING v_lista;

  -- En la base de la tienda tiene que quedar publicado alguno de la lista: si están y no quedó ninguno, algo no es lo
  -- que se revisó y no se cambia nada.
  SELECT count(*), count(*) FILTER (WHERE p.publicado IS TRUE)
    INTO v_presentes, v_publicos
    FROM jsonb_to_recordset(v_lista) AS l(id integer, sku text, air text)
    JOIN public.products p
      ON p.id = l.id AND coalesce(p.sku, '') = coalesce(l.sku, '') AND (l.air IS NULL OR p.name = l.air);
  IF v_presentes > 0 AND v_publicos = 0 THEN
    RAISE EXCEPTION 'Migración 175: de la lista hay % productos en la base y no quedó publicado ninguno. No se cambia nada.', v_presentes;
  END IF;
  RAISE NOTICE 'Migración 175: % productos publicados ahora; de la lista quedan publicados % de %.', v_nuevos, v_publicos, v_presentes;
END;
$migracion$;
