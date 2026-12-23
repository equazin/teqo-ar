-- =============================================================================
-- 178 · Programa de creadores
-- Cada creador tiene un código. Una compra de la tienda hecha con su código le suma, a su elección, crédito para
-- comprar en Teqo o una comisión en efectivo que se liquida por mes. Se cuenta sobre lo pagado en productos (sin el
-- envío ni los servicios, y después del descuento del cupón, si hubo). Queda pendiente hasta que la compra se entrega
-- y pasa el plazo de arrepentimiento; se anula si la compra se cancela, se reintegra o hay un arrepentimiento abierto.
--
-- Es un programa aparte de Puntos Teqo: no usa sus vencimientos, su mínimo ni su tope, ni sus bases (punto 13 de
-- los términos). El crédito se usa como en Puntos: se canjea por un cupón personal ya activo en la cuenta del
-- creador, y si el cupón vence sin usarse, el crédito vuelve.
--
-- El creador entra a su cuenta de la tienda con el email que tiene cargado en el panel y ve sus números en
-- Mi cuenta › Creadores. Todo se calcula acá: el navegador solo muestra.
-- =============================================================================

-- ── Reglas generales (panel › Marketing › Creadores) ─────────────────────────
INSERT INTO public.tienda_configuracion (clave, valor, descripcion) VALUES (
  'programa_de_creadores',
  '{"activo": true, "porcentaje_credito": 3, "porcentaje_comision": 2, "dias_de_espera": 10, "dias_del_cupon": 90}'::jsonb,
  'Creadores: porcentajes por defecto para crédito y comisión, días de espera desde la entrega y días para usar el cupón del crédito.'
) ON CONFLICT (clave) DO NOTHING;

CREATE OR REPLACE FUNCTION public.creadores_config()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $function$
  SELECT jsonb_build_object(
    'activo',              COALESCE((v->>'activo')::boolean, false),
    'porcentaje_credito',  LEAST(GREATEST(COALESCE(NULLIF(v->>'porcentaje_credito', '')::numeric, 3), 0), 50),
    'porcentaje_comision', LEAST(GREATEST(COALESCE(NULLIF(v->>'porcentaje_comision', '')::numeric, 2), 0), 50),
    'dias_de_espera',      LEAST(GREATEST(COALESCE(NULLIF(v->>'dias_de_espera', '')::int, 10), 0), 90),
    'dias_del_cupon',      LEAST(GREATEST(COALESCE(NULLIF(v->>'dias_del_cupon', '')::int, 90), 1), 365)
  )
  FROM (SELECT COALESCE((SELECT valor FROM public.tienda_configuracion WHERE clave = 'programa_de_creadores'), '{}'::jsonb) AS v) c;
$function$;

-- ── Creadores ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.creadores (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre              text NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 80),
  -- El email con el que entra a su cuenta de la tienda: ahí ve su sección.
  email               text NOT NULL CHECK (email = lower(email) AND email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' AND length(email) <= 320),
  codigo              text NOT NULL CHECK (codigo ~ '^[A-Z0-9]{3,20}$'),
  -- Lo que elige el creador para las compras que entran desde ese momento.
  modalidad           text NOT NULL DEFAULT 'credito' CHECK (modalidad IN ('credito', 'comision')),
  porcentaje_credito  numeric(5,2) NOT NULL DEFAULT 3 CHECK (porcentaje_credito >= 0 AND porcentaje_credito <= 50),
  porcentaje_comision numeric(5,2) NOT NULL DEFAULT 2 CHECK (porcentaje_comision >= 0 AND porcentaje_comision <= 50),
  activo              boolean NOT NULL DEFAULT true,
  notas               text CHECK (notas IS NULL OR length(notas) <= 500),
  creado_en           timestamptz NOT NULL DEFAULT now(),
  actualizado_en      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS creadores_codigo_unico ON public.creadores (codigo);
CREATE UNIQUE INDEX IF NOT EXISTS creadores_email_unico ON public.creadores (email);

ALTER TABLE public.creadores ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS creadores_panel ON public.creadores;
CREATE POLICY creadores_panel ON public.creadores FOR SELECT TO authenticated
  USING (lower(COALESCE(public.get_my_role(), '')) = 'admin');

-- ── La compra guarda el creador, la modalidad y el porcentaje del momento ────
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS creador_id uuid REFERENCES public.creadores(id) ON DELETE RESTRICT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS creador_modalidad text CHECK (creador_modalidad IS NULL OR creador_modalidad IN ('credito', 'comision'));
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS creador_porcentaje numeric(5,2) CHECK (creador_porcentaje IS NULL OR (creador_porcentaje >= 0 AND creador_porcentaje <= 50));
CREATE INDEX IF NOT EXISTS idx_orders_creador ON public.orders (creador_id) WHERE creador_id IS NOT NULL;

-- ── Canjes de crédito por un cupón personal ──────────────────────────────────
CREATE TABLE IF NOT EXISTS public.creadores_canjes (
  id         bigserial PRIMARY KEY,
  creador_id uuid NOT NULL REFERENCES public.creadores(id) ON DELETE RESTRICT,
  cupon_id   uuid NOT NULL UNIQUE REFERENCES public.coupons(id) ON DELETE RESTRICT,
  monto      numeric(12,2) NOT NULL CHECK (monto > 0),
  creado_por uuid,
  creado_en  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_creadores_canjes_creador ON public.creadores_canjes (creador_id, creado_en DESC);
ALTER TABLE public.creadores_canjes ENABLE ROW LEVEL SECURITY;

-- ── Pagos de la comisión, uno por creador y mes ──────────────────────────────
CREATE TABLE IF NOT EXISTS public.creadores_pagos (
  id         bigserial PRIMARY KEY,
  creador_id uuid NOT NULL REFERENCES public.creadores(id) ON DELETE RESTRICT,
  periodo    date NOT NULL CHECK (periodo = date_trunc('month', periodo)::date),
  monto      numeric(12,2) NOT NULL,
  nota       text CHECK (nota IS NULL OR length(nota) <= 300),
  pagado_por uuid,
  pagado_en  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT creadores_un_pago_por_mes UNIQUE (creador_id, periodo)
);
ALTER TABLE public.creadores_pagos ENABLE ROW LEVEL SECURITY;

-- ── Las compras con código, con su estado y lo que suma cada una ─────────────
-- pendiente: pagada y todavía sin entregar, dentro del plazo de espera o con un arrepentimiento abierto.
-- disponible: entregada y pasado el plazo. anulada: cancelada o reintegrada después de pagar.
-- Las que nunca se pagaron (pendientes de pago, vencidas o canceladas sin pagar) no aparecen.
CREATE OR REPLACE FUNCTION public.creadores_ventas(p_creador uuid DEFAULT NULL)
RETURNS TABLE (
  creador_id       uuid,
  order_id         bigint,
  numero           text,
  fecha            timestamptz,
  estado           text,
  modalidad        text,
  porcentaje       numeric,
  base             numeric,
  monto            numeric,
  disponible_desde timestamptz,
  mes              date
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $function$
  WITH c AS (SELECT public.creadores_config() AS cfg),
  o AS (
    SELECT o.*
    FROM public.orders o
    WHERE o.creador_id IS NOT NULL
      AND (p_creador IS NULL OR o.creador_id = p_creador)
      AND o.origen = 'tienda'
      AND (o.status IN ('pagado', 'preparando', 'enviado', 'entregado')
           OR (o.status IN ('cancelado', 'reintegrado') AND o.pagado_en IS NOT NULL))
  ),
  montos AS (
    SELECT o.id,
           COALESCE(sum(COALESCE(oi.precio_final, 0) * COALESCE(oi.quantity, 0)), 0) AS bruto,
           COALESCE(sum(COALESCE(oi.precio_final, 0) * COALESCE(oi.quantity, 0)) FILTER (WHERE oi.product_id IS NOT NULL), 0) AS productos
    FROM o LEFT JOIN public.order_items oi ON oi.order_id = o.id
    GROUP BY o.id
  ),
  calculado AS (
    SELECT o.creador_id, o.id AS order_id, o.order_number AS numero, o.created_at AS fecha, o.status,
           COALESCE(o.creador_modalidad, 'credito') AS modalidad,
           COALESCE(o.creador_porcentaje, 0) AS porcentaje,
           -- El descuento del cupón baja la base en la misma proporción; el envío y los servicios no suman.
           round(m.productos * GREATEST(1 - COALESCE(o.discount_amount, 0) / NULLIF(m.bruto, 0), 0), 2) AS base,
           CASE WHEN o.entregado_en IS NOT NULL
                THEN o.entregado_en + make_interval(days => (SELECT (cfg->>'dias_de_espera')::int FROM c)) END AS libera,
           EXISTS (SELECT 1 FROM public.arrepentimientos a WHERE a.order_id = o.id AND a.estado IN ('recibido', 'en_proceso')) AS arrepentimiento
    FROM o JOIN montos m ON m.id = o.id
  )
  SELECT k.creador_id, k.order_id, k.numero, k.fecha,
         CASE
           WHEN k.status IN ('cancelado', 'reintegrado') THEN 'anulada'
           WHEN k.status = 'entregado' AND k.libera <= now() AND NOT k.arrepentimiento THEN 'disponible'
           ELSE 'pendiente'
         END AS estado,
         k.modalidad, k.porcentaje, COALESCE(k.base, 0) AS base,
         round(COALESCE(k.base, 0) * k.porcentaje / 100, 2) AS monto,
         k.libera AS disponible_desde,
         CASE WHEN k.libera IS NOT NULL THEN date_trunc('month', k.libera AT TIME ZONE 'America/Argentina/Buenos_Aires')::date END AS mes
  FROM calculado k;
$function$;

-- Un canje gasta crédito mientras su cupón está usado o todavía vigente; si venció sin usarse, el crédito vuelve.
CREATE OR REPLACE FUNCTION public.creadores_credito_gastado(p_creador uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $function$
  SELECT COALESCE(sum(k.monto), 0)
  FROM public.creadores_canjes k
  JOIN public.coupons cp ON cp.id = k.cupon_id
  WHERE k.creador_id = p_creador
    AND (COALESCE(cp.used_count, 0) > 0 OR ((cp.expires_at IS NULL OR cp.expires_at > now()) AND cp.is_active IS NOT FALSE));
$function$;

-- Los números de un creador: crédito, comisión, meses y pagos.
CREATE OR REPLACE FUNCTION public.creadores_resumen_de(p_creador uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $function$
  WITH v AS (SELECT * FROM public.creadores_ventas(p_creador)),
  pagos AS (SELECT * FROM public.creadores_pagos WHERE creador_id = p_creador),
  t AS (
    SELECT
      COALESCE((SELECT sum(monto) FROM v WHERE modalidad = 'credito' AND estado = 'disponible'), 0) AS credito_ganado,
      COALESCE((SELECT sum(monto) FROM v WHERE modalidad = 'credito' AND estado = 'pendiente'), 0) AS credito_pendiente,
      public.creadores_credito_gastado(p_creador) AS credito_gastado,
      COALESCE((SELECT sum(monto) FROM v WHERE modalidad = 'comision' AND estado = 'disponible'), 0) AS comision_ganada,
      COALESCE((SELECT sum(monto) FROM v WHERE modalidad = 'comision' AND estado = 'pendiente'), 0) AS comision_pendiente,
      COALESCE((SELECT sum(monto) FROM pagos), 0) AS comision_pagada,
      (SELECT count(*) FROM v WHERE estado <> 'anulada') AS compras,
      COALESCE((SELECT sum(base) FROM v WHERE estado <> 'anulada'), 0) AS vendido
  )
  SELECT jsonb_build_object(
    'compras', t.compras,
    'vendido', t.vendido,
    'credito_disponible', GREATEST(t.credito_ganado - t.credito_gastado, 0),
    'credito_a_descontar', GREATEST(t.credito_gastado - t.credito_ganado, 0),
    'credito_pendiente', t.credito_pendiente,
    'credito_usado', t.credito_gastado,
    'comision_pendiente', t.comision_pendiente,
    'comision_ganada', t.comision_ganada,
    'comision_pagada', t.comision_pagada,
    'comision_a_pagar', t.comision_ganada - t.comision_pagada,
    'proxima_liberacion', (SELECT min(disponible_desde) FROM v WHERE estado = 'pendiente' AND disponible_desde > now()),
    -- Un mes por fila: lo que generó la comisión que se liberó ese mes y si ya se pagó.
    'meses', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'mes', m.mes,
          'generado', m.generado,
          'pagado', p.monto,
          'pagado_en', p.pagado_en,
          'nota', p.nota,
          'cerrado', m.mes < date_trunc('month', now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
        ) ORDER BY m.mes DESC)
      FROM (
        SELECT mes, sum(monto) AS generado FROM v WHERE modalidad = 'comision' AND estado = 'disponible' GROUP BY mes
        UNION
        SELECT periodo, 0 FROM pagos WHERE periodo NOT IN (SELECT mes FROM v WHERE modalidad = 'comision' AND estado = 'disponible')
      ) m
      LEFT JOIN pagos p ON p.periodo = m.mes
    ), '[]'::jsonb)
  )
  FROM t;
$function$;

-- Lo interno no se llama desde afuera: lo usan las funciones del creador, del panel y del checkout.
REVOKE ALL ON FUNCTION public.creadores_ventas(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.creadores_credito_gastado(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.creadores_resumen_de(uuid) FROM PUBLIC, anon, authenticated;

-- ── Lo público: el nombre del creador de un código, para mostrarlo al cargarlo en el checkout ──
CREATE OR REPLACE FUNCTION public.tienda_creador_por_codigo(p_codigo text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $function$
  SELECT jsonb_build_object('codigo', cr.codigo, 'nombre', cr.nombre)
  FROM public.creadores cr
  WHERE cr.codigo = upper(trim(COALESCE(p_codigo, ''))) AND cr.activo AND (public.creadores_config()->>'activo')::boolean;
$function$;
GRANT EXECUTE ON FUNCTION public.tienda_creador_por_codigo(text) TO anon, authenticated;

-- ── Lo del creador (con la sesión del email confirmado) ──────────────────────
CREATE OR REPLACE FUNCTION public.creadores_de_la_sesion()
RETURNS public.creadores LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $function$
  SELECT cr.* FROM public.creadores cr WHERE cr.email = public.tienda_email_de_la_sesion() AND auth.uid() IS NOT NULL;
$function$;
REVOKE ALL ON FUNCTION public.creadores_de_la_sesion() FROM PUBLIC, anon, authenticated;

-- null si el email de la sesión no es de un creador: la cuenta no muestra la sección.
CREATE OR REPLACE FUNCTION public.tienda_mi_programa_de_creador()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $function$
DECLARE
  cr  public.creadores := public.creadores_de_la_sesion();
  cfg jsonb := public.creadores_config();
BEGIN
  IF cr.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'creador', jsonb_build_object(
      'nombre', cr.nombre, 'codigo', cr.codigo, 'modalidad', cr.modalidad, 'activo', cr.activo AND (cfg->>'activo')::boolean,
      'porcentaje_credito', cr.porcentaje_credito, 'porcentaje_comision', cr.porcentaje_comision
    ),
    'programa', jsonb_build_object('dias_de_espera', (cfg->>'dias_de_espera')::int, 'dias_del_cupon', (cfg->>'dias_del_cupon')::int),
    'resumen', public.creadores_resumen_de(cr.id),
    -- Sin datos del comprador: fecha, número, estado y lo que sumó.
    'compras', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'numero', v.numero, 'fecha', v.fecha, 'estado', v.estado, 'modalidad', v.modalidad, 'porcentaje', v.porcentaje,
          'base', v.base, 'monto', v.monto, 'disponible_desde', v.disponible_desde
        ) ORDER BY v.fecha DESC)
      FROM (SELECT * FROM public.creadores_ventas(cr.id) ORDER BY fecha DESC LIMIT 200) v
    ), '[]'::jsonb),
    'canjes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'codigo', cp.code, 'monto', k.monto, 'fecha', k.creado_en, 'vence_en', cp.expires_at,
          'usado', COALESCE(cp.used_count, 0) > 0,
          'vencido', COALESCE(cp.used_count, 0) = 0 AND cp.expires_at IS NOT NULL AND cp.expires_at <= now()
        ) ORDER BY k.creado_en DESC)
      FROM public.creadores_canjes k JOIN public.coupons cp ON cp.id = k.cupon_id
      WHERE k.creador_id = cr.id
    ), '[]'::jsonb)
  );
END;
$function$;
GRANT EXECUTE ON FUNCTION public.tienda_mi_programa_de_creador() TO authenticated;

-- Crédito o comisión: vale para las compras que entren desde ahora.
CREATE OR REPLACE FUNCTION public.tienda_elegir_modalidad_de_creador(p_modalidad text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $function$
DECLARE
  cr public.creadores := public.creadores_de_la_sesion();
BEGIN
  IF cr.id IS NULL THEN
    RAISE EXCEPTION 'Entrá con el email de creador para cambiar esto.' USING ERRCODE = 'P0001';
  END IF;
  IF p_modalidad IS NULL OR p_modalidad NOT IN ('credito', 'comision') THEN
    RAISE EXCEPTION 'Elegí crédito o comisión.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.creadores SET modalidad = p_modalidad, actualizado_en = now() WHERE id = cr.id;
  RETURN public.tienda_mi_programa_de_creador();
END;
$function$;
GRANT EXECUTE ON FUNCTION public.tienda_elegir_modalidad_de_creador(text) TO authenticated;

-- Canjear crédito: crea un cupón personal de monto fijo, de un uso y ya activo en la cuenta. Sin mínimo de compra
-- ni tope: puede cubrir toda la compra (el checkout nunca descuenta más que los productos). Un bloqueo por creador
-- evita que dos pestañas gasten el mismo crédito.
CREATE OR REPLACE FUNCTION public.tienda_canjear_credito_de_creador(p_monto numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $function$
DECLARE
  cr         public.creadores := public.creadores_de_la_sesion();
  cfg        jsonb := public.creadores_config();
  v_email    text := public.tienda_email_de_la_sesion();
  v_monto    numeric := round(COALESCE(p_monto, 0), 0);
  v_saldo    numeric;
  v_codigo   text;
  v_cupon    uuid;
  v_vence    timestamptz;
  v_alfabeto text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
BEGIN
  IF cr.id IS NULL OR v_email IS NULL THEN
    RAISE EXCEPTION 'Entrá con el email de creador para usar tu crédito.' USING ERRCODE = 'P0001';
  END IF;
  IF v_monto < 1 THEN
    RAISE EXCEPTION 'Indicá cuánto crédito querés usar.' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('creador:' || cr.id::text));
  v_saldo := (public.creadores_resumen_de(cr.id)->>'credito_disponible')::numeric;
  IF v_monto > floor(v_saldo) THEN
    RAISE EXCEPTION 'Tenés $ % de crédito disponible.', replace(to_char(floor(GREATEST(v_saldo, 0)), 'FM999,999,990'), ',', '.') USING ERRCODE = 'P0001';
  END IF;

  v_vence := now() + make_interval(days => (cfg->>'dias_del_cupon')::int);
  LOOP
    SELECT 'TC-' || string_agg(substr(v_alfabeto, 1 + (get_byte(r.b, i) % length(v_alfabeto)), 1), '' ORDER BY i)
      INTO v_codigo
      FROM (SELECT gen_random_bytes(8) AS b) r, generate_series(0, 7) AS i;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.coupons WHERE code = v_codigo);
  END LOOP;

  INSERT INTO public.coupons (
    code, discount_type, discount_value, min_purchase, max_discount, max_uses, used_count, expires_at,
    client_id, is_active, email_destino, activado_en
  ) VALUES (
    v_codigo, 'fixed', v_monto, NULL, NULL, 1, 0, v_vence, auth.uid(), true, v_email, now()
  ) RETURNING id INTO v_cupon;

  INSERT INTO public.creadores_canjes (creador_id, cupon_id, monto, creado_por) VALUES (cr.id, v_cupon, v_monto, auth.uid());

  RETURN jsonb_build_object('codigo', v_codigo, 'valor', v_monto, 'vence_en', v_vence);
END;
$function$;
GRANT EXECUTE ON FUNCTION public.tienda_canjear_credito_de_creador(numeric) TO authenticated;

-- ── Panel (solo administradores) ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.tienda_creadores_panel()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $function$
BEGIN
  IF NOT public.puntos_es_admin() THEN
    RAISE EXCEPTION 'Solo para administradores.' USING ERRCODE = 'P0001';
  END IF;
  RETURN jsonb_build_object(
    'configuracion', public.creadores_config(),
    'creadores', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'id', cr.id, 'nombre', cr.nombre, 'email', cr.email, 'codigo', cr.codigo, 'modalidad', cr.modalidad,
          'porcentaje_credito', cr.porcentaje_credito, 'porcentaje_comision', cr.porcentaje_comision,
          'activo', cr.activo, 'notas', cr.notas, 'creado_en', cr.creado_en,
          -- Si ya tiene una cuenta confirmada en la tienda con ese email (si no, todavía no ve su sección).
          'tiene_cuenta', EXISTS (SELECT 1 FROM auth.users u WHERE lower(u.email) = cr.email AND u.email_confirmed_at IS NOT NULL),
          'resumen', public.creadores_resumen_de(cr.id)
        ) ORDER BY cr.activo DESC, cr.nombre)
      FROM public.creadores cr
    ), '[]'::jsonb)
  );
END;
$function$;
GRANT EXECUTE ON FUNCTION public.tienda_creadores_panel() TO authenticated;

CREATE OR REPLACE FUNCTION public.tienda_creadores_guardar_configuracion(p_valor jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $function$
DECLARE
  v jsonb;
BEGIN
  IF NOT public.puntos_es_admin() THEN
    RAISE EXCEPTION 'Solo para administradores.' USING ERRCODE = 'P0001';
  END IF;
  v := jsonb_build_object(
    'activo', COALESCE((p_valor->>'activo')::boolean, false),
    'porcentaje_credito', LEAST(GREATEST(COALESCE((p_valor->>'porcentaje_credito')::numeric, 3), 0), 50),
    'porcentaje_comision', LEAST(GREATEST(COALESCE((p_valor->>'porcentaje_comision')::numeric, 2), 0), 50),
    'dias_de_espera', LEAST(GREATEST(COALESCE((p_valor->>'dias_de_espera')::int, 10), 0), 90),
    'dias_del_cupon', LEAST(GREATEST(COALESCE((p_valor->>'dias_del_cupon')::int, 90), 1), 365)
  );
  INSERT INTO public.tienda_configuracion (clave, valor, descripcion, actualizado_en, actualizado_por)
  VALUES ('programa_de_creadores', v, 'Creadores: porcentajes por defecto para crédito y comisión, días de espera desde la entrega y días para usar el cupón del crédito.', now(), auth.uid())
  ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_en = now(), actualizado_por = auth.uid();
  RETURN public.creadores_config();
END;
$function$;
GRANT EXECUTE ON FUNCTION public.tienda_creadores_guardar_configuracion(jsonb) TO authenticated;

-- Crear (sin id) o cambiar (con id) un creador. Los porcentajes que no vienen toman los del programa.
CREATE OR REPLACE FUNCTION public.tienda_guardar_creador(p_creador jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $function$
DECLARE
  cfg        jsonb := public.creadores_config();
  v_id       uuid := NULLIF(p_creador->>'id', '')::uuid;
  v_nombre   text := trim(COALESCE(p_creador->>'nombre', ''));
  v_email    text := lower(trim(COALESCE(p_creador->>'email', '')));
  v_codigo   text := upper(trim(COALESCE(p_creador->>'codigo', '')));
  v_modal    text := COALESCE(NULLIF(p_creador->>'modalidad', ''), 'credito');
  v_credito  numeric := COALESCE(NULLIF(p_creador->>'porcentaje_credito', '')::numeric, (cfg->>'porcentaje_credito')::numeric);
  v_comision numeric := COALESCE(NULLIF(p_creador->>'porcentaje_comision', '')::numeric, (cfg->>'porcentaje_comision')::numeric);
  v_activo   boolean := COALESCE((p_creador->>'activo')::boolean, true);
  v_notas    text := NULLIF(left(trim(COALESCE(p_creador->>'notas', '')), 500), '');
BEGIN
  IF NOT public.puntos_es_admin() THEN
    RAISE EXCEPTION 'Solo para administradores.' USING ERRCODE = 'P0001';
  END IF;
  IF length(v_nombre) < 1 OR length(v_nombre) > 80 THEN
    RAISE EXCEPTION 'Escribí el nombre del creador.' USING ERRCODE = 'P0001';
  END IF;
  IF v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' THEN
    RAISE EXCEPTION 'Revisá el email del creador.' USING ERRCODE = 'P0001';
  END IF;
  IF v_codigo !~ '^[A-Z0-9]{3,20}$' THEN
    RAISE EXCEPTION 'El código lleva de 3 a 20 letras o números, sin espacios.' USING ERRCODE = 'P0001';
  END IF;
  IF v_modal NOT IN ('credito', 'comision') THEN
    RAISE EXCEPTION 'Elegí crédito o comisión.' USING ERRCODE = 'P0001';
  END IF;
  IF v_credito < 0 OR v_credito > 50 OR v_comision < 0 OR v_comision > 50 THEN
    RAISE EXCEPTION 'Los porcentajes van de 0 a 50.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.creadores WHERE codigo = v_codigo AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'Ese código ya es de otro creador.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.creadores WHERE email = v_email AND id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'Ese email ya es de otro creador.' USING ERRCODE = 'P0001';
  END IF;
  -- Un código igual a un cupón confundiría al comprador.
  IF EXISTS (SELECT 1 FROM public.coupons WHERE upper(code) = v_codigo) THEN
    RAISE EXCEPTION 'Ya hay un cupón con ese código: elegí otro.' USING ERRCODE = 'P0001';
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.creadores (nombre, email, codigo, modalidad, porcentaje_credito, porcentaje_comision, activo, notas)
    VALUES (v_nombre, v_email, v_codigo, v_modal, v_credito, v_comision, v_activo, v_notas)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.creadores SET
      nombre = v_nombre, email = v_email, codigo = v_codigo, modalidad = v_modal,
      porcentaje_credito = v_credito, porcentaje_comision = v_comision, activo = v_activo, notas = v_notas,
      actualizado_en = now()
    WHERE id = v_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No existe ese creador.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN public.tienda_creadores_panel();
END;
$function$;
GRANT EXECUTE ON FUNCTION public.tienda_guardar_creador(jsonb) TO authenticated;

-- Las compras de un creador, con el número y el estado del pedido para buscarlo en Ventas.
CREATE OR REPLACE FUNCTION public.tienda_compras_de_creador(p_creador uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $function$
BEGIN
  IF NOT public.puntos_es_admin() THEN
    RAISE EXCEPTION 'Solo para administradores.' USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
        'order_id', v.order_id, 'numero', v.numero, 'fecha', v.fecha, 'estado', v.estado, 'modalidad', v.modalidad,
        'porcentaje', v.porcentaje, 'base', v.base, 'monto', v.monto, 'disponible_desde', v.disponible_desde
      ) ORDER BY v.fecha DESC)
    FROM (SELECT * FROM public.creadores_ventas(p_creador) ORDER BY fecha DESC LIMIT 500) v
  ), '[]'::jsonb);
END;
$function$;
GRANT EXECUTE ON FUNCTION public.tienda_compras_de_creador(uuid) TO authenticated;

-- Marcar pagada la comisión de un mes cerrado: guarda lo que generó ese mes en ese momento.
CREATE OR REPLACE FUNCTION public.tienda_marcar_pago_de_creador(p_creador uuid, p_mes date, p_nota text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $function$
DECLARE
  v_mes   date := date_trunc('month', p_mes)::date;
  v_monto numeric;
BEGIN
  IF NOT public.puntos_es_admin() THEN
    RAISE EXCEPTION 'Solo para administradores.' USING ERRCODE = 'P0001';
  END IF;
  IF v_mes IS NULL OR v_mes >= date_trunc('month', now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date THEN
    RAISE EXCEPTION 'Solo se paga un mes ya cerrado.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('creador:' || p_creador::text));
  IF EXISTS (SELECT 1 FROM public.creadores_pagos WHERE creador_id = p_creador AND periodo = v_mes) THEN
    RAISE EXCEPTION 'Ese mes ya está marcado como pagado.' USING ERRCODE = 'P0001';
  END IF;
  SELECT COALESCE(sum(monto), 0) INTO v_monto
  FROM public.creadores_ventas(p_creador) WHERE modalidad = 'comision' AND estado = 'disponible' AND mes = v_mes;
  IF v_monto <= 0 THEN
    RAISE EXCEPTION 'Ese mes no tiene comisión para pagar.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.creadores_pagos (creador_id, periodo, monto, nota, pagado_por)
  VALUES (p_creador, v_mes, v_monto, NULLIF(left(trim(COALESCE(p_nota, '')), 300), ''), auth.uid());
  RETURN public.tienda_creadores_panel();
END;
$function$;
GRANT EXECUTE ON FUNCTION public.tienda_marcar_pago_de_creador(uuid, date, text) TO authenticated;

-- Por si se marcó por error.
CREATE OR REPLACE FUNCTION public.tienda_deshacer_pago_de_creador(p_creador uuid, p_mes date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $function$
BEGIN
  IF NOT public.puntos_es_admin() THEN
    RAISE EXCEPTION 'Solo para administradores.' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM public.creadores_pagos WHERE creador_id = p_creador AND periodo = date_trunc('month', p_mes)::date;
  RETURN public.tienda_creadores_panel();
END;
$function$;
GRANT EXECUTE ON FUNCTION public.tienda_deshacer_pago_de_creador(uuid, date) TO authenticated;

-- Las funciones del panel y del creador no se llaman sin sesión.
REVOKE ALL ON FUNCTION public.tienda_mi_programa_de_creador() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tienda_elegir_modalidad_de_creador(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tienda_canjear_credito_de_creador(numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tienda_creadores_panel() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tienda_creadores_guardar_configuracion(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tienda_guardar_creador(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tienda_compras_de_creador(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tienda_marcar_pago_de_creador(uuid, date, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tienda_deshacer_pago_de_creador(uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.creadores_config() FROM PUBLIC, anon, authenticated;
