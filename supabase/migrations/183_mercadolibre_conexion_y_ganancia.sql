-- =============================================================================
-- 183 · Mercado Libre: conexión y ganancia (etapa 1 de docs/plan-mercadolibre.md)
-- Pedido de Nico: vender por Mercado Libre los productos de AIR, con el stock de Rosario, y ver en el panel cuánto
-- deja cada uno después de los costos de publicar y vender. Esta etapa es de solo lectura: vincula la cuenta, lee los
-- cargos y hace la cuenta. No publica ni cambia nada en Mercado Libre.
--
--   · mercadolibre_cuenta: la cuenta vinculada, una sola fila. Los tokens de acceso y de renovación van cifrados con
--     AES-256-GCM (api/_shared/cifrado.ts); la clave vive solo en una variable de entorno de Vercel. Es la excepción
--     a "secretos solo en variables de entorno" (decisión 14 del plan): el token de renovación cambia en cada uso y
--     tiene que durar entre una llamada y la siguiente.
--   · mercadolibre_intentos: cada pedido de vincular. Hace que el state de la autorización sirva una sola vez y que
--     Ajustes pueda decir por qué falló, con un código propio y nunca con un texto de Mercado Libre.
--   · mercadolibre_ajustes: una sola fila. Ganancia objetivo (20) y mínima (10), impuestos estimados, embalaje y
--     publicidad_pct, el porcentaje del precio que se piensa gastar en publicidad (agregado de Nico del 30/12/2026;
--     arranca en 0 y se carga a mano). No van en tienda_configuracion: la lee todo el equipo y cada cambio ahí
--     recalcula los precios de la tienda (migración 108).
--   · mercadolibre_productos: por producto, lo que se eligió para Mercado Libre (categoría, modelo, tipo de
--     publicación, cuotas y precio) y la última lectura de cargos, con lo que se mandó y lo que volvió. No van en
--     products.specs: specs sale por la vista pública tienda_productos.
--   · Las cuatro tablas son solo para el servidor: RLS activado, sin políticas, sin permisos para anon ni
--     authenticated. El panel pasa siempre por /api/tienda?modulo=mercadolibre, que exige administrador.
--   · product_suppliers suma stock_por_deposito, impuesto_interno e impuesto_interno_alicuota. Los escribe la lectura
--     de AIR. En nulo quieren decir "falta leer AIR": Mercado Libre no publica stock ni calcula ganancia con esa fila.
--   · El token de renovación es de un solo uso. Como cada llamada del servidor a la base es una transacción aparte,
--     la renovación se hace por turno: mercadolibre_tomar_turno reclama 30 segundos y devuelve un identificador;
--     guardar el par nuevo, soltar el turno o marcar la cuenta caída exigen ese identificador.
--   · mercadolibre_mantener_correr: una vez por día pg_cron llama a la tienda (pg_net) con una clave de un solo uso,
--     como recordatorios (155). Mantiene viva la conexión; no se suma ningún cron de Vercel.
--   · Las funciones que llama el servidor son SECURITY INVOKER: corren con service_role, que ya tiene permiso sobre
--     las tablas, y así un REVOKE olvidado no abre nada. La única con permisos elevados es la de pg_cron.
--   · Se comprueba sola al final: si anon o authenticated pueden leer una de las tablas o ejecutar una de las
--     funciones, falla entera y no cambia nada.
-- Se aplica ANTES de publicar el código que la usa. La tienda publicada sigue igual con esta migración aplicada.
-- pg_cron no viaja en la copia de la base: después de restaurar hay que volver a programar tienda-mercadolibre.
-- Idempotente.
-- =============================================================================

-- Si otra operación tiene tomada product_suppliers (una lectura de AIR, por ejemplo), la migración no se queda
-- esperando con la tienda frenada detrás: a los 8 segundos falla y no cambia nada. Y las funciones SQL se revisan al
-- crearlas.
SET LOCAL lock_timeout = '8s';
SET LOCAL check_function_bodies = on;

CREATE EXTENSION IF NOT EXISTS pg_net;

-- ── 1. La cuenta vinculada ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mercadolibre_cuenta (
  -- Una sola fila: la tienda vende con una sola cuenta.
  id                   smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  vendedor_id          text NOT NULL CHECK (vendedor_id ~ '^[0-9]{1,20}$'),
  apodo                text NOT NULL CHECK (char_length(apodo) BETWEEN 1 AND 120),
  sitio                text NOT NULL CHECK (sitio = 'MLA'),
  -- Lo que deja api/_shared/cifrado.ts: "v1:<vector>:<sello>:<cifrado>". El CHECK no deja guardar un token sin cifrar.
  acceso_cifrado       text NOT NULL CHECK (acceso_cifrado ~ '^v[0-9]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$'),
  renovacion_cifrada   text NOT NULL CHECK (renovacion_cifrada ~ '^v[0-9]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$'),
  acceso_vence_en      timestamptz NOT NULL,
  -- Nulo hasta la primera renovación. Mercado Libre da de baja el permiso tras 4 meses sin uso.
  renovada_en          timestamptz,
  -- Los permisos (scope) que devolvió Mercado Libre, separados por espacios.
  permisos             text CHECK (permisos IS NULL OR char_length(permisos) <= 500),
  vinculada_por        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  vinculada_en         timestamptz NOT NULL DEFAULT now(),
  -- caida: hay que vincular de nuevo. aplicacion_bloqueada: el problema es de la aplicación y vincular no lo arregla.
  estado               text NOT NULL DEFAULT 'vinculada' CHECK (estado IN ('vinculada', 'caida', 'aplicacion_bloqueada')),
  -- Un código propio (por ejemplo invalid_grant), nunca el mensaje de Mercado Libre.
  estado_motivo        text CHECK (estado_motivo IS NULL OR estado_motivo ~ '^[a-z0-9_]{1,60}$'),
  estado_en            timestamptz NOT NULL DEFAULT now(),
  reputacion           jsonb CHECK (reputacion IS NULL OR jsonb_typeof(reputacion) = 'object'),
  reputacion_leida_en  timestamptz,
  -- La logística de Mercado Envíos que Mercado Libre le asignó a la cuenta (drop_off, xd_drop_off...). No se elige
  -- por API. Sin ella no se cotiza ningún producto.
  modalidad_de_envio   text CHECK (modalidad_de_envio IS NULL OR modalidad_de_envio ~ '^[a-z0-9_]{1,40}$'),
  modalidad_leida_en   timestamptz,
  -- El turno de renovación: quién lo tiene y hasta cuándo. Nulos si nadie está renovando.
  renovando_hasta      timestamptz,
  turno_de_renovacion  uuid,
  actualizado_en       timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.mercadolibre_cuenta IS 'La cuenta de Mercado Libre vinculada (una sola fila). Los tokens van cifrados con AES-256-GCM; la clave vive solo en Vercel. Solo la lee y la escribe el servidor.';
COMMENT ON COLUMN public.mercadolibre_cuenta.acceso_cifrado IS 'Token de acceso cifrado (api/_shared/cifrado.ts). Nunca sale en una respuesta ni en un registro.';
COMMENT ON COLUMN public.mercadolibre_cuenta.renovacion_cifrada IS 'Token de renovación cifrado. Es de un solo uso: cada renovación trae uno nuevo y solo vale el último.';
COMMENT ON COLUMN public.mercadolibre_cuenta.turno_de_renovacion IS 'Identificador del turno de renovación en curso (mercadolibre_tomar_turno). Solo quien lo tiene guarda el par nuevo.';

ALTER TABLE public.mercadolibre_cuenta ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mercadolibre_cuenta FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mercadolibre_cuenta TO service_role;

-- ── 2. Los pedidos de vincular ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mercadolibre_intentos (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- El valor al azar que viaja en el state y en la cookie: 32 bytes en base64url.
  valor      text NOT NULL UNIQUE CHECK (valor ~ '^[A-Za-z0-9_-]{43}$'),
  usuario_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  creado_en  timestamptz NOT NULL DEFAULT now(),
  vence_en   timestamptz NOT NULL,
  usado_en   timestamptz,
  -- Cómo terminó, con un código propio (vinculada, sin_codigo, otro_usuario...). Nunca un texto de Mercado Libre.
  resultado  text CHECK (resultado IS NULL OR resultado ~ '^[a-z0-9_]{1,40}$')
);

CREATE INDEX IF NOT EXISTS idx_mercadolibre_intentos_creado ON public.mercadolibre_intentos (creado_en DESC);

COMMENT ON TABLE public.mercadolibre_intentos IS 'Cada pedido de vincular la cuenta de Mercado Libre: sirve una sola vez (mercadolibre_usar_intento) y guarda cómo terminó. Se borran a los 30 días.';

ALTER TABLE public.mercadolibre_intentos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mercadolibre_intentos FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mercadolibre_intentos TO service_role;

-- ── 3. Los ajustes ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mercadolibre_ajustes (
  id                      smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- Sobre el ingreso (el precio, o el precio sin IVA según el criterio fiscal). Decisión de Nico: 20 y 10.
  ganancia_objetivo_pct   numeric(5,2) NOT NULL DEFAULT 20 CHECK (ganancia_objetivo_pct >= 0 AND ganancia_objetivo_pct < 100),
  ganancia_minima_pct     numeric(5,2) NOT NULL DEFAULT 10 CHECK (ganancia_minima_pct >= 0),
  -- clasica es gold_special y premium es gold_pro. Cada producto puede elegir el suyo.
  tipo_de_publicacion     text NOT NULL DEFAULT 'clasica' CHECK (tipo_de_publicacion IN ('clasica', 'premium')),
  -- Unidades que no se ofrecen, por si AIR vendió algo entre una lectura y la siguiente.
  unidades_de_seguridad   integer NOT NULL DEFAULT 1 CHECK (unidades_de_seguridad BETWEEN 0 AND 1000),
  -- Con un dato de AIR más viejo que esto, el stock publicable es cero. [A CONFIRMAR] por Nico (decisión 9 del plan).
  -- Los fines de semana no hay lecturas entre las 18 y las 9: un tope menor a 16 horas dejaría todo en cero cada noche.
  antiguedad_maxima_horas integer NOT NULL DEFAULT 24 CHECK (antiguedad_maxima_horas BETWEEN 1 AND 168),
  -- El depósito de AIR donde se retira: solo Rosario (decisión de Nico).
  sucursal_de_retiro      text NOT NULL DEFAULT 'ros' CHECK (sucursal_de_retiro IN ('ros', 'lug', 'cba', 'mza')),
  -- con_iva: todo en importes finales. sin_iva: sin el IVA del producto ni el de los cargos. [A CONFIRMAR CON EL CONTADOR]
  criterio_fiscal         text NOT NULL DEFAULT 'con_iva' CHECK (criterio_fiscal IN ('con_iva', 'sin_iva')),
  -- Estimaciones cargadas a mano, en porcentaje del precio de venta. [A CONFIRMAR CON EL CONTADOR]
  iibb_pct                numeric(5,2) NOT NULL DEFAULT 0 CHECK (iibb_pct >= 0 AND iibb_pct <= 100),
  otros_impuestos_pct     numeric(5,2) NOT NULL DEFAULT 0 CHECK (otros_impuestos_pct >= 0 AND otros_impuestos_pct <= 100),
  -- Costo de embalaje por venta, en pesos y como se paga.
  embalaje_ars            numeric(14,2) NOT NULL DEFAULT 0 CHECK (embalaje_ars >= 0),
  -- Porcentaje del precio de venta que se piensa gastar en publicidad de Mercado Libre. La cuenta lo resta como un
  -- costo más, en su propio renglón.
  publicidad_pct          numeric(5,2) NOT NULL DEFAULT 0 CHECK (publicidad_pct >= 0 AND publicidad_pct <= 100),
  actualizado_en          timestamptz NOT NULL DEFAULT now(),
  actualizado_por         uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT mercadolibre_ajustes_minima_hasta_el_objetivo CHECK (ganancia_minima_pct <= ganancia_objetivo_pct)
);

COMMENT ON TABLE public.mercadolibre_ajustes IS 'Ajustes de Mercado Libre (una sola fila): ganancia objetivo y mínima, impuestos estimados, embalaje y publicidad. Solo el servidor; el panel pasa por el módulo, que exige administrador.';
COMMENT ON COLUMN public.mercadolibre_ajustes.publicidad_pct IS 'Porcentaje del precio de venta que se piensa gastar en publicidad de Mercado Libre. Arranca en 0 y se carga a mano.';

ALTER TABLE public.mercadolibre_ajustes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mercadolibre_ajustes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mercadolibre_ajustes TO service_role;

INSERT INTO public.mercadolibre_ajustes (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ── 4. Lo de cada producto ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mercadolibre_productos (
  product_id          integer PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  categoria_id        text CHECK (categoria_id IS NULL OR categoria_id ~ '^MLA[0-9]{1,12}$'),
  categoria_nombre    text CHECK (categoria_nombre IS NULL OR char_length(categoria_nombre) <= 200),
  -- El producto no tiene un campo de modelo: lo confirma una persona acá.
  modelo              text CHECK (modelo IS NULL OR char_length(modelo) BETWEEN 1 AND 120),
  -- Nulos: valen el tipo de los ajustes y la opción de cuotas por defecto de ese tipo.
  tipo_de_publicacion text CHECK (tipo_de_publicacion IS NULL OR tipo_de_publicacion IN ('clasica', 'premium')),
  opcion_de_cuotas    text CHECK (opcion_de_cuotas IS NULL OR opcion_de_cuotas IN ('sin_cuotas', 'interes_bajo', 'cuotas_3', 'cuotas_6', 'cuotas_9', 'cuotas_12')),
  -- El precio de venta en Mercado Libre, final con IVA. Es aparte del de la tienda y no toca precio_final_ars.
  precio_ars          numeric(14,2) CHECK (precio_ars IS NULL OR precio_ars > 0),
  -- La última lectura de cargos que salió bien: lo que volvió...
  lectura_en          timestamptz,
  lectura_precio_ars  numeric(14,2) CHECK (lectura_precio_ars IS NULL OR lectura_precio_ars > 0),
  cargo_ars           numeric(14,2) CHECK (cargo_ars IS NULL OR cargo_ars >= 0),
  cargo_detalle       jsonb,
  envio_ars           numeric(14,2) CHECK (envio_ars IS NULL OR envio_ars > 0),
  peso_facturable_g   integer CHECK (peso_facturable_g IS NULL OR peso_facturable_g > 0),
  -- ...y lo que se mandó (la cuenta, precio, categoría, tipo, cuotas, modalidad, peso y medidas, envío gratis,
  -- dólar): sin eso no se puede saber por qué cambió un cargo.
  lectura_pedido      jsonb CHECK (lectura_pedido IS NULL OR jsonb_typeof(lectura_pedido) = 'object'),
  -- El último intento que falló, con un mensaje propio. Una lectura que sale bien lo borra.
  lectura_error       text CHECK (lectura_error IS NULL OR char_length(lectura_error) <= 500),
  lectura_error_en    timestamptz,
  -- El último precio sugerido con su lectura entera, si se buscó con otro precio ya elegido: así no pisa la lectura de
  -- ese precio, que es la única que hay. Al elegir el sugerido, o al borrar el precio, pasa a las columnas de arriba.
  sugerencia          jsonb CHECK (sugerencia IS NULL OR jsonb_typeof(sugerencia) = 'object'),
  actualizado_en      timestamptz NOT NULL DEFAULT now(),
  actualizado_por     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- La opción de cuotas tiene que ser del tipo de publicación elegido, y no va sin tipo. (El IS NOT NULL hace
  -- falta: comparar contra un tipo nulo da nulo, y un CHECK deja pasar el nulo.)
  CONSTRAINT mercadolibre_productos_cuotas_del_tipo CHECK (
    opcion_de_cuotas IS NULL
    OR (tipo_de_publicacion IS NOT NULL AND (
      (tipo_de_publicacion = 'clasica' AND opcion_de_cuotas IN ('sin_cuotas', 'interes_bajo'))
      OR (tipo_de_publicacion = 'premium' AND opcion_de_cuotas IN ('cuotas_3', 'cuotas_6', 'cuotas_9', 'cuotas_12'))
    ))
  ),
  -- La lectura va entera o no va.
  CONSTRAINT mercadolibre_productos_lectura_entera CHECK (
    (lectura_en IS NULL AND lectura_precio_ars IS NULL AND cargo_ars IS NULL AND envio_ars IS NULL AND peso_facturable_g IS NULL AND lectura_pedido IS NULL)
    OR (lectura_en IS NOT NULL AND lectura_precio_ars IS NOT NULL AND cargo_ars IS NOT NULL AND envio_ars IS NOT NULL AND peso_facturable_g IS NOT NULL AND lectura_pedido IS NOT NULL)
  )
);

COMMENT ON TABLE public.mercadolibre_productos IS 'Lo que cada producto de AIR tiene elegido para Mercado Libre (categoría, modelo, tipo de publicación, cuotas, precio) y su última lectura de cargos. Solo el servidor.';
COMMENT ON COLUMN public.mercadolibre_productos.precio_ars IS 'Precio de venta en Mercado Libre, final con IVA. No es el precio de la tienda.';
COMMENT ON COLUMN public.mercadolibre_productos.sugerencia IS 'El último precio sugerido con su lectura de cargos, si se buscó con otro precio ya elegido. Nulo: no hay, o ya es la lectura del producto.';
COMMENT ON COLUMN public.mercadolibre_productos.lectura_pedido IS 'Con qué se le pidió a Mercado Libre la última lectura: la cuenta, precio, categoría, tipo, cuotas, modalidad, peso, medidas, envío gratis y dólar.';

ALTER TABLE public.mercadolibre_productos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mercadolibre_productos FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mercadolibre_productos TO service_role;

-- ── 5. Lo que hace falta guardar de cada lectura de AIR ──────────────────────
-- stock_available es la suma de los depósitos elegidos para la tienda y el costo se guarda con el impuesto interno
-- ya sumado: Mercado Libre necesita Rosario por separado y el interno aparte.
ALTER TABLE public.product_suppliers ADD COLUMN IF NOT EXISTS stock_por_deposito jsonb
  CHECK (stock_por_deposito IS NULL OR jsonb_typeof(stock_por_deposito) = 'object');
ALTER TABLE public.product_suppliers ADD COLUMN IF NOT EXISTS impuesto_interno numeric(14,4)
  CHECK (impuesto_interno IS NULL OR impuesto_interno >= 0);
ALTER TABLE public.product_suppliers ADD COLUMN IF NOT EXISTS impuesto_interno_alicuota numeric(6,2)
  CHECK (impuesto_interno_alicuota IS NULL OR impuesto_interno_alicuota >= 0);

COMMENT ON COLUMN public.product_suppliers.stock_por_deposito IS 'Lo disponible en cada depósito del mayorista según su última lectura, por ejemplo {"ros": 3, "lug": 0, "cba": 1, "mza": 0}. Nulo: falta leer. Lo escribe la lectura de AIR; una edición a mano del stock no lo cambia, salvo que cambie el código del artículo: ahí vuelve a nulo.';
COMMENT ON COLUMN public.product_suppliers.impuesto_interno IS 'El impuesto interno que ya está sumado en source_cost_price, en la misma moneda. Nulo: falta leer.';
COMMENT ON COLUMN public.product_suppliers.impuesto_interno_alicuota IS 'La alícuota del impuesto interno que informa el mayorista, en porcentaje. Nulo: falta leer.';

-- ── 6. El turno de renovación ────────────────────────────────────────────────
-- Dos pedidos a la vez no pueden gastar el mismo token de renovación. Quien quiere renovar pide el turno: lo consigue
-- solo si nadie lo tiene (o si al otro se le venció) y la cuenta no está caída. Devuelve la fila como está en ese
-- momento, para que quien renueva use el token de renovación vigente y no uno que leyó antes. Sin turno, no devuelve
-- ninguna fila: hay que esperar y releer.
CREATE OR REPLACE FUNCTION public.mercadolibre_tomar_turno()
RETURNS TABLE (turno uuid, acceso_cifrado text, renovacion_cifrada text, acceso_vence_en timestamptz, estado text)
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  UPDATE mercadolibre_cuenta c
  SET renovando_hasta = now() + interval '30 seconds',
      turno_de_renovacion = gen_random_uuid()
  WHERE c.id = 1
    AND c.estado <> 'caida'
    AND (c.renovando_hasta IS NULL OR c.renovando_hasta <= now())
  RETURNING c.turno_de_renovacion, c.acceso_cifrado, c.renovacion_cifrada, c.acceso_vence_en, c.estado;
$$;

REVOKE ALL ON FUNCTION public.mercadolibre_tomar_turno() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mercadolibre_tomar_turno() TO service_role;

-- Guarda el par nuevo y suelta el turno. Solo si el turno es el de quien llama: uno ajeno o ya soltado no guarda
-- nada. Un turno vencido que nadie más tomó sí guarda: el par ya se le gastó a Mercado Libre y perderlo obligaría a
-- vincular de nuevo.
CREATE OR REPLACE FUNCTION public.mercadolibre_guardar_tokens(
  p_turno uuid,
  p_acceso_cifrado text,
  p_renovacion_cifrada text,
  p_acceso_vence_en timestamptz,
  p_permisos text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF p_turno IS NULL THEN
    RETURN false;
  END IF;
  UPDATE mercadolibre_cuenta
  SET acceso_cifrado = p_acceso_cifrado,
      renovacion_cifrada = p_renovacion_cifrada,
      acceso_vence_en = p_acceso_vence_en,
      permisos = COALESCE(p_permisos, permisos),
      renovada_en = now(),
      -- Una renovación que sale bien levanta el estado de aplicación bloqueada.
      estado = 'vinculada',
      estado_motivo = NULL,
      estado_en = CASE WHEN estado = 'vinculada' THEN estado_en ELSE now() END,
      renovando_hasta = NULL,
      turno_de_renovacion = NULL,
      actualizado_en = now()
  WHERE id = 1 AND turno_de_renovacion = p_turno;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.mercadolibre_guardar_tokens(uuid, text, text, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mercadolibre_guardar_tokens(uuid, text, text, timestamptz, text) TO service_role;

-- Suelta el turno sin cambiar nada: la renovación no hizo falta (otro pedido ya había renovado) o falló por algo que
-- no dice nada de la cuenta (429, 5xx o un corte de red). El pedido siguiente prueba con el mismo token.
CREATE OR REPLACE FUNCTION public.mercadolibre_soltar_turno(p_turno uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF p_turno IS NULL THEN
    RETURN false;
  END IF;
  UPDATE mercadolibre_cuenta
  SET renovando_hasta = NULL, turno_de_renovacion = NULL
  WHERE id = 1 AND turno_de_renovacion = p_turno;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.mercadolibre_soltar_turno(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mercadolibre_soltar_turno(uuid) TO service_role;

-- Mercado Libre rechazó la renovación: la cuenta pasa a caida (hay que vincular de nuevo) o a aplicacion_bloqueada
-- (el problema es de la aplicación), y se suelta el turno. Solo si el turno es el de quien llama y el token de
-- renovación guardado sigue siendo el que se mandó: si ya es otro, otro pedido renovó y la cuenta está bien.
CREATE OR REPLACE FUNCTION public.mercadolibre_marcar_caida(p_turno uuid, p_renovacion_cifrada text, p_estado text, p_motivo text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF p_turno IS NULL OR p_estado IS NULL OR p_estado NOT IN ('caida', 'aplicacion_bloqueada') THEN
    RETURN false;
  END IF;
  UPDATE mercadolibre_cuenta
  SET estado = p_estado,
      estado_motivo = p_motivo,
      estado_en = now(),
      renovando_hasta = NULL,
      turno_de_renovacion = NULL,
      actualizado_en = now()
  WHERE id = 1 AND turno_de_renovacion = p_turno AND renovacion_cifrada = p_renovacion_cifrada;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.mercadolibre_marcar_caida(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mercadolibre_marcar_caida(uuid, text, text, text) TO service_role;

-- ── 7. El intento de un solo uso ─────────────────────────────────────────────
-- Marca el intento como usado en una sola sentencia y devuelve su id. Nulo si no existe, no es de esa persona, ya
-- se usó o venció: en cualquiera de esos casos la vuelta de la autorización se rechaza.
CREATE OR REPLACE FUNCTION public.mercadolibre_usar_intento(p_valor text, p_usuario uuid)
RETURNS uuid
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  UPDATE mercadolibre_intentos
  SET usado_en = now()
  WHERE valor = p_valor
    AND usuario_id = p_usuario
    AND usado_en IS NULL
    AND vence_en > now()
  RETURNING id;
$$;

REVOKE ALL ON FUNCTION public.mercadolibre_usar_intento(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mercadolibre_usar_intento(text, uuid) TO service_role;

-- ── 8. La tarea diaria ───────────────────────────────────────────────────────
-- Limpia los intentos viejos y, si hay una cuenta que se puede usar, llama a la tienda con una clave de un solo uso
-- (tienda_llamadas, migración 155). Con la cuenta caída no llama: sin vincular de nuevo no hay nada que leer.
CREATE OR REPLACE FUNCTION public.mercadolibre_mantener_correr()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_clave text;
BEGIN
  DELETE FROM mercadolibre_intentos WHERE creado_en < now() - interval '30 days';
  IF NOT EXISTS (SELECT 1 FROM mercadolibre_cuenta WHERE estado <> 'caida') THEN
    RETURN false;
  END IF;
  INSERT INTO tienda_llamadas (tarea) VALUES ('mercadolibre') RETURNING clave INTO v_clave;
  PERFORM net.http_post(
    url := 'https://teqo.com.ar/api/tienda?modulo=mercadolibre&recurso=mantener',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-teqo-llamada', v_clave),
    timeout_milliseconds := 60000
  );
  RETURN true;
END;
$$;

-- La llama pg_cron (como postgres). El servidor la puede disparar a mano con service_role; nadie más.
REVOKE ALL ON FUNCTION public.mercadolibre_mantener_correr() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mercadolibre_mantener_correr() TO service_role;

-- Una vez por día, a las 8:37 de Argentina (pg_cron corre en UTC).
-- Ojo con las restauraciones: el volcado de la base no trae las tareas de pg_cron, hay que volver a programar esta.
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
DO $cron$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'tienda-mercadolibre';
  PERFORM cron.schedule('tienda-mercadolibre', '37 11 * * *', 'SELECT public.mercadolibre_mantener_correr()');
END;
$cron$;

-- ── 9. Comprobación ──────────────────────────────────────────────────────────
-- Si algo quedó abierto, la migración no se aplica.
DO $$
DECLARE
  v_tabla   text;
  v_firma   text;
  v_funcion record;
BEGIN
  FOREACH v_tabla IN ARRAY ARRAY['mercadolibre_cuenta', 'mercadolibre_intentos', 'mercadolibre_ajustes', 'mercadolibre_productos'] LOOP
    IF has_table_privilege('anon', 'public.' || v_tabla, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR has_table_privilege('authenticated', 'public.' || v_tabla, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
      RAISE EXCEPTION 'La tabla % quedó abierta para anon o authenticated.', v_tabla;
    END IF;
    IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = ('public.' || v_tabla)::regclass) THEN
      RAISE EXCEPTION 'La tabla % quedó sin RLS.', v_tabla;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = v_tabla) THEN
      RAISE EXCEPTION 'La tabla % tiene una política: es solo para el servidor y no lleva ninguna.', v_tabla;
    END IF;
    -- Una lista de permisos da verdadero con uno solo: al servidor le hacen falta los cuatro.
    IF NOT (has_table_privilege('service_role', 'public.' || v_tabla, 'SELECT') AND has_table_privilege('service_role', 'public.' || v_tabla, 'INSERT')
            AND has_table_privilege('service_role', 'public.' || v_tabla, 'UPDATE') AND has_table_privilege('service_role', 'public.' || v_tabla, 'DELETE')) THEN
      RAISE EXCEPTION 'El servidor no puede usar la tabla %.', v_tabla;
    END IF;
  END LOOP;

  -- Las seis de esta migración tienen que existir y el servidor las tiene que poder llamar.
  FOREACH v_firma IN ARRAY ARRAY[
    'public.mercadolibre_tomar_turno()',
    'public.mercadolibre_guardar_tokens(uuid, text, text, timestamptz, text)',
    'public.mercadolibre_soltar_turno(uuid)',
    'public.mercadolibre_marcar_caida(uuid, text, text, text)',
    'public.mercadolibre_usar_intento(text, uuid)',
    'public.mercadolibre_mantener_correr()'
  ] LOOP
    IF to_regprocedure(v_firma) IS NULL THEN
      RAISE EXCEPTION 'Falta la función %.', v_firma;
    END IF;
    IF NOT has_function_privilege('service_role', to_regprocedure(v_firma), 'EXECUTE') THEN
      RAISE EXCEPTION 'El servidor no puede ejecutar %.', v_firma;
    END IF;
    IF v_firma <> 'public.mercadolibre_mantener_correr()' AND (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = to_regprocedure(v_firma)) THEN
      RAISE EXCEPTION 'La función % corre con permisos elevados y no tiene que hacerlo.', v_firma;
    END IF;
  END LOOP;

  -- Ninguna función del módulo queda para el público ni para una cuenta de cliente.
  FOR v_funcion IN
    SELECT p.oid, p.oid::regprocedure::text AS firma
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mercadolibre\_%'
  LOOP
    IF has_function_privilege('anon', v_funcion.oid, 'EXECUTE') OR has_function_privilege('authenticated', v_funcion.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'La función % quedó abierta para anon o authenticated.', v_funcion.firma;
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM public.mercadolibre_ajustes WHERE id = 1) THEN
    RAISE EXCEPTION 'Falta la fila de los ajustes de Mercado Libre.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'tienda-mercadolibre') THEN
    RAISE EXCEPTION 'No quedó programada la tarea diaria de Mercado Libre.';
  END IF;
END $$;
