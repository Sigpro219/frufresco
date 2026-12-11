'use client';

import { useRef, useEffect, useState, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { isAbortError } from '@/lib/errorUtils';

interface UseB2BCatalogSearchParams {
    activeProfile: any;
    agreementPricesMap: Record<string, number>;
    agreementFilter: 'agreement' | 'non_agreement' | 'all';
    onSelectProductForModal: (prod: any) => void;
}

export function useB2BCatalogSearch({
    activeProfile,
    agreementPricesMap,
    agreementFilter,
    onSelectProductForModal,
}: UseB2BCatalogSearchParams) {
    const isMounted = useRef(true);
    useEffect(() => {
        isMounted.current = true;
        return () => {
            isMounted.current = false;
        };
    }, []);

    const [searchTerm, setSearchTerm] = useState('');
    const [searchResults, setSearchResults] = useState<any[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [isSearchDropdownOpen, setIsSearchDropdownOpen] = useState(false);
    const [searchFocusedIndex, setSearchFocusedIndex] = useState(-1);

    const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
    const [categoryProducts, setCategoryProducts] = useState<any[]>([]);
    const [isLoadingCategory, setIsLoadingCategory] = useState(false);

    const catalogSearchInputRef = useRef<HTMLInputElement | null>(null);
    const searchItemRefs = useRef<Record<number, HTMLDivElement | null>>({});

    const searchDropdownResults = useMemo(() => {
        if (!searchTerm || searchTerm.trim().length < 1) return [];

        const normalizeSearch = (str: string) =>
            (str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

        const cleanSearchQuery = normalizeSearch(searchTerm);
        if (!cleanSearchQuery) return [];

        const existingIds = new Set<string>();
        const combined: any[] = [];

        categoryProducts.forEach((p) => {
            if (p && p.id && !existingIds.has(p.id)) {
                existingIds.add(p.id);
                combined.push(p);
            }
        });

        searchResults.forEach((p) => {
            if (p && p.id && !existingIds.has(p.id)) {
                existingIds.add(p.id);
                combined.push(p);
            }
        });

        const allowOffAgreement = (activeProfile as any)?.allow_off_agreement_purchases !== false;

        return combined
            .filter((p) => {
                if (p.is_active === false) return false;

                if (!allowOffAgreement || agreementFilter === 'agreement') {
                    if (agreementPricesMap[p.id] === undefined) return false;
                } else if (agreementFilter === 'non_agreement') {
                    if (agreementPricesMap[p.id] !== undefined) return false;
                }

                const nameNorm = normalizeSearch(p.name);
                const nameEnNorm = normalizeSearch(p.name_en);
                const skuNorm = normalizeSearch(p.sku);
                const accIdNorm = String(p.accounting_id ?? '').trim();
                const catNorm = normalizeSearch(p.category);
                const cleanNoHash = cleanSearchQuery.replace(/^#/, '');

                return (
                    nameNorm.includes(cleanSearchQuery) ||
                    nameEnNorm.includes(cleanSearchQuery) ||
                    skuNorm.includes(cleanSearchQuery) ||
                    (cleanNoHash.length > 0 && accIdNorm.includes(cleanNoHash)) ||
                    catNorm.includes(cleanSearchQuery)
                );
            })
            .slice(0, 8);
    }, [searchTerm, categoryProducts, searchResults, agreementPricesMap, activeProfile, agreementFilter]);

    useEffect(() => {
        if (searchFocusedIndex >= 0 && searchItemRefs.current[searchFocusedIndex]) {
            searchItemRefs.current[searchFocusedIndex]?.scrollIntoView({
                block: 'nearest',
                behavior: 'smooth',
            });
        }
    }, [searchFocusedIndex]);

    useEffect(() => {
        const controller = new AbortController();
        const signal = controller.signal;

        const fetchCategoryProducts = async () => {
            setIsLoadingCategory(true);
            try {
                let allProducts: any[] = [];
                let page = 0;
                const pageSize = 1000;
                let hasMore = true;

                while (hasMore) {
                    let query = supabase
                        .from('products')
                        .select('id, name, name_en, unit_of_measure, image_url, sku, accounting_id, options_config, category')
                        .eq('is_active', true)
                        .range(page * pageSize, (page + 1) * pageSize - 1);

                    if (selectedCategory) {
                        query = query.eq('category', selectedCategory);
                    }

                    const { data, error } = await query.order('name').abortSignal(signal as any);

                    if (error) {
                        if (isAbortError(error)) return;
                        throw error;
                    }

                    if (data && data.length > 0) {
                        allProducts = allProducts.concat(data);
                        if (data.length < pageSize) {
                            hasMore = false;
                        } else {
                            page++;
                        }
                    } else {
                        hasMore = false;
                    }
                }

                const sorted = allProducts.sort((a, b) => {
                    const isAgreeA = agreementPricesMap[a.id] !== undefined;
                    const isAgreeB = agreementPricesMap[b.id] !== undefined;
                    if (isAgreeA && !isAgreeB) return -1;
                    if (!isAgreeA && isAgreeB) return 1;

                    const hasA = a.image_url && String(a.image_url).length > 5;
                    const hasB = b.image_url && String(b.image_url).length > 5;
                    if (hasA && !hasB) return -1;
                    if (!hasA && hasB) return 1;
                    return a.name.localeCompare(b.name);
                });

                if (isMounted.current) setCategoryProducts(sorted);
            } catch (err) {
                console.error('Error fetching category products:', err);
            } finally {
                if (isMounted.current) setIsLoadingCategory(false);
            }
        };

        fetchCategoryProducts();
        return () => controller.abort();
    }, [selectedCategory]);

    useEffect(() => {
        const controller = new AbortController();
        const signal = controller.signal;

        const performSearch = async () => {
            if (searchTerm.length < 2) {
                if (isMounted.current) setSearchResults([]);
                return;
            }
            setIsSearching(true);
            try {
                const { data, error } = await supabase
                    .from('products')
                    .select('id, name, name_en, unit_of_measure, image_url, sku, accounting_id, options_config, category, is_active')
                    .or(`name.ilike.%${searchTerm}%,sku.ilike.%${searchTerm}%,category.ilike.%${searchTerm}%`)
                    .eq('is_active', true)
                    .limit(50)
                    .abortSignal(signal as any);

                if (error) {
                    if (isAbortError(error)) return;
                    throw error;
                }

                const sorted = (data || []).sort((a, b) => {
                    const hasA = a.image_url && String(a.image_url).length > 5;
                    const hasB = b.image_url && String(b.image_url).length > 5;
                    if (hasA && !hasB) return -1;
                    if (!hasA && hasB) return 1;
                    return 0;
                });

                if (isMounted.current) setSearchResults(sorted);
            } catch (err) {
                console.error('Search error:', err);
            } finally {
                if (isMounted.current) setIsSearching(false);
            }
        };

        const debounce = setTimeout(performSearch, 300);
        return () => {
            clearTimeout(debounce);
            controller.abort();
        };
    }, [searchTerm]);

    const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (!isSearchDropdownOpen || searchDropdownResults.length === 0) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSearchFocusedIndex((prev) => (prev < searchDropdownResults.length ? prev + 1 : 0));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSearchFocusedIndex((prev) => (prev > 0 ? prev - 1 : searchDropdownResults.length));
        } else if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
            e.preventDefault();
            if (searchFocusedIndex === searchDropdownResults.length) {
                setIsSearchDropdownOpen(false);
                setSearchFocusedIndex(-1);
            } else {
                const targetIndex =
                    searchFocusedIndex >= 0 && searchFocusedIndex < searchDropdownResults.length
                        ? searchFocusedIndex
                        : 0;
                const selectedProd = searchDropdownResults[targetIndex];
                if (selectedProd) {
                    onSelectProductForModal(selectedProd);
                    setIsSearchDropdownOpen(false);
                    setSearchFocusedIndex(-1);
                }
            }
        } else if (e.key === 'Escape') {
            setIsSearchDropdownOpen(false);
            setSearchFocusedIndex(-1);
        }
    };

    return {
        searchTerm,
        setSearchTerm,
        searchResults,
        isSearching,
        isSearchDropdownOpen,
        setIsSearchDropdownOpen,
        searchFocusedIndex,
        setSearchFocusedIndex,
        searchDropdownResults,
        handleSearchKeyDown,
        selectedCategory,
        setSelectedCategory,
        categoryProducts,
        isLoadingCategory,
        catalogSearchInputRef,
        searchItemRefs,
    };
}
