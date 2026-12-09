'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { 
    OrderStagingInput, 
    allocateStagingSpacesGeographically,
    calculateCratesAndSpaces,
    formatSpaceLabel,
    adjustSpacesWithCascadingShift,
    resolveOrderWeightKg
} from '@/lib/stagingSpaceAllocator';
import { 
    Grid, 
    Save, 
    Printer, 
    Sparkles, 
    RefreshCw, 
    CheckCircle2, 
    Calendar,
    Layers,
    ShieldAlert,
    AlertTriangle,
    Search,
    Maximize2,
    Minimize2,
    MapPin,
    Package,
    Scale,
    X,
    Info,
    Building2,
    Home
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { THEME } from '@/lib/adminTheme';

interface StagingSpacesManagementProps {
    readOnly?: boolean;
    initialDate?: string;
}

export default function StagingSpacesManagement({ readOnly = false, initialDate }: StagingSpacesManagementProps) {
    const searchParams = useSearchParams();
    const queryDate = searchParams ? searchParams.get('date') : null;

    const getTomorrowDateStr = () => {
        const d = new Date();
        d.setDate(d.getDate() + 1);
        return d.toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    };

    const getTodayDateStr = () => {
        return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    };

    const [orders, setOrders] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [saveSuccess, setSaveSuccess] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);

    // Interactive Tooltip & Search States
    const [hoveredSlot, setHoveredSlot] = useState<any | null>(null);
    const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null);
    const [searchTerm, setSearchTerm] = useState<string>('');
    const [isFullMapMode, setIsFullMapMode] = useState<boolean>(false);

    // Parámetros Logísticos
    const [spaceCapacity, setSpaceCapacity] = useState<number>(36);
    const [avgKgPerCrate, setAvgKgPerCrate] = useState<number>(12.5);
    const [selectedDate, setSelectedDate] = useState<string>(() => {
        return initialDate || queryDate || getTomorrowDateStr();
    });

    // Sincronizar si cambia el prop o el parámetro de búsqueda en URL
    useEffect(() => {
        const targetDate = initialDate || queryDate;
        if (targetDate && targetDate !== selectedDate) {
            setSelectedDate(targetDate);
        }
    }, [initialDate, queryDate]);

    // Mapeo manual de espacios por orderId: { [orderId]: number[] }
    const [manualSpacesMap, setManualSpacesMap] = useState<Record<string, number[]>>({});

    // Cargar parámetros y órdenes
    useEffect(() => {
        fetchInitialData();
    }, [selectedDate]);

    const fetchInitialData = async () => {
        setLoading(true);
        try {
            // 1. Cargar parámetros logísticos
            const { data: paramData } = await supabase.from('logistic_parameters').select('*');
            if (paramData) {
                const sc = paramData.find((p: any) => p.id === 'space_capacity')?.value;
                if (sc) setSpaceCapacity(parseFloat(sc) || 36);
                const avg = paramData.find((p: any) => p.id === 'avg_kg_per_crate')?.value;
                if (avg) setAvgKgPerCrate(parseFloat(avg) || 12.5);
            }

            // 2. Cargar pedidos con items y perfiles (incluye total_weight_kg, logistics_data y order_items.unit para paridad exacta)
            let orderQuery = supabase
                .from('orders')
                .select(`
                    id, sequence_id, status, total, total_weight_kg, delivery_date, created_at,
                    shipping_address, warehouse_spaces, profile_id, admin_notes, type, origin_source, logistics_data,
                    profiles:profile_id(id, company_name, contact_name, contact_phone, address, role),
                    order_items(id, quantity, unit, unit_price, nickname, products(name, sku, unit_of_measure, weight_kg))
                `)
                .not('status', 'in', '(cancelled,billing_only,pending_payment)');

            if (selectedDate) {
                orderQuery = orderQuery.eq('delivery_date', selectedDate);
            }

            const { data: ordersData, error: oErr } = await orderQuery.order('created_at', { ascending: false });

            if (oErr) {
                console.error('Error cargando pedidos para espacios:', oErr.message || oErr.details || oErr);
                throw oErr;
            }

            const fetchedOrders = ordersData || [];
            setOrders(fetchedOrders);

            // Inicializar mapa de espacios con los ya guardados en DB
            const initialMap: Record<string, number[]> = {};
            fetchedOrders.forEach((o: any) => {
                if (Array.isArray(o.warehouse_spaces) && o.warehouse_spaces.length > 0) {
                    initialMap[o.id] = o.warehouse_spaces;
                }
            });
            setManualSpacesMap(initialMap);

        } catch (err: any) {
            console.error('Error cargando pedidos para espacios:', err?.message || err?.details || err);
        } finally {
            setLoading(false);
        }
    };

    const [draftSpaceInputs, setDraftSpaceInputs] = useState<Record<string, string>>({});

    // Formatear pedidos para el motor de asignación (paridad 1:1 con stagingSpaceAllocator.resolveOrderWeightKg)
    const preparedOrders: OrderStagingInput[] = useMemo(() => {
        return orders.map((o: any) => {
            const totalKg = resolveOrderWeightKg(o);

            // Detección estricta de Cliente Hogar vs Institucional
            const pRole = o.profiles?.role;
            const isHogar = (
                pRole === 'b2c_client' ||
                (o.admin_notes || '').includes('CLIENTE HOGAR') ||
                (pRole !== 'b2b_client' && (
                    o.type === 'b2c' || 
                    o.origin_source === 'web_b2c' || 
                    (o.admin_notes || '').includes('origin: web_b2c') || 
                    (o.admin_notes || '').toLowerCase().includes('[origen: web]')
                ))
            );

            const clientType: 'hogar' | 'institucional' = isHogar ? 'hogar' : 'institucional';

            // Resolver nombre adecuado (nombre de contacto para persona natural, empresa para Institucional)
            let resolvedName = o.profiles?.company_name;
            if (clientType === 'hogar') {
                if (o.admin_notes && o.admin_notes.includes('CLIENTE HOGAR')) {
                    const nameMatch = o.admin_notes.match(/Nombre: (.*?) \|/);
                    if (nameMatch) {
                        resolvedName = nameMatch[1].trim();
                    } else {
                        resolvedName = o.profiles?.contact_name || o.profiles?.company_name || 'Cliente Hogar';
                    }
                } else {
                    resolvedName = o.profiles?.contact_name || o.profiles?.company_name || 'Cliente Hogar';
                }
            } else {
                resolvedName = o.profiles?.company_name || o.profiles?.contact_name || 'Cliente Institucional';
            }

            return {
                id: o.id,
                sequence_id: o.sequence_id,
                client_id: o.profiles?.id,
                customer_name: resolvedName,
                company_name: resolvedName,
                shipping_address: o.shipping_address || o.profiles?.address || '',
                total_weight_kg: totalKg > 0 ? totalKg : 15,
                existing_spaces: manualSpacesMap[o.id] || o.warehouse_spaces || [],
                clientType
            };
        });
    }, [orders, manualSpacesMap]);

    // Capacidad nominal 120 con crecimiento elástico 121+
    const elasticMaxSpaces = useMemo(() => {
        let maxSlot = 120;
        Object.values(manualSpacesMap).forEach(arr => {
            if (Array.isArray(arr)) {
                arr.forEach(n => {
                    if (Number.isFinite(n) && n > maxSlot) maxSlot = n;
                });
            }
        });
        return maxSlot;
    }, [manualSpacesMap]);

    // Calcular asignación automática inicial o sugerida
    const autoAllocation = useMemo(() => {
        return allocateStagingSpacesGeographically(preparedOrders, {
            avg_kg_per_crate: avgKgPerCrate,
            space_capacity: spaceCapacity,
            max_spaces: Math.max(elasticMaxSpaces, 300)
        });
    }, [preparedOrders, avgKgPerCrate, spaceCapacity, elasticMaxSpaces]);

    // Aplicar cálculo automático protegiendo espacios congelados existentes
    const handleApplyAutoClustering = () => {
        if (readOnly) return;
        const existingFrozenCount = Object.values(manualSpacesMap).filter(arr => Array.isArray(arr) && arr.length > 0).length;
        const missingOrders = preparedOrders.filter(o => !(manualSpacesMap[o.id]?.length > 0));

        if (existingFrozenCount > 0 && missingOrders.length > 0) {
            const usedSlots = new Set<number>();
            Object.values(manualSpacesMap).forEach(arr => (arr || []).forEach(s => usedSlots.add(s)));
            const nextMap: Record<string, number[]> = { ...manualSpacesMap };
            let cursor = 1;
            const takeContiguous = (count: number) => {
                while (true) {
                    let ok = true;
                    for (let k = 0; k < count; k++) {
                        if (usedSlots.has(cursor + k)) { ok = false; break; }
                    }
                    if (ok) {
                        const res: number[] = [];
                        for (let k = 0; k < count; k++) {
                            usedSlots.add(cursor + k);
                            res.push(cursor + k);
                        }
                        cursor += count;
                        return res;
                    }
                    cursor++;
                }
            };
            const sortedMissing = [...missingOrders].sort((a, b) =>
                (b.total_weight_kg - a.total_weight_kg) ||
                (Number(a.sequence_id || 0) - Number(b.sequence_id || 0)) ||
                String(a.id).localeCompare(String(b.id))
            );
            sortedMissing.forEach(o => {
                const { spaces } = calculateCratesAndSpaces(o.total_weight_kg, avgKgPerCrate, spaceCapacity);
                nextMap[o.id] = takeContiguous(Math.max(1, spaces));
            });
            setManualSpacesMap(nextMap);
            setSaveSuccess(false);
            return;
        }

        if (existingFrozenCount > 0) {
            const ok = window.confirm(
                `Ya existen ${existingFrozenCount} pedidos con bahías asignadas/congeladas (impresas en remisiones). ¿Seguro que deseas recalcular TODAS las bahías desde 1?`
            );
            if (!ok) return;
        }

        const newMap: Record<string, number[]> = {};
        autoAllocation.forEach(a => {
            newMap[a.order_id] = a.assigned_spaces;
        });
        setManualSpacesMap(newMap);
        setSaveSuccess(false);
    };

    // Ajuste reactivo con reacomodación y compactación en cascada contigua del piso
    const handleAdjustOrderSpaces = (orderId: string, targetSpacesCount: number) => {
        if (readOnly) return;
        setManualSpacesMap(prev => adjustSpacesWithCascadingShift(prev, orderId, targetSpacesCount));
        setSaveSuccess(false);
    };

    // Cambiar manualmente el espacio de una orden
    const handleManualSpaceChange = (orderId: string, valueStr: string) => {
        if (readOnly) return;
        const cleaned = valueStr.replace(/[^0-9,-]/g, '');
        let spaces: number[] = [];

        if (cleaned.includes('-')) {
            const parts = cleaned.split('-').map(p => parseInt(p.trim(), 10)).filter(p => !isNaN(p));
            if (parts.length === 2 && parts[0] >= 1 && parts[0] <= parts[1] && (parts[1] - parts[0]) <= 30) {
                for (let i = parts[0]; i <= parts[1]; i++) {
                    spaces.push(i);
                }
            }
        } else if (cleaned.includes(',')) {
            spaces = cleaned.split(',').map(p => parseInt(p.trim(), 10)).filter(p => !isNaN(p) && p >= 1);
        } else {
            const num = parseInt(cleaned, 10);
            if (!isNaN(num) && num >= 1) {
                spaces = [num];
            }
        }

        setManualSpacesMap(prev => ({
            ...prev,
            [orderId]: spaces
        }));
        setSaveSuccess(false);
    };

    // Guardar asignación en Supabase (orders.warehouse_spaces)
    const handleSaveToDatabase = async () => {
        if (readOnly) return;
        setSaving(true);
        setSaveSuccess(false);
        setSaveError(null);
        try {
            // 1. Guardar parámetros si cambiaron
            const { error: paramErr } = await supabase.from('logistic_parameters').upsert([
                { id: 'space_capacity', value: spaceCapacity.toString(), description: 'Capacidad de canastillas por espacio' },
                { id: 'avg_kg_per_crate', value: avgKgPerCrate.toString(), description: 'Peso promedio estimado por canastilla' }
            ]);
            if (paramErr) throw paramErr;

            // 2. Guardar warehouse_spaces en orders verificando cada error
            const results = await Promise.all(
                Object.entries(manualSpacesMap).map(([orderId, spaces]) =>
                    supabase
                        .from('orders')
                        .update({ warehouse_spaces: spaces })
                        .eq('id', orderId)
                )
            );
            const firstErr = results.find(r => r.error)?.error;
            if (firstErr) throw firstErr;
            setSaveSuccess(true);
            setTimeout(() => setSaveSuccess(false), 4000);
        } catch (err: any) {
            console.error('Error guardando asignación de espacios:', err);
            const msg = err?.message || 'Error al guardar en base de datos';
            setSaveError(msg);
            setTimeout(() => setSaveError(null), 6000);
        } finally {
            setSaving(false);
        }
    };

    // Construir la cuadrícula física de los 150 espacios con desglose fraccionado
    const grid150 = useMemo(() => {
        const slots: Record<number, any> = {};

        preparedOrders.forEach(o => {
            const assigned = manualSpacesMap[o.id] || [];
            const { crates, spaces } = calculateCratesAndSpaces(o.total_weight_kg, avgKgPerCrate, spaceCapacity);
            const totalAssigned = assigned.length;

            assigned.forEach((slot, idx) => {
                if (slot >= 1) {
                    const slotCrates = totalAssigned > 1
                        ? Math.max(1, Math.round(crates / totalAssigned))
                        : crates;

                    slots[slot] = {
                        orderId: o.id,
                        sequenceId: o.sequence_id,
                        customerName: o.company_name,
                        shippingAddress: o.shipping_address,
                        totalKg: o.total_weight_kg,
                        clientType: o.clientType || 'institucional',
                        crates,
                        slotCrates,
                        slotIndex: idx,
                        spacesCount: spaces,
                        assignedCount: totalAssigned,
                        assignedSlots: assigned
                    };
                }
            });
        });

        return Array.from({ length: elasticMaxSpaces }, (_, i) => {
            const slotNum = i + 1;
            return {
                slotNum,
                occupiedBy: slots[slotNum] || null
            };
        });
    }, [preparedOrders, manualSpacesMap, avgKgPerCrate, spaceCapacity, elasticMaxSpaces]);

    // Detección reactiva de descalce entre bahías asignadas y capacidad configurada
    const mismatchedOrders = useMemo(() => {
        return preparedOrders.filter(o => {
            const assigned = manualSpacesMap[o.id] || [];
            if (assigned.length === 0) return true; // sin bahía asignada
            const { spaces } = calculateCratesAndSpaces(o.total_weight_kg, avgKgPerCrate, spaceCapacity);
            return assigned.length !== spaces;
        });
    }, [preparedOrders, manualSpacesMap, avgKgPerCrate, spaceCapacity]);

    // Resumen estadístico
    const stats = useMemo(() => {
        const totalKg = preparedOrders.reduce((sum, o) => sum + o.total_weight_kg, 0);
        const totalCrates = preparedOrders.reduce((sum, o) => {
            return sum + calculateCratesAndSpaces(o.total_weight_kg, avgKgPerCrate, spaceCapacity).crates;
        }, 0);
        const occupiedSlotsCount = grid150.filter(s => s.occupiedBy !== null).length;
        const institutionalCount = preparedOrders.filter(o => o.clientType === 'institucional').length;
        const hogarCount = preparedOrders.filter(o => o.clientType === 'hogar').length;

        return {
            totalOrders: preparedOrders.length,
            totalKg: Math.round(totalKg),
            totalCrates,
            occupiedSlotsCount,
            institutionalCount,
            hogarCount
        };
    }, [preparedOrders, grid150, avgKgPerCrate, spaceCapacity]);

    if (loading) {
        return (
            <div style={{ padding: '3rem', textAlign: 'center', backgroundColor: THEME.colors.surface, borderRadius: THEME.radius.xl, border: `1px solid ${THEME.colors.border}`, minHeight: '380px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                <RefreshCw size={28} className="animate-spin" style={{ margin: '0 auto 1rem', color: THEME.colors.primary }} />
                <h3 style={{ color: THEME.colors.textMain, fontWeight: 800, fontSize: '0.95rem' }}>Cargando Centro de Mando de Bahías...</h3>
                <span style={{ fontSize: '0.75rem', color: THEME.colors.textSecondary }}>Sincronizando bahías elásticas (120+) en suelo de Corabastos</span>
            </div>
        );
    }

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            
            {/* Header Superior con Storytelling Operativo (sin sticky colisionante con Línea 1 Tabs) */}
            <div style={{ 
                backgroundColor: THEME.colors.surface, 
                padding: '1.1rem 1.5rem', 
                borderRadius: THEME.radius.xl, 
                border: `1px solid ${THEME.colors.border}`, 
                boxShadow: '0 2px 10px rgba(0, 0, 0, 0.04)' 
            }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '2px' }}>
                            <div style={{ backgroundColor: THEME.colors.primaryLight, padding: '5px', borderRadius: '7px', color: THEME.colors.primary, display: 'flex' }}>
                                <Grid size={18} />
                            </div>
                            <h2 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 900, color: THEME.colors.textMain, letterSpacing: '-0.02em' }}>
                                Centro de Mando de Espacios &amp; Bahías en Suelo (1 a {elasticMaxSpaces})
                            </h2>
                        </div>
                        <p style={{ margin: 0, fontSize: '0.78rem', color: THEME.colors.textSecondary, fontWeight: '500' }}>
                            Asignación física de cross-docking para alistamiento nocturno con clusterización geográfica y cubicaje LIFO.
                        </p>
                    </div>

                    {/* Botonera de Acción */}
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <div style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            backgroundColor: THEME.colors.background,
                            border: `1px solid ${THEME.colors.border}`,
                            borderRadius: '8px',
                            padding: '4px 8px'
                        }}>
                            <Calendar size={14} color="#64748B" />
                            <span style={{ fontSize: '0.74rem', fontWeight: '700', color: THEME.colors.textSecondary }}>Fecha:</span>
                            <input
                                type="date"
                                value={selectedDate}
                                onChange={(e) => setSelectedDate(e.target.value)}
                                style={{
                                    border: 'none',
                                    background: 'transparent',
                                    fontSize: '0.78rem',
                                    fontWeight: '700',
                                    color: THEME.colors.textMain,
                                    outline: 'none'
                                }}
                            />
                            <button
                                type="button"
                                onClick={() => setSelectedDate(getTodayDateStr())}
                                style={{
                                    padding: '2px 8px',
                                    borderRadius: '5px',
                                    border: `1px solid ${selectedDate === getTodayDateStr() ? THEME.colors.primary : '#CBD5E1'}`,
                                    backgroundColor: selectedDate === getTodayDateStr() ? THEME.colors.primaryLight : '#FFFFFF',
                                    color: selectedDate === getTodayDateStr() ? THEME.colors.primary : '#64748B',
                                    fontSize: '0.68rem',
                                    fontWeight: '800',
                                    cursor: 'pointer'
                                }}
                            >
                                Hoy
                            </button>
                            <button
                                type="button"
                                onClick={() => setSelectedDate(getTomorrowDateStr())}
                                style={{
                                    padding: '2px 8px',
                                    borderRadius: '5px',
                                    border: `1px solid ${selectedDate === getTomorrowDateStr() ? '#0D7A57' : '#CBD5E1'}`,
                                    backgroundColor: selectedDate === getTomorrowDateStr() ? '#ECFDF5' : '#FFFFFF',
                                    color: selectedDate === getTomorrowDateStr() ? '#065F46' : '#64748B',
                                    fontSize: '0.68rem',
                                    fontWeight: '800',
                                    cursor: 'pointer'
                                }}
                            >
                                Mañana (Despacho)
                            </button>
                        </div>

                        {!readOnly && (
                            <button
                                onClick={handleApplyAutoClustering}
                                style={{
                                    backgroundColor: THEME.colors.surface,
                                    color: THEME.colors.textMain,
                                    border: `1px solid ${THEME.colors.borderActive}`,
                                    padding: '0.5rem 0.95rem',
                                    borderRadius: '8px',
                                    fontWeight: 800,
                                    fontSize: '0.76rem',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    transition: 'all 0.15s'
                                }}
                                onMouseEnter={e => e.currentTarget.style.backgroundColor = THEME.colors.background}
                                onMouseLeave={e => e.currentTarget.style.backgroundColor = THEME.colors.surface}
                            >
                                <Sparkles size={14} color="#D97706" /> Auto-Clúster Geográfico
                            </button>
                        )}

                        {!readOnly && (
                            <button
                                onClick={handleSaveToDatabase}
                                disabled={saving}
                                style={{
                                    backgroundColor: saveError ? '#DC2626' : saveSuccess ? '#059669' : THEME.colors.primary,
                                    color: '#FFFFFF',
                                    border: 'none',
                                    padding: '0.5rem 1.05rem',
                                    borderRadius: '8px',
                                    fontWeight: 800,
                                    fontSize: '0.76rem',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    boxShadow: saveError ? '0 2px 6px rgba(220, 38, 38, 0.25)' : '0 2px 6px rgba(13, 122, 87, 0.25)',
                                    transition: 'all 0.15s'
                                }}
                                onMouseEnter={e => { if (!saveSuccess && !saveError) e.currentTarget.style.backgroundColor = THEME.colors.primaryHover; }}
                                onMouseLeave={e => { if (!saveSuccess && !saveError) e.currentTarget.style.backgroundColor = THEME.colors.primary; }}
                            >
                                {saveError ? <AlertTriangle size={14} /> : saveSuccess ? <CheckCircle2 size={14} /> : <Save size={14} />}
                                {saving ? 'Guardando...' : saveError ? 'Error al guardar' : saveSuccess ? '¡Espacios Guardados!' : 'Guardar Asignación'}
                            </button>
                        )}

                        {saveError && (
                            <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                color: '#DC2626',
                                backgroundColor: '#FEE2E2',
                                border: '1px solid #FCA5A5',
                                padding: '0.4rem 0.65rem',
                                borderRadius: '6px'
                            }}>
                                <AlertTriangle size={12} /> {saveError}
                            </span>
                        )}

                        <Link
                            href={orders.length > 0 ? `/admin/orders/alistamiento-print?orderIds=${orders.map(o => o.id).join(',')}` : '/admin/orders/alistamiento-print'}
                            target="_blank"
                            style={{
                                backgroundColor: '#D97706',
                                color: '#FFFFFF',
                                textDecoration: 'none',
                                padding: '0.5rem 0.95rem',
                                borderRadius: '8px',
                                fontWeight: 800,
                                fontSize: '0.76rem',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                transition: 'all 0.15s'
                            }}
                        >
                            <Printer size={14} /> Sábana Oficio
                        </Link>
                    </div>
                </div>

                {/* Micro-Tira de Métricas y Parámetros */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', marginTop: '1rem', paddingTop: '1rem', borderTop: `1px solid ${THEME.colors.border}` }}>
                    <div style={{ backgroundColor: THEME.colors.background, padding: '8px 12px', borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.border}` }}>
                        <div style={{ fontSize: '0.62rem', fontWeight: 800, color: THEME.colors.textSecondary, textTransform: 'uppercase' }}>Pedidos a Alistar</div>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                            <span style={{ fontSize: '1.15rem', fontWeight: 900, color: THEME.colors.textMain }}>{stats.totalOrders}</span>
                            <span style={{ fontSize: '0.62rem', fontWeight: 700, color: THEME.colors.textSecondary }}>
                                ({stats.institutionalCount} Institucionales · {stats.hogarCount} Hogar)
                            </span>
                        </div>
                    </div>
                    <div style={{ backgroundColor: THEME.colors.background, padding: '8px 12px', borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.border}` }}>
                        <div style={{ fontSize: '0.62rem', fontWeight: 800, color: THEME.colors.textSecondary, textTransform: 'uppercase' }}>Kilos Totales</div>
                        <div style={{ fontSize: '1.15rem', fontWeight: 900, color: THEME.colors.textMain }}>{stats.totalKg.toLocaleString()} kg</div>
                    </div>
                    <div style={{ backgroundColor: THEME.colors.background, padding: '8px 12px', borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.border}` }}>
                        <div style={{ fontSize: '0.62rem', fontWeight: 800, color: THEME.colors.textSecondary, textTransform: 'uppercase' }}>Canastillas Estimadas</div>
                        <div style={{ fontSize: '1.15rem', fontWeight: 900, color: THEME.colors.primary }}>{stats.totalCrates} und</div>
                    </div>
                    <div style={{ backgroundColor: THEME.colors.background, padding: '8px 12px', borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.border}` }}>
                        <div style={{ fontSize: '0.62rem', fontWeight: 800, color: THEME.colors.textSecondary, textTransform: 'uppercase' }}>Espacios Ocupados</div>
                        <div style={{ fontSize: '1.15rem', fontWeight: 900, color: stats.occupiedSlotsCount > 120 ? '#D97706' : THEME.colors.textMain }}>
                            {stats.occupiedSlotsCount} / {elasticMaxSpaces}
                        </div>
                    </div>
                    {/* Parámetros Editables (Estándar 5B) */}
                    <div style={{ backgroundColor: THEME.colors.background, padding: '6px 12px', borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.border}`, display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: '185px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.64rem', fontWeight: 700, color: THEME.colors.textSecondary }}>
                            <span>Cubicaje/Bahía:</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <input 
                                    type="text"
                                    inputMode="numeric"
                                    disabled={readOnly}
                                    value={spaceCapacity} 
                                    onChange={e => {
                                        const v = parseFloat(e.target.value.replace(',', '.'));
                                        if (Number.isFinite(v) && v > 0) setSpaceCapacity(v);
                                    }}
                                    style={{ width: '58px', padding: '3px 4px', fontSize: '0.78rem', fontWeight: 800, textAlign: 'center', borderRadius: '5px', border: `1px solid ${THEME.colors.border}`, backgroundColor: 'white' }}
                                />
                                <span style={{ fontSize: '0.68rem', fontWeight: 600 }}>can.</span>
                            </div>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.64rem', fontWeight: 700, color: THEME.colors.textSecondary, marginTop: '4px' }}>
                            <span>Kg/Canastilla:</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <input 
                                    type="text"
                                    inputMode="decimal"
                                    disabled={readOnly}
                                    value={avgKgPerCrate} 
                                    onChange={e => {
                                        const v = parseFloat(e.target.value.replace(',', '.'));
                                        if (Number.isFinite(v) && v > 0) setAvgKgPerCrate(v);
                                    }}
                                    style={{ width: '58px', padding: '3px 4px', fontSize: '0.78rem', fontWeight: 800, textAlign: 'center', borderRadius: '5px', border: `1px solid ${THEME.colors.border}`, backgroundColor: 'white' }}
                                />
                                <span style={{ fontSize: '0.68rem', fontWeight: 600 }}>kg</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Banner de Sincronización Reactiva de Bahías (Poka-Yoke de Cubicaje) */}
            {mismatchedOrders.length > 0 && (
                <div style={{
                    backgroundColor: '#FFFBEB',
                    border: '1.5px solid #FCD34D',
                    borderRadius: THEME.radius.lg,
                    padding: '10px 16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '10px',
                    boxShadow: '0 2px 8px rgba(217, 119, 6, 0.08)'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{
                            backgroundColor: '#FEF3C7',
                            padding: '6px',
                            borderRadius: '8px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                        }}>
                            <ShieldAlert size={20} color="#B45309" />
                        </div>
                        <div>
                            <div style={{ fontSize: '0.84rem', fontWeight: 900, color: '#92400E' }}>
                                Descalce de Capacidad Detectado: {mismatchedOrders.length} pedido{mismatchedOrders.length > 1 ? 's' : ''} no coincide{mismatchedOrders.length > 1 ? 'n' : ''} con {spaceCapacity} canastillas/bahía
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#B45309' }}>
                                Hay asignaciones guardadas que difieren de la capacidad actual. Haz clic para re-alinear todas las bahías automáticamente.
                            </div>
                        </div>
                    </div>
                    {!readOnly && (
                        <button
                            onClick={handleApplyAutoClustering}
                            style={{
                                backgroundColor: '#D97706',
                                color: '#FFFFFF',
                                border: 'none',
                                borderRadius: '8px',
                                padding: '6px 14px',
                                fontSize: '0.76rem',
                                fontWeight: 800,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                boxShadow: '0 2px 6px rgba(217, 119, 6, 0.3)',
                                transition: 'all 0.15s ease'
                            }}
                            onMouseEnter={e => e.currentTarget.style.backgroundColor = '#B45309'}
                            onMouseLeave={e => e.currentTarget.style.backgroundColor = '#D97706'}
                        >
                            <Sparkles size={14} /> Sincronizar Todo a {spaceCapacity} Canastillas/Bahía
                        </button>
                    )}
                </div>
            )}

            {/* Layout Principal: Dos Columnas o 1 Columna en Pantalla Completa */}
            <div style={{ 
                display: 'grid', 
                gridTemplateColumns: isFullMapMode ? '1fr' : 'minmax(0, 1.85fr) minmax(0, 1.15fr)', 
                gap: '1.25rem', 
                alignItems: 'start',
                width: '100%',
                minWidth: 0
            }}>
                
                {/* Cuadrícula Visual de la Nave de Bodega (1 a 150) */}
                <div style={{ 
                    backgroundColor: THEME.colors.surface, 
                    padding: '1.25rem', 
                    borderRadius: THEME.radius.xl, 
                    border: `1px solid ${THEME.colors.border}`, 
                    boxShadow: THEME.shadow.sm,
                    minWidth: 0,
                    width: '100%',
                    boxSizing: 'border-box'
                }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', borderBottom: `1px solid ${THEME.colors.border}`, paddingBottom: '0.65rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                        <div>
                            <h3 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 900, color: THEME.colors.textMain }}>
                                Distribución Física en Planta (Bahías 1 a {elasticMaxSpaces})
                            </h3>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.68rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>
                                    <span style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: '#0D7A57' }} /> Institucional
                                </span>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.68rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>
                                    <span style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: '#2563EB' }} /> Hogar
                                </span>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.68rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>
                                    <span style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: '#CBD5E1', border: '1px solid #94A3B8' }} /> Bahía libre
                                </span>
                                <span style={{ fontSize: '0.68rem', color: THEME.colors.textSecondary, opacity: 0.8 }}>
                                    &bull; Pasa el cursor para ver detalles
                                </span>
                            </div>
                        </div>

                        {/* Barra de Búsqueda Rápida y Controles de Vista */}
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                <Search size={13} color={THEME.colors.textSecondary} style={{ position: 'absolute', left: '8px', pointerEvents: 'none' }} />
                                <input
                                    type="text"
                                    placeholder="Filtrar bahía, cliente, 'hogar' o 'institucional'..."
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                    style={{
                                        padding: '4px 24px 4px 26px',
                                        fontSize: '0.72rem',
                                        fontWeight: 700,
                                        borderRadius: '6px',
                                        border: `1px solid ${searchTerm ? THEME.colors.primary : THEME.colors.border}`,
                                        outline: 'none',
                                        backgroundColor: '#FAFAFA',
                                        color: THEME.colors.textMain,
                                        width: '185px'
                                    }}
                                />
                                {searchTerm && (
                                    <button 
                                        onClick={() => setSearchTerm('')} 
                                        style={{ position: 'absolute', right: '6px', background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: THEME.colors.textSecondary, display: 'flex' }}
                                    >
                                        <X size={12} />
                                    </button>
                                )}
                            </div>

                            <button
                                type="button"
                                onClick={() => setIsFullMapMode(!isFullMapMode)}
                                title={isFullMapMode ? "Restaurar vista dividida con lista" : "Expandir plano de planta al 100% de la pantalla"}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    border: `1px solid ${isFullMapMode ? THEME.colors.primary : THEME.colors.border}`,
                                    backgroundColor: isFullMapMode ? THEME.colors.primaryLight : '#FFFFFF',
                                    color: isFullMapMode ? THEME.colors.primary : THEME.colors.textSecondary,
                                    fontSize: '0.68rem',
                                    fontWeight: 800,
                                    cursor: 'pointer'
                                }}
                            >
                                {isFullMapMode ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                                <span>{isFullMapMode ? 'Vista Dividida' : '100% Plano'}</span>
                            </button>

                            <div style={{ display: 'flex', gap: '8px', fontSize: '0.65rem', alignItems: 'center', fontWeight: '700', marginLeft: '4px' }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#065F46' }}>
                                    <span style={{ display: 'inline-block', width: '9px', height: '9px', borderRadius: '3px', backgroundColor: '#ECFDF5', border: '1px solid #0D7A57' }}></span>
                                    <Building2 size={10} color="#0D7A57" /> Institucional
                                </span>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#1E40AF' }}>
                                    <span style={{ display: 'inline-block', width: '9px', height: '9px', borderRadius: '3px', backgroundColor: '#EFF6FF', border: '1px solid #2563EB' }}></span>
                                    <Home size={10} color="#2563EB" /> Hogar
                                </span>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#64748B' }}>
                                    <span style={{ display: 'inline-block', width: '9px', height: '9px', borderRadius: '3px', backgroundColor: '#FAFAFA', border: '1px dashed #CBD5E1' }}></span>
                                    Libre
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* Grilla 150 Casillas (10 columnas fijas con minmax(0, 1fr) anti-desbordamiento) */}
                    <div style={{ 
                        display: 'grid', 
                        gridTemplateColumns: 'repeat(10, minmax(0, 1fr))', 
                        gap: '4px',
                        width: '100%',
                        minWidth: 0
                    }}>
                        {grid150.map(slot => {
                            const isOccupied = slot.occupiedBy !== null;
                            const isHogar = isOccupied && slot.occupiedBy.clientType === 'hogar';
                            const isInstitucional = isOccupied && !isHogar;

                            const term = searchTerm.trim().toLowerCase();
                            const matchesType = (term === 'hogar' || term === 'b2c')
                                ? isHogar
                                : (term === 'institucional' || term === 'b2b')
                                ? isInstitucional
                                : false;

                            const matchesSearch = term !== '' && (
                                slot.slotNum.toString() === term.replace('#', '') ||
                                matchesType ||
                                (slot.occupiedBy && (
                                    slot.occupiedBy.customerName.toLowerCase().includes(term) ||
                                    (slot.occupiedBy.shippingAddress && slot.occupiedBy.shippingAddress.toLowerCase().includes(term))
                                ))
                            );
                            const isDimmed = searchTerm.trim() !== '' && !matchesSearch;

                            const slotBorderColor = matchesSearch
                                ? (isHogar ? '#2563EB' : '#0D7A57')
                                : isOccupied
                                ? (isHogar ? '#3B82F6' : '#0D7A57')
                                : '#CBD5E1';

                            const slotBgColor = matchesSearch
                                ? (isHogar ? '#DBEAFE' : '#DCFCE7')
                                : isOccupied
                                ? (isHogar ? '#EFF6FF' : '#F0FDF4')
                                : '#FAFAFA';

                            const slotNumberColor = isOccupied
                                ? (isHogar ? '#2563EB' : '#0D7A57')
                                : '#94A3B8';

                            const slotBadgeBg = isHogar ? '#2563EB' : '#0D7A57';

                            return (
                                <div
                                    key={slot.slotNum}
                                    onMouseEnter={(e) => {
                                        setHoveredSlot(slot);
                                        setTooltipPos({ x: e.clientX, y: e.clientY });
                                    }}
                                    onMouseMove={(e) => {
                                        setTooltipPos({ x: e.clientX, y: e.clientY });
                                    }}
                                    onMouseLeave={() => {
                                        setHoveredSlot(null);
                                        setTooltipPos(null);
                                    }}
                                    style={{
                                        border: isOccupied || matchesSearch ? `1.5px solid ${slotBorderColor}` : '1px dashed #CBD5E1',
                                        backgroundColor: slotBgColor,
                                        borderRadius: '5px',
                                        padding: '3px 4px',
                                        minHeight: '38px',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        justifyContent: 'space-between',
                                        transition: 'all 0.12s ease',
                                        cursor: isOccupied ? 'pointer' : 'default',
                                        boxShadow: matchesSearch
                                            ? `0 0 8px ${isHogar ? 'rgba(37, 99, 235, 0.45)' : 'rgba(13, 122, 87, 0.45)'}`
                                            : isOccupied 
                                            ? `0 1px 2px ${isHogar ? 'rgba(37, 99, 235, 0.10)' : 'rgba(13, 122, 87, 0.10)'}` 
                                            : 'none',
                                        minWidth: 0,
                                        width: '100%',
                                        overflow: 'hidden',
                                        boxSizing: 'border-box',
                                        opacity: isDimmed ? 0.3 : 1,
                                        transform: matchesSearch ? 'scale(1.04)' : 'none',
                                        zIndex: matchesSearch ? 3 : 1
                                    }}
                                >
                                    <div style={{ 
                                        display: 'flex', 
                                        justifyContent: 'space-between', 
                                        alignItems: 'center', 
                                        fontSize: '0.58rem', 
                                        fontWeight: 900, 
                                        color: slotNumberColor,
                                        minWidth: 0,
                                        width: '100%'
                                    }}>
                                        <span style={{ fontFamily: 'monospace', letterSpacing: '-0.02em', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                            #{String(slot.slotNum).padStart(2, '0')}
                                            {isOccupied && (
                                                isHogar 
                                                    ? <Home size={9} style={{ color: '#2563EB', opacity: 0.85, flexShrink: 0 }} /> 
                                                    : <Building2 size={9} style={{ color: '#0D7A57', opacity: 0.85, flexShrink: 0 }} />
                                            )}
                                        </span>
                                        {isOccupied && (
                                            <span style={{ 
                                                fontSize: '0.48rem', 
                                                backgroundColor: slotBadgeBg, 
                                                color: '#FFF', 
                                                padding: '1px 3px', 
                                                borderRadius: '3px', 
                                                fontWeight: 800,
                                                whiteSpace: 'nowrap',
                                                flexShrink: 0
                                            }}>
                                                {slot.occupiedBy.assignedCount > 1
                                                    ? `${slot.occupiedBy.slotCrates}c [${slot.occupiedBy.slotIndex + 1}/${slot.occupiedBy.assignedCount}]`
                                                    : `${slot.occupiedBy.crates}c`}
                                            </span>
                                        )}
                                    </div>
                                    <div style={{ 
                                        fontSize: '0.52rem', 
                                        fontWeight: 800, 
                                        color: isOccupied ? THEME.colors.textMain : '#CBD5E1', 
                                        overflow: 'hidden', 
                                        textOverflow: 'ellipsis', 
                                        whiteSpace: 'nowrap', 
                                        lineHeight: 1.1,
                                        minWidth: 0,
                                        width: '100%'
                                    }}>
                                        {isOccupied ? slot.occupiedBy.customerName : 'Libre'}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* Lista Editable de Clientes y Espacios (Oculta en modo 100% Plano) */}
                {!isFullMapMode && (
                    <div style={{ 
                        backgroundColor: THEME.colors.surface, 
                        padding: '1.25rem', 
                        borderRadius: THEME.radius.xl, 
                        border: `1px solid ${THEME.colors.border}`, 
                        boxShadow: THEME.shadow.sm,
                        minWidth: 0,
                        width: '100%',
                        boxSizing: 'border-box'
                    }}>
                        <div style={{ marginBottom: '0.85rem', borderBottom: `1px solid ${THEME.colors.border}`, paddingBottom: '0.65rem' }}>
                            <h3 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 900, color: THEME.colors.textMain }}>
                                Relación &amp; Modificación Manual
                            </h3>
                            <span style={{ fontSize: '0.68rem', color: THEME.colors.textSecondary, fontWeight: '500' }}>
                                Digita el espacio de cada cliente (ej. "21" o "4-5" para cuentas con múltiples bahías).
                            </span>
                        </div>

                        <div style={{ paddingRight: '4px' }}>
                            {preparedOrders.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '2rem 1rem', color: THEME.colors.textSecondary, fontSize: '0.8rem' }}>
                                    No hay pedidos registrados para esta fecha de entrega.
                                </div>
                            ) : (
                                [...preparedOrders]
                                    .sort((a, b) => {
                                        const aSp = (manualSpacesMap[a.id] || []).filter(n => Number.isFinite(n) && n > 0);
                                        const bSp = (manualSpacesMap[b.id] || []).filter(n => Number.isFinite(n) && n > 0);
                                        const aMin = aSp.length > 0 ? Math.min(...aSp) : Number.POSITIVE_INFINITY;
                                        const bMin = bSp.length > 0 ? Math.min(...bSp) : Number.POSITIVE_INFINITY;
                                        if (aMin !== bMin) return aMin - bMin;
                                        const cmpName = String(a.company_name || '').localeCompare(String(b.company_name || ''), 'es', { sensitivity: 'base', numeric: true });
                                        return cmpName !== 0 ? cmpName : String(a.id).localeCompare(String(b.id));
                                    })
                                    .map(order => {
                                    const assigned = manualSpacesMap[order.id] || [];
                                    const { crates, spaces } = calculateCratesAndSpaces(order.total_weight_kg, avgKgPerCrate, spaceCapacity);
                                    const label = formatSpaceLabel(assigned);
                                    const draftVal = draftSpaceInputs[order.id];
                                    const inputDisplay = draftVal !== undefined ? draftVal : (label === 'S/A' ? '' : label);
                                    const commitDraft = () => {
                                        const raw = draftSpaceInputs[order.id];
                                        if (raw === undefined) return;
                                        handleManualSpaceChange(order.id, raw);
                                        setDraftSpaceInputs(prev => {
                                            const copy = { ...prev };
                                            delete copy[order.id];
                                            return copy;
                                        });
                                    };

                                    return (
                                        <div
                                            key={order.id}
                                            style={{
                                                border: `1px solid ${THEME.colors.border}`,
                                                backgroundColor: THEME.colors.background,
                                                borderRadius: THEME.radius.md,
                                                padding: '8px 10px',
                                                marginBottom: '6px',
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                gap: '8px'
                                            }}
                                        >
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                    <div style={{ fontSize: '0.74rem', fontWeight: 800, color: THEME.colors.textMain, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                        {order.company_name}
                                                    </div>
                                                    <span style={{
                                                        fontSize: '0.55rem',
                                                        fontWeight: 800,
                                                        padding: '1px 5px',
                                                        borderRadius: '3px',
                                                        flexShrink: 0,
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '3px',
                                                        backgroundColor: order.clientType === 'hogar' ? '#EFF6FF' : '#ECFDF5',
                                                        color: order.clientType === 'hogar' ? '#1E40AF' : '#065F46',
                                                        border: `1px solid ${order.clientType === 'hogar' ? '#BFDBFE' : '#A7F3D0'}`
                                                    }}>
                                                        {order.clientType === 'hogar' ? <Home size={8} /> : <Building2 size={8} />}
                                                        {order.clientType === 'hogar' ? 'Hogar' : 'Institucional'}
                                                    </span>
                                                </div>
                                                <div style={{ fontSize: '0.62rem', color: THEME.colors.textSecondary, display: 'flex', gap: '6px', alignItems: 'center', marginTop: '2px', flexWrap: 'wrap' }}>
                                                    <span><strong>{Math.round(order.total_weight_kg)} kg</strong></span>
                                                    <span>&bull;</span>
                                                    <span>{crates} canastillas</span>
                                                    <span>&bull;</span>
                                                    <span style={{ color: spaces > 1 ? '#D97706' : THEME.colors.textSecondary, fontWeight: spaces > 1 ? 800 : 600 }}>
                                                        {spaces} {spaces > 1 ? 'bahías' : 'bahía'}
                                                    </span>
                                                </div>
                                                {assigned.length > 0 && assigned.length !== spaces && (
                                                    <div style={{ marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        <span style={{
                                                            fontSize: '0.58rem',
                                                            fontWeight: 800,
                                                            padding: '2px 5px',
                                                            borderRadius: '3px',
                                                            backgroundColor: assigned.length > spaces ? '#FEF3C7' : '#FEE2E2',
                                                            color: assigned.length > spaces ? '#92400E' : '#991B1B',
                                                            border: `1px solid ${assigned.length > spaces ? '#FCD34D' : '#FCA5A5'}`,
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '3px'
                                                        }}>
                                                            <AlertTriangle size={9} />
                                                            {assigned.length > spaces ? `${assigned.length} bahías (sobra ${assigned.length - spaces})` : `${assigned.length} bahía (requiere ${spaces})`}
                                                        </span>
                                                        {!readOnly && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleAdjustOrderSpaces(order.id, spaces)}
                                                                style={{
                                                                    fontSize: '0.58rem',
                                                                    fontWeight: 800,
                                                                    padding: '1px 5px',
                                                                    borderRadius: '3px',
                                                                    backgroundColor: '#0D7A57',
                                                                    color: '#FFFFFF',
                                                                    border: 'none',
                                                                    cursor: 'pointer'
                                                                }}
                                                            >
                                                                Ajustar a {spaces}
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </div>

                                            {/* Input de Edición Manual */}
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                                <span style={{ fontSize: '0.60rem', fontWeight: 900, color: THEME.colors.textSecondary, textTransform: 'uppercase' }}>ESP:</span>
                                                <input
                                                    type="text"
                                                    disabled={readOnly}
                                                    value={inputDisplay}
                                                    placeholder="Ej: 4-5"
                                                    onChange={e => setDraftSpaceInputs(prev => ({ ...prev, [order.id]: e.target.value }))}
                                                    onBlur={commitDraft}
                                                    onKeyDown={e => {
                                                        if (e.key === 'Enter') e.currentTarget.blur();
                                                    }}
                                                    style={{
                                                        width: '58px',
                                                        padding: '3px 5px',
                                                        fontSize: '0.78rem',
                                                        fontWeight: 900,
                                                        textAlign: 'center',
                                                        borderRadius: '6px',
                                                        border: `1.5px solid ${THEME.colors.borderActive}`,
                                                        backgroundColor: readOnly ? '#F1F5F9' : '#FFFFFF',
                                                        color: THEME.colors.primary
                                                    }}
                                                />
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                )}

            </div>

            {/* Micro-Tarjeta Flotante de Alta Definición (Tooltip Industrial para las 150 Bahías) */}
            {hoveredSlot && tooltipPos && (
                <div 
                    style={{
                        position: 'fixed',
                        left: Math.min(Math.max(12, tooltipPos.x + 16), typeof window !== 'undefined' ? window.innerWidth - 310 : 800),
                        top: Math.min(Math.max(12, tooltipPos.y - 30), typeof window !== 'undefined' ? window.innerHeight - 250 : 600),
                        zIndex: 99999,
                        pointerEvents: 'none',
                        backgroundColor: '#FFFFFF',
                        borderRadius: '12px',
                        boxShadow: '0 16px 36px -4px rgba(15, 23, 42, 0.22), 0 0 0 1px rgba(15, 23, 42, 0.08)',
                        padding: '12px 14px',
                        width: '285px',
                        maxWidth: '90vw',
                        fontFamily: THEME.typography?.fontFamilyMain || 'sans-serif'
                    }}
                >
                    {/* Encabezado del Tooltip */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', paddingBottom: '6px', borderBottom: `1px solid ${THEME.colors.border}` }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{ 
                                fontSize: '0.86rem', 
                                fontWeight: 900, 
                                color: hoveredSlot.occupiedBy 
                                    ? (hoveredSlot.occupiedBy.clientType === 'hogar' ? '#2563EB' : THEME.colors.primary) 
                                    : THEME.colors.primary, 
                                fontFamily: 'monospace' 
                            }}>
                                BAHÍA #{String(hoveredSlot.slotNum).padStart(2, '0')}
                            </span>
                        </div>
                        {hoveredSlot.occupiedBy ? (
                            <span style={{
                                fontSize: '0.62rem',
                                fontWeight: 800,
                                padding: '2px 7px',
                                borderRadius: '4px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                backgroundColor: hoveredSlot.occupiedBy.clientType === 'hogar' ? '#EFF6FF' : '#ECFDF5',
                                color: hoveredSlot.occupiedBy.clientType === 'hogar' ? '#1E40AF' : '#065F46',
                                border: `1px solid ${hoveredSlot.occupiedBy.clientType === 'hogar' ? '#BFDBFE' : '#A7F3D0'}`
                            }}>
                                {hoveredSlot.occupiedBy.clientType === 'hogar' ? (
                                    <>
                                        <Home size={10} /> HOGAR
                                    </>
                                ) : (
                                    <>
                                        <Building2 size={10} /> INSTITUCIONAL
                                    </>
                                )}
                            </span>
                        ) : (
                            <span style={{
                                fontSize: '0.62rem',
                                fontWeight: 800,
                                padding: '2px 7px',
                                borderRadius: '4px',
                                backgroundColor: '#F1F5F9',
                                color: '#64748B',
                                border: '1px solid #E2E8F0',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                            }}>
                                <span style={{ width: 6, height: 6, borderRadius: '50%', backgroundColor: '#94A3B8' }} /> LIBRE
                            </span>
                        )}
                    </div>

                    {hoveredSlot.occupiedBy ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <div>
                                <div style={{ fontSize: '0.60rem', fontWeight: 800, color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                    Cliente Asignado
                                </div>
                                <div style={{ fontSize: '0.80rem', fontWeight: 900, color: THEME.colors.textMain, lineHeight: 1.25, marginTop: '2px' }}>
                                    {hoveredSlot.occupiedBy.customerName}
                                </div>
                                {hoveredSlot.occupiedBy.sequenceId && (
                                    <div style={{ 
                                        fontSize: '0.65rem', 
                                        color: hoveredSlot.occupiedBy.clientType === 'hogar' ? '#2563EB' : THEME.colors.primary, 
                                        fontWeight: 700, 
                                        marginTop: '1px' 
                                    }}>
                                        Pedido #{hoveredSlot.occupiedBy.sequenceId}
                                    </div>
                                )}
                            </div>

                            {hoveredSlot.occupiedBy.shippingAddress && (
                                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '5px', marginTop: '2px' }}>
                                    <MapPin size={12} color={THEME.colors.textSecondary} style={{ marginTop: '2px', flexShrink: 0 }} />
                                    <span style={{ fontSize: '0.68rem', color: THEME.colors.textSecondary, lineHeight: 1.25 }}>
                                        {hoveredSlot.occupiedBy.shippingAddress}
                                    </span>
                                </div>
                            )}

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', marginTop: '4px', backgroundColor: THEME.colors.background, padding: '6px 8px', borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.border}` }}>
                                <div>
                                    <div style={{ fontSize: '0.56rem', fontWeight: 800, color: THEME.colors.textSecondary, textTransform: 'uppercase' }}>Carga Total</div>
                                    <div style={{ fontSize: '0.82rem', fontWeight: 900, color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '4px', marginTop: '1px' }}>
                                        <Scale size={11} color={hoveredSlot.occupiedBy.clientType === 'hogar' ? '#2563EB' : THEME.colors.primary} /> {Math.round(hoveredSlot.occupiedBy.totalKg)} kg
                                    </div>
                                </div>
                                <div>
                                    <div style={{ fontSize: '0.56rem', fontWeight: 800, color: THEME.colors.textSecondary, textTransform: 'uppercase' }}>
                                        {hoveredSlot.occupiedBy.assignedCount > 1 ? 'Carga Esta Bahía' : 'Canastillas'}
                                    </div>
                                    <div style={{ fontSize: '0.82rem', fontWeight: 900, color: '#D97706', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '1px' }}>
                                        <Package size={11} color="#D97706" /> 
                                        {hoveredSlot.occupiedBy.assignedCount > 1 
                                            ? `~${hoveredSlot.occupiedBy.slotCrates} und [Bahía ${hoveredSlot.occupiedBy.slotIndex + 1}/${hoveredSlot.occupiedBy.assignedCount}]` 
                                            : `${hoveredSlot.occupiedBy.crates} und`}
                                    </div>
                                </div>
                            </div>

                            {hoveredSlot.occupiedBy.assignedSlots && hoveredSlot.occupiedBy.assignedSlots.length > 1 && (
                                <div style={{ 
                                    fontSize: '0.65rem', 
                                    color: hoveredSlot.occupiedBy.clientType === 'hogar' ? '#1E40AF' : '#065F46', 
                                    backgroundColor: hoveredSlot.occupiedBy.clientType === 'hogar' ? '#EFF6FF' : '#ECFDF5', 
                                    padding: '4px 6px', 
                                    borderRadius: '4px', 
                                    fontWeight: 700, 
                                    marginTop: '2px', 
                                    border: `1px solid ${hoveredSlot.occupiedBy.clientType === 'hogar' ? '#BFDBFE' : '#A7F3D0'}` 
                                }}>
                                    Pedido total: {hoveredSlot.occupiedBy.crates} canastillas distribuidas en {hoveredSlot.occupiedBy.assignedSlots.length} bahías ({hoveredSlot.occupiedBy.assignedSlots.map((s: number) => `#${s}`).join(', ')}). Requeridas según capacidad ({spaceCapacity}c/b): {hoveredSlot.occupiedBy.spacesCount} bahía(s).
                                </div>
                            )}
                        </div>
                    ) : (
                        <div style={{ fontSize: '0.72rem', color: THEME.colors.textSecondary, lineHeight: 1.4 }}>
                            Espacio libre en suelo disponible para tránsito, alistamiento nocturno o contingencia.
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
