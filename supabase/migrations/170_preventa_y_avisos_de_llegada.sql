-- =============================================================================
-- 170 · Preventa con pago y aviso de llegada
-- Pedido de Nico del 22/12/2026: sincronizar las unidades entrantes de AIR, venderlas en preventa con pago y avisar
-- por correo cuando un producto llega.
--
--   · product_suppliers.stock_entrante y products.stock_entrante: las unidades que AIR informa en camino a los
--     depósitos que cuentan para vender. Las escribe la actualización automática (tienda_pasar_entrantes).
--   · Preventa por producto, apagada por defecto: products.preventa_activa, preventa_fecha (desde cuándo se
--     despacha; la carga el panel, nunca se calcula) y preventa_cupo (tope opcional). Se ofrece solo mientras no hay
--     stock, la fecha no pasó y quedan unidades: nunca más que las que AIR informa en camino, menos las ya
--     comprometidas (tienda_preventa_disponible). Se apaga sola cuando AIR deja de informar entrantes: un ingreso
--     nuevo necesita que el panel cargue su fecha.
--   · orders.preventa_fecha y order_items.preventa_fecha: lo que se le prometió al comprador. Las pone
--     tienda_marcar_preventa al crear el pedido; un cambio posterior en el producto no las toca.
--   · tienda_productos suma al final preventa, preventa_fecha y en_camino. hay_stock no cambia de sentido.
--   · tienda_crear_pedido acepta la línea en preventa, tienda_reservar_de_nuevo también, y tienda_pedido muestra la
--     fecha. Las tres y la vista se retocan sobre su versión viva (como en la 168), para no pisar cambios de otra
--     migración; si alguna cambió y no se reconoce, la migración se frena sin tocar nada.
--   · tienda_avisos_de_llegada: quién pidió que le avisen de un producto. Dos correos como mucho por pedido de
--     aviso: cuando entra en preventa y cuando hay stock. Los manda /api/tienda?modulo=llegadas, que una tarea de
--     pg_cron llama cada 15 minutos solo si hay algo para mandar.
--   · panel_preventa y panel_preventa_guardar: la pantalla Preventa del panel.
--   · Se comprueba sola (sección 9 y cada retoque): si lo que queda en la base no es lo que se probó, falla entera y
--     no cambia nada. Las huellas no cuentan espacios ni saltos de línea.
-- Se aplica ANTES de publicar el código que la usa. La tienda publicada sigue igual con esta migración aplicada: las
-- columnas nuevas de la vista van al final y la preventa nace apagada en todos los productos. Idempotente.
-- =============================================================================

-- Si otra operación tiene tomadas las tablas, la migración no se queda esperando con la tienda frenada detrás: a los
-- 8 segundos falla y no cambia nada. Y las funciones SQL se revisan al crearlas.
SET LOCAL lock_timeout = '8s';
SET LOCAL check_function_bodies = on;

-- ── 1. Unidades entrantes y preventa por producto ────────────────────────────
ALTER TABLE public.product_suppliers ADD COLUMN IF NOT EXISTS stock_entrante integer NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.product_suppliers.stock_entrante IS 'Unidades que el mayorista informa en camino a los depósitos que cuentan para vender (hoy, solo AIR).';

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS stock_entrante     integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS preventa_activa    boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS preventa_fecha     date,
  ADD COLUMN IF NOT EXISTS preventa_cupo      integer,
  ADD COLUMN IF NOT EXISTS preventa_motivo    text,
  ADD COLUMN IF NOT EXISTS preventa_cambio_en timestamptz;
COMMENT ON COLUMN public.products.stock_entrante IS 'Unidades en camino según los mayoristas activos (tienda_pasar_entrantes). No es stock: no se puede despachar todavía.';
COMMENT ON COLUMN public.products.preventa_activa IS 'Si el producto se vende en preventa cuando no hay stock. La enciende el panel con una fecha.';
COMMENT ON COLUMN public.products.preventa_fecha IS 'Desde qué día se despachan las compras en preventa. La carga el panel; pasada esa fecha la preventa deja de ofrecerse.';
COMMENT ON COLUMN public.products.preventa_cupo IS 'Tope opcional de unidades vendidas sin stock al mismo tiempo. Nunca se venden más que las entrantes.';
COMMENT ON COLUMN public.products.preventa_motivo IS 'Por qué quedó apagada la preventa: panel (a mano) o sin_entrantes (AIR dejó de informar unidades en camino).';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_preventa_con_fecha' AND conrelid = 'public.products'::regclass) THEN
    ALTER TABLE public.products ADD CONSTRAINT products_preventa_con_fecha CHECK (NOT preventa_activa OR preventa_fecha IS NOT NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_preventa_cupo_positivo' AND conrelid = 'public.products'::regclass) THEN
    ALTER TABLE public.products ADD CONSTRAINT products_preventa_cupo_positivo CHECK (preventa_cupo IS NULL OR preventa_cupo > 0);
  END IF;
END;
$$;

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS preventa_fecha date;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS preventa_fecha date;
COMMENT ON COLUMN public.orders.preventa_fecha IS 'Si la compra tiene algo en preventa: desde qué día se despacha completa (la fecha más lejana de sus líneas).';
COMMENT ON COLUMN public.order_items.preventa_fecha IS 'Si la línea se vendió en preventa: la fecha de despacho que se le prometió al comprador.';

-- ── 2. Cuánto se puede vender en preventa ────────────────────────────────────
-- Las dos van sin SECURITY DEFINER ni search_path fijo a propósito: así la base las resuelve dentro de la consulta
-- de la vista y no las llama producto por producto. No leen ninguna tabla.
CREATE OR REPLACE FUNCTION public.tienda_hoy()
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
$$;
COMMENT ON FUNCTION public.tienda_hoy() IS 'La fecha de hoy en la Argentina.';

CREATE OR REPLACE FUNCTION public.tienda_preventa_disponible(
  p_activa boolean,
  p_fecha date,
  p_cupo integer,
  p_entrante integer,
  p_stock integer,
  p_reservado integer
)
RETURNS integer
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN NOT coalesce(p_activa, false) OR p_fecha IS NULL OR p_fecha < public.tienda_hoy() THEN 0
    WHEN coalesce(p_stock, 0) - coalesce(p_reservado, 0) > 0 THEN 0
    ELSE greatest(
      least(coalesce(p_entrante, 0), coalesce(p_cupo, p_entrante, 0))
        - greatest(coalesce(p_reservado, 0) - coalesce(p_stock, 0), 0),
      0
    )
  END
$$;
COMMENT ON FUNCTION public.tienda_preventa_disponible(boolean, date, integer, integer, integer, integer) IS
  'Unidades que se pueden vender en preventa ahora: cero si está apagada, si la fecha pasó o si hay stock; si no, las entrantes (con el tope del cupo) menos las ya reservadas por encima del stock.';

GRANT EXECUTE ON FUNCTION public.tienda_hoy() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tienda_preventa_disponible(boolean, date, integer, integer, integer, integer) TO anon, authenticated, service_role;

-- La misma cuenta para un producto, leído en el momento. La usan las funciones del pedido con la fila ya bloqueada.
CREATE OR REPLACE FUNCTION public.tienda_preventa_del_producto(p_id integer)
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT coalesce((
    SELECT tienda_preventa_disponible(p.preventa_activa, p.preventa_fecha, p.preventa_cupo, p.stock_entrante, p.stock, p.stock_reserved)
    FROM products p
    WHERE p.id = p_id AND p.active
  ), 0)
$$;
REVOKE ALL ON FUNCTION public.tienda_preventa_del_producto(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tienda_preventa_del_producto(integer) TO service_role;

-- Para el servidor de la compra: de una lista de productos, los que se pueden comprar en preventa ahora.
CREATE OR REPLACE FUNCTION public.tienda_preventa_de(p_ids integer[])
RETURNS TABLE (id integer, disponible integer, fecha date)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT p.id, d.disponible, p.preventa_fecha
  FROM products p
  CROSS JOIN LATERAL (
    SELECT tienda_preventa_disponible(p.preventa_activa, p.preventa_fecha, p.preventa_cupo, p.stock_entrante, p.stock, p.stock_reserved) AS disponible
  ) d
  WHERE p.id = ANY (p_ids) AND p.active AND d.disponible > 0
$$;
REVOKE ALL ON FUNCTION public.tienda_preventa_de(integer[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tienda_preventa_de(integer[]) TO service_role;

-- ── 3. Los entrantes de los mayoristas, al producto ──────────────────────────
-- La llama la actualización automática después de guardar las filas de AIR. Si AIR deja de informar unidades en
-- camino, la preventa se apaga: lo que ya se vendió queda en sus pedidos, con su fecha.
-- Sin lista revisa todo lo que tiene o tenía entrantes, así un producto al que se le borra el vínculo con el
-- mayorista no queda con unidades en camino que ya nadie actualiza.
CREATE OR REPLACE FUNCTION public.tienda_pasar_entrantes(p_ids integer[] DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_cambiados integer;
BEGIN
  WITH candidatos AS (
    SELECT unnest(p_ids) AS id WHERE p_ids IS NOT NULL
    UNION
    SELECT p.id FROM products p WHERE p_ids IS NULL AND (p.stock_entrante <> 0 OR p.preventa_activa)
    UNION
    SELECT ps.product_id FROM product_suppliers ps WHERE p_ids IS NULL AND ps.active AND ps.stock_entrante > 0
  ), entrante AS (
    SELECT c.id AS product_id,
           coalesce((SELECT sum(ps.stock_entrante) FROM product_suppliers ps WHERE ps.product_id = c.id AND ps.active), 0)::integer AS unidades
    FROM candidatos c
  )
  UPDATE products p
  SET stock_entrante     = e.unidades,
      preventa_activa    = p.preventa_activa AND e.unidades > 0,
      preventa_motivo    = CASE WHEN p.preventa_activa AND e.unidades = 0 THEN 'sin_entrantes' ELSE p.preventa_motivo END,
      preventa_cambio_en = CASE WHEN p.preventa_activa AND e.unidades = 0 THEN now() ELSE p.preventa_cambio_en END
  FROM entrante e
  WHERE p.id = e.product_id
    AND (p.stock_entrante <> e.unidades OR (p.preventa_activa AND e.unidades = 0));
  GET DIAGNOSTICS v_cambiados = ROW_COUNT;
  RETURN v_cambiados;
END;
$$;
REVOKE ALL ON FUNCTION public.tienda_pasar_entrantes(integer[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tienda_pasar_entrantes(integer[]) TO service_role;

-- ── 4. La fecha prometida, en el pedido ──────────────────────────────────────
-- Una línea está en preventa si, con la reserva ya anotada, el producto quedó vendido por encima de su stock y su
-- preventa está vigente. p_conservar es para cuando el panel edita un pedido (la edición borra y vuelve a escribir
-- las líneas): trae cómo estaba cada producto antes, {"<producto>": "<fecha>"} o {"<producto>": null}, y esos
-- quedan igual; solo se evalúan los productos que el pedido no tenía.
CREATE OR REPLACE FUNCTION public.tienda_marcar_preventa(p_order_id bigint, p_conservar jsonb DEFAULT '{}'::jsonb)
RETURNS date
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_fecha date;
BEGIN
  UPDATE order_items i
  SET preventa_fecha = m.fecha
  FROM (
    SELECT l.id,
           CASE
             WHEN coalesce(p_conservar, '{}'::jsonb) ? l.product_id::text
               THEN nullif(p_conservar ->> l.product_id::text, '')::date
             WHEN p.preventa_activa AND p.preventa_fecha >= tienda_hoy() AND p.stock - coalesce(p.stock_reserved, 0) < 0
               THEN p.preventa_fecha
           END AS fecha
    FROM order_items l
    LEFT JOIN products p ON p.id = l.product_id
    WHERE l.order_id = p_order_id
  ) m
  WHERE i.id = m.id AND i.preventa_fecha IS DISTINCT FROM m.fecha;

  SELECT max(preventa_fecha) INTO v_fecha FROM order_items WHERE order_id = p_order_id;
  UPDATE orders SET preventa_fecha = v_fecha WHERE id = p_order_id AND preventa_fecha IS DISTINCT FROM v_fecha;
  RETURN v_fecha;
END;
$$;
REVOKE ALL ON FUNCTION public.tienda_marcar_preventa(bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tienda_marcar_preventa(bigint, jsonb) TO service_role;

-- ── 5. Las funciones del pedido, retocadas sobre su versión viva ─────────────
-- tienda_crear_pedido: la línea que no entra en el stock se acepta si entra en la preventa; al final marca las líneas
-- y devuelve la fecha. El pedido del panel (166) no pasa por acá: el servidor llama a tienda_marcar_preventa.
DO $$
DECLARE
  v_def      text := pg_get_functiondef('public.tienda_crear_pedido(jsonb, jsonb, jsonb, text, numeric, numeric, integer, integer, numeric, uuid, numeric, text)'::regprocedure);
  v_freno    constant text := 'IF v_cantidad <= 0 OR v_cantidad > v_stock - v_reservado THEN';
  v_devuelve constant text := 'RETURN jsonb_build_object(''id'', v_id, ''numero'', v_numero, ''token'', v_token);';
  v_freno_nuevo constant text :=
    'IF v_cantidad > 0 AND v_stock - v_reservado <= 0 AND public.tienda_preventa_del_producto(v_producto_id) > 0' || E'\n' ||
    '       AND v_cantidad > public.tienda_preventa_del_producto(v_producto_id) THEN' || E'\n' ||
    '      RAISE EXCEPTION ''No quedan tantas unidades en preventa de "%": quedan %.'', v_nombre, public.tienda_preventa_del_producto(v_producto_id);' || E'\n' ||
    '    END IF;' || E'\n' ||
    '    IF v_cantidad <= 0 OR (v_cantidad > v_stock - v_reservado AND v_cantidad > public.tienda_preventa_del_producto(v_producto_id)) THEN';
  v_devuelve_nuevo constant text :=
    'RETURN jsonb_build_object(''id'', v_id, ''numero'', v_numero, ''token'', v_token, ''preventa_fecha'', public.tienda_marcar_preventa(v_id));';
  v_huella   constant text := md5(regexp_replace(v_freno || v_devuelve || v_freno_nuevo || v_devuelve_nuevo, '[[:space:]]+', ' ', 'g'));
BEGIN
  IF v_huella <> '21586ff49709330f2dcc321b37c83122' THEN
    RAISE EXCEPTION 'Migración 170: el retoque de tienda_crear_pedido no llegó como se probó (huella %). No se cambia nada.', v_huella;
  END IF;
  IF position('tienda_marcar_preventa' in v_def) = 0 THEN -- si ya está, se aplicó antes
    IF (length(v_def) - length(replace(v_def, v_freno, ''))) / length(v_freno) <> 1
       OR (length(v_def) - length(replace(v_def, v_devuelve, ''))) / length(v_devuelve) <> 1 THEN
      RAISE EXCEPTION 'tienda_crear_pedido cambió: revisar la migración 170 a mano.';
    END IF;
    EXECUTE replace(replace(v_def, v_freno, v_freno_nuevo), v_devuelve, v_devuelve_nuevo);
    v_def := pg_get_functiondef('public.tienda_crear_pedido(jsonb, jsonb, jsonb, text, numeric, numeric, integer, integer, numeric, uuid, numeric, text)'::regprocedure);
  END IF;
  IF position(v_freno_nuevo in v_def) = 0 OR position(v_devuelve_nuevo in v_def) = 0 THEN
    RAISE EXCEPTION 'Migración 170: el retoque de tienda_crear_pedido no quedó escrito. No se cambia nada.';
  END IF;
END;
$$;

-- tienda_reservar_de_nuevo (una compra vencida que se paga tarde): si era de preventa y todavía quedan unidades, se
-- vuelve a reservar. De paso deja de contar las líneas de servicios, que no tienen producto: con una sola, la
-- función respondía siempre que no había stock.
DO $$
DECLARE
  v_def    text := pg_get_functiondef('public.tienda_reservar_de_nuevo(bigint)'::regprocedure);
  v_freno  constant text := 'IF v_disponible IS NULL OR v_disponible < v_linea.cantidad THEN';
  v_lineas constant text := 'FROM order_items WHERE order_id = p_order_id GROUP BY product_id';
  v_freno_nuevo  constant text :=
    'IF v_disponible IS NULL OR (v_disponible < v_linea.cantidad AND v_linea.cantidad > public.tienda_preventa_del_producto(v_linea.product_id)) THEN';
  v_lineas_nuevo constant text := 'FROM order_items WHERE order_id = p_order_id AND product_id IS NOT NULL GROUP BY product_id';
  v_huella constant text := md5(regexp_replace(v_freno || v_lineas || v_freno_nuevo || v_lineas_nuevo, '[[:space:]]+', ' ', 'g'));
BEGIN
  IF v_huella <> '9789881412eeee80d2e522b4082d25ad' THEN
    RAISE EXCEPTION 'Migración 170: el retoque de tienda_reservar_de_nuevo no llegó como se probó (huella %). No se cambia nada.', v_huella;
  END IF;
  IF position('tienda_preventa_del_producto' in v_def) = 0 THEN -- si ya está, se aplicó antes
    IF (length(v_def) - length(replace(v_def, v_freno, ''))) / length(v_freno) <> 1
       OR (length(v_def) - length(replace(v_def, v_lineas, ''))) / length(v_lineas) <> 2 THEN
      RAISE EXCEPTION 'tienda_reservar_de_nuevo cambió: revisar la migración 170 a mano.';
    END IF;
    EXECUTE replace(replace(v_def, v_freno, v_freno_nuevo), v_lineas, v_lineas_nuevo);
    v_def := pg_get_functiondef('public.tienda_reservar_de_nuevo(bigint)'::regprocedure);
  END IF;
  IF position(v_freno_nuevo in v_def) = 0
     OR (length(v_def) - length(replace(v_def, v_lineas_nuevo, ''))) / length(v_lineas_nuevo) <> 2 THEN
    RAISE EXCEPTION 'Migración 170: el retoque de tienda_reservar_de_nuevo no quedó escrito. No se cambia nada.';
  END IF;
END;
$$;

-- tienda_pedido (la compra que ve el comprador): la fecha de la preventa, del pedido y de cada línea.
DO $$
DECLARE
  v_def    text := pg_get_functiondef('public.tienda_pedido(bigint, text)'::regprocedure);
  v_pedido constant text := '''envio_demora_dias_max'', o.envio_demora_dias_max,';
  v_linea  constant text := '''cantidad'', i.quantity,';
  v_pedido_nuevo constant text := v_pedido || E'\n' || '    ''preventa_fecha'', o.preventa_fecha,';
  v_linea_nuevo  constant text := v_linea || E'\n' || '        ''preventa_fecha'', i.preventa_fecha,';
  v_huella constant text := md5(regexp_replace(v_pedido_nuevo || v_linea_nuevo, '[[:space:]]+', ' ', 'g'));
BEGIN
  IF v_huella <> 'd2dbc6dbe3b76d31e0e2288e3f4eac9f' THEN
    RAISE EXCEPTION 'Migración 170: el retoque de tienda_pedido no llegó como se probó (huella %). No se cambia nada.', v_huella;
  END IF;
  IF position('preventa_fecha' in v_def) = 0 THEN -- si ya está, se aplicó antes
    IF (length(v_def) - length(replace(v_def, v_pedido, ''))) / length(v_pedido) <> 1
       OR (length(v_def) - length(replace(v_def, v_linea, ''))) / length(v_linea) <> 1 THEN
      RAISE EXCEPTION 'tienda_pedido cambió: revisar la migración 170 a mano.';
    END IF;
    EXECUTE replace(replace(v_def, v_pedido, v_pedido_nuevo), v_linea, v_linea_nuevo);
    v_def := pg_get_functiondef('public.tienda_pedido(bigint, text)'::regprocedure);
  END IF;
  IF position(v_pedido_nuevo in v_def) = 0 OR position(v_linea_nuevo in v_def) = 0 THEN
    RAISE EXCEPTION 'Migración 170: el retoque de tienda_pedido no quedó escrito. No se cambia nada.';
  END IF;
END;
$$;

-- La compra de la tienda entra por acá: crea el pedido y, si quedó en preventa sin que el comprador haya aceptado
-- esa fecha (o una posterior), falla y no queda nada creado: ni el pedido, ni la reserva, ni el uso del cupón.
-- Cubre el caso de quien compra la última unidad a la vez que otro: su pedido pasaría a preventa sin haberlo visto.
CREATE OR REPLACE FUNCTION public.tienda_crear_pedido_aceptando(
  p_preventa_aceptada date,
  p_items jsonb,
  p_comprador jsonb,
  p_direccion jsonb,
  p_medio_pago text,
  p_subtotal numeric,
  p_envio_costo numeric,
  p_envio_demora_min integer,
  p_envio_demora_max integer,
  p_descuento numeric,
  p_cupon_id uuid,
  p_total numeric,
  p_notas text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $$
DECLARE
  v_creado jsonb;
  v_fecha  date;
BEGIN
  v_creado := public.tienda_crear_pedido(p_items, p_comprador, p_direccion, p_medio_pago, p_subtotal, p_envio_costo,
                                         p_envio_demora_min, p_envio_demora_max, p_descuento, p_cupon_id, p_total, p_notas);
  v_fecha := (v_creado ->> 'preventa_fecha')::date;
  IF v_fecha IS NOT NULL AND (p_preventa_aceptada IS NULL OR p_preventa_aceptada < v_fecha) THEN
    RAISE EXCEPTION 'PREVENTA_SIN_ACEPTAR:%', to_char(v_fecha, 'YYYY-MM-DD');
  END IF;
  RETURN v_creado;
END;
$$;
REVOKE ALL ON FUNCTION public.tienda_crear_pedido_aceptando(date, jsonb, jsonb, jsonb, text, numeric, numeric, integer, integer, numeric, uuid, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tienda_crear_pedido_aceptando(date, jsonb, jsonb, jsonb, text, numeric, numeric, integer, integer, numeric, uuid, numeric, text) TO service_role;

-- ── 6. La vista pública ──────────────────────────────────────────────────────
-- Tres columnas al final (las anteriores no se tocan):
--   preventa        se puede comprar en preventa ahora
--   preventa_fecha  desde cuándo se despacha esa preventa
--   en_camino       sin stock, sin preventa vigente y con unidades en camino que no están comprometidas
-- Nunca sale cuántas unidades hay en camino.
DO $$
DECLARE
  -- Sin el modo "lindo": esta forma, con todos los paréntesis, es la que la base garantiza que se vuelve a leer igual.
  v_def      text := pg_get_viewdef('public.tienda_productos'::regclass);
  v_ancla    constant text := E'\n   FROM (((products p\n     CROSS JOIN minimo mi)';
  v_cuenta   constant text := 'tienda_preventa_disponible(p.preventa_activa, p.preventa_fecha, p.preventa_cupo, p.stock_entrante, p.stock, p.stock_reserved)';
  v_columnas constant text :=
    E',\n    ' || v_cuenta || ' > 0 AS preventa,' ||
    E'\n    CASE WHEN ' || v_cuenta || ' > 0 THEN p.preventa_fecha END AS preventa_fecha,' ||
    E'\n    GREATEST(p.stock - COALESCE(p.stock_reserved, 0), 0) = 0 AND ' || v_cuenta || ' = 0' ||
    ' AND p.stock_entrante > GREATEST(COALESCE(p.stock_reserved, 0) - p.stock, 0) AS en_camino';
  v_huella   constant text := md5(regexp_replace(v_ancla || v_columnas, '[[:space:]]+', ' ', 'g'));
  v_opciones text;
BEGIN
  IF v_huella <> 'c9bcb7100fd8837423948887cb5f4832' THEN
    RAISE EXCEPTION 'Migración 170: el retoque de la vista no llegó como se probó (huella %). No se cambia nada.', v_huella;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tienda_productos' AND column_name = 'preventa'
  ) THEN
    RETURN; -- ya aplicada
  END IF;
  IF (length(v_def) - length(replace(v_def, v_ancla, ''))) / length(v_ancla) <> 1 THEN
    RAISE EXCEPTION 'tienda_productos cambió: revisar la migración 170 a mano.';
  END IF;
  v_def := rtrim(rtrim(v_def), ';');
  -- Reemplazar una vista le borra las opciones (security_invoker y demás): se vuelven a poner las que tenga.
  SELECT coalesce(' WITH (' || nullif(array_to_string(c.reloptions, ', '), '') || ')', '') INTO v_opciones
  FROM pg_class c WHERE c.oid = 'public.tienda_productos'::regclass;
  EXECUTE 'CREATE OR REPLACE VIEW public.tienda_productos' || v_opciones || ' AS ' || replace(v_def, v_ancla, v_columnas || v_ancla);
END;
$$;

-- ── 7. Avisos de llegada ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tienda_avisos_de_llegada (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id          integer NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  email               text NOT NULL,
  token               text NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  creado_en           timestamptz NOT NULL DEFAULT now(),
  preventa_avisada_en timestamptz,
  avisado_en          timestamptz
);
COMMENT ON TABLE public.tienda_avisos_de_llegada IS
  'Quién pidió que le avisen por correo cuando un producto se pueda comprar. Un pedido abierto por producto y correo; se cierra al avisar que hay stock (avisado_en) y se borra a los 30 días. Solo la lee el servidor.';
CREATE UNIQUE INDEX IF NOT EXISTS tienda_avisos_de_llegada_abierto ON public.tienda_avisos_de_llegada (product_id, lower(email)) WHERE avisado_en IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tienda_avisos_de_llegada_token ON public.tienda_avisos_de_llegada (token);
CREATE INDEX IF NOT EXISTS tienda_avisos_de_llegada_email ON public.tienda_avisos_de_llegada (lower(email)) WHERE avisado_en IS NULL;

ALTER TABLE public.tienda_avisos_de_llegada ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tienda_avisos_de_llegada FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.tienda_avisos_de_llegada TO service_role;

-- Anota el pedido de aviso. Devuelve anotado, ya_estaba, se_puede_comprar (hay stock: no hace falta avisar),
-- no_existe o tope (demasiados avisos abiertos con ese correo).
CREATE OR REPLACE FUNCTION public.aviso_de_llegada_pedir(p_product_id integer, p_email text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_email    text := lower(trim(coalesce(p_email, '')));
  v_stock    boolean;
  v_preventa boolean;
  v_id       uuid;
BEGIN
  IF v_email = '' THEN
    RETURN 'no_existe';
  END IF;
  SELECT t.hay_stock, t.preventa INTO v_stock, v_preventa FROM tienda_productos t WHERE t.id = p_product_id;
  IF NOT FOUND THEN
    RETURN 'no_existe';
  END IF;
  IF v_stock THEN
    RETURN 'se_puede_comprar';
  END IF;
  IF EXISTS (SELECT 1 FROM tienda_avisos_de_llegada a WHERE a.product_id = p_product_id AND lower(a.email) = v_email AND a.avisado_en IS NULL) THEN
    RETURN 'ya_estaba';
  END IF;
  IF (SELECT count(*) FROM tienda_avisos_de_llegada a WHERE lower(a.email) = v_email AND a.avisado_en IS NULL) >= 20 THEN
    RETURN 'tope';
  END IF;
  -- Quien se anota con la preventa ya abierta la está viendo: solo espera el aviso de stock.
  INSERT INTO tienda_avisos_de_llegada (product_id, email, preventa_avisada_en)
  VALUES (p_product_id, v_email, CASE WHEN v_preventa THEN now() END)
  ON CONFLICT (product_id, lower(email)) WHERE avisado_en IS NULL DO NOTHING
  RETURNING id INTO v_id;
  RETURN CASE WHEN v_id IS NULL THEN 'ya_estaba' ELSE 'anotado' END;
END;
$$;
REVOKE ALL ON FUNCTION public.aviso_de_llegada_pedir(integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aviso_de_llegada_pedir(integer, text) TO service_role;

-- Qué avisos corresponde mandar ahora: hay stock (cierra el pedido de aviso) o el producto entró en preventa (una
-- sola vez; el pedido sigue abierto para el aviso de stock). Solo productos publicados y con precio.
CREATE OR REPLACE FUNCTION public.avisos_de_llegada_pendientes(p_limite integer DEFAULT 40)
RETURNS TABLE (id uuid, tipo text, product_id integer, email text, token text, nombre text, slug text, categoria_slug text, imagen text, preventa_fecha date)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT a.id,
         CASE WHEN t.hay_stock THEN 'stock' ELSE 'preventa' END,
         a.product_id, a.email, a.token, t.nombre, t.slug, t.categoria_slug, t.imagen, t.preventa_fecha
  FROM tienda_avisos_de_llegada a
  JOIN tienda_productos t ON t.id = a.product_id
  WHERE a.avisado_en IS NULL
    AND t.precio_final_ars IS NOT NULL
    AND (t.hay_stock OR (t.preventa AND a.preventa_avisada_en IS NULL))
  ORDER BY a.creado_en, a.id
  LIMIT greatest(1, least(coalesce(p_limite, 40), 200))
$$;
REVOKE ALL ON FUNCTION public.avisos_de_llegada_pendientes(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.avisos_de_llegada_pendientes(integer) TO service_role;

-- La tarea: limpia lo viejo y, solo si hay algo para mandar, llama al servidor con una clave de un solo uso.
CREATE OR REPLACE FUNCTION public.avisos_de_llegada_correr()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_clave text;
BEGIN
  DELETE FROM tienda_avisos_de_llegada
  WHERE (avisado_en IS NOT NULL AND avisado_en < now() - interval '30 days')
     OR creado_en < now() - interval '1 year';
  IF NOT EXISTS (SELECT 1 FROM avisos_de_llegada_pendientes(1)) THEN
    RETURN false;
  END IF;
  INSERT INTO tienda_llamadas (tarea) VALUES ('llegadas') RETURNING clave INTO v_clave;
  PERFORM net.http_post(
    url := 'https://teqo.com.ar/api/tienda?modulo=llegadas&recurso=correr',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-teqo-llamada', v_clave),
    timeout_milliseconds := 60000
  );
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.avisos_de_llegada_correr() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('tienda-avisos-de-llegada', '7-59/15 * * * *', 'SELECT public.avisos_de_llegada_correr()');

-- ── 8. El panel ──────────────────────────────────────────────────────────────
-- Los productos con unidades en camino, con la preventa cargada, con preventas sin despachar o con gente esperando
-- aviso; y las compras en preventa que falta despachar. De los avisos sale solo la cantidad, nunca los correos.
CREATE OR REPLACE FUNCTION public.panel_preventa()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF lower(COALESCE(get_my_role(), '')) NOT IN ('admin', 'vendedor', 'sales') THEN
    RAISE EXCEPTION 'Solo para el panel' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'hoy', tienda_hoy(),
    'productos', COALESCE((
      SELECT jsonb_agg(to_jsonb(f) ORDER BY f.preventa_activa DESC, f.entrante DESC, f.nombre)
      FROM (
        SELECT
          p.id,
          coalesce(p.name_custom, p.name_original, p.name) AS nombre,
          p.sku,
          p.image AS imagen,
          p.publicado,
          p.stock,
          coalesce(p.stock_reserved, 0) AS reservado,
          greatest(p.stock - coalesce(p.stock_reserved, 0), 0) AS disponible,
          p.stock_entrante AS entrante,
          p.preventa_activa,
          p.preventa_fecha,
          p.preventa_cupo,
          p.preventa_motivo,
          p.preventa_cambio_en,
          tienda_preventa_disponible(p.preventa_activa, p.preventa_fecha, p.preventa_cupo, p.stock_entrante, p.stock, p.stock_reserved) AS se_pueden_vender,
          coalesce(v.unidades, 0) AS vendidas,
          coalesce(v.atrasadas, 0) AS atrasadas,
          coalesce(a.esperan, 0) AS esperan_aviso
        FROM products p
        LEFT JOIN LATERAL (
          SELECT sum(i.quantity)::integer AS unidades,
                 (sum(i.quantity) FILTER (WHERE i.preventa_fecha < tienda_hoy()))::integer AS atrasadas
          FROM order_items i
          JOIN orders o ON o.id = i.order_id
          WHERE i.product_id = p.id AND i.preventa_fecha IS NOT NULL
            AND o.origen = 'tienda' AND o.status IN ('pendiente_pago', 'pagado', 'preparando')
        ) v ON true
        LEFT JOIN LATERAL (
          SELECT count(*)::integer AS esperan FROM tienda_avisos_de_llegada n WHERE n.product_id = p.id AND n.avisado_en IS NULL
        ) a ON true
        WHERE p.active
          AND (p.stock_entrante > 0 OR p.preventa_activa OR coalesce(v.unidades, 0) > 0 OR coalesce(a.esperan, 0) > 0)
      ) f
    ), '[]'::jsonb),
    'pedidos', COALESCE((
      SELECT jsonb_agg(to_jsonb(c) ORDER BY c.preventa_fecha, c.creada_en)
      FROM (
        SELECT
          o.id,
          o.order_number AS numero,
          o.status AS estado,
          o.created_at AS creada_en,
          o.preventa_fecha,
          o.preventa_fecha < tienda_hoy() AS atrasada,
          o.comprador_nombre AS nombre,
          o.total,
          (SELECT coalesce(sum(i.quantity), 0)::integer FROM order_items i WHERE i.order_id = o.id AND i.preventa_fecha IS NOT NULL) AS unidades
        FROM orders o
        WHERE o.origen = 'tienda' AND o.preventa_fecha IS NOT NULL AND o.status IN ('pendiente_pago', 'pagado', 'preparando')
      ) c
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.panel_preventa() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.panel_preventa() TO authenticated;

-- Enciende, cambia o apaga la preventa de un producto. Para encenderla hace falta la fecha de despacho (de hoy en
-- adelante) y que AIR informe unidades en camino. Lo ya vendido conserva la fecha con la que se vendió.
CREATE OR REPLACE FUNCTION public.panel_preventa_guardar(p_product_id integer, p_activa boolean, p_fecha date DEFAULT NULL, p_cupo integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_entrante integer;
BEGIN
  IF lower(COALESCE(get_my_role(), '')) <> 'admin' THEN
    RAISE EXCEPTION 'Solo para administradores' USING ERRCODE = '42501';
  END IF;
  SELECT stock_entrante INTO v_entrante FROM products WHERE id = p_product_id AND active FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ese producto no existe o está dado de baja.';
  END IF;
  IF coalesce(p_activa, false) THEN
    IF p_fecha IS NULL THEN
      RAISE EXCEPTION 'Cargá desde qué fecha se despacha la preventa.';
    END IF;
    IF p_fecha < tienda_hoy() THEN
      RAISE EXCEPTION 'La fecha de despacho tiene que ser de hoy en adelante.';
    END IF;
    IF p_cupo IS NOT NULL AND p_cupo <= 0 THEN
      RAISE EXCEPTION 'El tope de unidades tiene que ser 1 o más, o quedar vacío.';
    END IF;
    IF coalesce(v_entrante, 0) <= 0 THEN
      RAISE EXCEPTION 'AIR no informa unidades en camino de este producto: no se puede vender en preventa.';
    END IF;
    UPDATE products
    SET preventa_activa = true, preventa_fecha = p_fecha, preventa_cupo = p_cupo, preventa_motivo = NULL, preventa_cambio_en = now()
    WHERE id = p_product_id;
  ELSE
    UPDATE products
    SET preventa_activa = false, preventa_motivo = 'panel', preventa_cambio_en = now()
    WHERE id = p_product_id AND preventa_activa;
  END IF;
  RETURN (
    SELECT jsonb_build_object('id', p.id, 'preventa_activa', p.preventa_activa, 'preventa_fecha', p.preventa_fecha, 'preventa_cupo', p.preventa_cupo)
    FROM products p WHERE p.id = p_product_id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.panel_preventa_guardar(integer, boolean, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.panel_preventa_guardar(integer, boolean, date, integer) TO authenticated;

-- ── 9. Comprobación ──────────────────────────────────────────────────────────
-- Esta migración se pega a mano en la base real. El bloque compara lo que quedó con lo que se probó (el texto de cada
-- función y cómo corre, los permisos, las columnas, los índices y la tarea) y usa lo que se puede usar sin dejar nada
-- escrito. Si algo no coincide falla, y con él toda la migración: no queda nada aplicado a medias.
DO $$
DECLARE
  v_real   text;
  v_huella text;
  v_compra record;
  v_otra   record;
  v_dato   jsonb;
  v_manana constant date := public.tienda_hoy() + 1;
BEGIN
  -- Las funciones: el texto (sin contar espacios ni saltos de línea, que no cambian lo que hace), el lenguaje, lo
  -- que reciben y devuelven, con qué permisos corren y su search_path.
  SELECT string_agg(
           f.firma || ' ' || md5(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g')) || ' ' || l.lanname::text || ' ' || pg_get_function_result(p.oid) || ' [' || pg_get_function_arguments(p.oid) || '] '
             || p.prosecdef::text || ' ' || p.provolatile::text || ' ' || coalesce(array_to_string(p.proconfig, ','), '-'),
           E'\n' ORDER BY f.firma COLLATE "C")
    INTO v_real
  FROM (VALUES
    ('public.tienda_hoy()'),
    ('public.tienda_preventa_disponible(boolean,date,integer,integer,integer,integer)'),
    ('public.tienda_preventa_del_producto(integer)'),
    ('public.tienda_preventa_de(integer[])'),
    ('public.tienda_pasar_entrantes(integer[])'),
    ('public.tienda_marcar_preventa(bigint,jsonb)'),
    ('public.tienda_crear_pedido_aceptando(date,jsonb,jsonb,jsonb,text,numeric,numeric,integer,integer,numeric,uuid,numeric,text)'),
    ('public.aviso_de_llegada_pedir(integer,text)'),
    ('public.avisos_de_llegada_pendientes(integer)'),
    ('public.avisos_de_llegada_correr()'),
    ('public.panel_preventa()'),
    ('public.panel_preventa_guardar(integer,boolean,date,integer)')
  ) AS f(firma)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(f.firma)
  LEFT JOIN pg_language l ON l.oid = p.prolang;
  v_huella := md5(coalesce(v_real, ''));
  IF v_huella <> '64b8807f15bb0cab51d290b642096c0a' THEN
    RAISE EXCEPTION 'Migración 170: las funciones no quedaron como se probaron (huella %). No se cambia nada. %', v_huella, v_real;
  END IF;

  -- Quién puede llamarlas. Donde dice NULL no se mira: depende de los permisos por defecto de cada base.
  SELECT string_agg(f.firma, ', ') INTO v_real
  FROM (VALUES
    ('public.tienda_hoy()', true, true, true),
    ('public.tienda_preventa_disponible(boolean,date,integer,integer,integer,integer)', true, true, true),
    ('public.tienda_preventa_del_producto(integer)', false, false, true),
    ('public.tienda_preventa_de(integer[])', false, false, true),
    ('public.tienda_pasar_entrantes(integer[])', false, false, true),
    ('public.tienda_marcar_preventa(bigint,jsonb)', false, false, true),
    ('public.tienda_crear_pedido_aceptando(date,jsonb,jsonb,jsonb,text,numeric,numeric,integer,integer,numeric,uuid,numeric,text)', false, false, true),
    ('public.aviso_de_llegada_pedir(integer,text)', false, false, true),
    ('public.avisos_de_llegada_pendientes(integer)', false, false, true),
    ('public.avisos_de_llegada_correr()', false, false, NULL),
    ('public.panel_preventa()', false, true, NULL),
    ('public.panel_preventa_guardar(integer,boolean,date,integer)', false, true, NULL)
  ) AS f(firma, anonimo, con_sesion, servidor)
  WHERE has_function_privilege('anon', f.firma, 'EXECUTE') IS DISTINCT FROM f.anonimo
     OR has_function_privilege('authenticated', f.firma, 'EXECUTE') IS DISTINCT FROM f.con_sesion
     OR (f.servidor IS NOT NULL AND has_function_privilege('service_role', f.firma, 'EXECUTE') IS DISTINCT FROM f.servidor);
  IF v_real IS NOT NULL THEN
    RAISE EXCEPTION 'Migración 170: permisos distintos de los probados en %. No se cambia nada.', v_real;
  END IF;

  -- Las columnas nuevas, con su tipo y su valor por defecto; las tres de la vista tienen que ser las últimas.
  SELECT string_agg(
           c.table_name::text || '.' || c.column_name::text || ' ' || c.data_type::text || ' ' || c.is_nullable::text || ' '
             || coalesce(translate(c.column_default::text, '() ', ''), '-'),
           E'\n' ORDER BY (c.table_name::text || '.' || c.column_name::text) COLLATE "C")
    INTO v_real
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND ((c.table_name = 'product_suppliers' AND c.column_name = 'stock_entrante')
      OR (c.table_name = 'products' AND c.column_name IN ('stock_entrante', 'preventa_activa', 'preventa_fecha', 'preventa_cupo', 'preventa_motivo', 'preventa_cambio_en'))
      OR (c.table_name IN ('orders', 'order_items') AND c.column_name = 'preventa_fecha')
      OR c.table_name = 'tienda_avisos_de_llegada'
      OR (c.table_name = 'tienda_productos' AND c.column_name IN ('preventa', 'preventa_fecha', 'en_camino')));
  v_huella := md5(coalesce(v_real, ''));
  IF v_huella <> 'ae49044e76b339b29973ef55d8046c59' THEN
    RAISE EXCEPTION 'Migración 170: las columnas no quedaron como se probaron (huella %). No se cambia nada. %', v_huella, v_real;
  END IF;
  IF (SELECT array_agg(u.column_name::text ORDER BY u.ordinal_position)
      FROM (SELECT c.column_name, c.ordinal_position
            FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.table_name = 'tienda_productos'
            ORDER BY c.ordinal_position DESC LIMIT 3) u) IS DISTINCT FROM ARRAY['preventa', 'preventa_fecha', 'en_camino'] THEN
    RAISE EXCEPTION 'Migración 170: las columnas de preventa no quedaron al final de la vista. No se cambia nada.';
  END IF;

  -- Las restricciones y los índices. Sin paréntesis ni espacios, que es lo único que cambia entre versiones.
  SELECT string_agg(x.cual, E'\n' ORDER BY x.cual COLLATE "C") INTO v_real
  FROM (
    SELECT r.conname::text || ' ' || translate(pg_get_constraintdef(r.oid), '() ', '') AS cual
    FROM pg_constraint r
    WHERE (r.conrelid = 'public.products'::regclass AND r.conname IN ('products_preventa_con_fecha', 'products_preventa_cupo_positivo'))
       OR (r.conrelid = 'public.tienda_avisos_de_llegada'::regclass AND r.contype = 'p')
    UNION ALL
    SELECT translate(pg_get_indexdef(i.indexrelid), '() ', '')
    FROM pg_index i
    WHERE i.indrelid = 'public.tienda_avisos_de_llegada'::regclass
  ) x;
  v_huella := md5(coalesce(v_real, ''));
  IF v_huella <> 'a85d62da268d43435c047dcbd374b817' THEN
    RAISE EXCEPTION 'Migración 170: las restricciones o los índices no quedaron como se probaron (huella %). No se cambia nada. %', v_huella, v_real;
  END IF;

  -- La tabla de avisos: atada al producto, con seguridad por fila y cerrada a todos menos al servidor.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint r
                 WHERE r.conrelid = 'public.tienda_avisos_de_llegada'::regclass AND r.contype = 'f'
                   AND r.confrelid = 'public.products'::regclass AND r.confdeltype = 'c')
     OR NOT (SELECT k.relrowsecurity FROM pg_class k WHERE k.oid = 'public.tienda_avisos_de_llegada'::regclass)
     OR has_table_privilege('anon', 'public.tienda_avisos_de_llegada', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR has_table_privilege('authenticated', 'public.tienda_avisos_de_llegada', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR NOT has_table_privilege('service_role', 'public.tienda_avisos_de_llegada', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.tienda_avisos_de_llegada', 'INSERT')
     OR NOT has_table_privilege('service_role', 'public.tienda_avisos_de_llegada', 'UPDATE')
     OR NOT has_table_privilege('service_role', 'public.tienda_avisos_de_llegada', 'DELETE') THEN
    RAISE EXCEPTION 'Migración 170: la tabla de avisos de llegada no quedó atada al producto y cerrada al público. No se cambia nada.';
  END IF;

  -- La tarea programada.
  IF (SELECT count(*) FROM cron.job j
      WHERE j.jobname = 'tienda-avisos-de-llegada' AND j.schedule = '7-59/15 * * * *'
        AND j.command = 'SELECT public.avisos_de_llegada_correr()' AND j.active) <> 1 THEN
    RAISE EXCEPTION 'Migración 170: la tarea de los avisos de llegada no quedó programada. No se cambia nada.';
  END IF;

  -- Lo que se puede usar sin dejar nada escrito. La cuenta de la preventa, con casos conocidos:
  IF public.tienda_preventa_disponible(true, v_manana, NULL, 5, 0, 2) IS DISTINCT FROM 3
     OR public.tienda_preventa_disponible(true, v_manana, 2, 5, 0, 1) IS DISTINCT FROM 1
     OR public.tienda_preventa_disponible(true, v_manana, NULL, 5, 3, 1) IS DISTINCT FROM 0
     OR public.tienda_preventa_disponible(false, v_manana, NULL, 5, 0, 0) IS DISTINCT FROM 0
     OR public.tienda_preventa_disponible(true, v_manana - 2, NULL, 5, 0, 0) IS DISTINCT FROM 0
     OR public.tienda_preventa_disponible(true, NULL, NULL, 5, 0, 0) IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Migración 170: la cuenta de la preventa no da lo esperado. No se cambia nada.';
  END IF;
  -- La vista responde y sus columnas nuevas no se contradicen.
  IF EXISTS (
    SELECT 1
    FROM (SELECT t.hay_stock, t.preventa, t.preventa_fecha, t.en_camino FROM public.tienda_productos t LIMIT 50) m
    WHERE m.preventa IS NULL OR m.en_camino IS NULL
       OR (m.preventa AND (m.hay_stock OR m.en_camino OR m.preventa_fecha IS NULL))
       OR (NOT m.preventa AND m.preventa_fecha IS NOT NULL)
       OR (m.en_camino AND m.hay_stock)
  ) THEN
    RAISE EXCEPTION 'Migración 170: la vista da columnas de preventa que se contradicen. No se cambia nada.';
  END IF;
  -- Las funciones que leen, la que pasa los entrantes (sin entrantes cargados no cambia nada) y el buscador.
  PERFORM * FROM public.tienda_preventa_de(ARRAY(SELECT p.id FROM public.products p ORDER BY p.id LIMIT 50));
  PERFORM public.tienda_preventa_del_producto((SELECT min(p.id) FROM public.products p));
  PERFORM * FROM public.avisos_de_llegada_pendientes(1);
  PERFORM public.tienda_pasar_entrantes();
  IF public.aviso_de_llegada_pedir(-1, 'nadie@ejemplo.com') IS DISTINCT FROM 'no_existe'
     OR public.tienda_marcar_preventa(-1) IS NOT NULL THEN
    RAISE EXCEPTION 'Migración 170: el pedido de aviso o la marca de preventa no responden como se probó. No se cambia nada.';
  END IF;
  IF to_regprocedure('public.tienda_buscar(text,integer)') IS NOT NULL THEN
    PERFORM * FROM public.tienda_buscar('notebook', 1);
  END IF;
  -- Las columnas nuevas cambian la fila de la vista. Si alguna otra función devuelve esa fila, se vuelve a crear tal
  -- cual está para que la base la revise contra la fila nueva; las que no son SQL no se pueden revisar así.
  FOR v_otra IN
    SELECT p.oid, p.oid::regprocedure::text AS firma, l.lanname::text AS lenguaje
    FROM pg_proc p
    JOIN pg_language l ON l.oid = p.prolang
    WHERE p.prorettype = 'public.tienda_productos'::regtype
      AND p.oid IS DISTINCT FROM to_regprocedure('public.tienda_buscar(text,integer)')
  LOOP
    IF v_otra.lenguaje <> 'sql' THEN
      RAISE EXCEPTION 'Migración 170: % devuelve la fila de la vista y no se puede revisar sola. No se cambia nada.', v_otra.firma;
    END IF;
    EXECUTE pg_get_functiondef(v_otra.oid);
  END LOOP;
  -- La compra que ve el comprador trae la fecha, en el pedido y en cada línea.
  SELECT o.id, o.token_acceso INTO v_compra
  FROM public.orders o
  WHERE o.origen = 'tienda' AND o.token_acceso IS NOT NULL
  ORDER BY o.id DESC LIMIT 1;
  IF FOUND THEN
    v_dato := public.tienda_pedido(v_compra.id, v_compra.token_acceso);
    IF v_dato IS NULL OR NOT (v_dato ? 'preventa_fecha')
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_dato -> 'items') l WHERE NOT (l.value ? 'preventa_fecha')) THEN
      RAISE EXCEPTION 'Migración 170: la compra pública no trae la fecha de la preventa. No se cambia nada.';
    END IF;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
