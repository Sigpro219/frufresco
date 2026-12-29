'use client';

import React from 'react';
import { Package, Search, X, ChevronRight, Tag } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { formatB2BPrice } from '@/lib/b2b/b2bDashboardTypes';

interface B2BCatalogSearchBarProps {
    t: any;
    locale: string;
    searchTerm: string;
    setSearchTerm: (val: string) => void;
    isSearchDropdownOpen: boolean;
    setIsSearchDropdownOpen: (val: boolean) => void;
    searchFocusedIndex: number;
    setSearchFocusedIndex: (val: number) => void;
    searchDropdownResults: any[];
    isSearching: boolean;
    handleSearchKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
    catalogSearchInputRef: React.MutableRefObject<HTMLInputElement | null>;
    searchItemRefs: React.MutableRefObject<Record<number, HTMLDivElement | null>>;
    selectedCategory: string | null;
    setSelectedCategory: (val: string | null) => void;
    categories: string[];
    categoryProducts: any[];
    agreementPricesMap: Record<string, number>;
    agreementFilter: 'agreement' | 'non_agreement' | 'all';
    setAgreementFilter: (val: 'agreement' | 'non_agreement' | 'all') => void;
    activeProfile: any;
    onSelectProductForModal: (prod: any) => void;
}

export default function B2BCatalogSearchBar({
    t,
    locale,
    searchTerm,
    setSearchTerm,
    isSearchDropdownOpen,
    setIsSearchDropdownOpen,
    searchFocusedIndex,
    setSearchFocusedIndex,
    searchDropdownResults,
    isSearching,
    handleSearchKeyDown,
    catalogSearchInputRef,
    searchItemRefs,
    selectedCategory,
    setSelectedCategory,
    categories,
    categoryProducts,
    agreementPricesMap,
    agreementFilter,
    setAgreementFilter,
    activeProfile,
    onSelectProductForModal,
}: B2BCatalogSearchBarProps) {
    const activeProds = categoryProducts.filter((p) => p.is_active !== false);
    const countInAgreement = activeProds.filter((p) => agreementPricesMap[p.id] !== undefined).length;
    const countOutAgreement = activeProds.filter((p) => agreementPricesMap[p.id] === undefined).length;
    const countTotal = activeProds.length;
    const allowOffAgreement = (activeProfile as any)?.allow_off_agreement_purchases !== false;
    const activeFilter = !allowOffAgreement ? 'agreement' : agreementFilter;

    return (
        <div
            className="b2b-sticky-catalog-header"
            style={{
                backgroundColor: THEME.colors.surface,
                padding: '0.55rem 1rem',
                borderBottom: `1px solid ${THEME.colors.border}`,
                borderRadius: `${THEME.radius.lg} ${THEME.radius.lg} 0 0`,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.45rem',
                flexShrink: 0,
                width: '100%',
                boxSizing: 'border-box',
                position: 'relative',
                zIndex: 100,
            }}
        >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', width: '100%' }}>
                <h2
                    style={{
                        fontFamily: THEME.typography.fontFamilyMain,
                        fontSize: '0.98rem',
                        fontWeight: '800',
                        margin: 0,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        color: THEME.colors.textMain,
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                    }}
                >
                    <Package size={17} strokeWidth={2} style={{ color: THEME.colors.primary }} /> {t.navCatalog || 'Catálogo'}
                </h2>

                <div
                    style={{ position: 'relative', flex: '1 1 200px', minWidth: 0, zIndex: 1000 }}
                    onBlur={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                            setIsSearchDropdownOpen(false);
                        }
                    }}
                >
                    <div style={{ position: 'absolute', left: '8px', top: '50%', transform: 'translateY(-50%)', color: 'var(--primary)', display: 'flex', zIndex: 2 }}>
                        <Search size={13} strokeWidth={2} />
                    </div>
                    <input
                        ref={catalogSearchInputRef}
                        type="text"
                        placeholder={t.b2b.dashboard.searchPlaceholder}
                        value={searchTerm}
                        onChange={(e) => {
                            setSearchTerm(e.target.value);
                            setIsSearchDropdownOpen(true);
                            setSearchFocusedIndex(-1);
                        }}
                        onFocus={() => setIsSearchDropdownOpen(true)}
                        onKeyDown={handleSearchKeyDown}
                        style={{
                            width: '100%',
                            padding: '0.35rem 1.5rem 0.35rem 1.65rem',
                            borderRadius: THEME.radius.md,
                            border: isSearchDropdownOpen && searchDropdownResults.length > 0 ? '1.5px solid var(--primary)' : '1px solid var(--border)',
                            fontSize: '0.76rem',
                            fontWeight: '600',
                            outline: 'none',
                            backgroundColor: '#F9FAFB',
                            boxSizing: 'border-box',
                        }}
                    />
                    {searchTerm && (
                        <button
                            type="button"
                            aria-label="Limpiar búsqueda"
                            onClick={() => {
                                setSearchTerm('');
                                setIsSearchDropdownOpen(false);
                                setSearchFocusedIndex(-1);
                            }}
                            style={{
                                position: 'absolute',
                                right: '6px',
                                top: '50%',
                                transform: 'translateY(-50%)',
                                background: '#E2E8F0',
                                border: 'none',
                                borderRadius: '50%',
                                width: '16px',
                                height: '16px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#475569',
                                cursor: 'pointer',
                                zIndex: 2,
                            }}
                        >
                            <X size={10} strokeWidth={2.5} />
                        </button>
                    )}

                    {isSearchDropdownOpen && searchTerm.trim().length > 0 && (
                        <div
                            className="b2b-search-dropdown"
                            onMouseDown={(e) => e.preventDefault()}
                            style={{
                                position: 'absolute',
                                top: 'calc(100% + 6px)',
                                left: 0,
                                width: 'min(340px, calc(100vw - 2.5rem))',
                                backgroundColor: 'white',
                                borderRadius: '16px',
                                boxShadow: '0 16px 40px rgba(0, 0, 0, 0.22), 0 4px 12px rgba(0, 0, 0, 0.1)',
                                border: '1px solid #E2E8F0',
                                zIndex: 999999,
                                overflow: 'hidden',
                            }}
                        >
                            {searchDropdownResults.length > 0 ? (
                                <div>
                                    <div style={{ maxHeight: '300px', overflowY: 'auto' }}>
                                        {searchDropdownResults.map((prod, idx) => {
                                            const isAgree = agreementPricesMap[prod.id] !== undefined;
                                            const displayPrice = isAgree ? agreementPricesMap[prod.id] : 0;
                                            const isFocused = idx === searchFocusedIndex;

                                            return (
                                                <div
                                                    key={prod.id}
                                                    ref={(el) => {
                                                        searchItemRefs.current[idx] = el;
                                                    }}
                                                    onMouseDown={(e) => {
                                                        e.preventDefault();
                                                        onSelectProductForModal(prod);
                                                        setIsSearchDropdownOpen(false);
                                                        setSearchFocusedIndex(-1);
                                                    }}
                                                    onClick={() => {
                                                        onSelectProductForModal(prod);
                                                        setIsSearchDropdownOpen(false);
                                                        setSearchFocusedIndex(-1);
                                                    }}
                                                    onMouseEnter={() => setSearchFocusedIndex(idx)}
                                                    style={{
                                                        padding: '10px 14px',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'space-between',
                                                        gap: '10px',
                                                        cursor: 'pointer',
                                                        backgroundColor: isFocused ? '#ECFDF5' : 'white',
                                                        borderLeft: isFocused ? '4px solid var(--primary)' : '4px solid transparent',
                                                        borderBottom: '1px solid #F1F5F9',
                                                        transition: 'background-color 0.15s ease',
                                                    }}
                                                >
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                                                        {prod.image_url?.trim() ? (
                                                            <img
                                                                src={prod.image_url.trim()}
                                                                alt={prod.name}
                                                                style={{ width: '40px', height: '40px', borderRadius: '10px', objectFit: 'cover', flexShrink: 0, border: '1px solid #E2E8F0' }}
                                                            />
                                                        ) : (
                                                            <div
                                                                style={{
                                                                    width: '40px',
                                                                    height: '40px',
                                                                    borderRadius: '10px',
                                                                    backgroundColor: '#F8FAFC',
                                                                    border: '1px solid #E2E8F0',
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    justifyContent: 'center',
                                                                    flexShrink: 0,
                                                                }}
                                                            >
                                                                <Package size={18} color="#94A3B8" />
                                                            </div>
                                                        )}
                                                        <div style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                                                            <div style={{ fontWeight: '800', fontSize: '0.84rem', color: '#0F172A', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                                {prod.accounting_id ? `#${prod.accounting_id} · ` : ''}{locale === 'en' ? prod.name_en || prod.name : prod.name}
                                                            </div>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px', flexWrap: 'wrap' }}>
                                                                {isAgree ? (
                                                                    <>
                                                                        <span style={{ fontSize: '0.78rem', fontWeight: '900', color: 'var(--primary)' }}>
                                                                            ${formatB2BPrice(displayPrice)} <span style={{ fontSize: '0.68rem', color: '#64748B', fontWeight: '600' }}>/ {prod.unit_of_measure || 'Kg'}</span>
                                                                        </span>
                                                                        <span style={{ fontSize: '0.62rem', backgroundColor: '#D1FAE5', color: '#065F46', fontWeight: '800', padding: '1px 5px', borderRadius: '4px' }}>
                                                                            Convenio
                                                                        </span>
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <span style={{ fontSize: '0.76rem', fontWeight: '800', color: '#64748B' }}>
                                                                            Por cotizar <span style={{ fontSize: '0.68rem', fontWeight: '600' }}>/ {prod.unit_of_measure || 'Kg'}</span>
                                                                        </span>
                                                                        <span style={{ fontSize: '0.62rem', backgroundColor: '#F1F5F9', color: '#475569', border: '1px solid #E2E8F0', fontWeight: '700', padding: '1px 5px', borderRadius: '4px' }}>
                                                                            Fuera de convenio
                                                                        </span>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>
                                                    <ChevronRight size={14} style={{ color: isFocused ? 'var(--primary)' : '#CBD5E1', flexShrink: 0 }} />
                                                </div>
                                            );
                                        })}
                                    </div>

                                    <div
                                        ref={(el) => {
                                            searchItemRefs.current[searchDropdownResults.length] = el;
                                        }}
                                        onClick={() => {
                                            setIsSearchDropdownOpen(false);
                                            setSearchFocusedIndex(-1);
                                        }}
                                        onMouseEnter={() => setSearchFocusedIndex(searchDropdownResults.length)}
                                        style={{
                                            padding: '10px 14px',
                                            textAlign: 'center',
                                            fontSize: '0.78rem',
                                            fontWeight: '800',
                                            color: searchFocusedIndex === searchDropdownResults.length ? 'var(--primary)' : '#64748B',
                                            backgroundColor: searchFocusedIndex === searchDropdownResults.length ? '#ECFDF5' : '#FAFAFA',
                                            borderTop: '1px solid #E2E8F0',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        Ver todos los resultados para &quot;{searchTerm}&quot;
                                    </div>
                                </div>
                            ) : (
                                <div style={{ padding: '1.25rem', textAlign: 'center', color: '#64748B', fontSize: '0.82rem' }}>
                                    {isSearching ? 'Buscando productos...' : `No se encontraron productos para "${searchTerm}"`}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                <select
                    value={selectedCategory || ''}
                    onChange={(e) => setSelectedCategory(e.target.value || null)}
                    style={{
                        padding: '0.35rem 1.5rem 0.35rem 0.6rem',
                        borderRadius: THEME.radius.md,
                        border: '1px solid var(--border)',
                        fontSize: '0.75rem',
                        fontWeight: '600',
                        color: 'var(--text-main)',
                        outline: 'none',
                        backgroundColor: '#F9FAFB',
                        cursor: 'pointer',
                        appearance: 'none',
                        backgroundImage: `url("data:image/svg+xml;charset=UTF-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='%230D7A57' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E")`,
                        backgroundRepeat: 'no-repeat',
                        backgroundPosition: 'right 4px center',
                        backgroundSize: '12px',
                        maxWidth: '145px',
                        flexShrink: 0,
                    }}
                >
                    <option value="">{t.b2b.dashboard.allCategories}</option>
                    {categories.map((cat) => (
                        <option key={cat} value={cat}>
                            {t.categories[cat] || (cat === 'PR' ? 'Procesados' : cat)}
                        </option>
                    ))}
                </select>
            </div>

            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.4rem',
                    paddingTop: '0.45rem',
                    borderTop: '1px solid #E2E8F0',
                    width: '100%',
                }}
            >
                <div
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        backgroundColor: '#F1F5F9',
                        padding: '2px',
                        borderRadius: THEME.radius.md,
                        gap: '2px',
                        flexShrink: 0,
                        flexWrap: 'wrap',
                    }}
                >
                    <button
                        type="button"
                        onClick={() => setAgreementFilter('agreement')}
                        style={{
                            padding: '0.3rem 0.5rem',
                            borderRadius: THEME.radius.md,
                            border: 'none',
                            backgroundColor: activeFilter === 'agreement' ? '#D1FAE5' : 'transparent',
                            color: activeFilter === 'agreement' ? '#065F46' : '#64748B',
                            fontWeight: activeFilter === 'agreement' ? '800' : '600',
                            fontSize: '0.73rem',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            boxShadow: activeFilter === 'agreement' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                            whiteSpace: 'nowrap',
                        }}
                        title="Mostrar productos incluidos en tu acuerdo comercial"
                    >
                        <Tag size={12} style={{ flexShrink: 0 }} />
                        <span>Convenio</span>
                        <span style={{ fontWeight: '800', fontSize: '0.66rem', backgroundColor: activeFilter === 'agreement' ? '#059669' : '#94A3B8', color: 'white', padding: '0 5px', borderRadius: '9999px' }}>
                            {countInAgreement}
                        </span>
                    </button>

                    {allowOffAgreement && (
                        <>
                            <button
                                type="button"
                                onClick={() => setAgreementFilter('non_agreement')}
                                style={{
                                    padding: '0.3rem 0.5rem',
                                    borderRadius: THEME.radius.md,
                                    border: 'none',
                                    backgroundColor: activeFilter === 'non_agreement' ? '#E2E8F0' : 'transparent',
                                    color: activeFilter === 'non_agreement' ? '#1E293B' : '#64748B',
                                    fontWeight: activeFilter === 'non_agreement' ? '800' : '600',
                                    fontSize: '0.73rem',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    boxShadow: activeFilter === 'non_agreement' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                                    whiteSpace: 'nowrap',
                                }}
                                title="Mostrar productos fuera de convenio"
                            >
                                <span>Fuera</span>
                                <span style={{ fontWeight: '800', fontSize: '0.66rem', backgroundColor: activeFilter === 'non_agreement' ? '#475569' : '#94A3B8', color: 'white', padding: '0 5px', borderRadius: '9999px' }}>
                                    {countOutAgreement}
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setAgreementFilter('all')}
                                style={{
                                    padding: '0.3rem 0.5rem',
                                    borderRadius: THEME.radius.md,
                                    border: 'none',
                                    backgroundColor: activeFilter === 'all' ? 'white' : 'transparent',
                                    color: activeFilter === 'all' ? 'var(--primary)' : '#64748B',
                                    fontWeight: activeFilter === 'all' ? '800' : '600',
                                    fontSize: '0.73rem',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    boxShadow: activeFilter === 'all' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                                    whiteSpace: 'nowrap',
                                }}
                                title="Mostrar todos los productos"
                            >
                                <span>Todos</span>
                                <span style={{ fontWeight: '800', fontSize: '0.66rem', backgroundColor: activeFilter === 'all' ? 'var(--primary)' : '#94A3B8', color: 'white', padding: '0 5px', borderRadius: '9999px' }}>
                                    {countTotal}
                                </span>
                            </button>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
