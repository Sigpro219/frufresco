export type PunchType = 'clock_in' | 'lunch_out' | 'lunch_in' | 'clock_out' | 'break_out' | 'break_in';

export interface QueuedPunch {
    client_event_id: string;
    collaborator_id?: string;
    fallback_code?: string;
    punch_type: PunchType;
    captured_at_client: string;
    method: 'face_liveness' | 'qr_fallback' | 'doc_fallback';
    match_score?: number;
    liveness_score?: number;
    evidence_webp_base64?: string;
}

const IDB_NAME = 'frufresco_biometria_queue_v1';
const IDB_STORE = 'pending_punches';

function openQueueDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
                db.createObjectStore(IDB_STORE, { keyPath: 'client_event_id' });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

export async function idbAddPunch(item: QueuedPunch): Promise<void> {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
    db.close();
}

export function sortQueuedPunchesChronologically(items: QueuedPunch[]): QueuedPunch[] {
    return (items || []).slice().sort((a, b) => {
        const msA = Date.parse(a.captured_at_client);
        const msB = Date.parse(b.captured_at_client);
        const safeA = Number.isNaN(msA) ? Number.MAX_SAFE_INTEGER : msA;
        const safeB = Number.isNaN(msB) ? Number.MAX_SAFE_INTEGER : msB;
        if (safeA !== safeB) return safeA - safeB;
        return (a.client_event_id || '').localeCompare(b.client_event_id || '');
    });
}

export async function idbListPunches(): Promise<QueuedPunch[]> {
    const db = await openQueueDb();
    const items = await new Promise<QueuedPunch[]>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => resolve((req.result as QueuedPunch[]) || []);
        req.onerror = () => reject(req.error);
    });
    db.close();
    return sortQueuedPunchesChronologically(items);
}

export async function idbRemovePunch(id: string): Promise<void> {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
    db.close();
}
