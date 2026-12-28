import { supabase, createAdminClient } from '@/lib/supabase';
import { getAppSettings } from '@/lib/data';
import { filterStorefrontProductsByFrioganMode, isFrioganProteinProduct, parseFrioganStorefrontMode } from '@/lib/storefront/storefrontEngine';
import ProductDetailClient from '@/components/ProductDetailClient';
import ProductCard from '@/components/ProductCard';
import { notFound } from 'next/navigation';
import { Apple } from 'lucide-react';
import { translations, Locale } from '@/lib/translations';
import { createServerSideClient } from '@/lib/supabase/server';
import { resolvePricingModelId, CLIENTES_HOGAR_ID } from '@/lib/pricingUtils';

export const dynamic = 'force-dynamic';

export default async function ProductPage(props: { params: Promise<{ id: string }>, searchParams: Promise<{ lang?: string }> }) {
    const { id } = await props.params;
    const { lang } = await props.searchParams;
    const locale = (lang === 'en' ? 'en' : 'es') as Locale;
    const t = translations[locale];

    const serverSupabase = await createServerSideClient();
    const { data: { session } } = await serverSupabase.auth.getSession();
    const userId = session?.user?.id;

    let pricingModelId = CLIENTES_HOGAR_ID;
    let agreementItems: any[] = [];
    let hasActiveAgreement = false;
    let userRole = '';

    if (userId) {
        const { data: profile } = await serverSupabase
            .from('profiles')
            .select('id, role, profile_type, company_name, pricing_model_id, parent_id, parent:parent_id(pricing_model_id)')
            .eq('id', userId)
            .single();
        userRole = String(profile?.role || '').toLowerCase();
        pricingModelId = resolvePricingModelId(profile);

        // Check if this client (or their matrix parent) has an active agreement quote
        const effectiveClientId = profile?.parent_id || userId;
        let targetAgreementId: string | null = null;
        const { data: activeAgreement } = await serverSupabase
            .from('quotes')
            .select('id')
            .eq('client_id', effectiveClientId)
            .eq('status', 'agreement')
            .maybeSingle();

        if (activeAgreement) {
            targetAgreementId = activeAgreement.id;
        } else {
            let masterQuoteId = profile?.logistics_data?.active_master_agreement_id;
            if (!masterQuoteId) {
                const { data: modelRow } = await serverSupabase
                    .from('special_agreement_model_clients')
                    .select('model_id')
                    .in('client_id', [userId, profile?.parent_id].filter(Boolean))
                    .limit(1)
                    .maybeSingle();
                if (modelRow?.model_id) {
                    const { data: sam } = await serverSupabase
                        .from('special_agreement_models')
                        .select('master_quote_id')
                        .eq('id', modelRow.model_id)
                        .maybeSingle();
                    masterQuoteId = sam?.master_quote_id;
                }
            }
            if (masterQuoteId) {
                targetAgreementId = masterQuoteId;
            }
        }

        if (targetAgreementId && userRole === 'b2b_client') {
            hasActiveAgreement = true;
            try {
                const agreementAdminDb = createAdminClient();
                const { data: qItems } = await agreementAdminDb
                    .from('quote_items')
                    .select('product_id, unit_price')
                    .eq('quote_id', targetAgreementId);
                if (qItems) {
                    agreementItems = qItems;
                }
            } catch (adminErr) {
                console.warn('No se pudo leer quote_items vía createAdminClient en ProductPage:', adminErr);
                agreementItems = [];
            }
        }
    }

    // Instanciar cliente con privilegios de lectura para evitar bloqueos por RLS en storefront público
    let adminDb: any = null;
    try {
        adminDb = createAdminClient();
    } catch (e) {
        console.warn('Admin client init notice in ProductPage:', e);
    }
    const queryDb = adminDb || serverSupabase;

    // 1. Fetch Current Product & Friogan Storefront Mode
    const appSettingsRows = await getAppSettings().catch(() => []);
    const frioganSetting = (appSettingsRows || []).find((st: any) => st.key === 'friogan_storefront_mode');
    const frioganMode = parseFrioganStorefrontMode(frioganSetting?.value);

    let product: any = null;
    const resProduct = await queryDb
        .from('products')
        .select('*, pricing_model_prices(price, model_id)')
        .eq('id', id)
        .eq('pricing_model_prices.model_id', pricingModelId)
        .single();

    if (resProduct.error) {
        console.error("Fetch product details failed, running fallback:", resProduct.error.message);
        const resFallback = await queryDb
            .from('products')
            .select('*')
            .eq('id', id)
            .single();
        if (resFallback.error || !resFallback.data) {
            return notFound();
        }
        product = resFallback.data;
    } else {
        product = resProduct.data;
    }

    if (
        isFrioganProteinProduct(product) &&
        frioganMode !== 'LIVE' &&
        !['admin', 'sys_admin', 'sysadmin'].includes(userRole)
    ) {
        return notFound();
    }

    // Poka-Yoke: Fallback solo contra Clientes Hogar en pricing_model_prices (cero base_price)
    if (!product?.pricing_model_prices || product.pricing_model_prices.length === 0) {
        const { data: hogarPriceData } = await queryDb
            .from('pricing_model_prices')
            .select('price, model_id')
            .eq('product_id', id)
            .eq('model_id', CLIENTES_HOGAR_ID)
            .maybeSingle();

        product.pricing_model_prices = hogarPriceData ? [hogarPriceData] : [];
    }

    // Override main product price if it's in the agreement
    if (hasActiveAgreement && agreementItems.length > 0 && product) {
        const agreementItem = agreementItems.find((item: any) => item.product_id === product.id);
        if (agreementItem) {
            product = {
                ...product,
                pricing_model_prices: [
                    {
                        price: agreementItem.unit_price,
                        model_id: 'agreement'
                    }
                ]
            };
        }
    }

    // 2. Fetch "You May Also Like" - Priorizar misma categoría y con foto
    // Traemos 50 para poder barajar y quedarnos con los mejores 12
    let relatedProductsRaw: any[] = [];
    const resRelated = await queryDb
        .from('products')
        .select('*, pricing_model_prices(price, model_id)')
        .eq('is_active', true)
        .eq('show_on_web', true)
        .eq('pricing_model_prices.model_id', pricingModelId)
        .neq('id', id)
        .order('image_url', { ascending: false, nullsFirst: false }) // Fotos primero
        .limit(50);

    if (resRelated.error) {
        console.error("Fetch related products failed, running fallback:", resRelated.error.message);
        const resFallback = await queryDb
            .from('products')
            .select('*')
            .eq('is_active', true)
            .eq('show_on_web', true)
            .neq('id', id)
            .order('image_url', { ascending: false, nullsFirst: false }) // Fotos primero
            .limit(50);
        relatedProductsRaw = resFallback.data || [];
    } else {
        relatedProductsRaw = resRelated.data || [];
    }

    relatedProductsRaw = filterStorefrontProductsByFrioganMode(relatedProductsRaw || [], frioganMode);

    // Override related products' prices if they are in the agreement
    if (hasActiveAgreement && agreementItems.length > 0 && relatedProductsRaw.length > 0) {
        const agreementPriceMap = new Map(agreementItems.map(item => [item.product_id, item.unit_price]));
        relatedProductsRaw = relatedProductsRaw.map(p => {
            const agreementPrice = agreementPriceMap.get(p.id);
            if (agreementPrice !== undefined) {
                return {
                    ...p,
                    pricing_model_prices: [
                        {
                            price: agreementPrice
                        }
                    ]
                };
            }
            return p;
        });
    }

    const dailySeed = new Date().getDate();
    
    const relatedProducts = relatedProductsRaw ? [...relatedProductsRaw].sort((a, b) => {
        // 1. Prioridad: Misma categoría
        const sameCatA = a.category === product.category ? 1 : 0;
        const sameCatB = b.category === product.category ? 1 : 0;
        if (sameCatA !== sameCatB) return sameCatB - sameCatA;

        // 2. Prioridad: Tiene foto
        const hasA = a.image_url && a.image_url.includes('http') ? 1 : 0;
        const hasB = b.image_url && b.image_url.includes('http') ? 1 : 0;
        if (hasA !== hasB) return hasB - hasA;

        // 3. Shuffle estable
        const scoreA = (parseInt(a.id.slice(0, 8), 16) || a.name.length) * dailySeed;
        const scoreB = (parseInt(b.id.slice(0, 8), 16) || b.name.length) * dailySeed;
        return (scoreA % 100) - (scoreB % 100);
    }).slice(0, 6) : []; // Mostramos 6 para un diseño más limpio (2 filas de 3)

    return (
        <main className="product-page-main" style={{ minHeight: '100vh', backgroundColor: '#FFFFFF', paddingBottom: '5rem', overflowX: 'hidden' }}>
            <div className="container product-page-container" style={{ paddingTop: '2rem' }}>
                <ProductDetailClient product={product} />

                {/* Related Products Section */}
                {relatedProducts && relatedProducts.length > 0 && (
                    <section className="related-section" style={{ marginTop: '8rem' }}>
                        <div className="related-header" style={{ textAlign: 'center', marginBottom: '3rem' }}>
                            <span style={{ 
                                color: 'var(--primary)', 
                                fontWeight: '800', 
                                letterSpacing: '0.2rem', 
                                fontSize: '0.85rem',
                                textTransform: 'uppercase'
                            }}>{t.completeOrder}</span>
                            <h2 className="related-title" style={{
                                fontSize: '2.5rem',
                                fontWeight: '900',
                                marginTop: '0.5rem',
                                color: 'var(--primary-dark)',
                                letterSpacing: '-0.02em',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '15px'
                            }}>
                                {t.relatedProducts}
                                <Apple className="text-primary" size={32} strokeWidth={2.5} />
                            </h2>
                        </div>
                        
                        <div style={{ position: 'relative' }}>
                            <div 
                                id="related-scroll-area"
                                className="related-grid custom-scrollbar"
                                style={{
                                    display: 'grid',
                                    gap: '2rem',
                                    maxHeight: '1000px',
                                    overflowY: 'auto',
                                    padding: '1.5rem 1.5rem 5rem 1.5rem', // Much more bottom padding to avoid clipping
                                    borderRadius: 'var(--radius-lg)',
                                    scrollbarWidth: 'thin',
                                    scrollbarColor: 'var(--primary) transparent',
                                    scrollBehavior: 'smooth',
                                    border: '1px solid rgba(0,0,0,0.03)',
                                    backgroundColor: '#ffffff'
                                }}
                            >
                                {relatedProducts.map((p) => (
                                    <ProductCard key={p.id} product={p} locale={locale} />
                                ))}
                            </div>
                            
                            {/* Fade Effect at the bottom */}
                            <div style={{
                                position: 'absolute',
                                bottom: 0,
                                left: 0,
                                right: 0,
                                height: '100px',
                                background: 'linear-gradient(to top, rgba(255,255,255,0.95), transparent)',
                                zIndex: 10,
                                pointerEvents: 'none',
                                borderRadius: '0 0 var(--radius-lg) var(--radius-lg)'
                            }} />
                        </div>
                    </section>
                )}
            </div>

            {/* CSS for custom scrollbar and responsive grid logic */}
            <style dangerouslySetInnerHTML={{ __html: `
                .related-grid {
                    grid-template-columns: repeat(3, 1fr);
                }
                
                @media (max-width: 768px) {
                    .related-grid {
                        grid-template-columns: repeat(2, 1fr);
                        gap: 0.85rem !important;
                        padding: 0.75rem 0.5rem 4rem 0.5rem !important;
                    }
                    .product-page-main { padding-bottom: 3rem !important; }
                    .product-page-container { padding-top: 1rem !important; }
                    .related-section { margin-top: 3.25rem !important; }
                    .related-header { margin-bottom: 1.5rem !important; }
                    .related-title { font-size: 1.55rem !important; gap: 8px !important; flex-wrap: wrap !important; }
                }
                
                @media (max-width: 480px) {
                    .related-grid {
                        grid-template-columns: repeat(1, 1fr);
                    }
                }

                .custom-scrollbar::-webkit-scrollbar {
                    width: 6px;
                }
                .custom-scrollbar::-webkit-scrollbar-track {
                    background: transparent;
                }
                .custom-scrollbar::-webkit-scrollbar-thumb {
                    background-color: var(--primary);
                    border-radius: 20px;
                    border: 3px solid transparent;
                }
                .custom-scrollbar {
                    mask-image: linear-gradient(to bottom, black 90%, transparent 100%);
                    -webkit-mask-image: linear-gradient(to bottom, black 90%, transparent 100%);
                }
            `}} />
        </main>
    );
}
