'use client';

import React from 'react';
import { AlertTriangle, Package } from 'lucide-react';
import { B2BOrderItem, formatB2BQuantity } from '@/lib/b2b/b2bDashboardTypes';

interface B2BProductModalProps {
    t: any;
    locale: string;
    selectedProductForModal: any | null;
    setSelectedProductForModal: (prod: any | null) => void;
    modalQuantity: number | string;
    setModalQuantity: (val: number | string) => void;
    selectedOptions: Record<string, string>;
    setSelectedOptions: React.Dispatch<React.SetStateAction<Record<string, string>>>;
    orderItems: B2BOrderItem[];
    confirmModalAdd: () => void;
    firstOptionSelectRef: React.MutableRefObject<HTMLSelectElement | null>;
    modalInputRef: React.MutableRefObject<HTMLInputElement | null>;
    modalConfirmBtnRef: React.MutableRefObject<HTMLButtonElement | null>;
    modalCancelBtnRef: React.MutableRefObject<HTMLButtonElement | null>;
}

export default function B2BProductModal({
    t,
    locale,
    selectedProductForModal,
    setSelectedProductForModal,
    modalQuantity,
    setModalQuantity,
    selectedOptions,
    setSelectedOptions,
    orderItems,
    confirmModalAdd,
    firstOptionSelectRef,
    modalInputRef,
    modalConfirmBtnRef,
    modalCancelBtnRef,
}: B2BProductModalProps) {
    if (!selectedProductForModal) return null;

    const existingInCart = orderItems.find((item) => item.product_id === selectedProductForModal.id);
    const addedNum =
        typeof modalQuantity === 'string'
            ? parseFloat(modalQuantity.replace(',', '.')) || 1
            : Number(modalQuantity) || 1;

    let resolvedUnit = selectedProductForModal.unit_of_measure || 'Kg';
    Object.entries(selectedOptions).forEach(([k, v]) => {
        if (k.toLowerCase().includes('presentaci') && v) {
            resolvedUnit = String(v).includes('|') ? String(v).split('|')[0] : String(v);
        }
    });
    const isDiscreteUnit = !['kg', 'kilo', 'kilos'].includes(resolvedUnit.trim().toLowerCase());

    const hasOptions =
        selectedProductForModal.options_config &&
        Array.isArray(selectedProductForModal.options_config) &&
        selectedProductForModal.options_config.length > 0;

    return (
        <div
            tabIndex={-1}
            onKeyDown={(e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    setSelectedProductForModal(null);
                }
            }}
            style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(0,0,0,0.5)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 1000,
                backdropFilter: 'blur(4px)',
            }}
        >
            <div
                style={{
                    backgroundColor: 'white',
                    padding: '2rem',
                    borderRadius: 'var(--radius-lg)',
                    width: '90%',
                    maxWidth: '400px',
                    boxShadow: 'var(--shadow-lg)',
                    textAlign: 'center',
                }}
            >
                {selectedProductForModal.image_url?.trim() ? (
                    <img
                        src={selectedProductForModal.image_url.trim()}
                        alt={selectedProductForModal.name}
                        style={{ width: '120px', height: '120px', borderRadius: '20px', objectFit: 'cover', marginBottom: '1.25rem', boxShadow: '0 10px 20px rgba(0,0,0,0.1)' }}
                    />
                ) : (
                    <div style={{ width: '120px', height: '120px', borderRadius: '20px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.25rem' }}>
                        <Package size={40} color="#94A3B8" />
                    </div>
                )}
                <h3
                    style={{
                        fontFamily: 'var(--font-outfit), sans-serif',
                        margin: '0 0 0.5rem',
                        fontSize: '1.5rem',
                        fontWeight: '900',
                        letterSpacing: '-0.02em',
                        color: 'var(--text-main)',
                    }}
                >
                    {locale === 'en' ? selectedProductForModal.name_en || selectedProductForModal.name : selectedProductForModal.name}
                </h3>
                <p style={{ color: 'var(--text-muted)', marginBottom: '1.25rem', fontWeight: '500' }}>{t.b2b.dashboard.modalTitle}</p>

                {existingInCart && (
                    <div
                        style={{
                            backgroundColor: '#FFFBEB',
                            border: '1.5px solid #F59E0B',
                            borderRadius: '14px',
                            padding: '0.85rem 1rem',
                            marginBottom: '1.25rem',
                            textAlign: 'left',
                            fontSize: '0.82rem',
                            color: '#92400E',
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: '10px',
                            boxShadow: '0 2px 8px rgba(245, 158, 11, 0.12)',
                        }}
                    >
                        <AlertTriangle size={20} color="#D97706" style={{ flexShrink: 0, marginTop: '2px' }} />
                        <div>
                            <div style={{ fontWeight: '900', fontSize: '0.86rem', color: '#B45309' }}>Insumo ya incluido en tu pedido</div>
                            <div style={{ marginTop: '3px', color: '#78350F', lineHeight: '1.4' }}>
                                Ya tienes <strong style={{ color: '#B45309' }}>{formatB2BQuantity(existingInCart.quantity)} {existingInCart.unit}</strong> de{' '}
                                {locale === 'en' ? selectedProductForModal.name_en || selectedProductForModal.name : selectedProductForModal.name} en tu pedido.
                            </div>
                            <div style={{ marginTop: '6px', fontSize: '0.78rem', fontWeight: '800', color: '#065F46', backgroundColor: '#D1FAE5', border: '1px solid #A7F3D0', padding: '4px 8px', borderRadius: '8px', display: 'inline-block' }}>
                                Al adicionar <strong>{formatB2BQuantity(addedNum)} {selectedProductForModal.unit_of_measure || 'Kg'}</strong> el nuevo total será{' '}
                                <strong>{formatB2BQuantity(Math.round((Number(existingInCart.quantity || 0) + addedNum) * 100) / 100)} {existingInCart.unit}</strong>
                            </div>
                        </div>
                    </div>
                )}

                {hasOptions && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.5rem', textAlign: 'left' }}>
                        {selectedProductForModal.options_config
                            .slice()
                            .sort((a: any, b: any) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }))
                            .map((opt: any) => {
                                const isRipeness = (opt.name || '').toLowerCase().includes('maduraci');
                                const values = isRipeness
                                    ? (opt.values || []).filter((v: string) => {
                                          const clean = (v.includes('|') ? v.split('|')[0] : v).trim().toLowerCase();
                                          return clean !== 'maduro' && clean !== 'madura';
                                      })
                                    : opt.values || [];
                                return { ...opt, values };
                            })
                            .filter((opt: any) => opt.values && opt.values.length > 0)
                            .map((opt: any, optIdx: number, filteredOpts: any[]) => (
                                <div key={opt.name}>
                                    <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '700', color: '#6B7280', marginBottom: '0.25rem', textTransform: 'uppercase' }}>
                                        {opt.name}
                                    </label>
                                    <select
                                        ref={optIdx === 0 ? firstOptionSelectRef : undefined}
                                        value={selectedOptions[opt.name] || ''}
                                        onChange={(e) => setSelectedOptions((prev) => ({ ...prev, [opt.name]: e.target.value }))}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Tab' && !e.shiftKey) {
                                                if (optIdx === filteredOpts.length - 1) {
                                                    e.preventDefault();
                                                    modalInputRef.current?.focus();
                                                    modalInputRef.current?.select();
                                                }
                                            } else if (e.key === 'Enter') {
                                                e.preventDefault();
                                                confirmModalAdd();
                                            }
                                        }}
                                        style={{
                                            width: '100%',
                                            padding: '0.6rem',
                                            border: '1px solid #D1D5DB',
                                            borderRadius: '8px',
                                            fontSize: '0.9rem',
                                            backgroundColor: '#F9FAFB',
                                        }}
                                    >
                                        <option value="">{t.b2b.dashboard.selectOption.replace('{name}', opt.name)}</option>
                                        {opt.values?.map((val: string) => (
                                            <option key={val} value={val}>
                                                {val}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            ))}
                    </div>
                )}

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.75rem', marginBottom: '2rem' }}>
                    <button
                        onClick={() => {
                            const current = typeof modalQuantity === 'string' ? parseFloat(modalQuantity.replace(',', '.')) || 1 : modalQuantity;
                            const step = isDiscreteUnit ? 1 : 0.5;
                            const next = Math.max(step, Math.round((current - step) * 10) / 10);
                            setModalQuantity(String(next).replace('.', ','));
                        }}
                        style={{
                            width: '44px',
                            height: '44px',
                            borderRadius: '50%',
                            border: '1px solid #CBD5E1',
                            backgroundColor: 'white',
                            fontSize: '1.4rem',
                            fontWeight: '900',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: '#334155',
                        }}
                    >
                        −
                    </button>

                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            border: '2px solid var(--primary)',
                            borderRadius: '14px',
                            padding: '0.4rem 0.9rem',
                            backgroundColor: '#F0FDF4',
                            boxShadow: '0 2px 8px rgba(4, 120, 87, 0.1)',
                        }}
                    >
                        <input
                            ref={modalInputRef}
                            type="text"
                            inputMode={isDiscreteUnit ? 'numeric' : 'decimal'}
                            value={String(modalQuantity)}
                            onChange={(e) => {
                                const val = isDiscreteUnit
                                    ? e.target.value.replace(/[^0-9]/g, '')
                                    : e.target.value.replace(/[^0-9.,]/g, '').replace('.', ',');
                                setModalQuantity(val);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Tab' && !e.shiftKey) {
                                    e.preventDefault();
                                    modalConfirmBtnRef.current?.focus();
                                } else if (e.key === 'Tab' && e.shiftKey) {
                                    e.preventDefault();
                                    if (hasOptions && firstOptionSelectRef.current) {
                                        firstOptionSelectRef.current.focus();
                                    } else {
                                        modalCancelBtnRef.current?.focus();
                                    }
                                } else if (e.key === 'Enter') {
                                    e.preventDefault();
                                    confirmModalAdd();
                                } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    setSelectedProductForModal(null);
                                } else if (e.key === 'ArrowUp') {
                                    e.preventDefault();
                                    const current = typeof modalQuantity === 'string' ? parseFloat(modalQuantity.replace(',', '.')) || 1 : modalQuantity;
                                    const step = isDiscreteUnit ? 1 : 0.5;
                                    setModalQuantity(String(Math.round((current + step) * 10) / 10).replace('.', ','));
                                } else if (e.key === 'ArrowDown') {
                                    e.preventDefault();
                                    const current = typeof modalQuantity === 'string' ? parseFloat(modalQuantity.replace(',', '.')) || 1 : modalQuantity;
                                    const step = isDiscreteUnit ? 1 : 0.5;
                                    setModalQuantity(String(Math.max(step, Math.round((current - step) * 10) / 10)).replace('.', ','));
                                }
                            }}
                            onBlur={() => {
                                if (isDiscreteUnit) {
                                    const num = parseInt(String(modalQuantity).replace(/[^0-9]/g, ''), 10);
                                    setModalQuantity(isNaN(num) || num < 1 ? '1' : String(num));
                                } else {
                                    const num = parseFloat(String(modalQuantity).replace(',', '.')) || 1;
                                    setModalQuantity(String(num).replace('.', ','));
                                }
                            }}
                            style={{
                                width: '75px',
                                border: 'none',
                                fontSize: '1.4rem',
                                fontWeight: '900',
                                color: 'var(--primary)',
                                textAlign: 'center',
                                outline: 'none',
                                backgroundColor: 'transparent',
                                fontFamily: 'var(--font-outfit), sans-serif',
                            }}
                        />
                        <span style={{ fontSize: '1.05rem', fontWeight: '800', color: '#047857' }}>{resolvedUnit}</span>
                    </div>

                    <button
                        onClick={() => {
                            const current = typeof modalQuantity === 'string' ? parseFloat(modalQuantity.replace(',', '.')) || 1 : modalQuantity;
                            const step = isDiscreteUnit ? 1 : 0.5;
                            setModalQuantity(String(Math.round((current + step) * 10) / 10).replace('.', ','));
                        }}
                        style={{
                            width: '44px',
                            height: '44px',
                            borderRadius: '50%',
                            border: 'none',
                            backgroundColor: 'var(--primary)',
                            color: 'white',
                            fontSize: '1.4rem',
                            fontWeight: '900',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: '0 4px 10px rgba(13, 122, 87, 0.25)',
                        }}
                    >
                        +
                    </button>
                </div>

                <div style={{ display: 'flex', gap: '1rem' }}>
                    <button
                        ref={modalCancelBtnRef}
                        onClick={() => setSelectedProductForModal(null)}
                        onKeyDown={(e) => {
                            if (e.key === 'Tab' && !e.shiftKey) {
                                e.preventDefault();
                                if (hasOptions && firstOptionSelectRef.current) {
                                    firstOptionSelectRef.current.focus();
                                } else if (modalInputRef.current) {
                                    modalInputRef.current.focus();
                                    modalInputRef.current.select();
                                }
                            } else if (e.key === 'Tab' && e.shiftKey) {
                                e.preventDefault();
                                modalConfirmBtnRef.current?.focus();
                            } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setSelectedProductForModal(null);
                            }
                        }}
                        className="btn"
                        style={{ flex: 1, backgroundColor: '#f3f4f6', color: 'var(--text-main)' }}
                    >
                        {t.b2b.dashboard.cancelBtn}
                    </button>
                    <button
                        ref={modalConfirmBtnRef}
                        onClick={confirmModalAdd}
                        onKeyDown={(e) => {
                            if (e.key === 'Tab' && !e.shiftKey) {
                                e.preventDefault();
                                modalCancelBtnRef.current?.focus();
                            } else if (e.key === 'Tab' && e.shiftKey) {
                                e.preventDefault();
                                modalInputRef.current?.focus();
                                modalInputRef.current?.select();
                            } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setSelectedProductForModal(null);
                            }
                        }}
                        className="btn btn-primary"
                        style={{ flex: 1 }}
                    >
                        {existingInCart ? 'Adicionar al pedido' : t.b2b.dashboard.addBtn}
                    </button>
                </div>
            </div>
        </div>
    );
}
