import type { Metadata } from 'next';
import { Inter, Outfit } from 'next/font/google';
import "./globals.css";
import ClientLayout from '@/components/ClientLayout';
import { getAppSettings, getVisibleProducts } from '@/lib/data';
import { buildStorefrontRuntimeConfig, DEFAULT_STOREFRONT_CONFIG } from '@/lib/storefront/storefrontEngine';

const inter = Inter({ 
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const outfit = Outfit({ 
  subsets: ['latin'],
  variable: '--font-outfit',
  display: 'swap',
});

const CANONICAL_SITE_TITLE = 'Frutas y Verduras Frescas en Bogotá y Sabana | FruFresco B2B y Hogar';
const CANONICAL_SITE_DESCRIPTION =
  'Abastecimiento de frutas, verduras y alimentos frescos directo del campo para restaurantes, hoteles, casinos y hogares en Bogotá y Sabana.';

export const metadata: Metadata = {
  metadataBase: new URL('https://frufresco.co'),
  manifest: '/manifest.json',
  alternates: { canonical: '/' },
  title: CANONICAL_SITE_TITLE,
  description: CANONICAL_SITE_DESCRIPTION,
  openGraph: {
    title: CANONICAL_SITE_TITLE,
    description: CANONICAL_SITE_DESCRIPTION,
    url: 'https://frufresco.co',
    siteName: 'FruFresco',
    locale: 'es_CO',
    type: 'website',
    images: [{ url: '/og-whatsapp.jpg?v=2', width: 1200, height: 630, type: 'image/jpeg', alt: 'FruFresco — Frutas y verduras frescas del campo a la ciudad' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: CANONICAL_SITE_TITLE,
    description: CANONICAL_SITE_DESCRIPTION,
    images: ['/og-whatsapp.jpg?v=2'],
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let initialStorefrontConfig = DEFAULT_STOREFRONT_CONFIG;
  try {
    const [settingsRows, visibleProducts] = await Promise.all([
      getAppSettings(),
      getVisibleProducts(),
    ]);
    initialStorefrontConfig = buildStorefrontRuntimeConfig(settingsRows || [], visibleProducts || []);
  } catch (err) {
    console.warn('RootLayout storefront config fallback active:', err);
  }

  return (
    <html lang="es" suppressHydrationWarning data-scroll-behavior="smooth">
      <head>
        <style dangerouslySetInnerHTML={{ __html: `
          #nextjs-portal, 
          [data-nextjs-dialog-overlay], 
          #__next-prerender-indicator,
          .nextjs-toast-errors-parent { 
            display: none !important; 
            visibility: hidden !important; 
            pointer-events: none !important; 
          }
        `}} />
        <script dangerouslySetInnerHTML={{ __html: `
          // 0. Los kioscos en /display/* (ej. Biometría) conservan su token de estación en localStorage y no deben redirigirse a /login
          const isDisplayKiosk = () => typeof window !== 'undefined' && window.location.pathname.startsWith('/display/');

          // 1. Detección proactiva de sesión corrupta
          try {
            if (!isDisplayKiosk() && (
                localStorage.getItem('sb-csqurhdykbalvlnpowcz-auth-token') === 'undefined' || 
                localStorage.getItem('supabase.auth.token') === 'undefined')) {
              localStorage.clear();
            }
          } catch {}

          const isAuthError = (e) => {
            const msg = String(e?.message || e?.reason?.message || e || '').toLowerCase();
            return msg.includes('refresh token') || msg.includes('invalid refresh token') || msg.includes('jwt expired') || msg.includes('token expired') || msg.includes('jwt');
          };

          const isAbort = (e) => {
            const msg = String(e?.message || e?.reason?.message || e || '').toLowerCase();
            return msg.includes('abort') || msg.includes('signal') || msg.includes('cancel');
          };

          window.addEventListener('unhandledrejection', (e) => {
            if (!isDisplayKiosk() && isAuthError(e.reason)) {
              console.warn('Error de Sesión - Reiniciando...');
              try { localStorage.clear(); } catch {}
              window.location.href = '/login?error=reset';
              return;
            }
            if (isAbort(e.reason)) e.stopImmediatePropagation();
          }, true);

          window.addEventListener('error', (e) => {
            if (!isDisplayKiosk() && (isAuthError(e.error) || isAuthError(e.message))) {
              try { localStorage.clear(); } catch {}
              window.location.href = '/login?error=reset';
              return;
            }
          }, true);
        `}} />

      </head>
      <body className={`${inter.variable} ${outfit.variable}`} style={{ fontFamily: 'var(--font-inter), sans-serif' }} suppressHydrationWarning>
        <ClientLayout initialStorefrontConfig={initialStorefrontConfig}>
          {children}
        </ClientLayout>
      </body>
    </html>
  );
}
