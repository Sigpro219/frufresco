'use client';

import React from 'react';
import { Package, Tag, Info, Plus } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { B2BOrderItem, formatB2BPrice, formatB2BQuantity } from '@/lib/b2b/b2bDashboardTypes';
import B2BCatalogSearchBar from './B2BCatalogSearchBar';

interface B2BOrderCatalogPanelProps {
    t: any;
    locale: string;
    searchTerm: string;
    setSearchTerm: (val: string) => void;
    isSearchDropdownOpen: boolean;
    setIsSearchDropdownOpen: (val: boolean) => void;
    searchFocusedIndex: number;
    setSearchFocusedIndex: (val: number) => void;
    searchDropdownResults: any[];
    searchResults: any[];
    isSearching: boolean;
    handleSearchKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
    catalogSearchInputRef: React.MutableRefObject<HTMLInputElement | null>;
    searchItemRefs: React.MutableRefObject<Record<number, HTMLDivElement | null>>;
    selectedCategory: string | null;
    setSelectedCategory: (val: string | null) => void;
    categories: string[];
    categoryProducts: any[];
    isLoadingCategory: boolean;
    agreementPricesMap: Record<string, number>;
    agreementFilter: 'agreement' | 'non_agreement' | 'all';
    setAgreementFilter: (val: 'agreement' | 'non_agreement' | 'all') => void;
    activeProfile: any;
    orderItems: B2BOrderItem[];
    onSelectProductForModal: (prod: any) => void;
    onQuickAdd: (prod: any, qty: number) => void;
}

export default function B2BOrderCatalogPanel({
    t,
    locale,
    searchTerm,
    setSearchTerm,
    isSearchDropdownOpen,
    setIsSearchDropdownOpen,
    searchFocusedIndex,
    setSearchFocusedIndex,
    searchDropdownResults,
    searchResults,
    isSearching,
    handleSearchKeyDown,
    catalogSearchInputRef,
    searchItemRefs,
    selectedCategory,
    setSelectedCategory,
    categories,
    categoryProducts,
    isLoadingCategory,
    agreementPricesMap,
    agreementFilter,
    setAgreementFilter,
    activeProfile,
    orderItems,
    onSelectProductForModal,
    onQuickAdd,
}: B2BOrderCatalogPanelProps) {
    const normalizeSearch = (str: string) =>
        (str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

    const cleanSearchQuery = normalizeSearch(searchTerm);
    const cleanNoHash = cleanSearchQuery.replace(/^#/, '');

    let baseList = categoryProducts;
    if (cleanSearchQuery.length >= 2 && searchResults.length > 0) {
        const existingIds = new Set(categoryProducts.map((p) => p.id));
        const missing = searchResults.filter((sr) => !existingIds.has(sr.id));
        if (missing.length > 0) {
            baseList = [...categoryProducts, ...missing];
        }
    }

    const allowOffAgreement = (activeProfile as any)?.allow_off_agreement_purchases !== false;

    const filteredList = baseList.filter((p) => {
        if (p.is_active === false) return false;

        if (!allowOffAgreement || agreementFilter === 'agreement') {
            if (agreementPricesMap[p.id] === undefined) return false;
        } else if (agreementFilter === 'non_agreement') {
            if (agreementPricesMap[p.id] !== undefined) return false;
        }

        if (cleanSearchQuery.length > 0) {
            const nameNorm = normalizeSearch(p.name);
            const nameEnNorm = normalizeSearch(p.name_en);
            const skuNorm = normalizeSearch(p.sku);
            const accIdNorm = String(p.accounting_id ?? '').trim();
            const catNorm = normalizeSearch(p.category);

            const matches =
                nameNorm.includes(cleanSearchQuery) ||
                nameEnNorm.includes(cleanSearchQuery) ||
                skuNorm.includes(cleanSearchQuery) ||
                (cleanNoHash.length > 0 && accIdNorm.includes(cleanNoHash)) ||
                catNorm.includes(cleanSearchQuery);

            if (!matches) return false;
        }

        return true;
    });

    const filterLabel =
        agreementFilter === 'agreement'
            ? 'En Convenio'
            : agreementFilter === 'non_agreement'
              ? 'Fuera de Convenio'
              : 'Todos los Productos';

    return (
        <div
            className="b2b-catalog-container"
            style={{
                backgroundColor: THEME.colors.surface,
                borderRadius: THEME.radius.lg,
                boxShadow: THEME.shadow.md,
                border: `1px solid ${THEME.colors.border}`,
                position: 'relative',
                zIndex: 50,
            }}
        >
            <B2BCatalogSearchBar
                t={t}
                locale={locale}
                searchTerm={searchTerm}
                setSearchTerm={setSearchTerm}
                isSearchDropdownOpen={isSearchDropdownOpen}
                setIsSearchDropdownOpen={setIsSearchDropdownOpen}
                searchFocusedIndex={searchFocusedIndex}
                setSearchFocusedIndex={setSearchFocusedIndex}
                searchDropdownResults={searchDropdownResults}
                isSearching={isSearching}
                handleSearchKeyDown={handleSearchKeyDown}
                catalogSearchInputRef={catalogSearchInputRef}
                searchItemRefs={searchItemRefs}
                selectedCategory={selectedCategory}
                setSelectedCategory={setSelectedCategory}
                categories={categories}
                categoryProducts={categoryProducts}
                agreementPricesMap={agreementPricesMap}
                agreementFilter={agreementFilter}
                setAgreementFilter={setAgreementFilter}
                activeProfile={activeProfile}
                onSelectProductForModal={onSelectProductForModal}
            />

            <div style={{ padding: '0.85rem 1rem' }}>
                {(cleanSearchQuery || selectedCategory) && (
                    <h4 style={{ margin: '0 0 0.75rem', fontSize: '0.86rem', fontWeight: '800', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Package size={15} color="var(--primary)" />
                        {cleanSearchQuery
                            ? `Resultados de búsqueda para "${searchTerm}" (${filteredList.length})`
                            : `${filterLabel} (${filteredList.length})`}
                        {selectedCategory && !cleanSearchQuery
                            ? ` — ${t.categories[selectedCategory as keyof typeof t.categories] || (selectedCategory === 'PR' ? 'Procesados' : selectedCategory)}`
                            : ''}
                    </h4>
                )}

                {isLoadingCategory || (cleanSearchQuery.length >= 2 && isSearching && filteredList.length === 0) ? (
                    <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>{t.b2b.dashboard.loadingItems}</p>
                ) : filteredList.length > 0 ? (
                    <div className="mobile-grid-1" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(162px, 1fr))', gap: '0.8rem' }}>
                        {filteredList.map((p) => {
                            const qtyInOrder = orderItems
                                .filter((i) => i.product_id === p.id && Number(i.quantity) > 0)
                                .reduce((acc, i) => acc + Number(i.quantity || 0), 0);
                            const hasActiveOptions =
                                Array.isArray(p.options_config) &&
                                p.options_config.some((opt: any) => Array.isArray(opt?.values) && opt.values.length > 0);
                            const inCartBorder = qtyInOrder > 0 ? '1.5px solid #059669' : '1px solid var(--border)';

                            const showAgreementBadge = allowOffAgreement && agreementFilter === 'all';

                            return (
                                <div
                                    key={p.id}
                                    onClick={() => onSelectProductForModal(p)}
                                    style={{
                                        padding: '0',
                                        border: inCartBorder,
                                        borderRadius: 'var(--radius-md)',
                                        cursor: 'pointer',
                                        textAlign: 'center',
                                        backgroundColor: qtyInOrder > 0 ? '#F0FDF4' : '#fff',
                                        transition: 'transform 0.2s, box-shadow 0.2s, border-color 0.2s',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        overflow: 'hidden',
                                    }}
                                    onMouseEnter={(e) => {
                                        e.currentTarget.style.transform = 'translateY(-2px)';
                                        e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.06)';
                                        e.currentTarget.style.borderColor = 'var(--primary)';
                                    }}
                                    onMouseLeave={(e) => {
                                        e.currentTarget.style.transform = 'translateY(0)';
                                        e.currentTarget.style.boxShadow = 'none';
                                        e.currentTarget.style.borderColor = qtyInOrder > 0 ? '#059669' : 'var(--border)';
                                    }}
                                >
                                    <div style={{ position: 'relative' }}>
                                        {p.image_url?.trim() ? (
                                            <img src={p.image_url.trim()} alt={p.name} style={{ width: '100%', height: '94px', objectFit: 'cover', display: 'block' }} />
                                        ) : (
                                            <div style={{ width: '100%', height: '94px', backgroundColor: '#F8FAFC', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                <Package size={28} color="#94A3B8" />
                                            </div>
                                        )}
                                        {p.accounting_id && (
                                            <span
                                                style={{
                                                    position: 'absolute',
                                                    top: '5px',
                                                    left: '5px',
                                                    backgroundColor: 'rgba(15, 23, 42, 0.78)',
                                                    color: '#FFFFFF',
                                                    fontSize: '0.62rem',
                                                    fontWeight: 800,
                                                    padding: '2px 5px',
                                                    borderRadius: '5px',
                                                    fontFamily: 'monospace',
                                                }}
                                            >
                                                #{p.accounting_id}
                                            </span>
                                        )}
                                        {qtyInOrder > 0 && (
                                            <span
                                                style={{
                                                    position: 'absolute',
                                                    top: '5px',
                                                    right: '5px',
                                                    maxWidth: p.accounting_id ? 'calc(100% - 64px)' : 'calc(100% - 10px)',
                                                    whiteSpace: 'nowrap',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                    backgroundColor: '#059669',
                                                    color: '#FFFFFF',
                                                    fontSize: '0.62rem',
                                                    fontWeight: 800,
                                                    padding: '2px 6px',
                                                    borderRadius: '9999px',
                                                    boxShadow: '0 2px 6px rgba(5, 150, 105, 0.35)',
                                                }}
                                            >
                                                En pedido · {formatB2BQuantity(qtyInOrder)} {p.unit_of_measure || 'Kg'}
                                            </span>
                                        )}
                                    </div>
                                    <div style={{ padding: '0.65rem 0.7rem', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                                        <div>
                                            <h5 style={{ margin: '0 0 0.25rem', fontSize: '0.86rem', fontWeight: '800', color: 'var(--text-main)', letterSpacing: '-0.01em', lineHeight: '1.2' }}>
                                                {locale === 'en' ? p.name_en || p.name : p.name}
                                            </h5>
                                        </div>

                                        <div style={{ marginTop: 'auto', paddingTop: '0.35rem' }}>
                                            {agreementPricesMap[p.id] !== undefined ? (
                                                <div>
                                                    <span style={{ display: 'block', fontSize: '0.9rem', fontWeight: '900', color: 'var(--primary)', fontVariantNumeric: 'tabular-nums' }}>
                                                        ${formatB2BPrice(agreementPricesMap[p.id])} / {p.unit_of_measure}
                                                    </span>
                                                    {showAgreementBadge && (
                                                        <span
                                                            style={{
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '3px',
                                                                fontSize: '0.62rem',
                                                                fontWeight: '800',
                                                                color: '#065F46',
                                                                backgroundColor: '#D1FAE5',
                                                                padding: '1px 6px',
                                                                borderRadius: '4px',
                                                                marginTop: '2px',
                                                            }}
                                                        >
                                                            <Tag size={9} strokeWidth={2.5} /> Precio de acuerdo
                                                        </span>
                                                    )}
                                                </div>
                                            ) : (
                                                <div>
                                                    <span style={{ display: 'block', fontSize: '0.84rem', fontWeight: '800', color: '#64748B' }}>
                                                        Por cotizar / {p.unit_of_measure}
                                                    </span>
                                                    <span
                                                        style={{
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '3px',
                                                            fontSize: '0.62rem',
                                                            fontWeight: '700',
                                                            color: '#475569',
                                                            backgroundColor: '#F1F5F9',
                                                            border: '1px solid #E2E8F0',
                                                            padding: '1px 6px',
                                                            borderRadius: '4px',
                                                            marginTop: '2px',
                                                        }}
                                                    >
                                                        <Info size={9} strokeWidth={2.5} /> Fuera de convenio
                                                    </span>
                                                </div>
                                            )}

                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (hasActiveOptions) {
                                                        onSelectProductForModal(p);
                                                    } else {
                                                        onQuickAdd(p, 1);
                                                    }
                                                }}
                                                title={hasActiveOptions ? 'Elegir presentación y agregar' : 'Agregar 1 unidad rápido al pedido'}
                                                style={{
                                                    width: '100%',
                                                    marginTop: '6px',
                                                    padding: '0.32rem 0.5rem',
                                                    borderRadius: '8px',
                                                    border: qtyInOrder > 0 ? '1px solid #059669' : '1px solid #A7F3D0',
                                                    backgroundColor: qtyInOrder > 0 ? '#059669' : '#ECFDF5',
                                                    color: qtyInOrder > 0 ? '#FFFFFF' : '#065F46',
                                                    fontWeight: 800,
                                                    fontSize: '0.72rem',
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '4px',
                                                    transition: 'background-color 0.15s ease, color 0.15s ease',
                                                }}
                                            >
                                                <Plus size={12} strokeWidth={2.8} />
                                                <span>{hasActiveOptions ? 'Elegir' : qtyInOrder > 0 ? 'Agregar +1' : 'Agregar'}</span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-muted)' }}>
                        <p style={{ fontSize: '0.9rem', fontWeight: '500' }}>
                            {cleanSearchQuery ? `No se encontraron productos para "${searchTerm}"` : t.b2b.dashboard.noProducts}
                        </p>
                        {cleanSearchQuery && (
                            <button
                                onClick={() => {
                                    setSearchTerm('');
                                    setAgreementFilter('all');
                                    setSelectedCategory(null);
                                }}
                                style={{
                                    marginTop: '0.75rem',
                                    padding: '0.4rem 0.9rem',
                                    backgroundColor: '#F1F5F9',
                                    color: '#475569',
                                    border: '1px solid #CBD5E1',
                                    borderRadius: '8px',
                                    fontSize: '0.8rem',
                                    fontWeight: '700',
                                    cursor: 'pointer',
                                }}
                            >
                                Limpiar búsqueda y ver todo
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
