'use client';

import React, { useState, useMemo, useRef } from 'react';
import { ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';

export type SortDirection = 'asc' | 'desc' | null;

export interface SortState {
    key: string | null;
    dir: SortDirection;
}

export function useTriStateSort<T>(
    rows: T[],
    getters: Record<string, (row: T) => string | number | boolean | null | undefined>
) {
    const [sort, setSort] = useState<SortState>({ key: null, dir: null });
    const gettersRef = useRef(getters);
    gettersRef.current = getters;

    const toggleSort = (key: string) => {
        setSort((prev) => {
            if (prev.key !== key) return { key, dir: 'asc' };
            if (prev.dir === 'asc') return { key, dir: 'desc' };
            return { key: null, dir: null };
        });
    };

    const sortedRows = useMemo(() => {
        if (!sort.key || !sort.dir) return rows;
        const getter = gettersRef.current[sort.key];
        if (!getter) return rows;
        const mult = sort.dir === 'asc' ? 1 : -1;
        return [...rows].sort((a, b) => {
            const va = getter(a);
            const vb = getter(b);
            if (va === vb) return 0;
            if (va === null || va === undefined) return 1;
            if (vb === null || vb === undefined) return -1;
            if (typeof va === 'number' && typeof vb === 'number') {
                return (va - vb) * mult;
            }
            if (typeof va === 'boolean' && typeof vb === 'boolean') {
                return (Number(va) - Number(vb)) * mult;
            }
            return String(va).localeCompare(String(vb), 'es-CO', { numeric: true, sensitivity: 'base' }) * mult;
        });
    }, [rows, sort]);

    return { sort, toggleSort, sortedRows };
}

interface HrSortableThProps {
    label: string;
    sortKey: string;
    sort: SortState;
    onToggle: (key: string) => void;
    align?: 'left' | 'right';
}

export function HrSortableTh({ label, sortKey, sort, onToggle, align = 'left' }: HrSortableThProps) {
    const active = sort.key === sortKey ? sort.dir : null;
    return (
        <th
            onClick={() => onToggle(sortKey)}
            style={{
                position: 'sticky',
                top: 0,
                zIndex: 10,
                backgroundColor: '#F1F5F9',
                color: '#0F172A',
                fontWeight: 800,
                fontSize: '0.72rem',
                textAlign: align,
                padding: '10px 12px',
                borderBottom: '2px solid #CBD5E1',
                cursor: 'pointer',
                userSelect: 'none',
                whiteSpace: 'nowrap',
            }}
        >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                {label}
                {active === 'asc' ? (
                    <ArrowUp size={12} color="#0D7A57" />
                ) : active === 'desc' ? (
                    <ArrowDown size={12} color="#0D7A57" />
                ) : (
                    <ArrowUpDown size={12} color="#94A3B8" />
                )}
            </span>
        </th>
    );
}
