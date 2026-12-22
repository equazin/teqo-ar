import { useState, useEffect, useRef } from "react";
import { supabase } from "@/lib/supabase";
import { Product } from "@/models/products";
import { subirFotoDeProducto } from "@/lib/api/fotosDelPanel";
import { esErrorDeSinFoto, fotoParaGuardar, mensajeAlPublicar, tieneFoto } from "@/lib/tienda/fotoDelProducto";
import { X, Upload, Star, Tag, Loader2, RotateCcw } from "lucide-react";
import { isValidImageMime } from "@/lib/validateImageMime";

interface Category { id: number; name: string; parent_id: number | null; }
interface BrandOption { id: string; name: string; }
interface Props {
  product: Product & { featured?: boolean; tags?: string[]; active?: boolean; publicado?: boolean };
  categories: Category[];
  brands?: BrandOption[];
  onSave: (updated: Product) => void;
  onClose: () => void;
}

type FormState = {
  name: string;
  name_custom: string;
  sku: string;
  description: string;
  cost_price: string;
  special_price: string;
  offer_percent: string;
  iva_rate: string;
  stock: string;
  category: string;
  image: string;
  featured: boolean;
  active: boolean;
  publicado: boolean;
  tags: string;
  supplier_id: string;
  supplier_multiplier: string;
  brand_id: string;
};


export default function ProductEditModal({ product, categories, brands = [], onSave, onClose }: Props) {
  const [form, setForm] = useState<FormState>({
    name:               product.name,
    name_custom:        product.name_custom || "",
    sku:                product.sku || "",
    description:        product.description || "",
    cost_price:         String(product.cost_price),
    special_price:      product.special_price != null ? String(product.special_price) : "",
    offer_percent:      product.offer_percent != null ? String(product.offer_percent) : "",
    iva_rate:           String(product.iva_rate ?? 21),
    stock:              String(product.stock),
    category:           product.category || "",
    image:              product.image || "",
    featured:           product.featured ?? false,
    active:             product.active !== false,
    publicado:          product.publicado === true,
    tags:               (product.tags ?? []).join(", "),
    supplier_id:        String(product.supplier_id || ""),
    supplier_multiplier: String(product.supplier_multiplier || ""),
    brand_id:           product.brand_id || "",
  });
  const [imageFile, setImageFile]   = useState<File | null>(null);
  const [imagePreview, setPreview]  = useState(product.image || "");
  const [dragging, setDragging]     = useState(false);
  const [saving, setSaving]         = useState(false);
  const [error, setError]           = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const rootCats = categories.filter((c) => c.parent_id === null);
  const subCats  = categories.filter((c) => c.parent_id !== null && rootCats.some((r) => r.name === form.category));

  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") onClose(); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function set<K extends keyof FormState>(field: K, value: FormState[K]) {
    setForm((p) => ({ ...p, [field]: value }));
  }

  function handleSpecialPriceChange(value: string) {
    setForm((p) => {
      const base = Number(p.cost_price);
      const special = Number(value);
      if (!value || isNaN(base) || base <= 0 || isNaN(special) || special < 0) {
        return { ...p, special_price: value, offer_percent: "" };
      }
      const pct = ((base - special) / base) * 100;
      return { ...p, special_price: value, offer_percent: Math.max(0, Math.min(100, pct)).toFixed(2) };
    });
  }

  function handleOfferPercentChange(value: string) {
    setForm((p) => {
      const base = Number(p.cost_price);
      const pct = Number(value);
      if (!value || isNaN(base) || base <= 0 || isNaN(pct) || pct < 0) {
        return { ...p, offer_percent: value, special_price: "" };
      }
      const normalized = Math.max(0, Math.min(100, pct));
      const offerValue = base * (1 - normalized / 100);
      return { ...p, offer_percent: value, special_price: offerValue.toFixed(2) };
    });
  }

  function handleCostPriceChange(value: string) {
    setForm((p) => {
      const base = Number(value);
      const pct = Number(p.offer_percent);
      if (!p.offer_percent || isNaN(base) || base <= 0 || isNaN(pct) || pct < 0) {
        return { ...p, cost_price: value };
      }
      const normalized = Math.max(0, Math.min(100, pct));
      const offerValue = base * (1 - normalized / 100);
      return { ...p, cost_price: value, special_price: offerValue.toFixed(2) };
    });
  }


  async function handleImageFile(file: File) {
    if (!(await isValidImageMime(file))) return;
    setImageFile(file);
    setPreview(URL.createObjectURL(file));
  }

  async function handleSave() {
    setError("");
    if (!form.name.trim()) { setError("El nombre es obligatorio."); return; }
    const cost_price = Number(form.cost_price);
    if (isNaN(cost_price) || cost_price <= 0) { setError("Precio inválido."); return; }
    if (form.special_price) {
      const specialPrice = Number(form.special_price);
      if (isNaN(specialPrice) || specialPrice <= 0) { setError("Precio especial inválido."); return; }
    }
    if (form.offer_percent) {
      const offerPercent = Number(form.offer_percent);
      if (isNaN(offerPercent) || offerPercent < 0 || offerPercent > 100) {
        setError("Oferta % debe estar entre 0 y 100.");
        return;
      }
    }

    // La base no deja publicar sin foto (migración 164): mejor avisarlo antes de subir nada.
    const publicaAhora = form.publicado && product.publicado !== true;
    if (publicaAhora && !imageFile && !tieneFoto({ image: form.image, images: product.images })) {
      setError("Para publicarlo en la tienda hace falta una foto. Cargala acá arriba, o guardalo sin publicar.");
      return;
    }

    setSaving(true);
    let imageUrl = form.image;
    if (imageFile) {
      try { imageUrl = await subirFotoDeProducto(imageFile); }
      catch (e: unknown) {
        setError(`Error subiendo imagen: ${e instanceof Error ? e.message : "desconocido"}`);
        setSaving(false);
        return;
      }
    }

    const nameCustomVal = form.name_custom.trim() || null;
    const selectedBrand = brands.find((b) => b.id === form.brand_id);
    const payload = {
      name:               nameCustomVal ?? form.name.trim(),
      name_custom:        nameCustomVal,
      sku:                form.sku.trim() || null,
      description:        form.description,
      cost_price,
      special_price:      form.special_price ? Number(form.special_price) : null,
      offer_percent:      form.offer_percent ? Number(form.offer_percent) : null,
      iva_rate:           Number(form.iva_rate) || 21,
      stock:              Number(form.stock) || 0,
      category:           form.category || "General",
      image:              fotoParaGuardar(imageUrl),
      featured:           form.featured,
      active:             form.active,
      publicado:          form.publicado,
      tags:               form.tags.split(",").map((t) => t.trim()).filter(Boolean),
      supplier_id:        form.supplier_id ? Number(form.supplier_id) : null,
      supplier_multiplier: form.supplier_multiplier ? Number(form.supplier_multiplier) : null,
      brand_id:           form.brand_id || null,
      brand_name:         selectedBrand?.name ?? null,
    };

    const { data, error: sbErr } = await supabase
      .from("products").update(payload).eq("id", product.id).select().single();

    setSaving(false);
    if (sbErr) { setError(esErrorDeSinFoto(sbErr) ? mensajeAlPublicar(sbErr) : sbErr.message); return; }
    onSave(data as Product);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}>
      <div className="bg-[#1e1e1e] border border-[#2a2a2a] rounded-2xl w-full max-w-2xl shadow-2xl max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#2a2a2a] shrink-0">
          <div>
            <h3 className="font-bold text-white text-base">Editar producto</h3>
            <p className="text-xs text-gray-500 mt-0.5">ID #{product.id} · {product.sku || "sin SKU"}</p>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-white transition"><X size={18} /></button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 px-6 py-5 space-y-5">

          {/* Image */}
          <div>
            <label className="text-xs text-gray-400 mb-1.5 block">Imagen</label>
            <div className="flex gap-4 items-start">
              <div
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f) handleImageFile(f); }}
                onClick={() => fileRef.current?.click()}
                className={`relative flex items-center justify-center rounded-xl border-2 border-dashed cursor-pointer transition h-28 w-28 shrink-0 ${
                  dragging ? "border-[#2D9F6A] bg-[#2D9F6A]/5" : "border-[#333] hover:border-[#2D9F6A]/50 bg-[#151515]"
                }`}>
                {imagePreview
                  ? <img src={imagePreview} className="h-full w-full object-contain rounded-xl p-1" />
                  : <Upload size={20} className="text-gray-600" />}
              </div>
              <div className="flex-1 space-y-2">
                <input ref={fileRef} type="file" accept="image/*" className="hidden"
                  onChange={(e) => { if (e.target.files?.[0]) handleImageFile(e.target.files[0]); }} />
                <input value={form.image} onChange={(e) => { set("image", e.target.value); setPreview(e.target.value); }}
                  placeholder="O pegá una URL de imagen"
                  className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-[#2D9F6A]" />
                <p className="text-[11px] text-gray-600">Arrastrá una imagen o pegá URL · JPG, PNG, WEBP · máx 5MB</p>
              </div>
            </div>
          </div>

          {/* Name + SKU */}
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 sm:col-span-1">
              <label className="text-xs text-gray-400 mb-1 block">Nombre *</label>
              <input value={form.name} onChange={(e) => set("name", e.target.value)}
                className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A]" />
            </div>
            <div>
              <label className="text-xs text-gray-400 mb-1 block">SKU</label>
              <input value={form.sku} onChange={(e) => set("sku", e.target.value)}
                className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A] font-mono" />
            </div>
          </div>

          {/* Name custom override (solo productos importados) */}
          {product.name_original && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs text-gray-400 flex items-center gap-1.5">
                  Nombre personalizado
                  {form.name_custom && (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-400 border border-yellow-500/30">
                      modificado
                    </span>
                  )}
                </label>
                {form.name_custom && (
                  <button type="button"
                    onClick={() => set("name_custom", "")}
                    className="flex items-center gap-1 text-[11px] text-gray-500 hover:text-red-400 transition">
                    <RotateCcw size={10} /> Resetear al original
                  </button>
                )}
              </div>
              <input
                value={form.name_custom}
                onChange={(e) => set("name_custom", e.target.value)}
                placeholder={product.name_original}
                className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-yellow-500/50 placeholder:text-gray-600"
              />
              <p className="text-[11px] text-gray-600 mt-1">
                Original: {product.name_original}
              </p>
            </div>
          )}

          {/* Price + IVA + Stock + Category */}
          <div className="grid grid-cols-4 gap-3">
            <div>
              <label className="text-xs text-gray-400 mb-1 block">Precio costo (USD) *</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-xs font-mono">
                  U$D
                </span>
                <input type="number" min="0" value={form.cost_price} onChange={(e) => handleCostPriceChange(e.target.value)}
                  className="w-full bg-[#232323] border border-[#333] rounded-lg pl-8 pr-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A]" />
              </div>
            </div>
            <div>
              <label className="text-xs text-gray-400 mb-1 block">IVA</label>
              <div className="flex gap-1.5 h-[38px]">
                {(["10.5", "21"] as const).map((r) => (
                  <button key={r} type="button" onClick={() => set("iva_rate", r)}
                    className={`flex-1 rounded-lg text-xs font-bold border transition ${
                      form.iva_rate === r
                        ? "bg-[#2D9F6A] border-[#2D9F6A] text-white"
                        : "bg-[#232323] border-[#333] text-gray-400 hover:border-[#2D9F6A]/50"
                    }`}>
                    {r}%
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-xs text-gray-400 mb-1 block">Stock</label>
              <input type="number" min="0" value={form.stock} onChange={(e) => set("stock", e.target.value)}
                className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A]" />
            </div>
            <div>
              <label className="text-xs text-gray-400 mb-1 block">Categoría</label>
              <select value={form.category} onChange={(e) => set("category", e.target.value)}
                className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A]">
                <option value="">— Sin categoría —</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.parent_id !== null ? "  ↳ " : ""}{c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-400 mb-1 block">Precio especial / oferta (ARS)</label>
              <input type="number" min="0" step="0.01" value={form.special_price} onChange={(e) => handleSpecialPriceChange(e.target.value)}
                placeholder="Opcional"
                className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A]" />
            </div>
            <div>
              <label className="text-xs text-gray-400 mb-1 block">Oferta % (bajar precio)</label>
              <input type="number" min="0" max="100" step="0.01" value={form.offer_percent} onChange={(e) => handleOfferPercentChange(e.target.value)}
                placeholder="Ej: 15"
                className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A]" />
            </div>
          </div>

          {/* Brand */}
          {brands.length > 0 && (
            <div>
              <label className="text-xs text-gray-400 mb-1 block">Marca</label>
              <select value={form.brand_id} onChange={(e) => set("brand_id", e.target.value)}
                className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A]">
                <option value="">— Sin marca —</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
          )}

          {/* Supplier */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-400 mb-1 block">ID Proveedor</label>
              <input type="number" value={form.supplier_id} onChange={(e) => set("supplier_id", e.target.value)}
                placeholder="Opcional"
                className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A]" />
            </div>
            <div>
              <label className="text-xs text-gray-400 mb-1 block">Multiplicador proveedor</label>
              <input type="number" step="0.01" value={form.supplier_multiplier} onChange={(e) => set("supplier_multiplier", e.target.value)}
                placeholder="Ej: 1.15"
                className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A]" />
            </div>
          </div>

          {/* Description */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-gray-400 block">Descripción</label>
            </div>
            <textarea value={form.description} onChange={(e) => set("description", e.target.value)} rows={4}
              className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A] resize-none" />
          </div>

          {/* Tags */}
          <div>
            <label className="text-xs text-gray-400 mb-1 flex items-center gap-1"><Tag size={11} /> Tags (separados por coma)</label>
            <input value={form.tags} onChange={(e) => set("tags", e.target.value)}
              placeholder="wifi, gigabit, rack, nuevo..."
              className="w-full bg-[#232323] border border-[#333] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#2D9F6A]" />
          </div>

          {/* Toggles */}
          <div className="flex gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <div onClick={() => set("featured", !form.featured)}
                className={`w-9 h-5 rounded-full transition ${form.featured ? "bg-yellow-500" : "bg-[#333]"} relative`}>
                <div className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${form.featured ? "left-4" : "left-0.5"}`} />
              </div>
              <span className="text-xs text-gray-400 flex items-center gap-1"><Star size={11} /> Destacado</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <div onClick={() => set("active", !form.active)}
                className={`w-9 h-5 rounded-full transition ${form.active ? "bg-green-500" : "bg-[#333]"} relative`}>
                <div className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${form.active ? "left-4" : "left-0.5"}`} />
              </div>
              <span className="text-xs text-gray-400">Activo</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <div onClick={() => set("publicado", !form.publicado)}
                className={`w-9 h-5 rounded-full transition ${form.publicado ? "bg-green-500" : "bg-[#333]"} relative`}>
                <div className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${form.publicado ? "left-4" : "left-0.5"}`} />
              </div>
              <span className="text-xs text-gray-400">Publicado en la tienda</span>
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#2a2a2a] shrink-0 flex items-center justify-between gap-3">
          {error && <p className="text-red-400 text-xs flex-1">{error}</p>}
          <div className="flex gap-2 ml-auto">
            <button onClick={onClose}
              className="px-4 py-2 text-sm text-gray-400 hover:text-white rounded-lg hover:bg-[#2a2a2a] transition">
              Cancelar
            </button>
            <button onClick={handleSave} disabled={saving}
              className="flex items-center gap-2 px-5 py-2 bg-[#2D9F6A] hover:bg-[#25835A] text-white text-sm font-bold rounded-lg transition disabled:opacity-50">
              {saving && <Loader2 size={14} className="animate-spin" />}
              {saving ? "Guardando..." : "Guardar cambios"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
