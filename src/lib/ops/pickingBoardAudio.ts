export type PickingAlertSoundType = 'truck_ready' | 'team_relay' | 'quality_rejection' | 'test_chime';
export type PickingAudioState = 'running' | 'suspended' | 'uninitialized' | 'unsupported';

let sharedAudioCtx: AudioContext | null = null;

function resolveAudioContextCtor(): typeof AudioContext | null {
    if (typeof window === 'undefined') return null;
    return (
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
        null
    );
}

/**
 * Consulta el estado actual del AudioContext sin instanciarlo ni disparar warnings de Autoplay.
 */
export function getPickingAudioState(): PickingAudioState {
    if (typeof window === 'undefined') return 'unsupported';
    if (!resolveAudioContextCtor()) return 'unsupported';
    if (!sharedAudioCtx) return 'uninitialized';
    return sharedAudioCtx.state === 'running' ? 'running' : 'suspended';
}

/**
 * Debe llamarse únicamente desde un gesto humano (pointerdown/keydown/click)
 * para desbloquear el AudioContext de Chrome/Smart TV.
 */
export async function unlockPickingAudio(): Promise<boolean> {
    try {
        const Ctor = resolveAudioContextCtor();
        if (!Ctor) return false;
        if (!sharedAudioCtx) {
            sharedAudioCtx = new Ctor();
        }
        if (sharedAudioCtx.state === 'suspended') {
            await sharedAudioCtx.resume();
        }
        return sharedAudioCtx.state === 'running';
    } catch {
        return false;
    }
}

function scheduleTone(
    ctx: AudioContext,
    freq: number,
    startOffsetSec: number,
    durationSec: number,
    wave: OscillatorType,
    peakGain: number
) {
    const start = ctx.currentTime + startOffsetSec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peakGain, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(start);
    osc.stop(start + durationSec + 0.02);
}

/**
 * Reproduce una firma acústica corta estilo Andon / Aeropuerto.
 * Si el AudioContext no está en estado 'running', aborta sin encolar osciladores
 * para evitar explosiones diferidas de sonido al primer clic.
 */
export function playPickingChime(type: PickingAlertSoundType): boolean {
    try {
        const ctx = sharedAudioCtx;
        if (!ctx || ctx.state !== 'running') return false;

        if (type === 'truck_ready') {
            scheduleTone(ctx, 523.25, 0.0, 0.16, 'sine', 0.16);
            scheduleTone(ctx, 659.25, 0.13, 0.16, 'sine', 0.16);
            scheduleTone(ctx, 783.99, 0.26, 0.28, 'sine', 0.18);
            return true;
        }

        if (type === 'team_relay') {
            scheduleTone(ctx, 880.0, 0.0, 0.16, 'triangle', 0.15);
            scheduleTone(ctx, 1108.73, 0.14, 0.28, 'triangle', 0.17);
            return true;
        }

        if (type === 'quality_rejection') {
            scheduleTone(ctx, 293.66, 0.0, 0.14, 'triangle', 0.18);
            scheduleTone(ctx, 293.66, 0.18, 0.22, 'triangle', 0.18);
            return true;
        }

        // test_chime
        scheduleTone(ctx, 783.99, 0.0, 0.2, 'sine', 0.14);
        return true;
    } catch {
        return false;
    }
}
