'use client';

import { useCallback, useEffect, useState } from 'react';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
}

export function useOpsPushSubscription() {
    const [permissionState, setPermissionState] = useState<'default' | 'granted' | 'denied' | 'unsupported'>('default');
    const [activating, setActivating] = useState(false);

    useEffect(() => {
        if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
            setPermissionState('unsupported');
            return;
        }
        setPermissionState(Notification.permission);
    }, []);

    const activatePush = useCallback(async (): Promise<{ ok: boolean; permission: string }> => {
        if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
            return { ok: false, permission: 'unsupported' };
        }
        setActivating(true);
        try {
            const reg = await navigator.serviceWorker.register('/sw.js');
            let perm: NotificationPermission =
                'Notification' in window ? Notification.permission : 'denied';
            if ('Notification' in window && perm === 'default') {
                perm = await Notification.requestPermission();
            }
            setPermissionState(perm);

            const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
            if (vapidPublicKey && 'PushManager' in window && perm === 'granted') {
                let sub = await reg.pushManager.getSubscription();
                if (!sub) {
                    sub = await reg.pushManager.subscribe({
                        userVisibleOnly: true,
                        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as unknown as BufferSource,
                    });
                }
                await fetch('/api/ops/push/subscribe', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ subscription: sub.toJSON() }),
                });
                return { ok: true, permission: perm };
            }
            return { ok: perm === 'granted', permission: perm };
        } catch (err) {
            console.warn('[useOpsPushSubscription] Error suscribiendo Web Push:', err);
            return { ok: false, permission: permissionState };
        } finally {
            setActivating(false);
        }
    }, [permissionState]);

    return { permissionState, activating, activatePush };
}
