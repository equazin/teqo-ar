-- =============================================================================
-- 166 · Pedidos del panel aunque falte stock
-- Pedido de Nico del 22/12/2026: desde el panel (Cargar un pedido y Editar pedido) se puede vender lo que no tiene
-- stock en el depósito que informa el mayorista (AIR informa solo Rosario; Teqo le compra al entrar el pedido). El
-- panel avisa qué falta antes y después de guardar. El checkout público sigue igual: tienda_crear_pedido no cambia.
--   · tienda_crear_pedido_panel: como tienda_crear_pedido, sin el freno de stock. Solo la llama el servidor del panel.
--   · tienda_editar_pedido: sin el freno de stock (solo la usa el panel).
--   · La reserva se anota igual (stock_reserved), así la tienda no vende dos veces lo que ya se prometió.
-- Idempotente.
-- =============================================================================

CREATE OR REPLACE FUNCTION tienda_crear_pedido_panel(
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
SET search_path = public
AS $$
DECLARE
  v_numero      text;
  v_id          bigint;
  v_token       text;
  v_item        jsonb;
  v_producto_id integer;
  v_cantidad    integer;
  v_reservado   integer;
  v_nombre      text;
  v_direccion   text;
  v_productos   integer := 0;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'El pedido no tiene productos.';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    CONTINUE WHEN nullif(v_item->>'servicio_id', '') IS NOT NULL;
    v_productos   := v_productos + 1;
    v_producto_id := (v_item->>'product_id')::integer;
    v_cantidad    := (v_item->>'quantity')::integer;
    SELECT coalesce(stock_reserved, 0), coalesce(name_custom, name_original, name)
      INTO v_reservado, v_nombre
      FROM products WHERE id = v_producto_id AND active = true FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Un producto del pedido ya no está en la tienda.';
    END IF;
    -- Sin control de stock: lo decide el administrador (el servidor le avisa qué falta).
    IF v_cantidad <= 0 THEN
      RAISE EXCEPTION 'La cantidad de "%" tiene que ser 1 o más.', v_nombre;
    END IF;
    UPDATE products SET stock_reserved = v_reservado + v_cantidad WHERE id = v_producto_id;
  END LOOP;

  IF v_productos = 0 THEN
    RAISE EXCEPTION 'El pedido no tiene productos.';
  END IF;

  v_numero := 'ORD-' || lpad(nextval('order_number_seq')::text, 4, '0');
  v_token  := encode(gen_random_bytes(24), 'hex');
  v_direccion := concat_ws(', ',
    nullif(concat_ws(' ', p_direccion->>'calle', p_direccion->>'numero', p_direccion->>'piso'), ''),
    nullif(p_direccion->>'localidad', ''),
    nullif(p_direccion->>'provincia', ''),
    nullif('CP ' || (p_direccion->>'codigo_postal'), 'CP ')
  );

  INSERT INTO orders (
    client_id, products, total, subtotal, status, order_number,
    payment_method, shipping_type, shipping_address, direccion_envio, shipping_cost,
    envio_demora_dias_min, envio_demora_dias_max,
    notes, coupon_id, discount_amount,
    comprador_email, comprador_nombre, comprador_telefono, comprador_documento,
    token_acceso, origen, created_at
  ) VALUES (
    NULL, p_items, p_total, p_subtotal, 'pendiente_pago', v_numero,
    p_medio_pago, 'envio', v_direccion, p_direccion, p_envio_costo,
    p_envio_demora_min, p_envio_demora_max,
    p_notas, p_cupon_id, coalesce(p_descuento, 0),
    lower(trim(p_comprador->>'email')), p_comprador->>'nombre', p_comprador->>'telefono', nullif(p_comprador->>'documento', ''),
    v_token, 'tienda', now()
  )
  RETURNING id INTO v_id;

  INSERT INTO order_items (
    order_id, product_id, servicio_id, name, sku, quantity,
    cost_price, unit_price, total_price, margin, iva_rate,
    precio_final, costo_pesos, dolar, costo_moneda, created_at
  )
  SELECT
    v_id,
    CASE WHEN nullif(item->>'servicio_id', '') IS NULL THEN (item->>'product_id')::integer END,
    nullif(item->>'servicio_id', '')::uuid,
    coalesce(item->>'name', 'Producto'),
    item->>'sku',
    greatest(1, (item->>'quantity')::integer),
    (item->>'cost_price')::numeric,
    coalesce((item->>'unit_price')::numeric, 0),
    coalesce((item->>'total_price')::numeric, 0),
    (item->>'margin')::numeric,
    coalesce((item->>'iva_rate')::numeric, 21),
    (item->>'precio_final')::numeric,
    (item->>'costo_pesos')::numeric,
    (item->>'dolar')::numeric,
    item->>'costo_moneda',
    now()
  FROM jsonb_array_elements(p_items) AS item;

  IF p_cupon_id IS NOT NULL THEN
    UPDATE coupons SET used_count = coalesce(used_count, 0) + 1 WHERE id = p_cupon_id;
    INSERT INTO coupon_usage (coupon_id, order_id, client_id, discount_amount, used_at)
    VALUES (p_cupon_id, v_id, NULL, coalesce(p_descuento, 0), now());
  END IF;

  RETURN jsonb_build_object('id', v_id, 'numero', v_numero, 'token', v_token);
END;
$$;

REVOKE ALL ON FUNCTION tienda_crear_pedido_panel(jsonb, jsonb, jsonb, text, numeric, numeric, integer, integer, numeric, uuid, numeric, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION tienda_crear_pedido_panel(jsonb, jsonb, jsonb, text, numeric, numeric, integer, integer, numeric, uuid, numeric, text) TO service_role;

CREATE OR REPLACE FUNCTION tienda_editar_pedido(
  p_order_id bigint,
  p_items jsonb,
  p_comprador jsonb,
  p_direccion jsonb,
  p_medio_pago text,
  p_subtotal numeric,
  p_envio_costo numeric,
  p_envio_demora_min integer,
  p_envio_demora_max integer,
  p_descuento numeric,
  p_total numeric,
  p_notas text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_estado      text;
  v_origen      text;
  v_numero      text;
  v_item        jsonb;
  v_producto_id integer;
  v_cantidad    integer;
  v_reservado   integer;
  v_nombre      text;
  v_direccion   text;
  v_productos   integer := 0;
  v_cancelados  integer;
BEGIN
  SELECT status, origen, order_number INTO v_estado, v_origen, v_numero FROM orders WHERE id = p_order_id FOR UPDATE;
  IF v_estado IS NULL OR v_origen IS DISTINCT FROM 'tienda' THEN
    RAISE EXCEPTION 'No existe esa compra de la tienda.';
  END IF;
  IF v_estado <> 'pendiente_pago' THEN
    RAISE EXCEPTION 'Solo se edita un pedido pendiente de pago: este está "%".', v_estado;
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'El pedido no tiene productos.';
  END IF;

  -- Lo que reservaba el pedido vuelve al stock antes de reservar lo nuevo.
  PERFORM tienda_liberar_reserva(p_order_id);

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    CONTINUE WHEN nullif(v_item->>'servicio_id', '') IS NOT NULL;
    v_productos   := v_productos + 1;
    v_producto_id := (v_item->>'product_id')::integer;
    v_cantidad    := (v_item->>'quantity')::integer;
    SELECT coalesce(stock_reserved, 0), coalesce(name_custom, name_original, name)
      INTO v_reservado, v_nombre
      FROM products WHERE id = v_producto_id AND active = true FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Un producto del pedido ya no está en la tienda.';
    END IF;
    -- Desde el panel se puede vender sin stock en el depósito del mayorista (se le compra al entrar el pedido): el
    -- servidor avisa qué falta. La reserva igual se anota, para que la tienda no lo venda dos veces.
    IF v_cantidad <= 0 THEN
      RAISE EXCEPTION 'La cantidad de "%" tiene que ser 1 o más.', v_nombre;
    END IF;
    UPDATE products SET stock_reserved = v_reservado + v_cantidad WHERE id = v_producto_id;
  END LOOP;

  IF v_productos = 0 THEN
    RAISE EXCEPTION 'El pedido no tiene productos.';
  END IF;

  v_direccion := concat_ws(', ',
    nullif(concat_ws(' ', p_direccion->>'calle', p_direccion->>'numero', p_direccion->>'piso'), ''),
    nullif(p_direccion->>'localidad', ''),
    nullif(p_direccion->>'provincia', ''),
    nullif('CP ' || (p_direccion->>'codigo_postal'), 'CP ')
  );

  UPDATE orders SET
    products              = p_items,
    total                 = p_total,
    subtotal              = p_subtotal,
    payment_method        = p_medio_pago,
    shipping_address      = v_direccion,
    direccion_envio       = p_direccion,
    shipping_cost         = p_envio_costo,
    envio_demora_dias_min = p_envio_demora_min,
    envio_demora_dias_max = p_envio_demora_max,
    notes                 = p_notas,
    discount_amount       = coalesce(p_descuento, 0),
    comprador_email       = lower(trim(p_comprador->>'email')),
    comprador_nombre      = p_comprador->>'nombre',
    comprador_telefono    = p_comprador->>'telefono',
    comprador_documento   = nullif(p_comprador->>'documento', '')
  WHERE id = p_order_id;

  DELETE FROM order_items WHERE order_id = p_order_id;
  INSERT INTO order_items (
    order_id, product_id, servicio_id, name, sku, quantity,
    cost_price, unit_price, total_price, margin, iva_rate,
    precio_final, costo_pesos, dolar, costo_moneda, created_at
  )
  SELECT
    p_order_id,
    CASE WHEN nullif(item->>'servicio_id', '') IS NULL THEN (item->>'product_id')::integer END,
    nullif(item->>'servicio_id', '')::uuid,
    coalesce(item->>'name', 'Producto'),
    item->>'sku',
    greatest(1, (item->>'quantity')::integer),
    (item->>'cost_price')::numeric,
    coalesce((item->>'unit_price')::numeric, 0),
    coalesce((item->>'total_price')::numeric, 0),
    (item->>'margin')::numeric,
    coalesce((item->>'iva_rate')::numeric, 21),
    (item->>'precio_final')::numeric,
    (item->>'costo_pesos')::numeric,
    (item->>'dolar')::numeric,
    item->>'costo_moneda',
    now()
  FROM jsonb_array_elements(p_items) AS item;

  -- Los enlaces de pago armados con el monto anterior ya no valen.
  UPDATE pagos SET estado = 'cancelado', nota = concat_ws(' · ', nota, 'Pedido editado desde el panel'), actualizado_en = now()
  WHERE order_id = p_order_id AND estado = 'pendiente';
  GET DIAGNOSTICS v_cancelados = ROW_COUNT;

  RETURN jsonb_build_object('id', p_order_id, 'numero', v_numero, 'pagos_cancelados', v_cancelados);
END;
$$;

REVOKE ALL ON FUNCTION tienda_editar_pedido(bigint, jsonb, jsonb, jsonb, text, numeric, numeric, integer, integer, numeric, numeric, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION tienda_editar_pedido(bigint, jsonb, jsonb, jsonb, text, numeric, numeric, integer, integer, numeric, numeric, text) TO service_role;
