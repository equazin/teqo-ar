-- =============================================================================
-- 180 · Alta del disco Seagate SkyHawk de 2 TB (ST2000VX017), del mayorista AIR
-- Pedido de Nico del 28/12/2026: pasó la ficha del artículo en AIR (código 214685) y pidió cargarlo en la tienda
-- con el stock de Rosario.
--   · Si el producto no está cargado, lo crea como lo crea el panel al importar de AIR (código, nombre del
--     mayorista, IVA del 10,5 %) y lo vincula con el artículo de AIR. Con ese vínculo, la actualización automática
--     le trae el costo y el stock en cada corrida; el stock que cuenta es el de los depósitos elegidos en el panel
--     (por defecto, solo Rosario). Esta migración no carga stock: queda en cero hasta la primera corrida.
--   · Si ya está cargado (por su código o por su vínculo con AIR), no crea nada: lo completa y, si le falta, le
--     agrega el vínculo con AIR. Tiene que haber uno solo: si hay más de uno, falla sin cambiar nada.
--   · El costo de lista de AIR no se escribe en el repositorio, que es público: se completa en c_costo_inicial al
--     aplicar la migración. Sin ese costo, un producto nuevo queda creado sin precio y sin publicar hasta que la
--     actualización automática le traiga el costo (después se publica desde el panel), y el vínculo queda
--     inactivo hasta entonces.
--   · Fotos: las tres que Seagate publica para este modelo (frente y los dos perfiles, con la etiqueta de 2 TB),
--     en public/fotos/seagate-skyhawk-st2000vx017, preparadas como las demás fotos propias de la tienda.
--   · Nombre, marca, descripción corta y larga, ficha técnica y peso de envío, con el formato de los otros discos
--     publicados. Los datos salen de la hoja de datos de Seagate para la línea SkyHawk (DS1902.17) y del manual
--     del producto (201370100, Rev. H). La ficha no lleva garantía: AIR no la informa en su listado.
--   · En un producto que ya estaba cargado solo completa lo que está vacío, y cambia las fotos solo si no tiene o
--     si todas son del sitio de un mayorista. La categoría es Discos internos.
--   · Lo publica con las mismas condiciones de la 175, la 176 y la 177: que haya quedado con la foto de esta carga
--     y esté activo, sin publicar, con categoría y con precio. Para sacarlo de la tienda: panel, Productos,
--     "Sacar de la tienda".
--   · El contenido lleva una huella: si no llega como se revisó, no se cambia nada. Si otra operación tiene tomada
--     la fila, a los 8 segundos falla sin cambiar nada.
-- Idempotente. En una base que no es la de la tienda (una nueva o de pruebas) no hace nada.
-- =============================================================================

DO $migracion$
DECLARE
  c_codigo     constant text := 'ST2000VX017';
  -- El código del artículo en AIR y el nombre con que AIR lo lista.
  c_codigo_air constant text := '214685';
  c_nombre_air constant text := 'HD 2TB SEAGATE SKYHAWK SATA3 256MB CCTV';
  c_carpeta    constant text := 'seagate-skyhawk-st2000vx017';
  c_fotos      constant integer := 3;
  c_marca      constant text := 'Seagate';
  c_peso       constant text := '0.42';
  c_iva        constant text := '10.5';
  c_categoria  constant integer := 49;
  -- Las fotos que llegan con un producto desde un mayorista se sirven desde esta dirección.
  c_foto_mayorista constant text := 'https://images.elit.com.ar/';
  c_nombre     constant text := $t$Disco rígido Seagate SkyHawk de 2 TB, 3,5", 5400 rpm$t$;
  c_corta      constant text := $t$Disco rígido de 2 TB, 5400 rpm, 256 MB de caché, para videovigilancia.$t$;
  -- "^" separa los dos párrafos.
  c_larga      constant text := $t$Es un disco rígido de 2 TB en formato 3,5", con interfaz SATA 3.0 (6 Gb/s), que gira a 5400 rpm y tiene 256 MB de caché. Transfiere hasta 180 MB/s y usa grabación CMR.^La línea SkyHawk de Seagate está pensada para grabadoras de videovigilancia (DVR y NVR), que graban las 24 horas: admite hasta 64 cámaras HD y equipos de hasta 8 discos. Va en una bahía de 3,5" de la grabadora o del gabinete y se conecta con un cable SATA y la alimentación de la fuente.$t$;
  -- Cada dato va como clave=valor, separados por "|".
  c_ficha      constant text := $t$Tipo=Disco rígido (HDD)|Formato=3,5"|Capacidad=2 TB|Uso=Videovigilancia (DVR y NVR)|Interfaz=SATA 3.0|Velocidad de rotación=5400 rpm|Caché=256 MB|Transferencia=180 MB/s|Grabación=CMR|Cámaras=Hasta 64 cámaras HD|Carga de trabajo=180 TB por año|Consumo=3,7 W en uso|Medidas=101,6 × 146,99 × 20,2 mm (ancho × profundidad × alto)$t$;
  c_huella     constant text := '1500ab160d5ba7ece9ff630c7e32e0a1';
  -- El costo de lista de AIR, en dólares y sin IVA. No se escribe en el repositorio: se completa al aplicar.
  c_costo_inicial constant numeric := NULL;
  v_huella    text;
  v_cuantos   integer;
  v_air       uuid;
  v_ids       integer[];
  v_id        integer;
  v_creado    boolean := false;
  v_lista     jsonb;
  v_ficha     jsonb;
  v_larga     text;
  v_falta     text;
  v_publicados integer;
BEGIN
  v_huella := md5(concat_ws('#', c_codigo, c_codigo_air, c_nombre_air, c_carpeta, c_fotos::text, c_marca, c_peso, c_iva,
                            c_categoria::text, c_foto_mayorista, c_nombre, c_corta, c_larga, c_ficha));
  IF v_huella <> c_huella THEN
    RAISE EXCEPTION 'Migración 180: el contenido no llegó como se revisó (huella %). No se cambia nada.', v_huella;
  END IF;

  -- La base de la tienda se reconoce por un producto que ya estaba publicado.
  IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.sku = 'WD23PURZ') THEN
    RAISE NOTICE 'Migración 180: esta no es la base de la tienda; no hace nada.';
    RETURN;
  END IF;

  -- 1. AIR, el mayorista: el mismo que busca la actualización automática por su nombre.
  SELECT count(*) INTO v_cuantos FROM public.suppliers s WHERE lower(replace(btrim(s.name), ' ', '')) = 'air';
  IF v_cuantos <> 1 THEN
    RAISE EXCEPTION 'Migración 180: se esperaba un solo mayorista AIR y hay %. No se cambia nada.', v_cuantos;
  END IF;
  SELECT s.id INTO v_air FROM public.suppliers s WHERE lower(replace(btrim(s.name), ' ', '')) = 'air';

  -- 2. El producto: por su código o por su vínculo con el artículo de AIR.
  SELECT array_agg(DISTINCT x.id ORDER BY x.id)
    INTO v_ids
    FROM (SELECT p.id
            FROM public.products p
           WHERE upper(btrim(p.sku)) = c_codigo
              OR upper(btrim(p.sku)) LIKE c_codigo || ' %'
              OR (coalesce(btrim(p.sku), '') = '' AND upper(p.name) LIKE '%' || c_codigo || '%')
          UNION
          SELECT ps.product_id
            FROM public.product_suppliers ps
           WHERE ps.supplier_id = v_air
             AND btrim(ps.external_id) = c_codigo_air) x;
  IF array_length(v_ids, 1) > 1 THEN
    RAISE EXCEPTION 'Migración 180: hay % productos con el código % o con el artículo % de AIR (%). No se cambia nada.',
      array_length(v_ids, 1), c_codigo, c_codigo_air, array_to_string(v_ids, ', ');
  END IF;

  PERFORM set_config('lock_timeout', '8s', true);

  SELECT jsonb_agg('https://teqo.com.ar/fotos/' || c_carpeta || '/' || n || '.jpg' ORDER BY n)
    INTO v_lista
    FROM generate_series(1, c_fotos) AS n;
  SELECT jsonb_agg(jsonb_build_object('clave', split_part(f.par, '=', 1),
                                      'valor', substr(f.par, strpos(f.par, '=') + 1)) ORDER BY f.o)
    INTO v_ficha
    FROM unnest(string_to_array(c_ficha, '|')) WITH ORDINALITY AS f(par, o);
  v_larga := replace(c_larga, '^', chr(10));

  IF v_ids IS NULL THEN
    -- No está: se crea con los mismos datos que guarda el panel al importar de AIR, y ya con fotos y contenido.
    INSERT INTO public.products (sku, name, name_original, name_custom, description, external_id, cost_price, stock,
                                 active, category, category_id, image, images, iva_rate, specs, brand_name,
                                 description_short, description_full, ficha, weight_kg)
    SELECT c_codigo, c_nombre_air, c_nombre_air, c_nombre, 'Part#: ' || c_codigo, c_codigo_air,
           coalesce(c_costo_inicial, 0), 0, true, c.name, c.id, v_lista ->> 0, v_lista, c_iva::numeric,
           jsonb_build_object('sync_supplier', 'AIR',
                              'supplier_sku', c_codigo_air,
                              'supplier_external_id', c_codigo_air,
                              'manufacturer_part_number', c_codigo,
                              'air_part_number', c_codigo,
                              'preferred_supplier_id', v_air,
                              'preferred_supplier_external_id', c_codigo_air),
           c_marca, c_corta, v_larga, v_ficha, c_peso::numeric
      FROM public.categories c
     WHERE c.id = c_categoria
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Migración 180: no existe la categoría %. No se cambia nada.', c_categoria;
    END IF;
    v_creado := true;
    v_ids := ARRAY[v_id];
  ELSE
    v_id := v_ids[1];
  END IF;

  -- 3. El vínculo con el artículo de AIR, si no lo tiene: es lo que mira la actualización automática para traer
  --    el costo y el stock. Sin costo inicial queda inactivo hasta la primera corrida, para no dejar un costo en cero.
  INSERT INTO public.product_suppliers (product_id, supplier_id, external_id, cost_price, source_cost_price,
                                        source_currency, stock_available, price_multiplier, lead_time_days,
                                        is_preferred, active)
  SELECT v_id, v_air, c_codigo_air, coalesce(c_costo_inicial, 0), coalesce(c_costo_inicial, 0), 'USD', 0, 1, 0,
         NOT EXISTS (SELECT 1 FROM public.product_suppliers o WHERE o.product_id = v_id AND o.is_preferred),
         coalesce(c_costo_inicial, 0) > 0
   WHERE NOT EXISTS (SELECT 1 FROM public.product_suppliers ps
                      WHERE ps.product_id = v_id AND ps.supplier_id = v_air);

  -- 4. Las fotos, si no tiene ninguna o si todas las que tiene son del sitio del mayorista. Las sugeridas que
  --    estuvieran pendientes quedan descartadas.
  WITH puestas AS (
    UPDATE public.products p
       SET image = v_lista ->> 0,
           images = v_lista
     WHERE p.id = ANY (v_ids)
       AND (NOT public.tienda_tiene_foto(p.image, p.images)
            OR ((coalesce(p.image, '') = '' OR p.image LIKE c_foto_mayorista || '%')
                AND NOT EXISTS (
                  SELECT 1
                    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p.images) = 'array' THEN p.images
                                                        ELSE '[]'::jsonb END) AS u(url)
                   WHERE u.url NOT LIKE c_foto_mayorista || '%')))
    RETURNING p.id
  ),
  descartadas AS (
    UPDATE public.image_suggestions s
       SET status = 'rejected', updated_at = now()
     WHERE s.status = 'pending'
       AND s.product_id IN (SELECT id FROM puestas)
    RETURNING s.product_id, s.source, s.image_url, s.score
  )
  INSERT INTO public.image_processing_log (product_id, source, image_url, score, action)
  SELECT product_id, source, image_url, score, 'rejected' FROM descartadas;

  -- 5. Nombre, marca, textos, ficha y peso: solo lo que está vacío. La dirección de la página (slug) se arma de
  --    nuevo con el nombre nuevo solo si todavía no está publicado: la de un producto publicado no cambia.
  UPDATE public.products p
     SET name_custom = CASE WHEN coalesce(btrim(p.name_custom), '') = '' THEN c_nombre ELSE p.name_custom END,
         slug = CASE WHEN coalesce(btrim(p.name_custom), '') = '' AND p.publicado IS NOT TRUE THEN NULL ELSE p.slug END,
         brand_name = CASE WHEN coalesce(btrim(p.brand_name), '') = '' THEN c_marca ELSE p.brand_name END,
         description_short = CASE WHEN coalesce(btrim(p.description_short), '') = '' THEN c_corta
                                  ELSE p.description_short END,
         description_full = CASE WHEN coalesce(btrim(p.description_full), '') = '' THEN v_larga
                                 ELSE p.description_full END,
         ficha = CASE WHEN p.ficha IS NULL OR p.ficha = '[]'::jsonb
                      THEN v_ficha
                      ELSE p.ficha END,
         weight_kg = CASE WHEN coalesce(p.weight_kg, 0) = 0 THEN c_peso::numeric ELSE p.weight_kg END
   WHERE p.id = ANY (v_ids);

  -- 6. La categoría, solo si no tiene.
  UPDATE public.products p
     SET category_id = c.id,
         category = c.name
    FROM public.categories c
   WHERE c.id = c_categoria
     AND p.id = ANY (v_ids)
     AND (p.category_id IS NULL OR (p.category_id = c.id AND p.category IS DISTINCT FROM c.name));

  -- 7. La publicación, con las condiciones de siempre y solo si el producto es uno solo.
  UPDATE public.products p
     SET publicado = true
   WHERE p.id = ANY (v_ids)
     AND array_length(v_ids, 1) = 1
     AND p.image = v_lista ->> 0
     AND p.active IS TRUE
     AND p.publicado IS NOT TRUE
     AND p.category_id IS NOT NULL
     AND p.precio_final_ars > 0
     AND public.tienda_tiene_foto(p.image, p.images);

  -- 8. Control: tiene que quedar completo, con lo de esta migración o con lo que ya tenía.
  SELECT string_agg(x.id::text || ' (falta: ' || x.falta || ')', '; ' ORDER BY x.id)
    INTO v_falta
    FROM (SELECT p.id,
                 concat_ws(', ',
                   CASE WHEN NOT public.tienda_tiene_foto(p.image, p.images) THEN 'foto' END,
                   CASE WHEN coalesce(btrim(p.name_custom), '') = '' THEN 'nombre' END,
                   CASE WHEN coalesce(btrim(p.brand_name), '') = '' THEN 'marca' END,
                   CASE WHEN coalesce(btrim(p.description_short), '') = '' THEN 'descripción corta' END,
                   CASE WHEN coalesce(btrim(p.description_full), '') = '' THEN 'descripción' END,
                   CASE WHEN p.ficha IS NULL OR p.ficha = '[]'::jsonb THEN 'ficha' END,
                   CASE WHEN coalesce(p.weight_kg, 0) = 0 THEN 'peso' END,
                   CASE WHEN p.category_id IS NULL THEN 'categoría' END,
                   CASE WHEN coalesce(p.slug, '') = '' THEN 'dirección de la página' END) AS falta
            FROM public.products p
           WHERE p.id = ANY (v_ids)) x
   WHERE x.falta <> '';

  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'Migración 180: quedó incompleto el producto %. No se cambia nada.', v_falta;
  END IF;

  SELECT count(*) INTO v_publicados FROM public.products p WHERE p.id = ANY (v_ids) AND p.publicado IS TRUE;

  IF NOT EXISTS (SELECT 1 FROM public.product_suppliers ps
                  WHERE ps.product_id = v_id AND ps.supplier_id = v_air AND btrim(ps.external_id) = c_codigo_air) THEN
    RAISE EXCEPTION 'Migración 180: el producto % quedó sin el vínculo con el artículo % de AIR. No se cambia nada.',
      v_id, c_codigo_air;
  END IF;

  RAISE NOTICE 'Migración 180: el producto % quedó %; publicado: %.',
    v_id, CASE WHEN v_creado THEN 'creado' ELSE 'completado' END, v_publicados = 1;
END;
$migracion$;
