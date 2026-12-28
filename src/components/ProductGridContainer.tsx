import { cookies } from 'next/headers';
import { supabase, createAdminClient, type Product } from '../lib/supabase';
import { getAppSettings, getVisibleProducts, getTranslationCache, getProductSalesRanking } from '../lib/data';
import { expandSearchQuery } from '@/lib/ai_search';
import { CATEGORY_MAP } from '../lib/constants';
import { translations, Locale } from '../lib/translations';
import Link from 'next/link';
import { ChefHat, X } from 'lucide-react';
import ProductGridClient from './ProductGridClient';
import { createServerSideClient } from '@/lib/supabase/server';
import { resolvePricingModelId, CLIENTES_HOGAR_ID } from '../lib/pricingUtils';
import {
    filterStorefrontProductsByFrioganMode,
    isOfferOrPromoProduct,
    parseFrioganStorefrontMode,
    pickStorefrontCardProduct,
} from '@/lib/storefront/storefrontEngine';

interface Props {
    q?: string;
    category?: string;
    locale: Locale;
}

export default async function ProductGridContainer({ q, category, locale }: Props) {
    const t = translations[locale];

    const cookieStore = await cookies();
    const hasSupabaseSessionCookie = cookieStore
        .getAll()
        .some((c) => c.name.startsWith('sb-') && c.name.includes('-auth-token'));

    let serverSupabase: any = supabase;
    let userId: string | undefined;
    if (hasSupabaseSessionCookie) {
        serverSupabase = await createServerSideClient();
        const { data: { session } } = await serverSupabase.auth.getSession();
        userId = session?.user?.id;
    }

    let pricingModelId = CLIENTES_HOGAR_ID;
    let agreementItems: any[] = [];
    let hasActiveAgreement = false;

    const campaignMap = new Map<string, { value: number; type: string; name: string }>();

    if (userId) {
        const { data: profile } = await serverSupabase
            .from('profiles')
            .select('id, role, profile_type, company_name, pricing_model_id, parent_id, parent:parent_id(pricing_model_id)')
            .eq('id', userId)
            .single();
        pricingModelId = resolvePricingModelId(profile);

        // Check if this client (or their matrix parent) has an active agreement quote
        const effectiveClientId = profile?.parent_id || userId;
        let targetAgreementId: string | null = null;
        let agreementStartDate: string | null = null;
        let agreementValidUntil: string | null = null;

        const { data: activeAgreement } = await serverSupabase
            .from('quotes')
            .select('id, start_date, valid_until')
            .eq('client_id', effectiveClientId)
            .eq('status', 'agreement')
            .maybeSingle();

        if (activeAgreement) {
            targetAgreementId = activeAgreement.id;
            agreementStartDate = activeAgreement.start_date;
            agreementValidUntil = activeAgreement.valid_until;
        } else {
            let masterQuoteId: string | undefined;
            const { data: modelRow } = await serverSupabase
                .from('special_agreement_model_clients')
                .select('model_id')
                .in('client_id', [userId, profile?.parent_id].filter(Boolean))
                .limit(1)
                .maybeSingle();
            if (modelRow?.model_id) {
                const { data: sam } = await serverSupabase
                    .from('special_agreement_models')
                    .select('master_quote_id, start_date, valid_until')
                    .eq('id', modelRow.model_id)
                    .maybeSingle();
                if (sam?.master_quote_id) {
                    masterQuoteId = sam.master_quote_id;
                    agreementStartDate = sam.start_date;
                    agreementValidUntil = sam.valid_until;
                }
            }
            if (masterQuoteId) {
                const { data: masterQuote } = await serverSupabase
                    .from('quotes')
                    .select('id, start_date, valid_until')
                    .eq('id', masterQuoteId)
                    .eq('status', 'agreement')
                    .maybeSingle();
                if (masterQuote) {
                    targetAgreementId = masterQuote.id;
                    agreementStartDate = agreementStartDate || masterQuote.start_date;
                    agreementValidUntil = agreementValidUntil || masterQuote.valid_until;
                }
            }
        }

        if (targetAgreementId && String(profile?.role || '').toLowerCase() === 'b2b_client') {
            const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
            const start = agreementStartDate?.split('T')[0];
            const end = agreementValidUntil?.split('T')[0];
            let isVigente = true;
            if (start && start > todayStr) isVigente = false;
            if (end && end < todayStr) isVigente = false;

            if (isVigente) {
                hasActiveAgreement = true;
                try {
                    const adminDb = createAdminClient();
                    const { data: qItems } = await adminDb
                        .from('quote_items')
                        .select('product_id, unit_price')
                        .eq('quote_id', targetAgreementId);
                    if (qItems) {
                        agreementItems = qItems;
                    }
                } catch (adminErr) {
                    console.warn('No se pudo leer quote_items vía createAdminClient en ProductGridContainer:', adminErr);
                    agreementItems = [];
                }
            }
        }

        // Check for active campaigns targeting this client
        const { data: targetCampaigns } = await serverSupabase
            .from('campaign_targets')
            .select('campaign_id')
            .eq('profile_id', effectiveClientId);

        if (targetCampaigns && targetCampaigns.length > 0) {
            const campIds = targetCampaigns.map((tc: any) => tc.campaign_id);
            const nowIso = new Date().toISOString();
            const { data: activeCamps } = await serverSupabase
                .from('commercial_campaigns')
                .select('*')
                .in('id', campIds)
                .eq('status', 'active')
                .lte('start_date', nowIso)
                .gte('end_date', nowIso);

            if (activeCamps && activeCamps.length > 0) {
                const activeCampIds = activeCamps.map((c: any) => c.id);
                const { data: items } = await serverSupabase
                    .from('campaign_items')
                    .select('campaign_id, product_id, adjustment_value')
                    .in('campaign_id', activeCampIds);

                items?.forEach((item: any) => {
                    const camp = activeCamps.find((c: any) => c.id === item.campaign_id);
                    if (camp) {
                        campaignMap.set(item.product_id, {
                            value: item.adjustment_value,
                            type: camp.type,
                            name: camp.name
                        });
                    }
                });
            }
        }
    }

    // 1. Data Fetching for the Grid (Optimized with Cache)
    const [
        allVisibleRaw,
        translationCache,
        appSettings,
        salesRanking
    ] = await Promise.all([
        getVisibleProducts(pricingModelId),
        locale === 'en' ? getTranslationCache() : Promise.resolve({}),
        getAppSettings(),
        getProductSalesRanking()
    ]);

    const settingsMap = new Map<string, string>(
        (appSettings || []).map((st: { key?: string; value?: string | null }) => [String(st?.key || ''), String(st?.value ?? '')])
    );
    const frioganMode = parseFrioganStorefrontMode(settingsMap.get('friogan_storefront_mode'));
    let lockedIds = new Set<string>();
    try {
        const rawScarcity = settingsMap.get('scarcity_locked_skus');
        if (rawScarcity) lockedIds = new Set(Object.keys(JSON.parse(rawScarcity)));
    } catch (err) { console.warn('Malformed scarcity_locked_skus in ProductGridContainer:', err); }

    if (category && category.trim().toUpperCase() === 'CP' && frioganMode !== 'LIVE') {
        return (
            <ProductGridClient
                products={[]}
                noProductsText={
                    locale === 'en'
                        ? 'Friogan butcher section will open soon.'
                        : 'La sección Carnicería Friogan estará disponible próximamente.'
                }
            />
        );
    }

    const filterEligible = (plist: Product[]) =>
        filterStorefrontProductsByFrioganMode(plist.filter(p => !lockedIds.has(p.id)), frioganMode);

    const matchesCategoryFilter = (p: Product) => {
        if (!category || category === 'Todos') return true;
        if (category.trim().toUpperCase() === 'OFERTAS') return isOfferOrPromoProduct(p);
        return (p.category || '').trim().toUpperCase() === category.trim().toUpperCase();
    };

    const applyCommercialPrices = (plist: any[]) => {
        const agreementPriceMap = new Map(agreementItems.map(item => [item.product_id, item.unit_price]));
        return plist.map(p => {
            const agreementPrice = agreementPriceMap.get(p.id);
            const basePrice = (agreementPrice !== undefined && Number(agreementPrice) > 0)
                ? Number(agreementPrice)
                : Number(p.pricing_model_prices?.[0]?.price || 0);

            const campaignAdj = campaignMap.get(p.id);
            let finalPrice = basePrice;
            let campaignInfo: any = null;

            if (campaignAdj) {
                if (campaignAdj.type === 'fixed_price') {
                    finalPrice = campaignAdj.value;
                } else if (campaignAdj.type === 'margin_adjustment') {
                    finalPrice = basePrice * (1 + campaignAdj.value / 100);
                }
                campaignInfo = {
                    originalPrice: basePrice,
                    campaignName: campaignAdj.name,
                    adjustmentValue: campaignAdj.value,
                    type: campaignAdj.type
                };
            }

            return {
                ...p,
                pricing_model_prices: [
                    {
                        price: finalPrice
                    }
                ],
                campaign_info: campaignInfo
            };
        });
    };

    const allVisible = filterEligible(applyCommercialPrices(allVisibleRaw));

    // Fetch nicknames if user is logged in
    const { data: nicknamesData } = userId 
        ? await serverSupabase.from('product_nicknames').select('product_id, nickname').eq('customer_id', userId)
        : { data: [] };

    const nicknameMap = (nicknamesData || []).reduce((acc, item) => ({
        ...acc,
        [item.product_id]: item.nickname
    }), {} as Record<string, string>);

    // Translations are now an object from cache

    const applyNicknames = (plist: Product[]) => plist.map(p => {
        const baseTranslated = locale === 'en' 
            ? (p.name_en || translationCache[p.name] || p.display_name || p.name)
            : (p.display_name || p.name);
        
        return {
            ...p,
            display_name: nicknameMap[p.id] || baseTranslated
        };
    });

    const productsWithNicknames = applyNicknames(allVisible);

    // 2. Search & Filter Logic
    let rawProducts: Product[] = [];
    let fallbackCategoryName = '';
    
    const normalizeStorefrontSearch = (v?: string | null) =>
        String(v || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
    const sanitizePostgrestTerm = (v: string) =>
        v.replace(/[(),."\\]/g, ' ').replace(/\s+/g, ' ').trim();

    // Split the query by comma to allow multiple independent searches at once
    const searchQueries = q ? q.toLowerCase().split(',').map(s => s.trim()).filter(s => s.length > 0) : [];
    const normalizedQueries = searchQueries.map(sq => normalizeStorefrontSearch(sq)).filter(Boolean);
    
    const memoryFiltered = productsWithNicknames.filter(p => {
        if (!matchesCategoryFilter(p)) return false;
        if (normalizedQueries.length === 0) return true;
        
        // The product must match at least ONE of the comma-separated terms (OR logic, accent-insensitive)
        const nameNorm = normalizeStorefrontSearch(p.name);
        const displayNorm = normalizeStorefrontSearch(p.display_name);
        const descNorm = normalizeStorefrontSearch(p.description);
        const kwNorm = normalizeStorefrontSearch(p.keywords);
        const tagsNorm = (p.tags || []).map(t => normalizeStorefrontSearch(t));

        return normalizedQueries.some(sq => 
            nameNorm.includes(sq) ||
            displayNorm.includes(sq) ||
            descNorm.includes(sq) ||
            kwNorm.includes(sq) ||
            tagsNorm.some(t => t.includes(sq))
        );
    });

    if (q && q.length > 2) {
        const aiResult = await Promise.race([
            expandSearchQuery(q),
            new Promise((_, reject) => setTimeout(() => reject(new Error('AI Timeout')), 1800))
        ]).catch(() => ({ terms: searchQueries, category: undefined })) as { terms: string[], category?: string };
        
        const searchTerms = aiResult.terms.map(t => t.trim()).filter(t => t.length > 0);
        const suggestedCatCode = aiResult.category;

        const orSet = new Set<string>();
        
        // Add all user-provided comma-separated terms (sanitized + accent-stripped variant)
        searchQueries.forEach(sq => {
            const safeSq = sanitizePostgrestTerm(sq);
            if (!safeSq) return;
            orSet.add(`name.ilike.%${safeSq}%`);
            orSet.add(`description.ilike.%${safeSq}%`);
            orSet.add(`display_name.ilike.%${safeSq}%`);
            orSet.add(`keywords.ilike.%${safeSq}%`);
            const noAccentSq = normalizeStorefrontSearch(safeSq);
            if (noAccentSq && noAccentSq !== safeSq) {
                orSet.add(`name.ilike.%${noAccentSq}%`);
                orSet.add(`display_name.ilike.%${noAccentSq}%`);
            }
        });

        // Process AI terms to ensure no PostgREST reserved chars sneak into the .or() query strings
        searchTerms.forEach(term => {
            term.split(',').forEach(subTerm => {
                const cleanTerm = sanitizePostgrestTerm(subTerm.toLowerCase());
                if (cleanTerm && !searchQueries.includes(cleanTerm)) {
                    orSet.add(`name.ilike.%${cleanTerm}%`);
                }
            });
        });

        const orConditions = Array.from(orSet);
        let dbProducts: any[] = [];
        let dbErr: any = null;

        if (orConditions.length > 0) {
            const resSearch = await serverSupabase
                .from('products')
                .select('*, pricing_model_prices(price)')
                .eq('is_active', true)
                .eq('show_on_web', true)
                .eq('pricing_model_prices.model_id', pricingModelId)
                .or(orConditions.join(','))
                .limit(100);

            if (resSearch.error) {
                console.error("Search query failed, running fallback:", resSearch.error.message);
                const resFallback = await serverSupabase
                    .from('products')
                    .select('*')
                    .eq('is_active', true)
                    .eq('show_on_web', true)
                    .or(orConditions.join(','))
                    .limit(100);
                dbProducts = resFallback.data || [];
                dbErr = resFallback.error;
            } else {
                dbProducts = resSearch.data || [];
            }
        }

        console.log("DEBUG SEARCH:", { q, searchQueries, searchTerms, orConditionsLen: orConditions.length, dbErr: dbErr?.message, dbCount: dbProducts?.length });

        const dbProductsWithPrices = filterEligible(applyCommercialPrices(dbProducts || []));
        const foundProducts = applyNicknames(dbProductsWithPrices).filter(matchesCategoryFilter);

        if (memoryFiltered.length === 0 && foundProducts.length === 0 && suggestedCatCode && (suggestedCatCode !== 'CP' || frioganMode === 'LIVE')) {
            let catProducts: any[] = [];
            const resCat = await serverSupabase
                .from('products')
                .select('*, pricing_model_prices(price)')
                .eq('is_active', true)
                .eq('show_on_web', true)
                .eq('pricing_model_prices.model_id', pricingModelId)
                .eq('category', suggestedCatCode)
                .limit(40);

            if (resCat.error) {
                console.error("Cat query failed, running fallback:", resCat.error.message);
                const resCatFallback = await serverSupabase
                    .from('products')
                    .select('*')
                    .eq('is_active', true)
                    .eq('show_on_web', true)
                    .eq('category', suggestedCatCode)
                    .limit(40);
                catProducts = resCatFallback.data || [];
            } else {
                catProducts = resCat.data || [];
            }
            const catProductsWithPrices = filterEligible(applyCommercialPrices(catProducts || []));
            rawProducts = applyNicknames(catProductsWithPrices).filter(matchesCategoryFilter);
            fallbackCategoryName = CATEGORY_MAP[suggestedCatCode] || suggestedCatCode;
        } else {
            const merged = [...memoryFiltered];
            const existingIds = new Set(merged.map(p => p.id));
            foundProducts.forEach(p => {
                if (!existingIds.has(p.id)) {
                    merged.push(p);
                    existingIds.add(p.id);
                }
            });
            rawProducts = merged.filter(matchesCategoryFilter);
        }
    } else {
        rawProducts = memoryFiltered;
    }

    // Sort products alphabetically (A-Z) by display_name or name
    rawProducts.sort((a, b) => {
        const nameA = (a.display_name || a.name || '').trim();
        const nameB = (b.display_name || b.name || '').trim();
        const hasImgA = Boolean(a.image_url && a.image_url.trim().startsWith('http'));
        const hasImgB = Boolean(b.image_url && b.image_url.trim().startsWith('http'));
        const hasPriceA = Number(a.pricing_model_prices?.[0]?.price || 0) > 0;
        const hasPriceB = Number(b.pricing_model_prices?.[0]?.price || 0) > 0;
        const readyA = (hasImgA && hasPriceA) ? 1 : (hasPriceA ? 0 : -1);
        const readyB = (hasImgB && hasPriceB) ? 1 : (hasPriceB ? 0 : -1);
        if (readyA !== readyB) return readyB - readyA;
        const salesA = salesRanking[a.id] || 0;
        const salesB = salesRanking[b.id] || 0;
        if (salesA !== salesB) return salesB - salesA;
        const promoA = a.campaign_info ? 1 : 0;
        const promoB = b.campaign_info ? 1 : 0;
        if (promoA !== promoB) return promoB - promoA;
        return nameA.localeCompare(nameB, 'es', { sensitivity: 'base', numeric: true });
    });

    // Recipe banner detection
    const RECIPE_TITLES: Record<string, string> = {
        'ajiaco': 'Ajiaco Santafereño',
        'sancocho': 'Sancocho Criollo',
        'bandeja paisa': 'Bandeja Paisa',
        'mondongo': 'Mondongo Tradicional',
        'mute': 'Mute Santandereano',
        'tamal': 'Tamal Tolimense',
        'arroz con pollo': 'Arroz con Pollo'
    };
    const matchedRecipe = q ? RECIPE_TITLES[q.toLowerCase().trim()] : null;

    return (
        <div style={{ position: 'relative' }}>
            {matchedRecipe && (
                <div style={{
                    backgroundColor: '#F0FDF4',
                    border: '1px solid #86EFAC',
                    borderRadius: '10px',
                    padding: '6px 12px',
                    marginBottom: '0.75rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '8px',
                    boxShadow: '0 1px 4px rgba(16, 185, 129, 0.05)'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <ChefHat size={14} className="text-emerald-700 shrink-0" />
                        <span style={{ fontSize: '0.8rem', fontWeight: '700', color: '#166534' }}>
                            Ingredientes para {matchedRecipe}
                        </span>
                        <span style={{ fontSize: '0.75rem', color: '#15803D', opacity: 0.85 }}>
                            ({rawProducts.length} disponibles)
                        </span>
                    </div>
                    <Link 
                        href="/#catalog"
                        scroll={false}
                        style={{
                            fontSize: '0.8125rem',
                            fontWeight: '600',
                            color: '#166534',
                            backgroundColor: '#FFFFFF',
                            minHeight: '44px',
                            padding: '6px 12px',
                            borderRadius: '6px',
                            border: '1px solid #BBF7D0',
                            textDecoration: 'none',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px'
                        }}
                    >
                        <span>Ver todo el catálogo</span>
                        <X size={13} />
                    </Link>
                </div>
            )}

            {fallbackCategoryName && (
                <div style={{ 
                    backgroundColor: 'var(--accent)', 
                    color: 'var(--primary-dark)', 
                    padding: 'clamp(0.85rem, 2.5vw, 1.2rem)',
                    borderRadius: '16px',
                    marginBottom: '1.5rem',
                    textAlign: 'center',
                    fontSize: 'clamp(0.9rem, 2.2vw, 1rem)',
                    fontWeight: '800',
                    border: '2px solid var(--primary)',
                    boxShadow: '0 10px 25px rgba(26, 77, 46, 0.08)'
                }}>
                    No encontramos resultados exactos para "{q}", pero aquí tienes nuestra sección de <strong>{fallbackCategoryName}</strong>
                </div>
            )}
            
            <ProductGridClient 
                products={rawProducts.slice(0, 20).map(pickStorefrontCardProduct)}
                totalCount={rawProducts.length}
                category={category}
                q={q} 
                noProductsText={t.noProducts || 'No encontramos productos con ese nombre.'} 
            />
        </div>
    );
}
