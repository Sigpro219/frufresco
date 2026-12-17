'use client';

import { useEffect, useState } from 'react';
import {
  Check,
  ChefHat,
  Edit3,
  Eye,
  EyeOff,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import type { RecipeBundleDefinition } from '@/lib/storefront/storefrontContracts';
import { RECIPE_BUNDLES, parseTypicalRecipesConfig } from '@/lib/storefront/storefrontEngine';

interface TypicalRecipesSettingsPanelProps {
  initialRawConfig: string | null | undefined;
  canEdit: boolean;
  onSaveConfig: (serializedJson: string) => Promise<void>;
}

const EMPTY_FORM: RecipeBundleDefinition = {
  id: '',
  labelEs: '',
  labelEn: '',
  searchQuery: '',
  ingredientMatchTerms: [],
  optionalFrioganMatchTerms: [],
  isActive: true,
};

export default function TypicalRecipesSettingsPanel({
  initialRawConfig,
  canEdit,
  onSaveConfig,
}: TypicalRecipesSettingsPanelProps) {
  const [recipes, setRecipes] = useState<RecipeBundleDefinition[]>(() =>
    parseTypicalRecipesConfig(initialRawConfig)
  );
  const [editingIndex, setEditingIndex] = useState<number | 'new' | null>(null);
  const [form, setForm] = useState<RecipeBundleDefinition>(EMPTY_FORM);
  const [ingredientInput, setIngredientInput] = useState('');
  const [frioganInput, setFrioganInput] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setRecipes(parseTypicalRecipesConfig(initialRawConfig));
    setDirty(false);
  }, [initialRawConfig]);

  const startCreate = () => {
    setEditingIndex('new');
    setForm({ ...EMPTY_FORM });
    setIngredientInput('');
    setFrioganInput('');
  };

  const startEdit = (idx: number) => {
    const target = recipes[idx];
    setEditingIndex(idx);
    setForm({
      ...target,
      ingredientMatchTerms: [...target.ingredientMatchTerms],
      optionalFrioganMatchTerms: [...target.optionalFrioganMatchTerms],
      isActive: target.isActive !== false,
    });
    setIngredientInput('');
    setFrioganInput('');
  };

  const addChip = (field: 'ingredientMatchTerms' | 'optionalFrioganMatchTerms', rawValue: string) => {
    const parts = rawValue
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (parts.length === 0) return;
    setForm((prev) => ({
      ...prev,
      [field]: Array.from(new Set([...prev[field], ...parts])),
    }));
  };

  const removeChip = (field: 'ingredientMatchTerms' | 'optionalFrioganMatchTerms', term: string) => {
    setForm((prev) => ({
      ...prev,
      [field]: prev[field].filter((t) => t !== term),
    }));
  };

  const commitForm = () => {
    const labelEs = form.labelEs.trim();
    if (!labelEs) return;
    const normalizedId = (form.id.trim() || labelEs).toLowerCase().replace(/\s+/g, ' ');
    const searchQuery = form.searchQuery.trim().toLowerCase() || normalizedId;
    const pendingIng = ingredientInput.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const pendingFri = frioganInput.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const nextItem: RecipeBundleDefinition = {
      id: normalizedId,
      labelEs,
      labelEn: form.labelEn.trim() || labelEs,
      searchQuery,
      ingredientMatchTerms: Array.from(new Set([...form.ingredientMatchTerms, ...pendingIng])),
      optionalFrioganMatchTerms: Array.from(new Set([...form.optionalFrioganMatchTerms, ...pendingFri])),
      isActive: form.isActive !== false,
    };

    setRecipes((prev) => {
      if (editingIndex === 'new') {
        const filtered = prev.filter((r) => r.id !== nextItem.id);
        return [...filtered, nextItem];
      }
      if (typeof editingIndex === 'number') {
        return prev.map((r, i) => (i === editingIndex ? nextItem : r));
      }
      return prev;
    });
    setEditingIndex(null);
    setIngredientInput('');
    setFrioganInput('');
    setDirty(true);
  };

  const toggleActive = (idx: number) => {
    if (!canEdit) return;
    setRecipes((prev) =>
      prev.map((r, i) => (i === idx ? { ...r, isActive: r.isActive === false } : r))
    );
    setDirty(true);
  };

  const deleteRecipe = (id: string) => {
    if (!canEdit) return;
    setRecipes((prev) => prev.filter((r) => r.id !== id));
    setConfirmDeleteId(null);
    setDirty(true);
  };

  const restoreDefaults = () => {
    if (!canEdit) return;
    setRecipes(RECIPE_BUNDLES.map((r) => ({ ...r, isActive: true })));
    setConfirmRestore(false);
    setEditingIndex(null);
    setDirty(true);
  };

  const handlePersist = async () => {
    if (!canEdit || saving) return;
    setSaving(true);
    try {
      await onSaveConfig(JSON.stringify(recipes));
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
        <p style={{ margin: 0, fontSize: '0.8rem', color: THEME.colors.textSecondary }}>
          Fuente única para los Kits del Storefront, el modal de producto y la tabla de Productos.
        </p>
        {canEdit && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {!confirmRestore ? (
              <button
                type="button"
                onClick={() => setConfirmRestore(true)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 12px',
                  borderRadius: THEME.radius.md,
                  border: `1px solid ${THEME.colors.border}`,
                  backgroundColor: '#FFFFFF',
                  color: THEME.colors.textSecondary,
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                <RotateCcw size={14} /> Restaurar 7 base
              </button>
            ) : (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '4px 8px', borderRadius: THEME.radius.md, backgroundColor: '#FEF2F2', border: '1px solid #FECACA' }}>
                <span style={{ fontSize: '0.74rem', fontWeight: 700, color: '#991B1B' }}>¿Restaurar base?</span>
                <button type="button" onClick={restoreDefaults} style={{ border: 'none', backgroundColor: '#DC2626', color: '#FFFFFF', borderRadius: '4px', padding: '3px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer' }}>Confirmar</button>
                <button type="button" onClick={() => setConfirmRestore(false)} style={{ border: 'none', backgroundColor: '#E5E7EB', color: '#374151', borderRadius: '4px', padding: '3px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer' }}>Cancelar</button>
              </div>
            )}

            <button
              type="button"
              onClick={startCreate}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 12px',
                borderRadius: THEME.radius.md,
                border: '1px solid #15803D',
                backgroundColor: '#F0FDF4',
                color: '#15803D',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Plus size={14} /> Nueva Receta
            </button>

            <button
              type="button"
              disabled={saving || !dirty}
              onClick={handlePersist}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                borderRadius: THEME.radius.md,
                border: 'none',
                backgroundColor: dirty ? THEME.colors.primary : '#CBD5E1',
                color: '#FFFFFF',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: dirty ? 'pointer' : 'not-allowed',
              }}
            >
              <Save size={14} /> {saving ? 'Guardando...' : 'Guardar Recetas'}
            </button>
          </div>
        )}
      </div>

      {editingIndex !== null && (
        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #86EFAC', borderRadius: THEME.radius.md, padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <strong style={{ fontSize: '0.88rem', color: '#166534', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <ChefHat size={15} /> {editingIndex === 'new' ? 'Crear Nueva Receta Típica' : `Editar Receta: ${form.labelEs}`}
            </strong>
            <button type="button" onClick={() => setEditingIndex(null)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748B' }}>
              <X size={16} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.75rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#374151', marginBottom: '4px' }}>Nombre (ES) *</label>
              <input
                type="text"
                value={form.labelEs}
                onChange={(e) => setForm((p) => ({ ...p, labelEs: e.target.value }))}
                placeholder="Ej: Cazuela de Mariscos"
                style={{ width: '100%', padding: '0.5rem 0.65rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.82rem' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#374151', marginBottom: '4px' }}>Nombre (EN)</label>
              <input
                type="text"
                value={form.labelEn}
                onChange={(e) => setForm((p) => ({ ...p, labelEn: e.target.value }))}
                placeholder="Ej: Seafood Stew"
                style={{ width: '100%', padding: '0.5rem 0.65rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.82rem' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#374151', marginBottom: '4px' }}>Término de Búsqueda / Keyword</label>
              <input
                type="text"
                value={form.searchQuery}
                onChange={(e) => setForm((p) => ({ ...p, searchQuery: e.target.value }))}
                placeholder="Ej: cazuela"
                style={{ width: '100%', padding: '0.5rem 0.65rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.82rem' }}
              />
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#374151', marginBottom: '4px' }}>
              Ingredientes base del Kit (Enter o Coma para añadir)
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', backgroundColor: '#F9FAFB' }}>
              {form.ingredientMatchTerms.map((term) => (
                <span key={term} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#DCFCE7', color: '#166534', fontSize: '0.75rem', fontWeight: 700 }}>
                  {term}
                  <button type="button" onClick={() => removeChip('ingredientMatchTerms', term)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#166534', padding: 0, display: 'inline-flex' }}>
                    <X size={12} />
                  </button>
                </span>
              ))}
              <input
                type="text"
                value={ingredientInput}
                onChange={(e) => setIngredientInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    addChip('ingredientMatchTerms', ingredientInput);
                    setIngredientInput('');
                  }
                }}
                placeholder="Ej: papa criolla, mazorca, guascas..."
                style={{ flex: 1, minWidth: '180px', border: 'none', outline: 'none', background: 'transparent', fontSize: '0.8rem' }}
              />
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#374151', marginBottom: '4px' }}>
              Proteínas Friogan opcionales (solo cuando Carnicería está en vivo)
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', backgroundColor: '#F9FAFB' }}>
              {form.optionalFrioganMatchTerms.map((term) => (
                <span key={term} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#FEE2E2', color: '#991B1B', fontSize: '0.75rem', fontWeight: 700 }}>
                  {term}
                  <button type="button" onClick={() => removeChip('optionalFrioganMatchTerms', term)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#991B1B', padding: 0, display: 'inline-flex' }}>
                    <X size={12} />
                  </button>
                </span>
              ))}
              <input
                type="text"
                value={frioganInput}
                onChange={(e) => setFrioganInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    addChip('optionalFrioganMatchTerms', frioganInput);
                    setFrioganInput('');
                  }
                }}
                placeholder="Ej: pechuga, sobrebarriga..."
                style={{ flex: 1, minWidth: '180px', border: 'none', outline: 'none', background: 'transparent', fontSize: '0.8rem' }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setEditingIndex(null)} style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #D1D5DB', backgroundColor: '#FFFFFF', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}>
              Cancelar
            </button>
            <button
              type="button"
              disabled={!form.labelEs.trim()}
              onClick={commitForm}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '6px 14px', borderRadius: '8px', border: 'none', backgroundColor: form.labelEs.trim() ? '#15803D' : '#CBD5E1', color: '#FFFFFF', fontSize: '0.78rem', fontWeight: 700, cursor: form.labelEs.trim() ? 'pointer' : 'not-allowed' }}
            >
              <Check size={14} /> Aplicar a la lista
            </button>
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: '0.75rem' }}>
        {recipes.map((rec, idx) => {
          const active = rec.isActive !== false;
          return (
            <div
              key={rec.id}
              style={{
                backgroundColor: active ? '#FFFFFF' : '#F8FAFC',
                border: `1px solid ${active ? THEME.colors.border : '#E2E8F0'}`,
                borderRadius: THEME.radius.md,
                padding: '0.85rem',
                opacity: active ? 1 : 0.7,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
                <div>
                  <div style={{ fontSize: '0.9rem', fontWeight: 800, color: THEME.colors.textMain }}>{rec.labelEs}</div>
                  <div style={{ fontSize: '0.72rem', color: THEME.colors.textSecondary }}>
                    Keyword: <code>{rec.searchQuery}</code> · {rec.ingredientMatchTerms.length} ingredientes
                  </div>
                </div>
                {canEdit && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <button
                      type="button"
                      onClick={() => toggleActive(idx)}
                      title={active ? 'Ocultar receta en tienda' : 'Activar receta en tienda'}
                      style={{ border: '1px solid #E2E8F0', background: '#FFFFFF', borderRadius: '6px', padding: '4px 6px', cursor: 'pointer', color: active ? '#15803D' : '#64748B' }}
                    >
                      {active ? <Eye size={14} /> : <EyeOff size={14} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(idx)}
                      title="Editar receta"
                      style={{ border: '1px solid #E2E8F0', background: '#FFFFFF', borderRadius: '6px', padding: '4px 6px', cursor: 'pointer', color: '#1E293B' }}
                    >
                      <Edit3 size={14} />
                    </button>
                    {confirmDeleteId === rec.id ? (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                        <button type="button" onClick={() => deleteRecipe(rec.id)} style={{ border: 'none', backgroundColor: '#DC2626', color: '#FFFFFF', borderRadius: '4px', padding: '3px 6px', fontSize: '0.68rem', fontWeight: 700, cursor: 'pointer' }}>Borrar</button>
                        <button type="button" onClick={() => setConfirmDeleteId(null)} style={{ border: 'none', backgroundColor: '#E5E7EB', color: '#374151', borderRadius: '4px', padding: '3px 6px', fontSize: '0.68rem', fontWeight: 700, cursor: 'pointer' }}>No</button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(rec.id)}
                        title="Eliminar receta"
                        style={{ border: '1px solid #FECACA', background: '#FEF2F2', borderRadius: '6px', padding: '4px 6px', cursor: 'pointer', color: '#DC2626' }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                {rec.ingredientMatchTerms.map((t) => (
                  <span key={t} style={{ fontSize: '0.68rem', padding: '2px 7px', borderRadius: '9999px', backgroundColor: '#F0FDF4', color: '#166534', border: '1px solid #BBF7D0', fontWeight: 600 }}>
                    {t}
                  </span>
                ))}
                {rec.optionalFrioganMatchTerms.map((t) => (
                  <span key={t} style={{ fontSize: '0.68rem', padding: '2px 7px', borderRadius: '9999px', backgroundColor: '#FEF2F2', color: '#991B1B', border: '1px solid #FECACA', fontWeight: 600 }}>
                    {t}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
