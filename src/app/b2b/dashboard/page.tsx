'use client';

import { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import {
    Package,
    ShoppingCart,
    FileText,
    BarChart3,
    FileCheck2,
    Maximize2,
    Columns,
    AlertTriangle,
    Building2,
    Edit3,
    ArrowDown,
} from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { CATEGORY_MAP } from '@/lib/constants';
import { formatBogotaDate } from '@/lib/dateUtils';
import type { B2BInvoiceListRow } from '@/lib/b2b/b2bInvoiceStatus';
import { translations, Locale } from '@/lib/translations';
import { useB2BDashboardData } from '@/hooks/useB2BDashboardData';
import { useB2BCartAndSearch } from '@/hooks/useB2BCartAndSearch';
import B2BOrderCatalogPanel from '@/components/b2b/B2BOrderCatalogPanel';
import B2BOrderCartPanel from '@/components/b2b/B2BOrderCartPanel';
const B2BInvoicesTab = dynamic(() => import('@/components/b2b/B2BInvoicesTab'), { ssr: false });
const B2BConsumptionTab = dynamic(() => import('@/components/b2b/B2BConsumptionTab'), { ssr: false });
const B2BAgreementsTab = dynamic(() => import('@/components/b2b/B2BAgreementsTab'), { ssr: false });
const B2BCratesTab = dynamic(() => import('@/components/b2b/B2BCratesTab'), { ssr: false });
import B2BProductModal from '@/components/b2b/B2BProductModal';
import B2BOrderSummaryModal from '@/components/b2b/B2BOrderSummaryModal';
import B2BAuxModals from '@/components/b2b/B2BAuxModals';
import B2BOrderConfirmationModal from '@/components/b2b/B2BOrderConfirmationModal';
import B2BOrderCancelModal from '@/components/b2b/B2BOrderCancelModal';
import './b2bDashboard.css';

export default function B2BDashboard() {
    const searchParams = useSearchParams();
    const locale = (searchParams?.get('lang') === 'en' ? 'en' : 'es') as Locale;
    const t = translations[locale];
    const categories = Object.keys(CATEGORY_MAP);

    const [selectedInvoiceOrder, setSelectedInvoiceOrder] = useState<any | null>(null);
    const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState<boolean>(false);
    const [selectedAgreementForModal, setSelectedAgreementForModal] = useState<any | null>(null);
    const [isAgreementModalOpen, setIsAgreementModalOpen] = useState<boolean>(false);
    const [selectedOrderForNovelty, setSelectedOrderForNovelty] = useState<any | null>(null);
    const [isReportNoveltyOpen, setIsReportNoveltyOpen] = useState<boolean>(false);
    const [isHelpModalOpen, setIsHelpModalOpen] = useState<boolean>(false);
    const [b2bSubbarEl, setB2bSubbarEl] = useState<HTMLDivElement | null>(null);
    const [cancelOrderTarget, setCancelOrderTarget] = useState<B2BInvoiceListRow | null>(null);
    const [pendingExitAction, setPendingExitAction] = useState<(() => void) | null>(null);

    useEffect(() => {
        if (!b2bSubbarEl) {
            document.documentElement.style.removeProperty('--b2b-subbar-height');
            return;
        }
        const updateHeight = () => {
            document.documentElement.style.setProperty('--b2b-subbar-height', `${b2bSubbarEl.offsetHeight}px`);
        };
        updateHeight();
        let observer: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(updateHeight);
            observer.observe(b2bSubbarEl);
        }
        return () => {
            observer?.disconnect();
            document.documentElement.style.removeProperty('--b2b-subbar-height');
        };
    }, [b2bSubbarEl]);

    const data = useB2BDashboardData();
    const cart = useB2BCartAndSearch({
        locale,
        t,
        userId: data.user?.id,
        activeProfile: data.activeProfile,
        selectedBranchId: data.selectedBranchId,
        canOrder: data.canOrder,
        isUnpricedNoAgreement: data.isUnpricedNoAgreement,
        agreementPricesMap: data.agreementPricesMap,
        initialCartSeed: data.initialCartSeed,
        deliveryDate: data.deliveryDate,
        setDeliveryDate: data.setDeliveryDate,
        minDeliveryDate: data.minDeliveryDate,
        storeStatus: data.storeStatus,
        vacationConfig: data.vacationConfig,
        allowSundays: data.allowSundays,
        allowHolidays: data.allowHolidays,
        getAuthHeaders: data.getAuthHeaders,
        setActiveTab: data.setActiveTab,
        invalidateInvoicesCache: data.invalidateInvoicesCache,
        refreshHistoricalOrders: data.refreshHistoricalOrders,
        scarcityLockedMap: data.scarcityLockedMap,
    });

    const guardUnsavedEditTransition = (action: () => void) => {
        if (cart.editingOrder && cart.hasUnsavedEditChanges) {
            setPendingExitAction(() => action);
            return;
        }
        if (cart.editingOrder) {
            cart.discardEditingOrder();
        }
        action();
    };

    const handleStartEditOrderById = async (orderId: string) => {
        const detail = await data.fetchInvoiceDetail(orderId, { forceRefresh: true });
        if (!detail) {
            (window as any).showToast?.('No fue posible cargar el pedido para editar.', 'error');
            return;
        }
        if (!detail.self_service_edit?.canEdit) {
            (window as any).showToast?.(
                detail.self_service_edit?.lockReasonMessage || 'Este pedido ya no admite cambios en línea.',
                'warning'
            );
            data.invalidateInvoicesCache();
            return;
        }
        cart.startEditingOrder(detail);
    };

    if (data.authLoading || data.loading) {
        return (
            <main style={{ minHeight: '100vh', backgroundColor: '#F9FAFB' }}>
                <div className="container" style={{ padding: '4rem', textAlign: 'center' }}>
                    <p>{t.b2b.dashboard.loadingOrder}</p>
                </div>
            </main>
        );
    }

    return (
        <main className="b2b-dashboard-main" style={{ minHeight: 'calc(100dvh - 108px)', backgroundColor: THEME.colors.background, fontFamily: THEME.typography.fontFamilySecondary }}>
            <div className="container b2b-main-container" style={{ padding: '0.5rem 1.25rem 0.75rem', maxWidth: '1600px', margin: '0 auto' }}>
                <div
                    ref={setB2bSubbarEl}
                    style={{
                        position: 'sticky',
                        top: 'var(--b2b-banner-height, 44px)',
                        zIndex: 90,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '0.6rem',
                        marginBottom: '0.5rem',
                        backgroundColor: '#FFFFFF',
                        padding: '0.5rem 1rem',
                        borderRadius: THEME.radius.lg,
                        border: `1px solid ${THEME.colors.border}`,
                        boxShadow: '0 4px 14px rgba(15, 23, 42, 0.08)',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0, flex: '1 1 320px' }}>
                        {(() => {
                            const branchTitle = data.activeProfile?.company_name || data.profile?.company_name || t.b2b.dashboard.title;
                            const parentCompanyName = String((data.activeProfile as any)?.parent_company_name || '').trim();
                            const showParentSubtitle =
                                Boolean(parentCompanyName) &&
                                parentCompanyName.toLowerCase() !== String(branchTitle || '').trim().toLowerCase();
                            return (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0 }}>
                                    <Building2 size={17} style={{ color: 'var(--primary)', flexShrink: 0 }} />
                                    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, gap: '1px' }}>
                                        <h1
                                            title={branchTitle}
                                            style={{
                                                fontFamily: THEME.typography.fontFamilyMain,
                                                fontSize: '0.98rem',
                                                fontWeight: '800',
                                                color: THEME.colors.textMain,
                                                margin: 0,
                                                letterSpacing: '-0.02em',
                                                lineHeight: 1.15,
                                                maxWidth: '420px',
                                                whiteSpace: 'nowrap',
                                                overflow: 'hidden',
                                                textOverflow: 'ellipsis',
                                            }}
                                        >
                                            {branchTitle}
                                        </h1>
                                        {showParentSubtitle && (
                                            <span
                                                title={parentCompanyName}
                                                style={{
                                                    fontSize: '0.70rem',
                                                    fontWeight: '600',
                                                    color: '#64748B',
                                                    lineHeight: 1.15,
                                                    maxWidth: '420px',
                                                    whiteSpace: 'nowrap',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                }}
                                            >
                                                {parentCompanyName}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            );
                        })()}

                        {(data.isStaffInspector || data.activeMembership?.scope === 'parent_and_branches' || data.b2bMemberships.length > 1) && (
                            <div
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.35rem',
                                    backgroundColor: '#EFF6FF',
                                    padding: '0.22rem 0.55rem',
                                    borderRadius: THEME.radius.md,
                                    border: '1px solid #BFDBFE',
                                    flexShrink: 0,
                                }}
                            >
                                <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#1D4ED8', whiteSpace: 'nowrap' }}>
                                    {data.isStaffInspector
                                        ? 'Inspeccionar:'
                                        : data.activeMembership?.scope === 'parent_and_branches'
                                          ? 'Vista:'
                                          : 'Sede:'}
                                </span>
                                {data.isStaffInspector ? (
                                    <select
                                        value={data.simulatedClientId}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            guardUnsavedEditTransition(() => {
                                                data.setSimulatedClientId(val);
                                                data.setSelectedBranchId('');
                                            });
                                        }}
                                        style={{ fontSize: '0.75rem', fontWeight: 700, color: '#1E293B', backgroundColor: 'white', border: '1px solid #93C5FD', borderRadius: '6px', padding: '2px 6px', cursor: 'pointer', outline: 'none', maxWidth: '240px' }}
                                    >
                                        {data.simulatedProfiles.map((p) => (
                                            <option key={p.id} value={p.id}>
                                                {p.company_name} {p.nit ? `(NIT: ${p.nit})` : ''} {p.is_corporate_parent ? '[MATRIZ]' : ''}
                                            </option>
                                        ))}
                                    </select>
                                ) : data.activeMembership?.scope === 'parent_and_branches' ? (
                                    <select
                                        value={data.selectedBranchId}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            guardUnsavedEditTransition(() => data.setSelectedBranchId(val));
                                        }}
                                        style={{ fontSize: '0.75rem', fontWeight: 700, color: '#1E293B', backgroundColor: 'white', border: '1px solid #93C5FD', borderRadius: '6px', padding: '2px 6px', cursor: 'pointer', outline: 'none', maxWidth: '240px' }}
                                    >
                                        <option value="">Matriz Consolidada (Todas las Sedes)</option>
                                        {(data.activeMembership.branches || []).map((b: any) => (
                                            <option key={b.id} value={b.id}>
                                                {b.company_name}
                                            </option>
                                        ))}
                                    </select>
                                ) : (
                                    <select
                                        value={data.simulatedClientId}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            guardUnsavedEditTransition(() => data.setSimulatedClientId(val));
                                        }}
                                        style={{ fontSize: '0.75rem', fontWeight: 700, color: '#1E293B', backgroundColor: 'white', border: '1px solid #93C5FD', borderRadius: '6px', padding: '2px 6px', cursor: 'pointer', outline: 'none', maxWidth: '240px' }}
                                    >
                                        {data.b2bMemberships.map((m: any) => (
                                            <option key={m.profile_id} value={m.profile_id}>
                                                {m.company_name}
                                            </option>
                                        ))}
                                    </select>
                                )}
                            </div>
                        )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', flexShrink: 0 }}>
                        <div
                            className="b2b-tab-navigation"
                            style={{
                                display: 'flex',
                                backgroundColor: '#F8FAFC',
                                borderRadius: THEME.radius.md,
                                padding: '2px',
                                border: `1px solid ${THEME.colors.border}`,
                                gap: '2px',
                            }}
                        >
                            {[
                                { key: 'order', icon: <ShoppingCart size={13} strokeWidth={2} />, label: t.b2b.dashboard.tabQuickOrder },
                                { key: 'invoices', icon: <FileText size={13} strokeWidth={2} />, label: t.b2b.dashboard.tabInvoices },
                                { key: 'consumption', icon: <BarChart3 size={13} strokeWidth={2} />, label: t.b2b.dashboard.tabConsumption },
                                { key: 'agreements', icon: <FileCheck2 size={13} strokeWidth={2} />, label: t.b2b.dashboard.tabAgreements },
                                { key: 'crates', icon: <Package size={13} strokeWidth={2} />, label: 'Mis Canastillas' },
                            ].map((tab) => (
                                <button
                                    key={tab.key}
                                    onClick={() => guardUnsavedEditTransition(() => data.setActiveTab(tab.key as any))}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        padding: '0.3rem 0.55rem',
                                        borderRadius: THEME.radius.md,
                                        border: 'none',
                                        backgroundColor: data.activeTab === tab.key ? THEME.colors.primary : 'transparent',
                                        color: data.activeTab === tab.key ? 'white' : THEME.colors.textSecondary,
                                        fontWeight: data.activeTab === tab.key ? '800' : '600',
                                        fontSize: '0.74rem',
                                        cursor: 'pointer',
                                        transition: 'all 0.2s',
                                        whiteSpace: 'nowrap',
                                    }}
                                >
                                    {tab.icon} <span>{tab.label}</span>
                                </button>
                            ))}
                        </div>

                        {data.activeTab === 'order' && (
                            <div
                                className="b2b-focus-controls"
                                style={{
                                    display: 'flex',
                                    backgroundColor: '#F1F5F9',
                                    borderRadius: THEME.radius.md,
                                    padding: '3px',
                                    border: '1px solid #E2E8F0',
                                    gap: '2px',
                                }}
                            >
                                <button
                                    onClick={() => cart.setFocusMode('split')}
                                    style={{
                                        padding: '0.35rem 0.55rem',
                                        borderRadius: THEME.radius.md,
                                        border: 'none',
                                        backgroundColor: cart.focusMode === 'split' ? 'white' : 'transparent',
                                        color: cart.focusMode === 'split' ? 'var(--primary)' : '#64748B',
                                        fontWeight: cart.focusMode === 'split' ? '900' : '600',
                                        fontSize: '0.72rem',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        boxShadow: cart.focusMode === 'split' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                    }}
                                    title="Vista dividida balanceada (60/40)"
                                >
                                    <Columns size={13} /> 60/40
                                </button>

                                <button
                                    onClick={() => cart.setFocusMode(cart.focusMode === 'catalog' ? 'split' : 'catalog')}
                                    style={{
                                        padding: '0.35rem 0.55rem',
                                        borderRadius: THEME.radius.md,
                                        border: 'none',
                                        backgroundColor: cart.focusMode === 'catalog' ? 'white' : 'transparent',
                                        color: cart.focusMode === 'catalog' ? 'var(--primary)' : '#64748B',
                                        fontWeight: cart.focusMode === 'catalog' ? '900' : '600',
                                        fontSize: '0.72rem',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        boxShadow: cart.focusMode === 'catalog' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                    }}
                                    title="Maximizar Catálogo"
                                >
                                    <Maximize2 size={13} /> Catálogo
                                </button>

                                <button
                                    onClick={() => cart.setFocusMode(cart.focusMode === 'cart' ? 'split' : 'cart')}
                                    style={{
                                        padding: '0.35rem 0.55rem',
                                        borderRadius: THEME.radius.md,
                                        border: 'none',
                                        backgroundColor: cart.focusMode === 'cart' ? 'white' : 'transparent',
                                        color: cart.focusMode === 'cart' ? 'var(--primary)' : '#64748B',
                                        fontWeight: cart.focusMode === 'cart' ? '900' : '600',
                                        fontSize: '0.72rem',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        boxShadow: cart.focusMode === 'cart' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                    }}
                                    title="Maximizar Pedido Sugerido / Canasta"
                                >
                                    <Maximize2 size={13} /> Canasta
                                </button>
                            </div>
                        )}
                    </div>
                </div>

                {!data.canOrder && (
                    <div
                        style={{
                            padding: '0.85rem 1.15rem',
                            marginBottom: '1rem',
                            borderRadius: '12px',
                            backgroundColor: '#EFF6FF',
                            border: '1px solid #93C5FD',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: '0.75rem',
                        }}
                    >
                        <div>
                            <h4 style={{ margin: 0, fontSize: '0.88rem', fontWeight: 800, color: '#1E40AF' }}>
                                {data.isStaffInspector
                                    ? 'Modo Inspector Comercial (Solo Lectura)'
                                    : 'Modo Superadministrador Corporativo (Solo Lectura)'}
                            </h4>
                            <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: '#1E3A8A' }}>
                                {data.isStaffInspector
                                    ? 'Estás auditando la vista real del cliente B2B. La radicación de pedidos está deshabilitada en servidor.'
                                    : 'Tu credencial permite consultar consumos, facturas, acuerdos y canastillas consolidadas de la Casa Matriz sin capacidad de compra.'}
                            </p>
                        </div>
                    </div>
                )}

                {data.activeTab === 'order' && (
                    <>
                        {cart.editingOrder && (
                            <div
                                style={{
                                    marginBottom: '0.85rem',
                                    padding: '0.75rem 1rem',
                                    borderRadius: THEME.radius.md,
                                    backgroundColor: '#FFFBEB',
                                    border: '1.5px solid #F59E0B',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    flexWrap: 'wrap',
                                    gap: '0.65rem',
                                }}
                            >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                                    <Edit3 size={18} style={{ color: '#D97706', flexShrink: 0 }} />
                                    <div style={{ fontSize: '0.84rem', color: '#78350F', lineHeight: 1.35 }}>
                                        <strong style={{ fontWeight: 900, color: '#92400E' }}>
                                            Editando pedido #{cart.editingOrder.friendlyId}
                                        </strong>{' '}
                                        <span>
                                            · Entrega:{' '}
                                            {formatBogotaDate(
                                                data.deliveryDate,
                                                { weekday: 'short', day: 'numeric', month: 'short' },
                                                data.deliveryDate
                                            )}
                                        </span>
                                        {cart.editingOrder.deadlineLabel && (
                                            <span style={{ marginLeft: '6px', fontSize: '0.76rem', fontWeight: 700, color: '#B45309' }}>
                                                (ventana abierta {cart.editingOrder.deadlineLabel})
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            document.getElementById('b2b-cart-sidebar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                                        }}
                                        style={{
                                            padding: '0.4rem 0.75rem',
                                            borderRadius: '8px',
                                            border: '1px solid #F59E0B',
                                            backgroundColor: '#FEF3C7',
                                            color: '#92400E',
                                            fontSize: '0.76rem',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                        }}
                                    >
                                        <ArrowDown size={13} /> Ver canasta ({cart.orderItems.filter((i) => i.quantity > 0).length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => guardUnsavedEditTransition(() => {})}
                                        style={{
                                            padding: '0.4rem 0.8rem',
                                            borderRadius: '8px',
                                            border: '1px solid #CBD5E1',
                                            backgroundColor: '#FFFFFF',
                                            color: '#334155',
                                            fontSize: '0.76rem',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        Descartar edición
                                    </button>
                                </div>
                            </div>
                        )}
                        {data.isUnpricedNoAgreement && (
                            <div
                                style={{
                                    marginBottom: '1rem',
                                    padding: '0.9rem 1.15rem',
                                    borderRadius: THEME.radius.md,
                                    backgroundColor: '#FEF2F2',
                                    border: '1px solid #FECACA',
                                    color: '#991B1B',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.75rem',
                                    fontSize: '0.88rem',
                                    fontWeight: 600,
                                }}
                            >
                                <AlertTriangle size={20} style={{ flexShrink: 0, color: '#DC2626' }} />
                                <span>
                                    Tu cuenta no tiene un acuerdo comercial vigente para confirmar nuevos pedidos en línea. Puedes seguir consultando tus pestañas de{' '}
                                    <strong>Facturación</strong>, <strong>Consumo / Históricos</strong>, <strong>Acuerdos</strong> y <strong>Canastillas</strong>, o contactar a tu asesor comercial.
                                </span>
                            </div>
                        )}
                        <div
                            className="b2b-dashboard-grid"
                            style={{
                                display: 'grid',
                                gridTemplateColumns:
                                    cart.focusMode === 'catalog'
                                        ? 'minmax(0, 1fr) minmax(340px, 360px)'
                                        : cart.focusMode === 'cart'
                                          ? 'minmax(300px, 340px) minmax(0, 1fr)'
                                          : 'minmax(0, 1.5fr) minmax(0, 1fr)',
                                gap: '1.5rem',
                                transition: 'all 0.35s cubic-bezier(0.4, 0, 0.2, 1)',
                            }}
                        >
                            <B2BOrderCatalogPanel
                                t={t}
                                locale={locale}
                                searchTerm={cart.searchTerm}
                                setSearchTerm={cart.setSearchTerm}
                                isSearchDropdownOpen={cart.isSearchDropdownOpen}
                                setIsSearchDropdownOpen={cart.setIsSearchDropdownOpen}
                                searchFocusedIndex={cart.searchFocusedIndex}
                                setSearchFocusedIndex={cart.setSearchFocusedIndex}
                                searchDropdownResults={cart.searchDropdownResults}
                                searchResults={cart.searchResults}
                                isSearching={cart.isSearching}
                                handleSearchKeyDown={cart.handleSearchKeyDown}
                                catalogSearchInputRef={cart.catalogSearchInputRef}
                                searchItemRefs={cart.searchItemRefs}
                                selectedCategory={cart.selectedCategory}
                                setSelectedCategory={cart.setSelectedCategory}
                                categories={categories}
                                categoryProducts={cart.categoryProducts}
                                isLoadingCategory={cart.isLoadingCategory}
                                agreementPricesMap={data.agreementPricesMap}
                                agreementFilter={cart.agreementFilter}
                                setAgreementFilter={cart.setAgreementFilter}
                                activeProfile={data.activeProfile}
                                orderItems={cart.orderItems}
                                onSelectProductForModal={(prod) => {
                                    cart.setModalQuantity(1);
                                    cart.setSelectedProductForModal(prod);
                                }}
                                onQuickAdd={cart.handleQuickAdd}
                            />

                            <B2BOrderCartPanel
                                t={t}
                                locale={locale}
                                orderItems={cart.orderItems}
                                displayedCartItems={cart.displayedCartItems}
                                cartSortOrder={cart.cartSortOrder}
                                setCartSortOrder={cart.setCartSortOrder}
                                historicalOrders={data.historicalOrders}
                                selectedHistoricalOrderId={data.selectedHistoricalOrderId}
                                setSelectedHistoricalOrderId={data.setSelectedHistoricalOrderId}
                                applyHistoricalOrderToCart={(ord) =>
                                    guardUnsavedEditTransition(() => cart.applyHistoricalOrderToCart(ord))
                                }
                                agreementPricesMap={data.agreementPricesMap}
                                itemInputs={cart.itemInputs}
                                setItemInputs={cart.setItemInputs}
                                updateQuantity={cart.updateQuantity}
                                removeItem={cart.removeItem}
                                confirmClearCart={cart.confirmClearCart}
                                handleClearOrder={cart.handleClearOrder}
                                cartNotice={cart.cartNotice}
                                canOrder={data.canOrder}
                                isUnpricedNoAgreement={data.isUnpricedNoAgreement}
                                submitting={cart.submitting}
                                storeStatus={data.storeStatus}
                                b2bCartSavedNotice={cart.b2bCartSavedNotice}
                                handleSubmit={cart.handleSubmit}
                                setIsHelpModalOpen={setIsHelpModalOpen}
                                setSelectedCategory={cart.setSelectedCategory}
                                activeProfile={data.activeProfile}
                                profile={data.profile}
                                editingOrder={cart.editingOrder}
                                hasUnsavedEditChanges={cart.hasUnsavedEditChanges}
                                onDiscardEditing={() => guardUnsavedEditTransition(() => {})}
                                onRestoreOriginalEditingItems={cart.restoreOriginalEditingItems}
                                onCancelEditingOrder={() => {
                                    if (!cart.editingOrder) return;
                                    const invMatch =
                                        data.invoices.find((r) => r.id === cart.editingOrder?.id) ||
                                        ({
                                            id: cart.editingOrder.id,
                                            friendly_id: cart.editingOrder.friendlyId,
                                            effective_date: cart.editingOrder.originalDeliveryDate,
                                            net_total: cart.editingOrder.originalTotal,
                                            items_count: cart.editingOrder.originalItems.length,
                                        } as B2BInvoiceListRow);
                                    setCancelOrderTarget(invMatch);
                                }}
                            />
                        </div>
                    </>
                )}

                {data.activeTab === 'invoices' && (
                    <B2BInvoicesTab
                        t={t}
                        locale={locale}
                        invoices={data.invoices}
                        isLoadingInvoices={data.isLoadingInvoices}
                        canOrder={data.canOrder}
                        isUnpricedNoAgreement={data.isUnpricedNoAgreement}
                        hasActiveCartItems={cart.orderItems.some((i) => i.quantity > 0)}
                        query={data.invoicesQuery}
                        onQueryChange={(next) =>
                            data.setInvoicesQuery((prev) => ({
                                ...prev,
                                ...next,
                                page: next.page !== undefined ? next.page : 1,
                            }))
                        }
                        totalCount={data.invoicesTotalCount}
                        hasMore={data.invoicesHasMore}
                        summary={data.invoicesSummary}
                        facets={data.invoicesFacets}
                        isMultiBranchScope={data.invoicesIsMultiBranchScope}
                        onExportAllInvoices={data.exportAllFilteredInvoices}
                        onPrefetchInvoice={(orderId) => data.prefetchInvoiceDetail(orderId)}
                        onViewInvoice={async (inv) => {
                            setSelectedInvoiceOrder(inv);
                            setIsInvoiceModalOpen(true);
                            const detail = await data.fetchInvoiceDetail(inv.id);
                            if (detail) setSelectedInvoiceOrder(detail);
                        }}
                        onReportNovelty={async (inv) => {
                            setSelectedOrderForNovelty(inv);
                            setIsReportNoveltyOpen(true);
                            const detail = await data.fetchInvoiceDetail(inv.id);
                            if (detail) setSelectedOrderForNovelty(detail);
                        }}
                        onReorder={async (inv) => {
                            const detail = await data.fetchInvoiceDetail(inv.id);
                            if (detail) {
                                guardUnsavedEditTransition(() => {
                                    cart.applyHistoricalOrderToCart(detail);
                                    data.setActiveTab('order');
                                });
                            }
                        }}
                        onEditOrder={(inv) => void handleStartEditOrderById(inv.id)}
                        onCancelOrder={(inv) => setCancelOrderTarget(inv)}
                        setActiveTab={data.setActiveTab}
                    />
                )}

                {data.activeTab === 'consumption' && (
                    <B2BConsumptionTab
                        t={t}
                        locale={locale}
                        canOrder={data.canOrder}
                        isUnpricedNoAgreement={data.isUnpricedNoAgreement}
                        cartItems={cart.orderItems}
                        consumptionTimeRange={data.consumptionTimeRange}
                        setConsumptionTimeRange={data.setConsumptionTimeRange}
                        consumptionDocScope={data.consumptionDocScope}
                        setConsumptionDocScope={data.setConsumptionDocScope}
                        isLoadingConsumption={data.isLoadingConsumption}
                        consumptionError={data.consumptionError}
                        consumptionData={data.consumptionData}
                        consumptionHistory={data.consumptionHistory}
                        consumptionGranularity={data.consumptionGranularity}
                        consumptionDateRange={data.consumptionDateRange}
                        consumptionByCategory={data.consumptionByCategory}
                        consumptionByBranch={data.consumptionByBranch}
                        consumptionIsMultiBranchScope={data.consumptionIsMultiBranchScope}
                        consumptionKpis={data.consumptionKpis}
                        quickAddQuantities={cart.quickAddQuantities}
                        setQuickAddQuantities={cart.setQuickAddQuantities}
                        handleQuickAdd={cart.handleQuickAdd}
                        onSelectBranch={(branchId) => data.setSelectedBranchId(branchId)}
                        onOpenInvoices={(from, to, docType) => {
                            data.setInvoicesQuery((prev) => ({
                                ...prev,
                                docType: docType || 'all',
                                from: from || '',
                                to: to || '',
                                page: 1,
                            }));
                            data.setActiveTab('invoices');
                        }}
                        setActiveTab={data.setActiveTab}
                    />
                )}

                {data.activeTab === 'agreements' && (
                    <B2BAgreementsTab
                        t={t}
                        agreements={data.agreements}
                        isLoadingAgreements={data.isLoadingAgreements}
                        agreementsError={data.agreementsError}
                        onRetryAgreements={data.retryAgreements}
                        todayBogota={data.agreementTodayBogota}
                        isMasterAgreement={data.agreementIsMaster}
                        clientBillingMeta={data.agreementBillingMeta}
                        cartItems={cart.orderItems}
                        scarcityLockedMap={data.scarcityLockedMap}
                        handleQuickAdd={cart.handleQuickAdd}
                        onOpenAgreementModal={(agreement) => {
                            setSelectedAgreementForModal(agreement);
                            setIsAgreementModalOpen(true);
                        }}
                        canOrder={data.canOrder}
                        isUnpricedNoAgreement={data.isUnpricedNoAgreement}
                    />
                )}

                {data.activeTab === 'crates' && (
                    <B2BCratesTab
                        cratesInfo={data.cratesInfo}
                        crateMovements={data.crateMovements}
                        isLoadingCrateMovements={data.isLoadingCrateMovements}
                        cratesError={data.cratesError}
                        onRetryCrates={data.retryCrates}
                        canRequestPickup={!data.isStaffInspector && (data.canOrder || data.activeMembership?.b2b_role === 'corporate_admin')}
                        isMultiBranchScope={data.cratesIsMultiBranchScope}
                        byBranch={data.cratesByBranch}
                        pendingPickups={data.cratesPendingPickups}
                        hasMore={data.cratesHasMore}
                        onSelectBranch={(branchId) => data.setSelectedBranchId(branchId)}
                        onViewOrder={async (orderId) => {
                            const detail = await data.fetchInvoiceDetail(orderId);
                            if (!detail) {
                                (window as any).showToast?.('No se encontró el documento de la remisión', 'warning');
                                return;
                            }
                            setSelectedInvoiceOrder(detail);
                            setIsInvoiceModalOpen(true);
                        }}
                        onOpenPickupModal={() => data.setIsPickupModalOpen(true)}
                    />
                )}
            </div>

            <B2BProductModal
                t={t}
                locale={locale}
                selectedProductForModal={cart.selectedProductForModal}
                setSelectedProductForModal={cart.setSelectedProductForModal}
                modalQuantity={cart.modalQuantity}
                setModalQuantity={cart.setModalQuantity}
                selectedOptions={cart.selectedOptions}
                setSelectedOptions={cart.setSelectedOptions}
                orderItems={cart.orderItems}
                confirmModalAdd={cart.confirmModalAdd}
                firstOptionSelectRef={cart.firstOptionSelectRef}
                modalInputRef={cart.modalInputRef}
                modalConfirmBtnRef={cart.modalConfirmBtnRef}
                modalCancelBtnRef={cart.modalCancelBtnRef}
            />

            <B2BOrderSummaryModal
                t={t}
                locale={locale}
                isOpen={cart.isSummaryModalOpen}
                onClose={() => cart.setIsSummaryModalOpen(false)}
                orderItems={cart.orderItems}
                historicalOrders={data.historicalOrders}
                agreementPricesMap={data.agreementPricesMap}
                deliveryDate={data.deliveryDate}
                setDeliveryDate={data.setDeliveryDate}
                minDeliveryDate={data.minDeliveryDate}
                allowSundays={data.allowSundays}
                allowHolidays={data.allowHolidays}
                vacationConfig={data.vacationConfig}
                submitError={cart.submitError}
                setSubmitError={cart.setSubmitError}
                submitting={cart.submitting}
                handleFinalSubmit={cart.handleFinalSubmit}
                editingOrder={cart.editingOrder}
                editDiff={cart.editDiff}
                editLockConflict={cart.editLockConflict}
            />

            <B2BAuxModals
                activeProfile={data.activeProfile}
                cratesInfo={data.cratesInfo}
                cratesIsMultiBranchScope={data.cratesIsMultiBranchScope}
                cratesByBranch={data.cratesByBranch}
                selectedBranchId={data.selectedBranchId}
                isAgreementModalOpen={isAgreementModalOpen}
                selectedAgreementForModal={selectedAgreementForModal}
                agreementTodayBogota={data.agreementTodayBogota}
                agreementIsMaster={data.agreementIsMaster}
                agreementBillingMeta={data.agreementBillingMeta}
                onCloseAgreementModal={() => {
                    setIsAgreementModalOpen(false);
                    setSelectedAgreementForModal(null);
                }}
                isInvoiceModalOpen={isInvoiceModalOpen}
                selectedInvoiceOrder={selectedInvoiceOrder}
                isLoadingInvoiceDetail={data.isLoadingInvoiceDetail}
                onCloseInvoiceModal={() => {
                    setIsInvoiceModalOpen(false);
                    setSelectedInvoiceOrder(null);
                }}
                isReportNoveltyOpen={isReportNoveltyOpen}
                selectedOrderForNovelty={selectedOrderForNovelty}
                onCloseNoveltyModal={() => {
                    setIsReportNoveltyOpen(false);
                    setSelectedOrderForNovelty(null);
                }}
                onNoveltySuccess={data.invalidateInvoicesCache}
                clientId={data.activeProfile?.id || data.user?.id}
                branchId={data.selectedBranchId}
                getAuthHeaders={data.getAuthHeaders}
                isHelpModalOpen={isHelpModalOpen}
                onCloseHelpModal={() => setIsHelpModalOpen(false)}
                isPickupModalOpen={data.isPickupModalOpen}
                onClosePickupModal={() => data.setIsPickupModalOpen(false)}
                isSubmittingPickup={data.isSubmittingPickup}
                onSubmitCratePickup={data.onSubmitCratePickup}
            />
            <B2BOrderConfirmationModal
                data={cart.orderConfirmationData}
                locale={locale}
                onClose={() => cart.setOrderConfirmationData(null)}
                onViewReceipt={async (orderId) => {
                    const detail = await data.fetchInvoiceDetail(orderId, { forceRefresh: true });
                    if (!detail) return false;
                    setSelectedInvoiceOrder(detail);
                    setIsInvoiceModalOpen(true);
                    return true;
                }}
                onGoToInvoices={() => {
                    cart.setOrderConfirmationData(null);
                    data.invalidateInvoicesCache();
                    data.setActiveTab('invoices');
                }}
                onNewOrder={() => {
                    cart.setOrderConfirmationData(null);
                    data.setActiveTab('order');
                }}
            />

            <B2BOrderCancelModal
                order={cancelOrderTarget}
                clientId={data.activeProfile?.id || data.user?.id || ''}
                branchId={data.selectedBranchId}
                getAuthHeaders={data.getAuthHeaders}
                onClose={() => setCancelOrderTarget(null)}
                onSwitchToEdit={(inv) => handleStartEditOrderById(inv.id)}
                onCancelledSuccess={(friendlyId) => {
                    if (cart.editingOrder?.id === cancelOrderTarget?.id) {
                        cart.discardEditingOrder();
                    }
                    setCancelOrderTarget(null);
                    data.invalidateInvoicesCache();
                    void data.refreshHistoricalOrders();
                    (window as any).showToast?.(
                        `Pedido #${friendlyId} cancelado correctamente.`,
                        'success'
                    );
                }}
            />

            {pendingExitAction && (
                <div
                    role="dialog"
                    aria-modal="true"
                    onClick={() => setPendingExitAction(null)}
                    style={{
                        position: 'fixed',
                        inset: 0,
                        backgroundColor: 'rgba(15, 23, 42, 0.6)',
                        backdropFilter: 'blur(4px)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 2300,
                        padding: '1rem',
                    }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{
                            backgroundColor: '#FFFFFF',
                            borderRadius: '18px',
                            maxWidth: '430px',
                            width: '100%',
                            padding: '1.35rem',
                            border: '1px solid #FDE68A',
                            boxShadow: '0 20px 40px rgba(15, 23, 42, 0.25)',
                        }}
                    >
                        <h3 style={{ margin: '0 0 0.45rem', fontSize: '1.05rem', fontWeight: 900, color: '#0F172A' }}>
                            Tienes cambios sin guardar en #{cart.editingOrder?.friendlyId}
                        </h3>
                        <p style={{ margin: '0 0 1.1rem', fontSize: '0.84rem', color: '#475569', lineHeight: 1.5 }}>
                            Si sales ahora del modo edición, descartaremos estos ajustes y el pedido conservará su versión anterior.
                        </p>
                        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                onClick={() => setPendingExitAction(null)}
                                style={{
                                    flex: 1,
                                    minHeight: '42px',
                                    borderRadius: '10px',
                                    border: '1px solid #0D7A57',
                                    backgroundColor: '#0D7A57',
                                    color: '#FFFFFF',
                                    fontWeight: 800,
                                    fontSize: '0.83rem',
                                    cursor: 'pointer',
                                }}
                            >
                                Seguir editando
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    const nextFn = pendingExitAction;
                                    setPendingExitAction(null);
                                    cart.discardEditingOrder();
                                    nextFn();
                                }}
                                style={{
                                    flex: 1,
                                    minHeight: '42px',
                                    borderRadius: '10px',
                                    border: '1px solid #FCA5A5',
                                    backgroundColor: '#FEF2F2',
                                    color: '#991B1B',
                                    fontWeight: 800,
                                    fontSize: '0.83rem',
                                    cursor: 'pointer',
                                }}
                            >
                                Descartar cambios
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </main>
    );
}
