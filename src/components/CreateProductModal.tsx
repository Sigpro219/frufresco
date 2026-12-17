'use client';

import { useState, useEffect } from 'react';
import Image from 'next/image';
import { supabase, Product } from '@/lib/supabase';
import { diagnoseStorageError } from '@/lib/errorUtils';
import { CATEGORY_MAP, REVERSE_CATEGORY_MAP } from '@/lib/constants';
import { Wand2, Sparkles, Loader2, Lock } from 'lucide-react';
import { triggerProductRevalidation } from '@/lib/revalidate';
import { optimizeImageForUpload } from '@/lib/imageOptimizer';
import { resolveSafeMinInventoryLevel } from '@/lib/procurement/buyerCardGroups';
import { validateProductCatalogRules, extractPackagingWeightKg } from '@/lib/products/productValidation';

interface CreateProductModalProps {
    onClose: () => void;
    onSave: () => void;
}

export default function CreateProductModal({ onClose, onSave }: CreateProductModalProps) {
    const [loading, setLoading] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [formData, setFormData] = useState({
        name: '',
        sku: '',
        accounting_id: '',
        category: 'FR',
        unit_of_measure: 'Kg',
        weight_kg: 1.0,
        description: '',
        image_url: '',
        is_active: true,
        show_on_web: true,
        min_inventory_level: 0,
        iva_rate: 19,
        display_name: '',
        web_unit: 'Kg',
        web_conversion_factor: 1.0,
        name_en: '',
        description_en: '',
        buying_team: '',
        procurement_method: 'Compras Generales',
        inventory_group: '',
        purchase_sublist: '',
        tags: [] as string[],
        parent_id: null as string | null,
        utility_deviation_pct: 0,
        inherit_price: false,
        requires_label: false
    });
    const [allProducts, setAllProducts] = useState<Product[]>([]);
    const [parentSearch, setParentSearch] = useState('');
    const [showParentResults, setShowParentResults] = useState(false);

    const [generatingAI, setGeneratingAI] = useState(false);
    const [tagInput, setTagInput] = useState('');
    const [inventoryGroups, setInventoryGroups] = useState<string[]>([]);
    const [purchaseSublists, setPurchaseSublists] = useState<string[]>([]);

    const [options, setOptions] = useState<any[]>([]);
    const [variants, setVariants] = useState<any[]>([]);
    const [imageFile, setImageFile] = useState<File | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [conversionFactorInput, setConversionFactorInput] = useState('1,0');

    // Mapeo técnico de unidades para evitar colisiones (Ej: Lb vs Lt)

    // Ayudante para generar SKU técnico basado en estándares (CATEGORIA-ID)
    const generateSKU = (category: string, id: string | number) => {
        const catPrefix = category || 'DE';
        const cleanId = id.toString().padStart(5, '0');
        return `${catPrefix}-${cleanId}`;
    };

    const INITIAL_ATTRIBUTES = [
        { name: 'Maduración', values: ['Pintón', 'Verde'] },
        { name: 'Tamaño', values: ['Pequeño', 'Mediano', 'Grande', 'Extra Grande'] },
        { name: 'Calidad', values: ['Primera (Extra)', 'Segunda (Estándar)', 'Industrial'] },
        { name: 'Presentación', values: ['Granel', 'Empacado', 'Malla', 'Caja'] },
        { name: 'Corte', values: ['Entero', 'Picado', 'Troceado', 'Pelado'] },
        { name: 'Proceso', values: ['Lavado', 'Sucio', 'Cepillado'] }
    ];

    const [masterAttributes, setMasterAttributes] = useState(INITIAL_ATTRIBUTES);

    useEffect(() => {
        const fetchMaster = async () => {
            try {
                const { data, error } = await supabase.from('product_attributes_master').select('*').order('name');
                if (error) {
                    console.warn('CreateModal: No master table found, using defaults.');
                    return;
                }
                if (data && data.length > 0) {
                    setMasterAttributes(data.map(attr => ({ 
                        name: attr.name, 
                        values: attr.suggested_values,
                        show_on_web: attr.show_on_web === true,
                        show_in_picking: attr.show_in_picking === true
                    })));
                }
            } catch (err) {
                console.warn('CreateModal: Error fetching master attributes.');
            }
        };
        fetchMaster();

        const fetchNextId = async () => {
            try {
                // Escenario 300: Cálculo numérico real del máximo accounting_id
                const { data } = await supabase
                    .from('products')
                    .select('accounting_id')
                    .not('accounting_id', 'is', null)
                    .range(0, 4999);
                
                let maxId = 0;
                if (data && data.length > 0) {
                    data.forEach((p: any) => {
                        const num = parseInt(String(p.accounting_id).trim(), 10);
                        if (!isNaN(num) && num > maxId) {
                            maxId = num;
                        }
                    });
                }
                const nextId = (maxId > 0 ? maxId + 1 : 1).toString();
                setFormData(prev => {
                    const silentSku = generateSKU(prev.category, nextId);
                    return { ...prev, accounting_id: nextId, sku: silentSku };
                });
            } catch (err) {
                console.error('Error calculando consecutivo contable:', err);
            }
        };
        fetchNextId();

        const fetchAllProducts = async () => {
            try {
                // Escenario 300: Consultar productos maestros (parent_id IS NULL) ordenados por Nombre alfabético
                const { data } = await supabase
                    .from('products')
                    .select('id, name, sku, accounting_id, category, parent_id, purchase_sublist')
                    .is('parent_id', null)
                    .order('name', { ascending: true })
                    .range(0, 4999);
                if (data) setAllProducts(data);
            } catch (err) {
                console.error('Error cargando maestros para selección de padre:', err);
            }
        };
        fetchAllProducts();
    }, []);

    const handleGenerateAI = async () => {
        if (!formData.name) {
            alert('Por favor asigne un nombre al producto primero.');
            return;
        }
        setGeneratingAI(true);
        try {
            const response = await fetch('/api/products/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    name: formData.name, 
                    category: formData.category,
                    current_description: formData.description 
                })
            });

            if (response.ok) {
                const data = await response.json();
                setFormData(prev => ({
                    ...prev,
                    description: data.description_es,
                    description_en: data.description_en,
                    name_en: data.name_en
                }));
            } else {
                const err = await response.json();
                alert('Error IA: ' + (err.error || 'Error desconocido'));
            }
        } catch (error) {
            console.error('AI Generation error:', error);
            alert('Error de conexión con el motor de IA');
        } finally {
            setGeneratingAI(false);
        }
    };

    const handleNameBlur = () => {
        if (!formData.name) return;
        
        // Sugerir SKU si hay ID
        if (!formData.sku && formData.accounting_id) {
            const suggestedSku = generateSKU(formData.category, formData.accounting_id);
            setFormData(prev => ({ ...prev, sku: suggestedSku }));
        }
    };

    // Actualizador inteligente de SKU y descripción al cambiar Categoría, Unidad o ID
    const handleMetadataChange = (field: 'category' | 'unit_of_measure' | 'accounting_id', value: string) => {
        setFormData(prev => {
            const currentSuggestedSku = generateSKU(prev.category, prev.accounting_id);
            
            const nextCategory = field === 'category' ? value : prev.category;
            const nextId = field === 'accounting_id' ? value : prev.accounting_id;
            
            const newSku = (prev.sku === currentSuggestedSku || !prev.sku) && nextId 
                ? generateSKU(nextCategory, nextId) 
                : prev.sku;
            
            const nextUnit = field === 'unit_of_measure' ? value : prev.unit_of_measure;
            const nextWeight = field === 'unit_of_measure'
                ? (value === 'Kg'
                    ? 1.0
                    : (extractPackagingWeightKg(prev.name) ?? (prev.weight_kg > 0 && prev.weight_kg !== 1.0 ? prev.weight_kg : 0.3)))
                : prev.weight_kg;

            return { ...prev, [field]: value, sku: newSku, unit_of_measure: nextUnit, weight_kg: nextWeight };
        });
    };

    const categories = Object.entries(CATEGORY_MAP).map(([id, name]) => ({ id, name }));
    const baseUnits = ['Kg', 'Unidad'];

    // LÓGICA DE VARIANTES (Replicada de VariantModal)
    const addOption = () => {
        if (options.length < 3) {
            setOptions([...options, { name: '', values: [] }]);
        }
    };

    const updateOption = (index: number, name: string, valuesStr: string) => {
        const newOptions = [...options];
        newOptions[index] = {
            name,
            values: valuesStr.split(',').map(v => v.trim()).filter(v => v !== '')
        };
        setOptions(newOptions);
    };

    const removeOption = (index: number) => {
        setOptions(options.filter((_, i) => i !== index));
    };

    const getAttributeCode = (rawVal: any): string => {
        if (!rawVal) return 'X';
        const str = rawVal.toString().trim();
        if (str.includes('|')) {
            const [label, code] = str.split('|');
            const cleanCode = code ? code.replace(/[^a-zA-Z0-9]/g, '') : '';
            const initial = label.substring(0, 1).toUpperCase();
            return cleanCode ? `${initial}${cleanCode}` : initial;
        }
        const clean = str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
        if (clean.length <= 4) return clean;
        return clean.substring(0, 4);
    };

    const generateVariants = () => {
        const activeOptions = options.filter(opt => opt.name && Array.isArray(opt.values) && opt.values.length > 0);

        if (activeOptions.length === 0) {
            if (variants.length > 0) {
                setVariants([]);
            }
            return;
        }

        let results: any[] = [{}];
        activeOptions.forEach(opt => {
            const temp: any[] = [];
            results.forEach(res => {
                opt.values.forEach((val: string) => {
                    temp.push({ ...res, [opt.name]: val });
                });
            });
            results = temp;
        });

        const usedSkus = new Set<string>();
        const newVariants = results.map((combination, idx) => {
            const attrCode = Object.values(combination).map(getAttributeCode).join('.');
            const baseSku = `${formData.sku || 'SKU'}.${attrCode}`;
            let variantSku = baseSku;
            let counter = 1;
            while (usedSkus.has(variantSku)) {
                counter++;
                variantSku = `${baseSku}-${counter}`;
            }
            usedSkus.add(variantSku);

            return {
                id: `v-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 7)}`,
                options: combination,
                sku: variantSku
            };
        });

        setVariants(newVariants);
    };

    // LÓGICA DE CARGA DE IMAGEN
    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            setImageFile(file);
            setPreviewUrl(URL.createObjectURL(file));
        }
    };

    const uploadImage = async () => {
        if (!imageFile) return formData.image_url;

        setUploading(true);
        try {
            const optimizedFile = await optimizeImageForUpload(imageFile, {
                maxWidth: 800,
                maxHeight: 800,
                quality: 0.82
            });

            const fileExt = optimizedFile.name.split('.').pop() || 'webp';
            const fileName = `${formData.sku || 'prod'}-${Date.now()}.${fileExt}`;
            const filePath = `${fileName}`;

            const { error: uploadError } = await supabase.storage
                .from('product-images')
                .upload(filePath, optimizedFile, {
                    cacheControl: '2592000',
                    contentType: optimizedFile.type,
                    upsert: true
                });

            if (uploadError) {
                diagnoseStorageError(uploadError, 'product-images');
                alert('Error subiendo imagen: ' + uploadError.message);
                setUploading(false);
                return formData.image_url;
            }

            const { data: { publicUrl } } = supabase.storage
                .from('product-images')
                .getPublicUrl(filePath);

            setUploading(false);
            return publicUrl;
        } catch (err) {
            console.error('Error optimizing image:', err);
            setUploading(false);
            return formData.image_url;
        }
    };

    const selectedParentObj = formData.parent_id
        ? allProducts.find((p: any) => p.id === formData.parent_id) || null
        : null;
    const isChildProduct = Boolean(formData.parent_id);
    const effectivePurchaseSublist = isChildProduct
        ? (selectedParentObj?.purchase_sublist || '')
        : (formData.purchase_sublist || '');
    const isParentMissingSublist = isChildProduct && !effectivePurchaseSublist.trim();

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const validation = validateProductCatalogRules({
            ...formData,
            purchase_sublist: effectivePurchaseSublist,
        });
        if (validation.blockingErrors.length > 0) {
            alert(validation.blockingErrors.join('\n'));
            return;
        }
        if (validation.warnings.length > 0 && !window.confirm(validation.warnings.join('\n\n'))) {
            return;
        }
        setLoading(true);

        try {
            // 1. Verificación de SKU duplicado antes de procesar imagen
            const { data: existing, error: checkError } = await supabase
                .from('products')
                .select('sku')
                .eq('sku', formData.sku)
                .maybeSingle();

            if (checkError) {
                diagnoseStorageError(checkError, 'products'); // Assuming 'products' is the bucket/table context
                throw checkError;
            }
            if (existing) {
                alert(`Error: El SKU "${formData.sku}" ya está registrado en el sistema.`);
                setLoading(false);
                return;
            }

            const uploadedImageUrl = await uploadImage();

            const { data: newProduct, error } = await supabase
                .from('products')
                .insert([{
                    ...formData,
                    purchase_sublist: effectivePurchaseSublist,
                    weight_kg: formData.unit_of_measure === 'Kg' ? 1.0 : formData.weight_kg,
                    min_inventory_level: resolveSafeMinInventoryLevel(Boolean(formData.parent_id), formData.min_inventory_level),
                    image_url: uploadedImageUrl,
                    options_config: options.map(opt => {
                        const attr: any = masterAttributes.find((a: any) => a.name === opt.name);
                        return {
                            name: opt.name,
                            values: opt.values,
                            show_on_web: attr ? attr.show_on_web === true : true,
                            show_in_picking: attr ? attr.show_in_picking === true : false
                        };
                    }),
                    options: options.reduce((acc: any, opt: any) => {
                        if (opt.name && Array.isArray(opt.values) && opt.values.length > 0) {
                            acc[opt.name] = opt.values;
                        }
                        return acc;
                    }, {}),
                    variants: variants,
                    iva_rate: formData.iva_rate,
                    name_en: formData.name_en,
                    description_en: formData.description_en,
                    tags: formData.tags,
                    parent_id: formData.parent_id,
                    utility_deviation_pct: formData.utility_deviation_pct,
                    inherit_price: formData.inherit_price
                }])
                .select()
                .single();

            if (error) throw error;

            // 2. Sincronizar tabla dedicada de variantes garantizando unicidad de SKU
            if (newProduct && variants && variants.length > 0) {
                const { data: existingDbVariants } = await supabase
                    .from('product_variants')
                    .select('sku');

                const existingOtherSkus = new Set((existingDbVariants || []).map((ev: any) => ev.sku));
                const seenBatchSkus = new Set<string>();

                const formattedVariants = variants.map((v, idx) => {
                    let vSku = (v.sku && v.sku.trim()) || `${formData.sku || 'SKU'}-V${idx + 1}`;
                    let testSku = vSku;
                    let c = 2;
                    while (seenBatchSkus.has(testSku) || existingOtherSkus.has(testSku)) {
                        testSku = `${vSku}-${c}`;
                        c++;
                    }
                    seenBatchSkus.add(testSku);

                    return {
                        product_id: newProduct.id,
                        sku: testSku,
                        options: v.options,
                        image_url: v.image_url || null,
                        price_adjustment_percent: v.price_adjustment_percent || 0,
                        is_active: true
                    };
                });

                const { error: variantError } = await supabase
                    .from('product_variants')
                    .insert(formattedVariants);

                if (variantError) console.error("Error al guardar variantes iniciales:", variantError);
            }

            triggerProductRevalidation();
            onSave();
            onClose();
        } catch (error: any) {
            alert('Error al crear producto: ' + error.message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.7)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            backdropFilter: 'blur(8px)',
            padding: '2rem'
        }}>
            <div style={{
                backgroundColor: 'white',
                padding: '1.5rem 2rem',
                borderRadius: '20px',
                width: '100%',
                maxWidth: '1100px',
                maxHeight: '95vh',
                overflowY: 'auto',
                boxShadow: '0 25px 60px rgba(0,0,0,0.4)',
                border: '1px solid #E5E7EB'
            }}>
                <header style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1rem', borderBottom: '1px solid #f3f4f6', paddingBottom: '0.8rem' }}>
                    <h2 style={{ fontSize: '1.6rem', fontWeight: '900', color: '#111827', margin: 0 }}>Nuevo SKU Maestro</h2>
                    <button onClick={onClose} style={{ border: 'none', background: 'none', fontSize: '1.8rem', cursor: 'pointer', color: '#9CA3AF', lineHeight: 1 }}></button>
                </header>

                <form onSubmit={handleSubmit}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '3rem' }}>
                        {/* COLUMNA IZQUIERDA: INFO GENERAL E IMAGEN */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            <h3 style={{ fontSize: '1rem', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', borderLeft: '4px solid var(--primary)', paddingLeft: '10px', marginBottom: '0.5rem' }}>1. Datos del Producto</h3>

                            <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '0.8rem' }}>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#6B7280', marginBottom: '4px' }}>Nombre del Producto</label>
                                    <input
                                        required
                                        type="text"
                                        value={formData.name}
                                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                        onBlur={handleNameBlur}
                                        placeholder="Ej: Manzana Gala Selección"
                                        style={{ width: '100%', padding: '0.6rem 0.8rem', borderRadius: '10px', border: '1px solid #D1D5DB', fontSize: '0.95rem', fontWeight: '600' }}
                                    />
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                                    <div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                                            <label style={{ fontSize: '0.75rem', fontWeight: '800', color: '#1E293B' }}>ID Contable</label>
                                            <span style={{ fontSize: '0.60rem', fontWeight: 800, color: '#0369A1', backgroundColor: '#E0F2FE', padding: '1px 5px', borderRadius: '4px' }}>Auto</span>
                                        </div>
                                        <input
                                            readOnly
                                            disabled
                                            type="text"
                                            value={formData.accounting_id ? `#${formData.accounting_id}` : 'Generando...'}
                                            title="Consecutivo oficial generado automáticamente por el sistema para control contable (No modificable)"
                                            style={{ 
                                                width: '100%', 
                                                padding: '0.6rem', 
                                                borderRadius: '10px', 
                                                border: '1.5px solid #CBD5E1', 
                                                fontSize: '0.95rem', 
                                                fontWeight: '900', 
                                                textAlign: 'center', 
                                                backgroundColor: '#F1F5F9', 
                                                color: '#0F172A',
                                                cursor: 'not-allowed'
                                            }}
                                        />
                                    </div>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#6B7280', marginBottom: '4px' }}>IVA %</label>
                                        <select
                                            value={formData.iva_rate}
                                            onChange={(e) => setFormData({ ...formData, iva_rate: parseInt(e.target.value) })}
                                            style={{ width: '100%', padding: '0.6rem', borderRadius: '10px', border: '1px solid #10B981', fontSize: '0.95rem', fontWeight: '800', color: '#065F46', backgroundColor: '#ECFDF5' }}
                                        >
                                            <option value={19}>19</option>
                                            <option value={5}>5</option>
                                            <option value={0}>0</option>
                                        </select>
                                    </div>
                                </div>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.8rem' }}>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#6B7280', marginBottom: '4px' }}>Categoría</label>
                                    <select
                                        value={formData.category}
                                        onChange={(e) => handleMetadataChange('category', e.target.value)}
                                        style={{ width: '100%', padding: '0.6rem', borderRadius: '10px', border: '1px solid #D1D5DB', fontSize: '0.9rem', fontWeight: '600' }}
                                    >
                                        {categories.map(cat => <option key={cat.id} value={cat.id}>{cat.name} ({cat.id})</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#6B7280', marginBottom: '4px' }}>Unidad Base</label>
                                    <select
                                        value={formData.unit_of_measure}
                                        onChange={(e) => handleMetadataChange('unit_of_measure', e.target.value)}
                                        style={{ width: '100%', padding: '0.6rem', borderRadius: '10px', border: '1px solid #D1D5DB', fontSize: '0.9rem', fontWeight: '600' }}
                                    >
                                        {baseUnits.map(unit => <option key={unit} value={unit}>{unit}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: formData.unit_of_measure === 'Unidad' ? '#065F46' : '#6B7280', marginBottom: '4px' }}>
                                        {formData.unit_of_measure === 'Unidad' ? 'Peso Unit. (kg)' : 'Peso Log. (kg)'}
                                    </label>
                                    <input
                                        type="number"
                                        step="0.001"
                                        min="0.001"
                                        readOnly={formData.unit_of_measure === 'Kg'}
                                        disabled={formData.unit_of_measure === 'Kg'}
                                        value={formData.unit_of_measure === 'Kg' ? 1.0 : formData.weight_kg}
                                        onChange={(e) => setFormData({ ...formData, weight_kg: parseFloat(e.target.value) || 0 })}
                                        style={{
                                            width: '100%',
                                            padding: '0.6rem',
                                            borderRadius: '10px',
                                            border: formData.unit_of_measure === 'Unidad' ? '1.5px solid #10B981' : '1px solid #D1D5DB',
                                            backgroundColor: formData.unit_of_measure === 'Kg' ? '#F1F5F9' : '#FFFFFF',
                                            fontSize: '0.9rem',
                                            fontWeight: '700'
                                        }}
                                    />
                                </div>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.8rem', backgroundColor: '#F8FAFC', padding: '0.8rem', borderRadius: '12px', border: '1px solid #E2E8F0', alignItems: 'center' }}>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: Boolean(formData.parent_id) ? '#64748B' : '#475569', marginBottom: '4px' }}>Control de Stock Mínimo</label>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <input 
                                            type="number"
                                            disabled={Boolean(formData.parent_id)}
                                            value={Boolean(formData.parent_id) ? 0 : formData.min_inventory_level}
                                            onChange={(e) => {
                                                if (Boolean(formData.parent_id)) return;
                                                setFormData({ ...formData, min_inventory_level: parseInt(e.target.value) || 0 });
                                            }}
                                            style={{
                                                width: '100%',
                                                padding: '0.6rem',
                                                borderRadius: '8px',
                                                border: '1px solid #CBD5E1',
                                                fontSize: '0.95rem',
                                                fontWeight: '800',
                                                color: Boolean(formData.parent_id) ? '#94A3B8' : '#0F172A',
                                                backgroundColor: Boolean(formData.parent_id) ? '#F1F5F9' : '#FFFFFF',
                                                cursor: Boolean(formData.parent_id) ? 'not-allowed' : 'text'
                                            }}
                                            placeholder="0"
                                        />
                                        <span style={{ fontSize: '0.75rem', color: '#64748B', fontWeight: '700' }}>{formData.unit_of_measure}</span>
                                    </div>
                                    {Boolean(formData.parent_id) && (
                                        <span style={{ display: 'block', fontSize: '0.68rem', color: '#64748B', fontWeight: '600', marginTop: '4px' }}>
                                            Se gestiona exclusivamente en el SKU Padre
                                        </span>
                                    )}
                                </div>
                                <div style={{ backgroundColor: '#F1F5F9', padding: '0.5rem 0.8rem', borderRadius: '8px', border: '1px solid #E2E8F0', fontSize: '0.70rem', color: '#64748B', lineHeight: 1.25 }}>
                                    <span style={{ fontWeight: 800, color: '#334155', display: 'block', marginBottom: '2px' }}>🔒 Sincronización Contable:</span>
                                    Asignación automática <strong style={{ color: '#0284C7' }}>ID #{formData.accounting_id || '---'}</strong> para World Office.
                                </div>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.8rem', borderTop: '1px dashed #E5E7EB', paddingTop: '0.8rem' }}>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#6B7280', marginBottom: '4px' }}>Alistamiento</label>
                                    <select
                                        value={formData.buying_team?.toUpperCase() || ''}
                                        onChange={(e) => setFormData({ ...formData, buying_team: e.target.value })}
                                        style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.8rem', fontWeight: '700' }}
                                    >
                                        <option value="">SELECCIONAR EQUIPO...</option>
                                        <option value="ALISTAMIENTO ABARROTES Y FRUTOS SECOS">ALISTAMIENTO ABARROTES Y FRUTOS SECOS</option>
                                        <option value="ALISTAMIENTO AGUACATES">ALISTAMIENTO AGUACATES</option>
                                        <option value="ALISTAMIENTO BATAVIA">ALISTAMIENTO BATAVIA</option>
                                        <option value="ALISTAMIENTO FRESAS Y MORAS">ALISTAMIENTO FRESAS Y MORAS</option>
                                        <option value="ALISTAMIENTO FRUTAS DE ALTA DEMANDA">ALISTAMIENTO FRUTAS DE ALTA DEMANDA</option>
                                        <option value="ALISTAMIENTO FRUTAS DE BAJA DEMANDA">ALISTAMIENTO FRUTAS DE BAJA DEMANDA</option>
                                        <option value="ALISTAMIENTO HORTALIZAS">ALISTAMIENTO HORTALIZAS</option>
                                        <option value="ALISTAMIENTO LACTEOS Y REFRIGERADOS">ALISTAMIENTO LACTEOS Y REFRIGERADOS</option>
                                        <option value="ALISTAMIENTO PAPAS Y TUBERCULOS">ALISTAMIENTO PAPAS Y TUBERCULOS</option>
                                        <option value="ALISTAMIENTO PLATANOS">ALISTAMIENTO PLATANOS</option>
                                        <option value="ALISTAMIENTO PROCESADOS">ALISTAMIENTO PROCESADOS</option>
                                        <option value="ALISTAMIENTO TOMATES">ALISTAMIENTO TOMATES</option>
                                        <option value="ALISTAMIENTO VERDURAS">ALISTAMIENTO VERDURAS</option>
                                    </select>
                                </div>
                                <div>
                                    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.75rem', fontWeight: '800', color: '#6B7280', marginBottom: '4px', gap: '4px' }}>
                                        <span>Sublista de Compra</span>
                                        {isChildProduct && (
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.66rem', fontWeight: '700', color: '#1D4ED8', backgroundColor: '#DBEAFE', padding: '1px 6px', borderRadius: '9999px' }}>
                                                <Lock size={10} /> Heredado del Padre
                                            </span>
                                        )}
                                    </label>
                                    <select
                                        value={effectivePurchaseSublist.toUpperCase()}
                                        disabled={isChildProduct}
                                        onChange={(e) => setFormData({ ...formData, purchase_sublist: e.target.value })}
                                        style={{
                                            width: '100%',
                                            padding: '0.5rem',
                                            borderRadius: '8px',
                                            border: isChildProduct ? '1px solid #93C5FD' : '1px solid #D1D5DB',
                                            fontSize: '0.8rem',
                                            fontWeight: '700',
                                            backgroundColor: isChildProduct ? '#EFF6FF' : '#FFFFFF',
                                            color: isChildProduct ? '#1E3A8A' : 'inherit',
                                            cursor: isChildProduct ? 'not-allowed' : 'pointer',
                                            opacity: isChildProduct ? 0.9 : 1
                                        }}
                                    >
                                        <option value="">SELECCIONAR SUBLISTA...</option>
                                        {effectivePurchaseSublist.trim() !== '' &&
                                            !['DESPENSA', 'FRUTA SELECCIONADA', 'HORTALIZA SELECCIONADA', 'PEDIDOS GINGER', 'PEDIDOS JULIO', 'PEDIDOS NELSON', 'PLATANOS', 'TOMATE', 'TUBERCULOS - PAPA', 'VERDURAS'].includes(effectivePurchaseSublist.toUpperCase()) && (
                                                <option value={effectivePurchaseSublist.toUpperCase()}>{effectivePurchaseSublist.toUpperCase()}</option>
                                            )}
                                        <option value="DESPENSA">DESPENSA</option>
                                        <option value="FRUTA SELECCIONADA">FRUTA SELECCIONADA</option>
                                        <option value="HORTALIZA SELECCIONADA">HORTALIZA SELECCIONADA</option>
                                        <option value="PEDIDOS GINGER">PEDIDOS GINGER</option>
                                        <option value="PEDIDOS JULIO">PEDIDOS JULIO</option>
                                        <option value="PEDIDOS NELSON">PEDIDOS NELSON</option>
                                        <option value="PLATANOS">PLATANOS</option>
                                        <option value="TOMATE">TOMATE</option>
                                        <option value="TUBERCULOS - PAPA">TUBERCULOS - PAPA</option>
                                        <option value="VERDURAS">VERDURAS</option>
                                    </select>
                                    {isParentMissingSublist && (
                                        <p style={{ margin: '4px 0 0', fontSize: '0.68rem', color: '#B45309', fontWeight: '600' }}>
                                            El Padre (#{selectedParentObj?.accounting_id || ''}) no tiene Sublista asignada; asígnala primero en el Padre.
                                        </p>
                                    )}
                                </div>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.8rem' }}>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#6B7280', marginBottom: '4px' }}>Gestión de Compras</label>
                                    <select
                                        value={formData.procurement_method?.toUpperCase() || ''}
                                        onChange={(e) => setFormData({ ...formData, procurement_method: e.target.value })}
                                        style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.8rem', fontWeight: '700' }}
                                    >
                                        <option value="">SELECCIONAR MÉTODO...</option>
                                        <option value="COMPRAS GENERALES">COMPRAS GENERALES</option>
                                        <option value="COMPRAS MENORES">COMPRAS MENORES</option>
                                        <option value="COMPRAS NOCHE">COMPRAS NOCHE</option>
                                        <option value="CONTRATACIÓN DIRECTA">CONTRATACIÓN DIRECTA</option>
                                        <option value="IMPORTACIÓN">IMPORTACIÓN</option>
                                        <option value="LOCAL">LOCAL</option>
                                    </select>
                                </div>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#6B7280', marginBottom: '4px' }}>Grupo Inventario</label>
                                    <select
                                        value={formData.inventory_group?.toUpperCase() || ''}
                                        onChange={(e) => setFormData({ ...formData, inventory_group: e.target.value })}
                                        style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.8rem', fontWeight: '700' }}
                                    >
                                        <option value="">SELECCIONAR GRUPO...</option>
                                        <option value="INVENTARIO DE ABARROTES, FRUTOS SECOS, LACTEOS Y CARNES FRIAS">INVENTARIO DE ABARROTES, FRUTOS SECOS, LACTEOS Y CARNES FRIAS</option>
                                        <option value="INVENTARIO DE FRESAS Y MORAS">INVENTARIO DE FRESAS Y MORAS</option>
                                        <option value="INVENTARIO DE FRUTAS Y OTROS">INVENTARIO DE FRUTAS Y OTROS</option>
                                        <option value="INVENTARIO DE HORTALIZAS">INVENTARIO DE HORTALIZAS</option>
                                        <option value="INVENTARIO DE PAPAS, PLATANO, TOMATE Y AGUACATES">INVENTARIO DE PAPAS, PLATANO, TOMATE Y AGUACATES</option>
                                        <option value="INVENTARIO DE VERDURAS">INVENTARIO DE VERDURAS</option>
                                    </select>
                                </div>
                            </div>

                            {/* VINCULACIÓN A PADRE (ESCENARIO 300) */}
                            <div style={{ position: 'relative' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                                    <label style={{ fontSize: '0.75rem', fontWeight: '800', color: '#475569' }}>Vincular a Producto Padre (Opcional)</label>
                                    <span style={{ fontSize: '0.65rem', color: '#64748B' }}>Para sub-cortes o fraccionados</span>
                                </div>
                                <div style={{ position: 'relative' }}>
                                    <input
                                        type="text"
                                        placeholder="Escribe para buscar padre por nombre o ID contable..."
                                        value={parentSearch || (formData.parent_id ? (() => {
                                            const p = allProducts.find(i => i.id === formData.parent_id);
                                            return p ? `#${p.accounting_id || '---'} - ${p.name}` : '';
                                        })() : '')}
                                        onChange={(e) => {
                                            setParentSearch(e.target.value);
                                            setShowParentResults(true);
                                        }}
                                        onFocus={() => setShowParentResults(true)}
                                        style={{ width: '100%', padding: '0.6rem 0.8rem', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '0.9rem', fontWeight: 'bold', color: formData.parent_id ? '#0284C7' : '#0F172A', backgroundColor: '#FFFFFF' }}
                                    />
                                    {formData.parent_id && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setFormData({ ...formData, parent_id: null });
                                                setParentSearch('');
                                                setShowParentResults(false);
                                            }}
                                            style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', color: '#94A3B8', cursor: 'pointer', fontSize: '1rem', fontWeight: 'bold' }}
                                            title="Desvincular producto padre"
                                        >
                                            ✕
                                        </button>
                                    )}
                                </div>
                                {showParentResults && (
                                    <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, backgroundColor: 'white', border: '1.5px solid #CBD5E1', borderRadius: '12px', marginTop: '6px', boxShadow: '0 12px 30px rgba(0,0,0,0.15)', zIndex: 100, maxHeight: '260px', overflowY: 'auto' }}>
                                        <div 
                                            onClick={() => {
                                                setFormData({ ...formData, parent_id: null });
                                                setParentSearch('');
                                                setShowParentResults(false);
                                            }}
                                            style={{ padding: '0.6rem 0.8rem', borderBottom: '1px solid #F1F5F9', cursor: 'pointer', color: '#DC2626', fontWeight: '800', fontSize: '0.8rem', backgroundColor: '#FEF2F2' }}
                                        >
                                            ✕ Ninguno (Producto Maestro Independiente)
                                        </div>
                                        {(() => {
                                            const searchLower = parentSearch.trim().toLowerCase();
                                            const filtered = allProducts.filter(p => {
                                                if (!searchLower) return true;
                                                const nameMatch = (p.name || '').toLowerCase().includes(searchLower);
                                                const idMatch = (p.accounting_id ? String(p.accounting_id) : '').includes(searchLower);
                                                return nameMatch || idMatch;
                                            });

                                            // Priorizar la categoría activa seleccionada en el formulario
                                            const prioritized = [...filtered].sort((a, b) => {
                                                const aIsSameCat = a.category === formData.category ? 1 : 0;
                                                const bIsSameCat = b.category === formData.category ? 1 : 0;
                                                if (bIsSameCat !== aIsSameCat) return bIsSameCat - aIsSameCat;
                                                return (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' });
                                            });

                                            if (prioritized.length === 0) {
                                                return (
                                                    <div style={{ padding: '0.8rem', textAlign: 'center', color: '#64748B', fontSize: '0.8rem' }}>
                                                        No se encontraron productos maestros que coincidan con &quot;{parentSearch}&quot;
                                                    </div>
                                                );
                                            }

                                            return prioritized.map(p => {
                                                const isSameCat = p.category === formData.category;
                                                return (
                                                    <div 
                                                        key={p.id}
                                                        onClick={() => {
                                                            setFormData({
                                                                ...formData,
                                                                parent_id: p.id,
                                                                min_inventory_level: 0,
                                                                purchase_sublist: p.purchase_sublist || formData.purchase_sublist
                                                            });
                                                            setParentSearch('');
                                                            setShowParentResults(false);
                                                        }}
                                                        style={{ 
                                                            padding: '0.6rem 0.8rem', 
                                                            borderBottom: '1px solid #F1F5F9', 
                                                            cursor: 'pointer',
                                                            display: 'flex',
                                                            justifyContent: 'space-between',
                                                            alignItems: 'center',
                                                            backgroundColor: p.id === formData.parent_id ? '#F0F9FF' : '#FFFFFF'
                                                        }}
                                                    >
                                                        <div>
                                                            <div style={{ fontWeight: '800', color: '#0F172A', fontSize: '0.86rem' }}>{p.name}</div>
                                                            <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '1px' }}>
                                                                ID Contable: <strong style={{ color: '#0284C7' }}>#{p.accounting_id || 'N/A'}</strong>
                                                            </div>
                                                        </div>
                                                        {isSameCat && (
                                                            <span style={{ fontSize: '0.62rem', fontWeight: 800, color: '#0D7A57', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', padding: '1.5px 6px', borderRadius: '4px' }}>
                                                                Misma Categoría
                                                            </span>
                                                        )}
                                                    </div>
                                                );
                                            });
                                        })()}
                                    </div>
                                )}
                            </div>

                            {/* CONFIGURACIÓN FRACCIONADO (NUEVO) */}
                            {formData.parent_id && (
                                <div style={{ padding: '1rem', backgroundColor: '#EFF6FF', borderRadius: '14px', border: '1px solid #BFDBFE', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#1E40AF', fontWeight: '800', fontSize: '0.75rem' }}>
                                            <span>HIJO FRACCIONADO</span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <span style={{ fontSize: '0.65rem', fontWeight: '800', color: formData.inherit_price ? '#2563EB' : '#6B7280' }}>
                                                {formData.inherit_price ? 'HEREDAR PRECIO' : 'PRECIO INDEPENDIENTE'}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => setFormData({ ...formData, inherit_price: !formData.inherit_price })}
                                                style={{ width: '36px', height: '18px', borderRadius: '9px', backgroundColor: formData.inherit_price ? '#2563EB' : '#D1D5DB', border: 'none', position: 'relative', cursor: 'pointer', transition: '0.2s' }}
                                            >
                                                <div style={{ width: '14px', height: '14px', borderRadius: '50%', backgroundColor: 'white', position: 'absolute', top: '2px', left: formData.inherit_price ? '20px' : '2px', transition: '0.2s' }} />
                                            </button>
                                        </div>
                                    </div>
                                    {formData.inherit_price && (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                            <div style={{ flex: 1 }}>
                                                <label style={{ display: 'block', fontSize: '0.65rem', fontWeight: '900', color: '#1E40AF', marginBottom: '2px' }}>Ajuste Utilidad %</label>
                                                <input 
                                                    type="number"
                                                    value={formData.utility_deviation_pct}
                                                    onChange={(e) => setFormData({ ...formData, utility_deviation_pct: parseFloat(e.target.value) || 0 })}
                                                    style={{ width: '100%', padding: '0.4rem', borderRadius: '6px', border: '1px solid #2563EB', fontWeight: '900', textAlign: 'center' }}
                                                />
                                            </div>
                                            <div style={{ flex: 1, textAlign: 'right', fontSize: '0.65rem', color: '#1E40AF' }}>
                                                Heredará del padre <br />
                                                <strong>{allProducts.find(p => p.id === formData.parent_id)?.sku}</strong>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                            
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', borderTop: '1px solid #f3f4f6', paddingTop: '1rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <label style={{ fontSize: '0.75rem', fontWeight: '800', color: '#6B7280' }}>Descripción ES/EN + IA</label>
                                    <button
                                        type="button"
                                        onClick={handleGenerateAI}
                                        disabled={generatingAI}
                                        style={{ padding: '3px 8px', borderRadius: '6px', border: 'none', backgroundColor: '#EEF2FF', color: '#4F46E5', fontSize: '0.65rem', fontWeight: '800', cursor: 'pointer' }}
                                    >
                                        {generatingAI ? '...' : 'IA'}
                                    </button>
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.8rem' }}>
                                    <textarea
                                        value={formData.description}
                                        onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                                        placeholder="Español..."
                                        style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.8rem', minHeight: '60px' }}
                                    />
                                    <textarea
                                        value={formData.description_en}
                                        onChange={(e) => setFormData({ ...formData, description_en: e.target.value })}
                                        placeholder="English..."
                                        style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #E5E7EB', fontSize: '0.8rem', minHeight: '60px', backgroundColor: '#F9FAFB' }}
                                    />
                                </div>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '1rem', marginTop: '0.5rem' }}>
                                <div style={{ backgroundColor: '#FFF7ED', padding: '0.8rem', borderRadius: '12px', border: '1px solid #FFEDD5' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                                        <input type="checkbox" checked={formData.show_on_web} onChange={(e) => setFormData({ ...formData, show_on_web: e.target.checked })} style={{ width: '16px', height: '16px' }} />
                                        <label style={{ fontSize: '0.8rem', fontWeight: '800', color: '#9A3412' }}>Configuración Web B2C (Público)</label>
                                    </div>
                                    <p style={{ fontSize: '0.7rem', color: '#C2410C', marginBottom: '10px', lineHeight: 1.3 }}>
                                        Si está activo, el producto se publicará en la tienda. Define el nombre público, la unidad de venta (ej. Atado) y su peso en kg (ej. 0.25) para descargar correctamente el inventario logístico.
                                    </p>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                        <input
                                            type="text"
                                            placeholder="Nombre Público (Web)"
                                            value={formData.display_name}
                                            onChange={(e) => setFormData({ ...formData, display_name: e.target.value })}
                                            style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #FFD8A8', fontSize: '0.85rem' }}
                                        />
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                                            <select
                                                value={formData.web_unit}
                                                onChange={(e) => {
                                                    const newUnit = e.target.value;
                                                    const lower = newUnit.trim().toLowerCase();
                                                    let newFactor = formData.web_conversion_factor;
                                                    let newInput = conversionFactorInput;

                                                    if (lower === 'libra' || lower.includes('libra') || lower === 'lb') {
                                                        newFactor = 0.5;
                                                        newInput = '0,5';
                                                    } else if (lower === 'kg' || lower === 'kilo' || lower.includes('kilo')) {
                                                        newFactor = 1.0;
                                                        newInput = '1,0';
                                                    }

                                                    setFormData({
                                                        ...formData,
                                                        web_unit: newUnit,
                                                        web_conversion_factor: newFactor
                                                    });
                                                    setConversionFactorInput(newInput);
                                                }}
                                                style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #FFD8A8', fontSize: '0.8rem', fontWeight: '700' }}
                                            >
                                                <option value="">Unidad Web...</option>
                                                {baseUnits.map(unit => <option key={unit} value={unit}>{unit}</option>)}
                                            </select>
                                            <input
                                                type="text"
                                                placeholder="Factor (kg)"
                                                value={conversionFactorInput}
                                                onChange={(e) => {
                                                    const val = e.target.value;
                                                    if (/^[0-9,.]*$/.test(val)) {
                                                        setConversionFactorInput(val);
                                                        const normalized = val.replace(',', '.');
                                                        if (!isNaN(parseFloat(normalized))) {
                                                            setFormData({ ...formData, web_conversion_factor: parseFloat(normalized) });
                                                        }
                                                    }
                                                }}
                                                onBlur={() => {
                                                    const lower = (formData.web_unit || '').trim().toLowerCase();
                                                    if (lower === 'libra' || lower.includes('libra') || lower === 'lb') {
                                                        setConversionFactorInput('0,5');
                                                        setFormData(prev => ({ ...prev, web_conversion_factor: 0.5 }));
                                                        return;
                                                    }
                                                    if (lower === 'kg' || lower === 'kilo' || lower.includes('kilo')) {
                                                        setConversionFactorInput('1,0');
                                                        setFormData(prev => ({ ...prev, web_conversion_factor: 1.0 }));
                                                        return;
                                                    }
                                                    const normalized = conversionFactorInput.replace(',', '.');
                                                    const parsed = parseFloat(normalized);
                                                    if (isNaN(parsed) || parsed <= 0) {
                                                        setConversionFactorInput('1,0');
                                                        setFormData(prev => ({ ...prev, web_conversion_factor: 1.0 }));
                                                    } else {
                                                        setConversionFactorInput(parsed.toString().replace('.', ','));
                                                        setFormData(prev => ({ ...prev, web_conversion_factor: parsed }));
                                                    }
                                                }}
                                                style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #FFD8A8', fontSize: '0.8rem', fontWeight: '700', textAlign: 'center' }}
                                            />
                                        </div>
                                        <div style={{ marginTop: '1rem' }}>
                                            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '800', color: '#9A3412', marginBottom: '4px' }}>Etiquetas (Tags) - Búsqueda Web</label>
                                            <div style={{ 
                                                display: 'flex', 
                                                flexWrap: 'wrap', 
                                                gap: '8px', 
                                                padding: '0.5rem', 
                                                border: '1px solid #FFD8A8', 
                                                borderRadius: '10px', 
                                                backgroundColor: 'white',
                                                minHeight: '45px',
                                                alignItems: 'center'
                                            }}>
                                                {formData.tags.map((tag, idx) => (
                                                    <div key={idx} style={{
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: '6px',
                                                        backgroundColor: '#FFF7ED',
                                                        color: '#C2410C',
                                                        padding: '4px 10px',
                                                        borderRadius: '20px',
                                                        fontSize: '0.8rem',
                                                        fontWeight: '700',
                                                        border: '1px solid #FED7AA'
                                                    }}>
                                                        {tag}
                                                        <button
                                                            type="button"
                                                            onClick={() => setFormData({ ...formData, tags: formData.tags.filter((_, i) => i !== idx) })}
                                                            style={{ background: 'none', border: 'none', color: '#EA580C', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: 0 }}
                                                        >
                                                            
                                                        </button>
                                                    </div>
                                                ))}
                                                <input
                                                    type="text"
                                                    placeholder={formData.tags.length === 0 ? "Ej: organico, oferta, temporada..." : "Agregar tag..."}
                                                    value={tagInput}
                                                    onChange={(e) => setTagInput(e.target.value)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter' || e.key === ',') {
                                                            e.preventDefault();
                                                            const newTag = tagInput.trim().toLowerCase();
                                                            if (newTag && !formData.tags.includes(newTag)) {
                                                                setFormData({ ...formData, tags: [...formData.tags, newTag] });
                                                                setTagInput('');
                                                            }
                                                        } else if (e.key === 'Backspace' && tagInput === '' && formData.tags.length > 0) {
                                                            setFormData({ ...formData, tags: formData.tags.slice(0, -1) });
                                                        }
                                                    }}
                                                    style={{ 
                                                        flex: 1, 
                                                        minWidth: '120px', 
                                                        border: 'none', 
                                                        outline: 'none', 
                                                        fontSize: '0.9rem', 
                                                        backgroundColor: 'transparent',
                                                        color: '#9A3412',
                                                        fontWeight: '600'
                                                    }}
                                                />
                                            </div>
                                            <p style={{ fontSize: '0.7rem', color: '#7C2D12', marginTop: '4px' }}>Presiona <strong>Enter</strong> o <strong>Coma (,)</strong> para añadir la etiqueta.</p>
                                        </div>
                                    </div>
                                </div>
                                <div style={{ marginTop: '0.5rem', position: 'relative' }}>
                                    <div style={{ border: '2px dashed #D1D5DB', borderRadius: '12px', padding: '0.5rem', textAlign: 'center', backgroundColor: '#F9FAFB', height: '80px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        {previewUrl ? (
                                            <Image src={previewUrl} alt="" width={80} height={80} style={{ height: '70px', width: 'auto', borderRadius: '8px' }} />
                                        ) : (
                                            <span style={{ fontSize: '1.5rem' }}></span>
                                        )}
                                        <input type="file" accept="image/*" onChange={handleFileChange} style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} />
                                    </div>
                                </div>
                            </div>
                            
                            <div style={{ 
                                display: 'flex', 
                                alignItems: 'center', 
                                gap: '8px', 
                                marginTop: '1rem', 
                                padding: '0.8rem', 
                                backgroundColor: formData.requires_label ? '#ECFDF5' : '#F9FAFB', 
                                borderRadius: '12px',
                                border: `1px solid ${formData.requires_label ? '#A7F3D0' : '#D1D5DB'}`
                            }}>
                                <input 
                                    type="checkbox" 
                                    id="create_requires_label"
                                    checked={formData.requires_label} 
                                    onChange={(e) => setFormData({ ...formData, requires_label: e.target.checked })} 
                                    style={{ width: '16px', height: '16px', cursor: 'pointer' }} 
                                />
                                <div style={{ flex: 1, cursor: 'pointer' }} onClick={() => setFormData({ ...formData, requires_label: !formData.requires_label })}>
                                    <label style={{ fontSize: '0.8rem', fontWeight: '800', color: formData.requires_label ? '#065F46' : '#4B5563', cursor: 'pointer' }}>
                                        Requiere Etiqueta Térmica de Procesado
                                    </label>
                                    <p style={{ fontSize: '0.65rem', color: '#6B7280', margin: 0 }}>
                                        Si está marcado, se imprimirán etiquetas de 100x50mm para este producto al procesar pedidos.
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* COLUMNA DERECHA: VARIANTES */}
                        <div style={{ borderLeft: '1px solid #f3f4f6', paddingLeft: '2rem' }}>
                            <h3 style={{ fontSize: '1rem', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', borderLeft: '4px solid #111827', paddingLeft: '10px', marginBottom: '1rem' }}>2. Configurar Variantes</h3>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                                {options.map((opt, idx) => (
                                    <div key={idx} style={{ padding: '0.8rem', backgroundColor: '#F3F4F6', borderRadius: '10px', position: 'relative' }}>
                                        <button type="button" onClick={() => removeOption(idx)} style={{ position: 'absolute', right: '8px', top: '8px', border: 'none', background: 'none', color: '#EF4444', fontWeight: '900', cursor: 'pointer' }}></button>
                                        
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: '0.5rem' }}>
                                            <select
                                                value={opt.name}
                                                onChange={(e) => {
                                                    const val = e.target.value;
                                                    if (val) {
                                                        updateOption(idx, val, '');
                                                    } else {
                                                        updateOption(idx, '', '');
                                                    }
                                                }}
                                                style={{ width: '100%', padding: '0.4rem', borderRadius: '6px', border: '1px solid #D1D5DB', fontSize: '0.75rem', fontWeight: '700' }}
                                            >
                                                <option value="">-- Variable --</option>
                                                {masterAttributes.map(attr => <option key={attr.name} value={attr.name}>{attr.name}</option>)}
                                            </select>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                                {opt.values.slice(0, 4).map(v => <span key={v} style={{ fontSize: '0.65rem', padding: '2px 6px', backgroundColor: 'white', borderRadius: '4px', border: '1px solid #E5E7EB' }}>{v}</span>)}
                                                {opt.values.length > 4 && <span style={{ fontSize: '0.65rem', color: '#6B7280' }}>+{opt.values.length - 4}</span>}
                                            </div>
                                        </div>
                                    </div>
                                ))}

                                {options.length < 3 && (
                                    <button type="button" onClick={addOption} style={{ padding: '0.5rem', borderRadius: '8px', border: '1px dashed #D1D5DB', color: '#6B7280', fontSize: '0.75rem', fontWeight: '700', background: 'none', cursor: 'pointer' }}>+ Añadir Variable</button>
                                )}

                                {options.length > 0 && (
                                    <button type="button" onClick={generateVariants} style={{ padding: '0.6rem', backgroundColor: '#111827', color: 'white', border: 'none', borderRadius: '8px', fontWeight: '700', cursor: 'pointer', fontSize: '0.8rem' }}>Combinar</button>
                                )}

                                {variants.length > 0 && (
                                    <div style={{ marginTop: '0.5rem', maxHeight: '180px', overflowY: 'auto', border: '1px solid #f3f4f6', borderRadius: '8px' }}>
                                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                                            <thead style={{ backgroundColor: '#F9FAFB', position: 'sticky', top: 0 }}>
                                                <tr>
                                                    <th style={{ padding: '4px 8px', textAlign: 'left' }}>Variante</th>
                                                    <th style={{ padding: '4px 8px', textAlign: 'left' }}>SKU</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {variants.map((v, i) => (
                                                    <tr key={v.id ? `${v.id}-${i}` : `v-${i}`} style={{ borderBottom: '1px solid #f3f4f6' }}>
                                                        <td style={{ padding: '4px 8px' }}>{Object.values(v.options).join('/')}</td>
                                                        <td style={{ padding: '4px 8px', fontWeight: '800', color: '#2563EB' }}>{v.sku}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    <footer style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid #f3f4f6', paddingTop: '1rem' }}>
                        <button type="button" onClick={onClose} style={{ padding: '0.6rem 1.5rem', background: 'none', border: 'none', color: '#9CA3AF', cursor: 'pointer', fontSize: '0.9rem', fontWeight: '600' }}>Cancelar</button>
                        <button
                            type="submit"
                            disabled={loading || uploading}
                            style={{
                                padding: '0.6rem 2.5rem',
                                backgroundColor: 'var(--primary)',
                                color: 'white',
                                border: 'none',
                                borderRadius: '10px',
                                fontWeight: '900',
                                cursor: 'pointer',
                                fontSize: '1rem',
                                boxShadow: '0 4px 12px rgba(239, 68, 68, 0.2)'
                            }}
                        >
                            {loading || uploading ? '...' : 'Crear SKU Maestro'}
                        </button>
                    </footer>
                </form>
            </div>
        </div>
    );
}
