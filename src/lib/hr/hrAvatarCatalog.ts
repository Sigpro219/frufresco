export type HrAvatarPreset =
    | 'm_01'
    | 'm_02'
    | 'm_03'
    | 'm_04'
    | 'f_01'
    | 'f_02'
    | 'f_03'
    | 'f_04'
    | 'neutral_01';

export const HR_AVATAR_PRESET_VALUES: readonly HrAvatarPreset[] = [
    'm_01',
    'm_02',
    'm_03',
    'm_04',
    'f_01',
    'f_02',
    'f_03',
    'f_04',
    'neutral_01',
] as const;

export interface HrAvatarPresetOption {
    id: HrAvatarPreset;
    label: string;
    group: 'masculino' | 'femenino' | 'corporativo';
    src: string;
}

export const HR_AVATAR_PRESETS: readonly HrAvatarPresetOption[] = [
    { id: 'm_01', label: 'Opción A1', group: 'masculino', src: '/avatars/m_01.jpg' },
    { id: 'm_02', label: 'Opción A2', group: 'masculino', src: '/avatars/m_02.jpg' },
    { id: 'm_03', label: 'Opción A3', group: 'masculino', src: '/avatars/m_03.jpg' },
    { id: 'm_04', label: 'Opción A4', group: 'masculino', src: '/avatars/m_04.jpg' },
    { id: 'f_01', label: 'Opción B1', group: 'femenino', src: '/avatars/f_01.jpg' },
    { id: 'f_02', label: 'Opción B2', group: 'femenino', src: '/avatars/f_02.jpg' },
    { id: 'f_03', label: 'Opción B3', group: 'femenino', src: '/avatars/f_03.jpg' },
    { id: 'f_04', label: 'Opción B4', group: 'femenino', src: '/avatars/f_04.jpg' },
    { id: 'neutral_01', label: 'Corporativo', group: 'corporativo', src: '/avatars/neutral_01.jpg' },
] as const;

const AVATAR_SET = new Set<string>(HR_AVATAR_PRESET_VALUES);

export function normalizeAvatarPreset(preset?: string | null): HrAvatarPreset {
    const clean = typeof preset === 'string' ? preset.trim() : '';
    return AVATAR_SET.has(clean) ? (clean as HrAvatarPreset) : 'neutral_01';
}

export function getAvatarPresetSrc(preset?: string | null): string {
    return `/avatars/${normalizeAvatarPreset(preset)}.jpg`;
}

/**
 * Privacidad Nivel 2 (Ley 1581/2012):
 * Pantallas compartidas / kiosco / cumpleaños solo muestran retrato real
 * si `photoDisplayConsent === true` y existe `portraitSignedUrl`.
 */
export function resolvePublicAvatarUrl(input: {
    photoDisplayConsent?: boolean | null;
    portraitSignedUrl?: string | null;
    avatarPreset?: string | null;
}): string {
    if (input.photoDisplayConsent === true && typeof input.portraitSignedUrl === 'string' && input.portraitSignedUrl.trim()) {
        return input.portraitSignedUrl;
    }
    return getAvatarPresetSrc(input.avatarPreset);
}

/**
 * Privacidad Nivel 1 (Ley 1581/2012):
 * Expediente privado TH y Carnet físico corporativo usan el retrato real si existe,
 * o el avatar ilustrado seleccionado como fallback.
 */
export function resolvePrivatePortraitUrl(input: {
    portraitSignedUrl?: string | null;
    avatarPreset?: string | null;
}): string {
    if (typeof input.portraitSignedUrl === 'string' && input.portraitSignedUrl.trim()) {
        return input.portraitSignedUrl;
    }
    return getAvatarPresetSrc(input.avatarPreset);
}
