import type { Metadata } from 'next';

export const metadata: Metadata = {
    title: 'Biometría Planta | FruFresco',
    description: 'Kiosco PWA de asistencia facial y QR para colaboradores FruFresco',
    manifest: '/manifest-biometria.json',
};

export default function BiometriaKioskLayout({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
}
