import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import { supabase, createAdminClient, fetchAllRows, type Product } from './supabase';
import { addBogotaDays, getBogotaDateString } from './dateUtils';
import { filterStorefrontProductsByFrioganMode } from './storefront/storefrontEngine';
import type { FrioganStorefrontMode } from './storefront/storefrontContracts';
import { evaluateCostAndonStatus } from './commercial/costFreshnessGuard';

const STOREFRONT_PRODUCT_FALLBACK_COLUMNS =
  'id, sku, name, display_name, name_en, description, category, inventory_group, tags, unit_of_measure, web_unit, weight_kg, options_config, image_url, web_conversion_factor, accounting_id, iva_rate, keywords, is_active, show_on_web, min_inventory_level';
const STOREFRONT_PRODUCT_COLUMNS = `${STOREFRONT_PRODUCT_FALLBACK_COLUMNS}, pricing_model_prices(price, model_id)`;

export const PUBLIC_APP_SETTINGS_KEYS = [
  'friogan_storefront_mode',
  'store_status',
  'cutoff_hour_public',
  'enable_cutoff_rules',
  'allow_sunday_deliveries',
  'allow_holiday_deliveries',
  'b2c_delivery_allowed_days',
  'min_order_hogar',
  'delivery_fee',
  'employee_free_shipping_min',
  'employee_delivery_fee',
  'store_vacation_config',
  'global_banner',
  'global_banner_en',
  'contact_phone',
  'enable_b2b_lead_capture',
  'app_logo_url',
  'hero_image_url',
  'home_catalog_title',
  'home_featured_title',
  'scarcity_locked_skus',
] as const;

/**
 * Fetches all products visible on the web.
 * Cached for 1 hour by default and deduplicated per-request via React.cache.
 */
const DEFAULT_PRICING_MODEL_ID = 'f7043ca1-94d5-4d25-bd10-fbf30ce120ee';

const getVisibleProductsCached = unstable_cache(
  async (modelId: string) => {
    let dbClient: any = supabase;
    try {
      dbClient = createAdminClient();
    } catch (e) {
      // Safe fallback
    }

    const [{ data: scarcitySetting, error: scarcityErr }, { data, error }, { data: ccmRows, error: ccmErr }] = await Promise.all([
      supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'scarcity_locked_skus')
        .limit(1),
      dbClient
        .from('products')
        .select(STOREFRONT_PRODUCT_COLUMNS)
        .eq('is_active', true)
        .eq('show_on_web', true)
        .eq('pricing_model_prices.model_id', modelId)
        .order('name', { ascending: true })
        .limit(500),
      dbClient
        .from('commercial_cost_matrix')
        .select('product_id, manual_cost, updated_at')
        .eq('is_active', true)
    ]);

    let lockedIds = new Set<string>();
    try {
      if (!scarcityErr && scarcitySetting && scarcitySetting.length > 0 && scarcitySetting[0].value) {
        const parsed = JSON.parse(scarcitySetting[0].value);
        lockedIds = new Set(Object.keys(parsed));
      }
    } catch (e) {
      console.error('Error reading scarcity_locked_skus in getVisibleProducts:', e);
    }

    let validCostIds: Set<string> | null = null;
    if (!ccmErr && Array.isArray(ccmRows)) {
      const nowMs = Date.now();
      validCostIds = new Set(
        ccmRows
          .filter((row: any) => !evaluateCostAndonStatus(row.manual_cost, row.updated_at, nowMs).isBlocked)
          .map((row: any) => row.product_id)
      );
    } else if (ccmErr) {
      console.warn('Warning reading commercial_cost_matrix in getVisibleProducts:', ccmErr.message);
    }

    const isAllowedOnStorefront = (p: Product) =>
      !lockedIds.has(p.id) && (validCostIds === null || validCostIds.has(p.id));

    if (error) {
      console.error('Error fetching products with prices, trying fallback:', error.message);
      const { data: fallbackData, error: fallbackError } = await dbClient
        .from('products')
        .select(STOREFRONT_PRODUCT_FALLBACK_COLUMNS)
        .eq('is_active', true)
        .eq('show_on_web', true)
        .order('name', { ascending: true })
        .limit(500);
      if (fallbackError) {
        console.error('Fallback products fetch failed:', fallbackError);
        return [];
      }
      const fallbackList = ((fallbackData || []) as Product[]).filter(isAllowedOnStorefront);
      return fallbackList.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' }));
    }
    const productList = ((data || []) as Product[]).filter(isAllowedOnStorefront);
    return productList.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' }));
  },
  ['visible-products'],
  { revalidate: 900, tags: ['products'] }
);

const getVisibleProductsByModel = cache((modelId: string) => getVisibleProductsCached(modelId));

export const getVisibleProducts = (pricingModelId?: string) =>
  getVisibleProductsByModel(pricingModelId || DEFAULT_PRICING_MODEL_ID);

const getProductSalesRankingCached = unstable_cache(
  async (): Promise<Record<string, number>> => {
    try {
      let dbClient: any = supabase;
      try {
        dbClient = createAdminClient();
      } catch {
        // Safe fallback
      }
      const todayBogota = getBogotaDateString();
      const startDate = addBogotaDays(todayBogota, -6);

      const { data: recentOrders, error: ordersErr } = await fetchAllRows<{ id: string }>((from, to) =>
        dbClient
          .from('orders')
          .select('id')
          .gte('delivery_date', startDate)
          .lte('delivery_date', todayBogota)
          .not('status', 'in', '("cancelled","rejected")')
          .order('id', { ascending: true })
          .range(from, to)
      );
      if (ordersErr || !recentOrders || recentOrders.length === 0) return {};

      const counts: Record<string, number> = {};
      const orderIds = recentOrders.map((o) => o.id).filter(Boolean);
      const CHUNK_SIZE = 150;

      for (let i = 0; i < orderIds.length; i += CHUNK_SIZE) {
        const chunk = orderIds.slice(i, i + CHUNK_SIZE);
        const { data: items, error: itemsErr } = await fetchAllRows<{ product_id?: string | null }>((from, to) =>
          dbClient
            .from('order_items')
            .select('product_id')
            .in('order_id', chunk)
            .not('product_id', 'is', null)
            .order('id', { ascending: true })
            .range(from, to)
        );
        if (itemsErr || !items) continue;
        for (const row of items) {
          if (row?.product_id) {
            counts[row.product_id] = (counts[row.product_id] || 0) + 1;
          }
        }
      }
      return counts;
    } catch {
      return {};
    }
  },
  ['product-sales-ranking-7d'],
  { revalidate: 3600, tags: ['orders', 'products'] }
);

export const getProductSalesRanking = cache(() => getProductSalesRankingCached());

/**
 * Fetches app settings.
 * Cached for 1 hour and deduplicated per-request via React.cache.
 */
const getAppSettingsCached = unstable_cache(
  async () => {
    try {
      const { data, error } = await supabase
        .from('app_settings')
        .select('key, value')
        .in('key', [...PUBLIC_APP_SETTINGS_KEYS]);
      if (error) {
        console.warn('Warning fetching app settings:', error.message || error);
        return [];
      }
      return data || [];
    } catch (err: any) {
      console.warn('Warning fetching app settings:', err?.message || err);
      return [];
    }
  },
  ['app-settings'],
  { revalidate: 3600, tags: ['settings'] }
);

export const getAppSettings = cache(() => getAppSettingsCached());

/**
 * Fetches unique categories from visible products.
 * Uses the cached products list.
 */
export const getWebCategories = unstable_cache(
  async (mode: FrioganStorefrontMode = 'OFF') => {
    const rawProducts = await getVisibleProducts();
    const products = filterStorefrontProductsByFrioganMode(rawProducts, mode);
    const categories = Array.from(new Set(products.map(p => p.category).filter(Boolean)));
    return ['Todos', ...categories];
  },
  ['web-categories'],
  { revalidate: 900, tags: ['products', 'web-categories', 'settings'] }
);

/**
 * Fetches translation cache for English.
 */
export const getTranslationCache = unstable_cache(
  async () => {
    const { data, error } = await supabase
      .from('product_translations_cache')
      .select('source_text, translated_text')
      .eq('lang', 'en');
    
    if (error) return {};
    
    return (data || []).reduce((acc, item) => ({
        ...acc,
        [item.source_text]: item.translated_text
    }), {} as Record<string, string>);
  },
  ['translation-cache-en'],
  { revalidate: 3600, tags: ['translations'] }
);

/**
 * Fetches SEO settings.
 * Cached for 1 hour.
 */
export const getSeoSettings = unstable_cache(
  async () => {
    const adminSupabase = createAdminClient();
    const { data, error } = await adminSupabase
      .from('seo_strategies')
      .select('*')
      .eq('is_active', true)
      .order('last_generated_at', { ascending: false })
      .limit(1)
      .single();

    if (error) {
        if (error.code !== 'PGRST116') { // PGRST116 is "no rows found", which is fine
          console.error('Error fetching SEO:', error);
        }
        return null;
    }
    return data;
  },
  ['seo-settings'],
  { revalidate: 3600, tags: ['seo'] }
);
