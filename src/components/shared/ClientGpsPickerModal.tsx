'use client';

import { useEffect, useRef, useState } from 'react';
import {
    AlertTriangle,
    CheckCircle2,
    Loader2,
    MapPin,
    Save,
    Sparkles,
    X,
} from 'lucide-react';
import GooglePlacesAddressInput from '@/components/checkout/GooglePlacesAddressInput';
import { BODEGA_CENTRAL, classifyOrderGps } from '@/lib/transport/gpsHygiene';
import {
    buildClientGpsSuggestionQueries,
    isHighPrecisionGeocodeType,
    resolveGpsSuggestStrategy,
} from '@/lib/transport/gpsSuggest';
import type { ClientGpsPatchResult } from '@/lib/transport/gpsOrderPatch';

export interface ClientGpsPickerModalProps {
    isOpen: boolean;
    onClose: () => void;
    clientName: string;
    profileId?: string | null;
    orderId?: string | null;
    initialAddress?: string;
    initialLat?: number | null;
    initialLng?: number | null;
    readOnly?: boolean;
    onSaved: (result: ClientGpsPatchResult) => void;
}

export default function ClientGpsPickerModal({
    isOpen,
    onClose,
    clientName,
    profileId = null,
    orderId = null,
    initialAddress = '',
    initialLat = null,
    initialLng = null,
    readOnly = false,
    onSaved,
}: ClientGpsPickerModalProps) {
    const [address, setAddress] = useState(initialAddress);
    const [lat, setLat] = useState<number | null>(initialLat ?? null);
    const [lng, setLng] = useState<number | null>(initialLng ?? null);
    const [latInput, setLatInput] = useState(
        initialLat !== null && initialLat !== undefined ? String(initialLat) : ''
    );
    const [lngInput, setLngInput] = useState(
        initialLng !== null && initialLng !== undefined ? String(initialLng) : ''
    );
    const [updateAddress, setUpdateAddress] = useState(false);
    const [saving, setSaving] = useState(false);
    const [suggesting, setSuggesting] = useState(false);
    const [suggestionNote, setSuggestionNote] = useState<{
        tone: 'found' | 'not_found';
        text: string;
    } | null>(null);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [mapsReady, setMapsReady] = useState(false);

    const mapContainerRef = useRef<HTMLDivElement | null>(null);
    const mapInstanceRef = useRef<any>(null);
    const markerInstanceRef = useRef<any>(null);
    const suggestAbortRef = useRef<AbortController | null>(null);

    useEffect(() => {
        if (!isOpen) return;
        setAddress(initialAddress || '');
        setLat(initialLat ?? null);
        setLng(initialLng ?? null);
        setLatInput(
            initialLat !== null && initialLat !== undefined && Number.isFinite(initialLat)
                ? String(initialLat)
                : ''
        );
        setLngInput(
            initialLng !== null && initialLng !== undefined && Number.isFinite(initialLng)
                ? String(initialLng)
                : ''
        );
        setUpdateAddress(false);
        setErrorMsg(null);
        setSuggestionNote(null);
        setSuggesting(false);
    }, [isOpen, initialAddress, initialLat, initialLng]);

    const syncMarker = (newLat: number, newLng: number) => {
        if (markerInstanceRef.current && mapInstanceRef.current) {
            const pos = { lat: newLat, lng: newLng };
            markerInstanceRef.current.setPosition(pos);
            mapInstanceRef.current.panTo(pos);
            mapInstanceRef.current.setZoom(15);
        }
    };

    const runAutoSuggest = async (targetAddress?: string) => {
        if (readOnly) return;
        suggestAbortRef.current?.abort();
        const controller = new AbortController();
        suggestAbortRef.current = controller;
        const { signal } = controller;

        const effectiveAddress = targetAddress !== undefined ? targetAddress : address;
        const { geocodeQueries, placesQueries } = buildClientGpsSuggestionQueries(
            clientName,
            effectiveAddress
        );

        if (geocodeQueries.length === 0 && placesQueries.length === 0) {
            setSuggestionNote({
                tone: 'not_found',
                text: 'Sin dirección ni nombre de cliente para sugerir ubicación.',
            });
            return;
        }

        setSuggesting(true);
        setSuggestionNote(null);

        type GpsSuggestCandidate = { lat: number; lng: number; label: string };

        const applyCandidate = (cand: GpsSuggestCandidate): boolean => {
            if (signal.aborted) return false;
            const check = classifyOrderGps(cand.lat, cand.lng);
            if (check.status !== 'valid') return false;
            const rLat = Number(cand.lat.toFixed(6));
            const rLng = Number(cand.lng.toFixed(6));
            setLat(rLat);
            setLng(rLng);
            setLatInput(String(rLat));
            setLngInput(String(rLng));
            setErrorMsg(null);
            syncMarker(rLat, rLng);
            setSuggestionNote({ tone: 'found', text: cand.label });
            return true;
        };

        const searchViaPlaces = async (): Promise<GpsSuggestCandidate | null> => {
            const gMaps = typeof window !== 'undefined' ? (window as any).google?.maps : null;
            if (!gMaps?.places) return null;

            const placesService = gMaps.places.PlacesService
                ? new gMaps.places.PlacesService(
                      mapInstanceRef.current || document.createElement('div')
                  )
                : null;
            const autocompleteService = gMaps.places.AutocompleteService
                ? new gMaps.places.AutocompleteService()
                : null;
            const geocoder = gMaps.Geocoder ? new gMaps.Geocoder() : null;

            for (const pq of placesQueries) {
                if (signal.aborted) return null;

                if (placesService?.findPlaceFromQuery) {
                    const placeResult = await new Promise<any | null>((resolve) => {
                        placesService.findPlaceFromQuery(
                            {
                                query: pq,
                                fields: ['geometry', 'name', 'formatted_address'],
                            },
                            (results: any[], status: string) => {
                                if (status === 'OK' && Array.isArray(results) && results[0]?.geometry?.location) {
                                    resolve(results[0]);
                                } else {
                                    resolve(null);
                                }
                            }
                        );
                    });
                    if (signal.aborted) return null;
                    if (placeResult?.geometry?.location) {
                        const loc = placeResult.geometry.location;
                        const latVal = Number(loc.lat());
                        const lngVal = Number(loc.lng());
                        if (classifyOrderGps(latVal, lngVal).status === 'valid') {
                            const placeName = placeResult.name || pq;
                            const placeAddr = placeResult.formatted_address
                                ? ` (${placeResult.formatted_address})`
                                : '';
                            return {
                                lat: latVal,
                                lng: lngVal,
                                label: `Sugerencia vía Google Places: ${placeName}${placeAddr} — verifica el pin antes de guardar`,
                            };
                        }
                    }
                }

                if (autocompleteService?.getPlacePredictions && geocoder?.geocode) {
                    const firstPred = await new Promise<any | null>((resolve) => {
                        autocompleteService.getPlacePredictions(
                            { input: pq, componentRestrictions: { country: 'co' } },
                            (preds: any[], status: string) => {
                                if (status === 'OK' && Array.isArray(preds) && preds[0]?.place_id) {
                                    resolve(preds[0]);
                                } else {
                                    resolve(null);
                                }
                            }
                        );
                    });
                    if (signal.aborted) return null;
                    if (firstPred?.place_id) {
                        const geoRes = await new Promise<{ lat: number; lng: number; formatted?: string } | null>(
                            (resolve) => {
                                geocoder.geocode({ placeId: firstPred.place_id }, (results: any[], status: string) => {
                                    if (status === 'OK' && results?.[0]?.geometry?.location) {
                                        const l = results[0].geometry.location;
                                        resolve({
                                            lat: l.lat(),
                                            lng: l.lng(),
                                            formatted: results[0].formatted_address,
                                        });
                                    } else {
                                        resolve(null);
                                    }
                                });
                            }
                        );
                        if (signal.aborted) return null;
                        if (geoRes && classifyOrderGps(geoRes.lat, geoRes.lng).status === 'valid') {
                            const placeName = firstPred.structured_formatting?.main_text || firstPred.description || pq;
                            const placeAddr = geoRes.formatted ? ` (${geoRes.formatted})` : '';
                            return {
                                lat: geoRes.lat,
                                lng: geoRes.lng,
                                label: `Sugerencia vía Google Places: ${placeName}${placeAddr} — verifica el pin antes de guardar`,
                            };
                        }
                    }
                }
            }
            return null;
        };

        const searchViaGeocode = async (): Promise<{
            exact: GpsSuggestCandidate | null;
            fallback: GpsSuggestCandidate | null;
        }> => {
            let fallback: GpsSuggestCandidate | null = null;
            for (const q of geocodeQueries) {
                if (signal.aborted) return { exact: null, fallback: null };
                try {
                    const res = await fetch(`/api/geocode?address=${encodeURIComponent(q)}`, { signal });
                    if (signal.aborted) return { exact: null, fallback: null };
                    if (!res.ok) continue;
                    const data = await res.json();
                    if (signal.aborted) return { exact: null, fallback: null };
                    const first = data?.status === 'OK' && Array.isArray(data?.results) ? data.results[0] : null;
                    const loc = first?.geometry?.location;
                    if (!loc || data.is_generic_centroid) continue;
                    const latVal = Number(loc.lat);
                    const lngVal = Number(loc.lng);
                    if (classifyOrderGps(latVal, lngVal).status !== 'valid') continue;
                    const addrSuffix = first?.formatted_address ? `: ${first.formatted_address}` : '';
                    if (isHighPrecisionGeocodeType(data.location_type)) {
                        return {
                            exact: {
                                lat: latVal,
                                lng: lngVal,
                                label: `Sugerencia por dirección${addrSuffix} — verifica el pin antes de guardar`,
                            },
                            fallback: null,
                        };
                    }
                    if (!fallback) {
                        fallback = {
                            lat: latVal,
                            lng: lngVal,
                            label: `Sugerencia aproximada por dirección${addrSuffix} — verifica el pin antes de guardar`,
                        };
                    }
                } catch (err: any) {
                    if (err?.name === 'AbortError' || signal.aborted) {
                        return { exact: null, fallback: null };
                    }
                }
            }
            return { exact: null, fallback };
        };

        try {
            const strategy = resolveGpsSuggestStrategy(clientName, effectiveAddress);

            if (strategy === 'places_first') {
                const placeCand = await searchViaPlaces();
                if (placeCand && applyCandidate(placeCand)) return;
                const { exact, fallback } = await searchViaGeocode();
                if ((exact && applyCandidate(exact)) || (fallback && applyCandidate(fallback))) return;
            } else {
                const { exact, fallback } = await searchViaGeocode();
                if (exact && applyCandidate(exact)) return;
                const placeCand = await searchViaPlaces();
                if (placeCand && applyCandidate(placeCand)) return;
                if (fallback && applyCandidate(fallback)) return;
            }

            if (!signal.aborted) {
                setSuggestionNote({
                    tone: 'not_found',
                    text: 'Sin sugerencia automática exacta; busca en Google Places o mueve el pin manualmente.',
                });
            }
        } finally {
            if (!signal.aborted) {
                setSuggesting(false);
            }
        }
    };

    useEffect(() => {
        if (!isOpen) {
            suggestAbortRef.current?.abort();
            mapInstanceRef.current = null;
            markerInstanceRef.current = null;
            return;
        }
        const gMaps = typeof window !== 'undefined' ? (window as any).google?.maps : null;
        if (!gMaps || !mapContainerRef.current) {
            setMapsReady(false);
            return;
        }
        setMapsReady(true);

        const initialCheck = classifyOrderGps(initialLat, initialLng);
        const startPos =
            initialCheck.status === 'valid' && initialCheck.lat && initialCheck.lng
                ? { lat: initialCheck.lat, lng: initialCheck.lng }
                : { lat: BODEGA_CENTRAL.lat, lng: BODEGA_CENTRAL.lng };

        const map = new gMaps.Map(mapContainerRef.current, {
            center: startPos,
            zoom: initialCheck.status === 'valid' ? 15 : 12,
            mapTypeId: 'hybrid',
            streetViewControl: false,
            mapTypeControl: true,
        });

        const marker = new gMaps.Marker({
            position: startPos,
            map,
            draggable: !readOnly,
            title: clientName,
        });

        const applyPos = (newLat: number, newLng: number) => {
            const rLat = Number(newLat.toFixed(6));
            const rLng = Number(newLng.toFixed(6));
            setLat(rLat);
            setLng(rLng);
            setLatInput(String(rLat));
            setLngInput(String(rLng));
            setErrorMsg(null);
            setSuggestionNote(null);
        };

        if (!readOnly) {
            marker.addListener('dragend', (ev: any) => {
                if (ev?.latLng) {
                    applyPos(ev.latLng.lat(), ev.latLng.lng());
                }
            });
            map.addListener('click', (ev: any) => {
                if (ev?.latLng) {
                    marker.setPosition(ev.latLng);
                    applyPos(ev.latLng.lat(), ev.latLng.lng());
                }
            });
        }

        mapInstanceRef.current = map;
        markerInstanceRef.current = marker;

        if (!readOnly && initialCheck.status !== 'valid' && ((initialAddress || '').trim() || clientName.trim())) {
            void runAutoSuggest(initialAddress || '');
        }

        return () => {
            suggestAbortRef.current?.abort();
        };
    }, [isOpen, initialLat, initialLng, initialAddress, clientName, readOnly]);

    if (!isOpen) return null;

    const gpsCheck = classifyOrderGps(lat, lng);
    const isGpsValid = gpsCheck.status === 'valid';

    const handleSave = async () => {
        if (readOnly || !isGpsValid || lat === null || lng === null) return;
        setSaving(true);
        setErrorMsg(null);
        try {
            const res = await fetch('/api/transport/client-gps', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    profileId: profileId || null,
                    orderId: orderId || null,
                    latitude: lat,
                    longitude: lng,
                    address: address.trim() || undefined,
                    updateAddress,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                setErrorMsg(data.error || `Error ${res.status} al guardar coordenadas`);
                return;
            }
            onSaved({
                profileId: data.profileId ?? profileId ?? null,
                updatedOrderIds: Array.isArray(data.updatedOrderIds) ? data.updatedOrderIds : [],
                latitude: Number(data.latitude ?? lat),
                longitude: Number(data.longitude ?? lng),
            });
            onClose();
        } catch (err: any) {
            setErrorMsg(err?.message || 'Error de red al guardar coordenadas');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label={`Fijar coordenadas GPS de ${clientName}`}
            onClick={(e) => {
                if (e.target === e.currentTarget && !saving) onClose();
            }}
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.6)',
                backdropFilter: 'blur(4px)',
                zIndex: 10020,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1rem',
            }}
        >
            <div
                style={{
                    backgroundColor: 'white',
                    borderRadius: '16px',
                    width: '100%',
                    maxWidth: 'min(94vw, 1020px)',
                    maxHeight: '92vh',
                    overflowY: 'auto',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                    border: '1px solid #E2E8F0',
                    padding: '1.5rem 1.75rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '1rem',
                }}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#0F172A', fontWeight: 900, fontSize: '1rem' }}>
                            <MapPin size={18} color="#0D7A57" />
                            <span>Fijar Coordenadas GPS</span>
                        </div>
                        <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: '#475569', fontWeight: 700 }}>
                            {clientName}
                        </p>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {!readOnly && (
                            <button
                                type="button"
                                onClick={() => void runAutoSuggest(address)}
                                disabled={suggesting || saving}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    border: '1px solid #BFDBFE',
                                    backgroundColor: '#EFF6FF',
                                    color: '#1D4ED8',
                                    borderRadius: '8px',
                                    padding: '6px 10px',
                                    fontSize: '0.75rem',
                                    fontWeight: 700,
                                    cursor: suggesting || saving ? 'not-allowed' : 'pointer',
                                    opacity: suggesting || saving ? 0.7 : 1,
                                }}
                            >
                                {suggesting ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                                <span>{suggesting ? 'Buscando...' : 'Sugerir ubicación'}</span>
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={saving}
                            aria-label="Cerrar modal GPS"
                            style={{
                                border: '1px solid #E2E8F0',
                                backgroundColor: '#F8FAFC',
                                borderRadius: '8px',
                                padding: '6px',
                                cursor: 'pointer',
                                color: '#475569',
                            }}
                        >
                            <X size={16} />
                        </button>
                    </div>
                </div>

                <GooglePlacesAddressInput
                    address={address}
                    onAddressChange={setAddress}
                    latitude={isGpsValid ? lat : null}
                    longitude={isGpsValid ? lng : null}
                    label="Buscar dirección en Google Places"
                    required={false}
                    onOpenMapPicker={() => {
                        mapContainerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }}
                    onCoordinatesResolved={(newLat, newLng, formattedAddress) => {
                        setLat(newLat);
                        setLng(newLng);
                        setLatInput(String(newLat));
                        setLngInput(String(newLng));
                        if (formattedAddress) setAddress(formattedAddress);
                        setErrorMsg(null);
                        setSuggestionNote(null);
                        syncMarker(newLat, newLng);
                    }}
                />

                {(suggesting || suggestionNote) && (
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '0.5rem 0.75rem',
                            borderRadius: '8px',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            backgroundColor: suggesting || suggestionNote?.tone === 'found' ? '#EFF6FF' : '#FFFBEB',
                            border: `1px solid ${suggesting || suggestionNote?.tone === 'found' ? '#BFDBFE' : '#FDE68A'}`,
                            color: suggesting || suggestionNote?.tone === 'found' ? '#1E40AF' : '#92400E',
                        }}
                    >
                        {suggesting ? (
                            <>
                                <Loader2 size={14} className="animate-spin" />
                                <span>Buscando sugerencia de ubicación...</span>
                            </>
                        ) : (
                            <>
                                <Sparkles size={14} />
                                <span>{suggestionNote?.text}</span>
                            </>
                        )}
                    </div>
                )}

                <div
                    ref={mapContainerRef}
                    style={{
                        width: '100%',
                        height: mapsReady ? 'clamp(340px, 48vh, 480px)' : '0px',
                        borderRadius: '10px',
                        overflow: 'hidden',
                        border: mapsReady ? '1px solid #CBD5E1' : 'none',
                    }}
                />

                {!mapsReady && (
                    <div style={{ fontSize: '0.74rem', color: '#64748B', backgroundColor: '#F8FAFC', border: '1px dashed #CBD5E1', borderRadius: '8px', padding: '0.6rem 0.75rem' }}>
                        Mapa interactivo no disponible en esta vista; puedes buscar por Google Places arriba o ingresar Latitud y Longitud manualmente.
                    </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.72rem', fontWeight: 700, color: '#334155' }}>
                        Latitud
                        <input
                            type="number"
                            step="any"
                            disabled={readOnly}
                            value={latInput}
                            onChange={(e) => {
                                const v = e.target.value;
                                setLatInput(v);
                                setSuggestionNote(null);
                                const n = parseFloat(v);
                                if (Number.isFinite(n)) {
                                    setLat(n);
                                    if (lng !== null) syncMarker(n, lng);
                                } else {
                                    setLat(null);
                                }
                            }}
                            placeholder="Ej: 4.667123"
                            style={{ padding: '0.45rem 0.6rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', fontVariantNumeric: 'tabular-nums' }}
                        />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.72rem', fontWeight: 700, color: '#334155' }}>
                        Longitud
                        <input
                            type="number"
                            step="any"
                            disabled={readOnly}
                            value={lngInput}
                            onChange={(e) => {
                                const v = e.target.value;
                                setLngInput(v);
                                setSuggestionNote(null);
                                const n = parseFloat(v);
                                if (Number.isFinite(n)) {
                                    setLng(n);
                                    if (lat !== null) syncMarker(lat, n);
                                } else {
                                    setLng(null);
                                }
                            }}
                            placeholder="Ej: -74.055432"
                            style={{ padding: '0.45rem 0.6rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', fontVariantNumeric: 'tabular-nums' }}
                        />
                    </label>
                </div>

                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.5rem',
                        padding: '0.55rem 0.75rem',
                        borderRadius: '8px',
                        backgroundColor: isGpsValid ? '#ECFDF5' : '#FEF2F2',
                        border: `1px solid ${isGpsValid ? '#A7F3D0' : '#FECACA'}`,
                        color: isGpsValid ? '#065F46' : '#991B1B',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                    }}
                >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        {isGpsValid ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
                        {isGpsValid
                            ? 'GPS Válido: listo para ruteo automático'
                            : gpsCheck.reason || 'Coordenadas GPS inválidas o genéricas'}
                    </span>
                </div>

                {profileId && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.75rem', color: '#334155', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={updateAddress}
                            disabled={readOnly}
                            onChange={(e) => setUpdateAddress(e.target.checked)}
                        />
                        <span>También actualizar texto de dirección en el perfil</span>
                    </label>
                )}

                {errorMsg && (
                    <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#991B1B', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '0.55rem 0.75rem' }}>
                        {errorMsg}
                    </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', paddingTop: '0.25rem', borderTop: '1px solid #F1F5F9' }}>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={saving}
                        style={{
                            padding: '0.55rem 1rem',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: 'white',
                            color: '#475569',
                            fontWeight: 700,
                            fontSize: '0.8rem',
                            cursor: 'pointer',
                        }}
                    >
                        Cancelar
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={readOnly || !isGpsValid || saving}
                        style={{
                            padding: '0.55rem 1.15rem',
                            borderRadius: '8px',
                            border: 'none',
                            backgroundColor: !readOnly && isGpsValid ? '#0D7A57' : '#CBD5E1',
                            color: !readOnly && isGpsValid ? 'white' : '#475569',
                            fontWeight: 800,
                            fontSize: '0.8rem',
                            cursor: !readOnly && isGpsValid && !saving ? 'pointer' : 'not-allowed',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                        }}
                    >
                        {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                        <span>{saving ? 'Guardando...' : 'Guardar Coordenadas'}</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
