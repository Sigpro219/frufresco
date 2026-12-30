function loadHumanBrowserScript(): Promise<any> {
    if (typeof window === 'undefined') {
        return Promise.reject(new Error('loadBiometriaHumanModel solo se ejecuta en el navegador.'));
    }
    const win = window as any;
    if (win.Human) return Promise.resolve(win.Human);
    const existing = document.querySelector<HTMLScriptElement>('script[data-human-sdk="1"]');
    if (existing) {
        return new Promise((resolve, reject) => {
            existing.addEventListener('load', () => resolve(win.Human), { once: true });
            existing.addEventListener('error', () => reject(new Error('No se pudo cargar /models/human/human.js')), { once: true });
        });
    }
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/models/human/human.js';
        script.async = true;
        script.dataset.humanSdk = '1';
        script.onload = () => (win.Human ? resolve(win.Human) : reject(new Error('SDK Human no expuso window.Human')));
        script.onerror = () => reject(new Error('No se pudo cargar /models/human/human.js'));
        document.head.appendChild(script);
    });
}

function detectWebglSupport(): boolean {
    if (typeof document === 'undefined') return false;
    try {
        const probe = document.createElement('canvas');
        const gl = (probe.getContext('webgl2') || probe.getContext('webgl')) as WebGLRenderingContext | null;
        if (!gl) return false;
        const ext = gl.getExtension('WEBGL_lose_context');
        ext?.loseContext();
        return true;
    } catch {
        return false;
    }
}

function buildHumanConfig(backend: 'webgl' | 'cpu') {
    return {
        modelBasePath: '/models/human/',
        backend,
        face: {
            enabled: true,
            detector: { enabled: true, maxDetected: 2 },
            mesh: { enabled: false },
            iris: { enabled: false },
            description: { enabled: true },
            emotion: { enabled: false },
            antispoof: { enabled: true },
            liveness: { enabled: true },
        },
        body: { enabled: false },
        hand: { enabled: false },
        object: { enabled: false },
        gesture: { enabled: false },
    };
}

let cachedHumanPromise: Promise<any> | null = null;

export async function loadBiometriaHumanModel(): Promise<any> {
    if (typeof document === 'undefined') {
        throw new Error('loadBiometriaHumanModel solo se ejecuta en el navegador.');
    }
    if (cachedHumanPromise) return cachedHumanPromise;
    cachedHumanPromise = (async () => {
        const HumanGlobal = await loadHumanBrowserScript();
        const HumanCtor = HumanGlobal?.default || HumanGlobal?.Human || HumanGlobal;
        const primaryBackend: 'webgl' | 'cpu' = detectWebglSupport() ? 'webgl' : 'cpu';
        const human = new HumanCtor(buildHumanConfig(primaryBackend));
        const allowed = new Set(['webgl', 'cpu']);
        const registered: string[] = typeof human.tf?.engine === 'function'
            ? Object.keys(human.tf.engine().registryFactory || {})
            : [];
        for (const name of registered) {
            if (!allowed.has(name)) {
                human.tf?.removeBackend?.(name);
            }
        }
        try {
            await human.tf?.setBackend?.(primaryBackend);
            await human.tf?.ready?.();
            await human.load();
            await human.warmup();
            return human;
        } catch (err) {
            if (primaryBackend === 'cpu') throw err;
            const cpuHuman = new HumanCtor(buildHumanConfig('cpu'));
            await cpuHuman.tf?.setBackend?.('cpu');
            await cpuHuman.tf?.ready?.();
            await cpuHuman.load();
            await cpuHuman.warmup();
            return cpuHuman;
        }
    })().catch((err) => {
        cachedHumanPromise = null;
        throw err;
    });
    return cachedHumanPromise;
}

export function captureVideoWebpBase64(
    video: HTMLVideoElement | null,
    canvas: HTMLCanvasElement | null
): string | undefined {
    if (!video || !canvas || video.readyState < 2) return undefined;
    canvas.width = 360;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(video, 0, 0, 360, 480);
    const dataUrl = canvas.toDataURL('image/webp', 0.65);
    return dataUrl.startsWith('data:image/webp') ? dataUrl : undefined;
}

export function capturePortraitWebpBase64(
    video: HTMLVideoElement | null,
    canvas: HTMLCanvasElement | null
): string | undefined {
    if (!video || !canvas || video.readyState < 2) return undefined;
    canvas.width = 320;
    canvas.height = 400;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(video, 0, 0, 320, 400);
    for (const quality of [0.65, 0.5, 0.35]) {
        const dataUrl = canvas.toDataURL('image/webp', quality);
        if (!dataUrl.startsWith('data:image/webp;base64,')) return undefined;
        const b64 = dataUrl.slice('data:image/webp;base64,'.length);
        const estimatedBytes = Math.ceil((b64.length * 3) / 4);
        if (estimatedBytes > 0 && estimatedBytes <= 81920) {
            return dataUrl;
        }
    }
    return undefined;
}
