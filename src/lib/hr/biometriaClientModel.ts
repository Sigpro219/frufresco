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

export async function loadBiometriaHumanModel(): Promise<any> {
    const HumanGlobal = await loadHumanBrowserScript();
    const HumanCtor = HumanGlobal?.default || HumanGlobal?.Human || HumanGlobal;
    const human = new HumanCtor({
        modelBasePath: '/models/human/',
        backend: 'webgl',
        face: {
            enabled: true,
            detector: { enabled: true, maxDetected: 1 },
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
    });
    await human.load();
    await human.warmup();
    return human;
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
