'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  ROLE_CATALOG_GROUP_LABELS,
  ROLE_CATALOG_GROUP_ORDER,
  filterRoleTemplateCatalog,
  type RoleCatalogEntry,
  type RoleCatalogGroup,
} from '@/lib/audit/roleTemplateCatalog';

export interface RoleTemplateComboboxProps {
  entries: RoleCatalogEntry[];
  selectedValue: string;
  onSelect: (entry: RoleCatalogEntry) => void;
  disabled?: boolean;
  placeholder?: string;
  emptyHint?: string;
}

export function RoleTemplateCombobox({
  entries,
  selectedValue,
  onSelect,
  disabled = false,
  placeholder = 'Buscar rol, código o cargo...',
  emptyHint = 'No hay roles que coincidan con la búsqueda.',
}: RoleTemplateComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedEntry = useMemo(() => {
    const norm = String(selectedValue || '').trim().toLowerCase();
    return entries.find((e) => e.value.trim().toLowerCase() === norm) || entries[0] || null;
  }, [entries, selectedValue]);

  const filteredEntries = useMemo(
    () => filterRoleTemplateCatalog(entries, query),
    [entries, query]
  );

  const groupedSections = useMemo(() => {
    const byGroup = new Map<RoleCatalogGroup, RoleCatalogEntry[]>();
    for (const g of ROLE_CATALOG_GROUP_ORDER) {
      byGroup.set(g, []);
    }
    for (const entry of filteredEntries) {
      const list = byGroup.get(entry.group);
      if (list) list.push(entry);
    }
    return ROLE_CATALOG_GROUP_ORDER
      .map((group) => ({
        group,
        label: ROLE_CATALOG_GROUP_LABELS[group],
        items: byGroup.get(group) || [],
      }))
      .filter((sec) => sec.items.length > 0);
  }, [filteredEntries]);

  const flatFiltered = useMemo(
    () => groupedSections.flatMap((s) => s.items),
    [groupedSections]
  );

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const commitSelection = (entry: RoleCatalogEntry) => {
    onSelect(entry);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!disabled) setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatFiltered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatFiltered.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatFiltered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + flatFiltered.length) % flatFiltered.length);
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const target = flatFiltered[activeIndex];
      if (target) {
        commitSelection(target);
      }
    }
  };

  const getBadgeStyle = (entry: RoleCatalogEntry): { text: string; bg: string; fg: string; border: string; icon: 'template' | 'canon' | 'unconfigured' } => {
    if (entry.hasTemplate) {
      return {
        text: `${entry.permissions.length} permisos`,
        bg: '#ECFDF5',
        fg: '#065F46',
        border: '#A7F3D0',
        icon: 'template',
      };
    }
    if (entry.isCanonicalOperational) {
      return {
        text: 'Sugerencia canónica',
        bg: '#FEF3C7',
        fg: '#92400E',
        border: '#FCD34D',
        icon: 'canon',
      };
    }
    return {
      text: 'Sin plantilla',
      bg: '#FEF3C7',
      fg: '#92400E',
      border: '#FDE68A',
      icon: 'unconfigured',
    };
  };

  let flatCursor = -1;

  return (
    <div
      ref={containerRef}
      onKeyDown={handleKeyDown}
      style={{ position: 'relative', minWidth: '300px', maxWidth: '460px', flex: '1 1 320px' }}
    >
      <button
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => !disabled && setOpen((v) => !v)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          padding: '7px 11px',
          borderRadius: '9px',
          border: `1px solid ${open ? '#0D7A57' : '#CBD5E1'}`,
          backgroundColor: disabled ? '#F8FAFC' : '#FFFFFF',
          color: '#0F172A',
          fontSize: '0.82rem',
          fontWeight: 700,
          cursor: disabled ? 'not-allowed' : 'pointer',
          boxShadow: open ? '0 0 0 3px rgba(13, 122, 87, 0.12)' : 'none',
          textAlign: 'left',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
          <span
            style={{
              width: '9px',
              height: '9px',
              borderRadius: '9999px',
              backgroundColor: selectedEntry?.color || '#64748B',
              flexShrink: 0,
            }}
          />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {selectedEntry ? `${selectedEntry.label} (${selectedEntry.value})` : 'Seleccionar rol...'}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          {selectedEntry && (
            <span
              style={{
                padding: '2px 7px',
                borderRadius: '9999px',
                fontSize: '0.68rem',
                fontWeight: 800,
                backgroundColor: selectedEntry.hasTemplate ? '#ECFDF5' : '#FEF3C7',
                color: selectedEntry.hasTemplate ? '#065F46' : '#92400E',
                border: `1px solid ${selectedEntry.hasTemplate ? '#A7F3D0' : '#FCD34D'}`,
                whiteSpace: 'nowrap',
              }}
            >
              {selectedEntry.hasTemplate ? `${selectedEntry.permissions.length} perm.` : 'Sin plantilla'}
            </span>
          )}
          <ChevronDown
            size={15}
            style={{
              color: '#64748B',
              transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
              transition: 'transform 120ms ease',
            }}
          />
        </div>
      </button>

      {open && (
        <div
          role="listbox"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: 0,
            width: '100%',
            minWidth: '340px',
            backgroundColor: '#FFFFFF',
            border: '1px solid #CBD5E1',
            borderRadius: '12px',
            boxShadow: '0 16px 36px rgba(15, 23, 42, 0.16)',
            zIndex: 60,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {/* Buscador */}
          <div
            style={{
              padding: '9px 10px',
              borderBottom: '1px solid #E2E8F0',
              backgroundColor: '#F8FAFC',
              display: 'flex',
              alignItems: 'center',
              gap: '7px',
            }}
          >
            <Search size={14} style={{ color: '#64748B', flexShrink: 0 }} />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={placeholder}
              style={{
                flex: 1,
                border: 'none',
                outline: 'none',
                backgroundColor: 'transparent',
                fontSize: '0.81rem',
                fontWeight: 600,
                color: '#0F172A',
              }}
            />
            {query.trim().length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                title="Limpiar búsqueda"
                style={{
                  border: 'none',
                  background: 'none',
                  padding: '2px',
                  cursor: 'pointer',
                  color: '#64748B',
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* Lista agrupada */}
          <div style={{ maxHeight: '360px', overflowY: 'auto', padding: '6px' }}>
            {groupedSections.length === 0 ? (
              <div
                style={{
                  padding: '18px 12px',
                  textAlign: 'center',
                  color: '#64748B',
                  fontSize: '0.78rem',
                  lineHeight: 1.45,
                }}
              >
                {emptyHint}
              </div>
            ) : (
              groupedSections.map((section) => (
                <div key={section.group} style={{ marginBottom: '6px' }}>
                  <div
                    style={{
                      padding: '5px 8px 3px 8px',
                      fontSize: '0.68rem',
                      fontWeight: 800,
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                      color: '#64748B',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <span>{section.label}</span>
                    <span>{section.items.length}</span>
                  </div>

                  {section.items.map((entry) => {
                    flatCursor += 1;
                    const idx = flatCursor;
                    const isSelected =
                      selectedEntry?.value.toLowerCase() === entry.value.toLowerCase();
                    const isHighlighted = idx === activeIndex;
                    const badge = getBadgeStyle(entry);

                    return (
                      <button
                        key={entry.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => commitSelection(entry)}
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          padding: '7px 9px',
                          borderRadius: '8px',
                          border: 'none',
                          backgroundColor: isSelected
                            ? '#ECFDF5'
                            : isHighlighted
                              ? '#F1F5F9'
                              : 'transparent',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', minWidth: 0, flex: 1 }}>
                          <span
                            style={{
                              width: '8px',
                              height: '8px',
                              borderRadius: '9999px',
                              backgroundColor: entry.color,
                              marginTop: '5px',
                              flexShrink: 0,
                            }}
                          />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontSize: '0.8rem',
                                fontWeight: isSelected ? 800 : 700,
                                color: '#0F172A',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {entry.label}{' '}
                              <span style={{ fontWeight: 600, color: '#64748B', fontSize: '0.73rem' }}>
                                ({entry.value})
                              </span>
                            </div>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                fontSize: '0.7rem',
                                color: '#64748B',
                                marginTop: '1px',
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                <Users size={11} />
                                {entry.activeProfilesCount} cuentas · {entry.activeCollaboratorsCount} colab.
                              </span>
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              padding: '2px 7px',
                              borderRadius: '9999px',
                              fontSize: '0.67rem',
                              fontWeight: 700,
                              backgroundColor: badge.bg,
                              color: badge.fg,
                              border: `1px solid ${badge.border}`,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {badge.icon === 'canon' && <Sparkles size={10} />}
                            {badge.icon === 'unconfigured' && <AlertCircle size={10} />}
                            {badge.text}
                          </span>
                          {isSelected && <Check size={14} style={{ color: '#0D7A57' }} />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
