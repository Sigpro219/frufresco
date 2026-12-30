'use client';

import { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { supabase } from './supabase';
import { logError } from './errorUtils';
import { User, AuthError, AuthChangeEvent, Session } from '@supabase/supabase-js';

interface Profile {
    id: string;
    role: string; // Made flexible to support new organizational roles
    contact_name?: string;
    company_name?: string;
    price_list_id?: string;
    pricing_model_id?: string;
    address_main?: string;
    specialty?: string;
    needs_crates?: boolean;
    document_type?: string;
    remission_with_prices?: boolean;
    needs_password_change?: boolean;
    parent_id?: string;
    custom_permissions?: string[];
    email?: string;
    profile_type?: string;
    collaborator_id?: string | null;
    is_active?: boolean;
}

interface AuthContextType {
    user: User | null;
    profile: Profile | null;
    availableProfiles: Profile[];
    loading: boolean;
    needsPasswordChange: boolean;
    signIn: (email: string, password: string) => Promise<{ error: AuthError | null; user?: User | null; needsPasswordChange?: boolean }>;
    signOut: () => Promise<void>;
    switchProfile: (newProfileId: string) => Promise<void>;
    refreshAuthSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export async function logAuthEvent(action: 'LOGIN' | 'LOGOUT', userEmail?: string, userId?: string, profileName?: string) {
    try {
        const details: Record<string, any> = {};
        if (userEmail) details.email = userEmail;
        
        const { error: rpcError } = await supabase.rpc('log_user_auth_event', {
            p_action: action,
            p_details: details
        });

        if (rpcError) {
            console.warn('Error al registrar evento de auditoría vía RPC:', rpcError.message);
        }
    } catch (err) {
        console.warn('No se pudo registrar la auditoría de autenticación:', err);
    }
}

const PROFILE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const PROFILE_CACHE_PREFIX = 'frufresco_cached_profile_';

function clearProfileCacheStorage() {
    if (typeof window === 'undefined') return;
    try {
        localStorage.removeItem('frufresco_active_profile_id');
        const keysToDelete: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith(PROFILE_CACHE_PREFIX)) {
                keysToDelete.push(k);
            }
        }
        keysToDelete.forEach((k) => localStorage.removeItem(k));
    } catch {
        // ignore storage errors
    }
}

function writeCachedProfile(ownerUserId: string, profileData: Profile) {
    if (typeof window === 'undefined' || !ownerUserId || !profileData?.id) return;
    try {
        localStorage.setItem(
            `${PROFILE_CACHE_PREFIX}${profileData.id}`,
            JSON.stringify({ ownerUserId, cachedAt: Date.now(), profile: profileData })
        );
    } catch {
        // ignore storage errors
    }
}

function readCachedProfile(ownerUserId: string, profileId: string): Profile | null {
    if (typeof window === 'undefined' || !ownerUserId || !profileId) return null;
    try {
        const key = `${PROFILE_CACHE_PREFIX}${profileId}`;
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        const isValid =
            parsed &&
            parsed.ownerUserId === ownerUserId &&
            typeof parsed.cachedAt === 'number' &&
            Date.now() - parsed.cachedAt < PROFILE_CACHE_TTL_MS &&
            parsed.profile &&
            parsed.profile.role;
        if (!isValid) {
            localStorage.removeItem(key);
            return null;
        }
        return parsed.profile as Profile;
    } catch {
        return null;
    }
}

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [profile, setProfile] = useState<Profile | null>(null);
    const [availableProfiles, setAvailableProfiles] = useState<Profile[]>([]);
    const [loading, setLoading] = useState(true);
    const loadedProfileIdRef = useRef<string | null>(null);
    const lastUserIdRef = useRef<string | null>(null);
    const inFlightProfileRef = useRef<Map<string, Promise<void>>>(new Map());

    const resetSessionState = () => {
        loadedProfileIdRef.current = null;
        inFlightProfileRef.current.clear();
        clearProfileCacheStorage();
        setProfile(null);
        setAvailableProfiles([]);
    };

    const resolveB2BNMMemberships = async (
        userId: string,
        signal?: AbortSignal,
        specificProfileId?: string
    ): Promise<boolean> => {
        if (typeof window === 'undefined') return false;
        try {
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            if (!token) return false;
            const res = await fetch('/api/b2b/memberships?me=true', {
                headers: { Authorization: `Bearer ${token}` },
                signal,
            });
            if (!res.ok) return false;
            const json = await res.json();
            const memberships: any[] = Array.isArray(json.memberships) ? json.memberships : [];
            if (memberships.length === 0) return false;

            const mappedProfiles: Profile[] = memberships.map(m => ({
                id: m.profile_id,
                role: 'b2b_client',
                company_name: m.company_name,
                parent_id: m.parent_id || undefined,
            }));
            const storedId = localStorage.getItem('frufresco_active_profile_id');
            const preferredId = specificProfileId && specificProfileId !== userId ? specificProfileId : storedId;
            const selected = mappedProfiles.find(p => p.id === preferredId) || mappedProfiles[0];
            loadedProfileIdRef.current = selected.id;
            try {
                localStorage.setItem('frufresco_active_profile_id', selected.id);
            } catch {}
            writeCachedProfile(userId, selected);
            setAvailableProfiles(mappedProfiles);
            setProfile(selected);
            return true;
        } catch (b2bErr) {
            console.warn('No se pudieron resolver membresías B2B N:M:', b2bErr);
            return false;
        }
    };

    // Fetch profile and multi-profiles when user changes
    const fetchProfile = async (
        userId: string,
        signal?: AbortSignal,
        specificProfileId?: string,
        userMetadata?: Record<string, any> | null
    ) => {
        if (!userId) return;

        const activeProfileId = specificProfileId ||
            (typeof window !== 'undefined' ? localStorage.getItem('frufresco_active_profile_id') : null) ||
            userId;

        // Prevent redundant fetches if we already fetched this profileId from DB
        if (loadedProfileIdRef.current === activeProfileId && !specificProfileId) {
            return;
        }

        const existingInFlight = inFlightProfileRef.current.get(activeProfileId);
        if (existingInFlight) {
            return existingInFlight;
        }

        // Network pre-check
        if (typeof window !== 'undefined' && !navigator.onLine) {
            console.warn('Se intentó cargar perfil pero el navegador está OFFLINE. Esperando reconexión...');
            return;
        }

        const runFetch = (async () => {
            console.log('Cargando perfil para ID:', activeProfileId);
            // Timeout de seguridad de 12 segundos si no se provee signal
            const internalController = !signal ? new AbortController() : null;
            const effectiveSignal = signal || internalController?.signal;
            const timeoutId = internalController ? setTimeout(() => internalController.abort(), 12000) : null;

            try {
                // Atajo N:M: si el usuario tiene b2b_role en metadata y activeProfileId != userId,
                // resolver directo vía /api/b2b/memberships?me=true sin consulta fallida a profiles por RLS.
                if (userMetadata?.b2b_role && activeProfileId !== userId) {
                    const resolvedNM = await resolveB2BNMMemberships(userId, effectiveSignal, specificProfileId || activeProfileId);
                    if (resolvedNM) return;
                }

                // 1. Cargar el perfil activo solicitado
                let query = supabase
                    .from('profiles')
                    .select('*, parent:parent_id(pricing_model_id)')
                    .eq('id', activeProfileId);

                if (effectiveSignal) query = query.abortSignal(effectiveSignal);

                const { data, error } = await query.maybeSingle();

                if (error) {
                    const isNetworkError = error.message?.toLowerCase().includes('fetch') || error.message?.toLowerCase().includes('abort');
                    if (isNetworkError) {
                        console.warn('Falla de Red o Timeout en Supabase al cargar perfil. Continuando con sesión local...');
                    } else {
                        console.error('Error de Base de Datos al cargar perfil:', JSON.stringify(error, Object.getOwnPropertyNames(error)));
                    }
                    logError('authContext fetchProfile', error);
                } else if (data) {
                    if (effectiveSignal?.aborted) return;
                    if (data.is_active === false) {
                        console.warn('El perfil de usuario está INACTIVO. Cerrando sesión...');
                        resetSessionState();
                        setUser(null);
                        await supabase.auth.signOut({ scope: 'global' });
                        if (typeof window !== 'undefined') {
                            localStorage.clear();
                            window.location.href = '/login?error=deactivated';
                        }
                        return;
                    }
                    console.log('Perfil activo cargado:', data.role, data.company_name || 'Personal');
                    const profileData = {
                        ...data,
                        pricing_model_id: data.parent_id ? data.parent?.pricing_model_id : data.pricing_model_id
                    };
                    loadedProfileIdRef.current = activeProfileId;
                    try {
                        localStorage.setItem('frufresco_active_profile_id', activeProfileId);
                    } catch {}
                    writeCachedProfile(userId, profileData as Profile);
                    setProfile(profileData as Profile);

                    // 2. Si el perfil tiene email, buscar perfiles hermanos asociados a ese mismo correo
                    if (data.email) {
                        const { data: siblings } = await supabase
                            .from('profiles')
                            .select('id, company_name, role, profile_type, custom_permissions, email')
                            .ilike('email', data.email.trim().toLowerCase())
                            .neq('is_active', false);
                        if (siblings && siblings.length > 0) {
                            setAvailableProfiles(siblings as Profile[]);
                        }
                    }
                } else {
                    console.warn('Perfil no encontrado en la tabla profiles para ID:', activeProfileId);
                    // Si el activeProfileId falló pero no era el userId, intentar con userId (sin deadlock cíclico)
                    if (activeProfileId !== userId) {
                        localStorage.removeItem('frufresco_active_profile_id');
                        if (!inFlightProfileRef.current.has(userId)) {
                            await fetchProfile(userId, signal, userId, userMetadata);
                        }
                    } else {
                        await resolveB2BNMMemberships(userId, effectiveSignal, specificProfileId);
                    }
                }
            } catch (err: any) {
                if (err?.name === 'AbortError' || err?.message?.toLowerCase().includes('abort')) {
                    console.warn('️ fetchProfile excedió el tiempo límite (12s). Manteniendo perfil en caché.');
                } else {
                    console.error('Excepción crítica en fetchProfile:', err);
                    logError('authContext fetchProfile exception', err);
                }
            } finally {
                if (timeoutId) clearTimeout(timeoutId);
                inFlightProfileRef.current.delete(activeProfileId);
            }
        })();

        inFlightProfileRef.current.set(activeProfileId, runFetch);
        return runFetch;
    };

    useEffect(() => {
        let isMounted = true;

        const initAuth = async () => {
            try {
                const { data: { session }, error: sessionError } = await supabase.auth.getSession();
                
                if (sessionError) {
                    const isNetworkErr = sessionError.message?.toLowerCase().includes('fetch') || 
                                         sessionError.message?.toLowerCase().includes('network') ||
                                         (typeof window !== 'undefined' && !navigator.onLine);

                    if (!isNetworkErr) {
                        console.error('Sesión inválida detectada:', sessionError.message);
                        // Solo resetear si es un error fatal de token (no un fallo de red)
                        if (sessionError.message?.includes('invalid_grant') || sessionError.message?.includes('refresh_token_not_found')) {
                            await supabase.auth.signOut({ scope: 'local' });
                            localStorage.clear();
                            window.location.href = '/login?error=reset';
                            return;
                        }
                    } else {
                        console.warn('Error de red al iniciar sesión. Manteniendo sesión local offline...');
                    }
                }

                if (isMounted) {
                    const currentUser = session?.user ?? null;
                    if (currentUser && lastUserIdRef.current && lastUserIdRef.current !== currentUser.id) {
                        resetSessionState();
                    }
                    lastUserIdRef.current = currentUser?.id || null;
                    setUser(currentUser);
                    if (currentUser) {
                        // Instant hydration from local storage (Stale-While-Revalidate 0ms)
                        try {
                            const storedActiveId = typeof window !== 'undefined'
                                ? (localStorage.getItem('frufresco_active_profile_id') || currentUser.id)
                                : currentUser.id;
                            const cachedProfile =
                                readCachedProfile(currentUser.id, storedActiveId) ||
                                (storedActiveId !== currentUser.id ? readCachedProfile(currentUser.id, currentUser.id) : null);
                            if (cachedProfile) {
                                setProfile(cachedProfile);
                                setLoading(false); // Desbloqueo instantáneo en 0ms
                            }
                        } catch {}

                        // Revalidar en segundo plano (o esperar si no había caché) con timeout de 12s
                        const profileController = new AbortController();
                        const profileTimeout = setTimeout(() => profileController.abort(), 12000);
                        try {
                            await fetchProfile(currentUser.id, profileController.signal, undefined, currentUser.user_metadata);
                        } finally {
                            clearTimeout(profileTimeout);
                            if (isMounted) {
                                setLoading(false);
                            }
                        }
                    } else {
                        // Intentar recuperar de caché si el navegador está temporalmente offline
                        if (typeof window !== 'undefined' && !navigator.onLine) {
                            console.log('Modo Offline: Preservando estado de autenticación previo');
                        } else {
                            resetSessionState();
                        }
                        setLoading(false);
                    }
                }

                const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event: AuthChangeEvent, session: Session | null) => {
                    if (!isMounted) return;
                    console.log(`Evento Auth detectado [${event}]:`, session?.user?.email || 'Sin sesión');

                    const newUser = session?.user ?? null;
                    if (newUser) {
                        if (lastUserIdRef.current && lastUserIdRef.current !== newUser.id) {
                            resetSessionState();
                        }
                        lastUserIdRef.current = newUser.id;
                        setUser(newUser);
                        fetchProfile(newUser.id, undefined, undefined, newUser.user_metadata);
                        setLoading(false);
                    } else if (event === 'SIGNED_OUT') {
                        // Confirmed sign out action por el usuario
                        console.log('Cierre de sesión confirmado (SIGNED_OUT)');
                        lastUserIdRef.current = null;
                        resetSessionState();
                        setUser(null);
                        setLoading(false);
                    } else {
                        // Evento transitorio de refresco de token o cambio de pestaña:
                        // NUNCA expulsar inmediatamente. Esperar y verificar con reintentos.
                        if (typeof window !== 'undefined' && !navigator.onLine) {
                            console.warn('Navegador Offline durante refresco de auth. Preservando sesión.');
                            setLoading(false);
                            return;
                        }

                        // Espera de 1.5s antes de comprobar para dar tiempo a Supabase a refrescar el JWT
                        setTimeout(async () => {
                            if (!isMounted) return;
                            try {
                                const { data: checkData } = await supabase.auth.getSession();
                                if (isMounted) {
                                    if (checkData.session?.user) {
                                        console.log('Sesión recuperada tras refresco:', checkData.session.user.email);
                                        if (lastUserIdRef.current && lastUserIdRef.current !== checkData.session.user.id) {
                                            resetSessionState();
                                        }
                                        lastUserIdRef.current = checkData.session.user.id;
                                        setUser(checkData.session.user);
                                        fetchProfile(checkData.session.user.id, undefined, undefined, checkData.session.user.user_metadata);
                                    } else {
                                        console.warn('Sesión expirada confirmada tras verificación');
                                        lastUserIdRef.current = null;
                                        resetSessionState();
                                        setUser(null);
                                    }
                                    setLoading(false);
                                }
                            } catch (e) {
                                console.warn('Error en verificación de sesión diferida:', e);
                                setLoading(false);
                            }
                        }, 1500);
                    }
                });

                // Reconexión automática al volver a tener internet
                const handleOnline = async () => {
                    if (!isMounted) return;
                    console.log('Conexión a internet restaurada. Sincronizando sesión...');
                    const { data: onlineData } = await supabase.auth.getSession();
                    if (onlineData.session?.user) {
                        if (lastUserIdRef.current && lastUserIdRef.current !== onlineData.session.user.id) {
                            resetSessionState();
                        }
                        lastUserIdRef.current = onlineData.session.user.id;
                        setUser(onlineData.session.user);
                        fetchProfile(onlineData.session.user.id, undefined, undefined, onlineData.session.user.user_metadata);
                    }
                };

                window.addEventListener('online', handleOnline);

                return { subscription, handleOnline };
            } catch (err) {
                console.error('Error crítico auth:', err);
                setLoading(false);
            }
        };

        const authSubPromise = initAuth();

        return () => {
            isMounted = false;
            authSubPromise.then(res => {
                res?.subscription?.unsubscribe();
                if (res?.handleOnline) {
                    window.removeEventListener('online', res.handleOnline);
                }
            }).catch(() => {});
        };
    }, []);

    const refreshAuthSession = async () => {
        try {
            const { data, error } = await supabase.auth.refreshSession();
            if (!error) {
                const refreshedUser = data?.session?.user ?? data?.user ?? null;
                if (refreshedUser) {
                    setUser(refreshedUser);
                }
            }
        } catch (err) {
            console.warn('Error refrescando sesión Auth:', err);
        }
    };

    const signIn = async (email: string, password: string) => {
        console.log('Iniciando sign-in para:', email);
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
            console.warn('Error en supabase.auth.signIn:', error.message);
            return { error, user: null, needsPasswordChange: false };
        }
        console.log('Sign-in de Supabase completado con éxito');
        const loggedUser = data?.user ?? null;
        if (loggedUser) {
            if (lastUserIdRef.current && lastUserIdRef.current !== loggedUser.id) {
                resetSessionState();
            }
            lastUserIdRef.current = loggedUser.id;
            setUser(loggedUser);
        }
        let flag = Boolean(loggedUser?.user_metadata?.needs_password_change === true);
        if (!flag && loggedUser?.id) {
            try {
                const { data: legacyProf } = await supabase
                    .from('profiles')
                    .select('needs_password_change')
                    .eq('id', loggedUser.id)
                    .maybeSingle();
                if (legacyProf?.needs_password_change === true) {
                    flag = true;
                }
            } catch {
                // ignore legacy lookup error
            }
        }
        logAuthEvent('LOGIN', email, loggedUser?.id);
        return { error: null, user: loggedUser, needsPasswordChange: flag };
    };

    const switchProfile = async (newProfileId: string) => {
        if (!newProfileId || !user) return;
        setLoading(true);
        try {
            if (typeof window !== 'undefined') {
                localStorage.setItem('frufresco_active_profile_id', newProfileId);
            }
            await fetchProfile(user.id, undefined, newProfileId, user.user_metadata);
        } catch (e) {
            console.error('Error al cambiar de perfil activo:', e);
        } finally {
            setLoading(false);
        }
    };

    const signOut = async () => {
        const currentEmail = user?.email;
        const currentId = user?.id;
        const currentName = profile?.contact_name || profile?.company_name;
        await logAuthEvent('LOGOUT', currentEmail, currentId, currentName);
        await supabase.auth.signOut({ scope: 'local' });
        lastUserIdRef.current = null;
        resetSessionState();
        setUser(null);
    };

    const needsPasswordChange = Boolean(
        user?.user_metadata?.needs_password_change === true ||
        (profile && user && profile.id === user.id && profile.needs_password_change === true)
    );

    // Escenario 695 Bloque 2: Suscripción Realtime < 1s sobre public.profiles para revocación inmediata o cambio de permisos
    useEffect(() => {
        if (!profile?.id) return;
        const targetId = profile.id;
        const channel = supabase
            .channel(`profile-security-${targetId}`)
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'profiles',
                    filter: `id=eq.${targetId}`,
                },
                async (payload: any) => {
                    const nextRow = payload?.new;
                    if (!nextRow) return;
                    if (nextRow.is_active === false) {
                        resetSessionState();
                        setUser(null);
                        await supabase.auth.signOut({ scope: 'global' });
                        if (typeof window !== 'undefined') {
                            localStorage.clear();
                            window.location.href = '/login?error=deactivated';
                        }
                        return;
                    }
                    setProfile((prev) => {
                        if (!prev || prev.id !== targetId) return prev;
                        const updated: Profile = {
                            ...prev,
                            role: nextRow.role ?? prev.role,
                            custom_permissions: Array.isArray(nextRow.custom_permissions)
                                ? nextRow.custom_permissions
                                : prev.custom_permissions,
                            collaborator_id:
                                nextRow.collaborator_id !== undefined ? nextRow.collaborator_id : prev.collaborator_id,
                            is_active: nextRow.is_active !== undefined ? nextRow.is_active : prev.is_active,
                        };
                        if (user?.id) {
                            writeCachedProfile(user.id, updated);
                        }
                        return updated;
                    });
                }
            )
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [profile?.id, user?.id]);

    return (
        <AuthContext.Provider value={{ user, profile, availableProfiles, loading, needsPasswordChange, signIn, signOut, switchProfile, refreshAuthSession }}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth() {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
}

export { checkUserPermission } from '@/lib/auth/permissionUtils';
