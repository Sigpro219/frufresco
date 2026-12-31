import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
    title: 'Biometría Planta | FruFresco',
    description: 'Kiosco PWA de asistencia facial y QR para colaboradores FruFresco',
    manifest: '/manifest-biometria.json',
    icons: {
        apple: '/icons/icon-192.png',
    },
    appleWebApp: {
        capable: true,
        statusBarStyle: 'black-translucent',
        title: 'Biometría',
    },
};

export const viewport: Viewport = {
    themeColor: '#0D7A57',
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
};

export default function BiometriaKioskLayout({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
}
