import { CorporateBrandConfig } from './types';
import {
    B2B_SUPPORT_PHONE_DISPLAY,
    FRUFRESCO_LEGAL_NAME,
    FRUFRESCO_PORTAL_HOST,
    FRUFRESCO_SUPPORT_EMAIL,
} from '@/lib/constants';

/**
 * Brand Preset: Investments Cortés S.A.S. (FruFresco B2B)
 */
export const INVESTMENTS_CORTES_BRAND: CorporateBrandConfig = {
    companyName: FRUFRESCO_LEGAL_NAME,
    legalId: 'NIT 901.393.217-5',
    taxRegime: 'Régimen Común',
    businessLine: 'Operador Agro-Logístico • FruFresco Institucional',
    logoUrl: '/logo-investments-symbol.png',
    logoHeight: '52px',
    watermarkUrl: '/logo-investments-symbol.png',
    watermarkOpacity: 0.025,
    watermarkRotation: -25,
    watermarkWidth: '320px',
    primaryColor: '#0F172A',
    accentColor: '#0D7A57',
    headquarters: {
        label: 'Contáctanos',
        mobile: B2B_SUPPORT_PHONE_DISPLAY,
        email: FRUFRESCO_SUPPORT_EMAIL,
        website: FRUFRESCO_PORTAL_HOST
    },
    footerLegalNotice: 'Documento Oficial de Operación y Control Logístico • Sistema Integrado FruFresco',
    footerContactLine: `Gestión Pedidos: ${B2B_SUPPORT_PHONE_DISPLAY} • ${FRUFRESCO_SUPPORT_EMAIL} • ${FRUFRESCO_PORTAL_HOST}`
};

/**
 * Brand Preset: Delta CoreTech S.A.S. (Ingeniería de Software & Soluciones B2B)
 */
export const DELTA_CORETECH_BRAND: CorporateBrandConfig = {
    companyName: 'Delta CoreTech S.A.S.',
    legalId: 'NIT 901.888.555-1',
    taxRegime: 'Régimen Común',
    businessLine: 'Soluciones Tecnológicas Industriales • Transformación Digital',
    logoUrl: '/institutional-logo-large.jpg',
    logoHeight: '46px',
    watermarkUrl: '/institutional-logo-large.jpg',
    watermarkOpacity: 0.022,
    watermarkRotation: -28,
    watermarkWidth: '340px',
    primaryColor: '#090D16',
    accentColor: '#2563EB',
    headquarters: {
        label: 'Centro de Desarrollo & Operaciones',
        address: 'Carrera 15 # 88 - 21 Piso 5',
        city: 'Bogotá D.C. • Colombia',
        pbx: 'PBX: (601) 800 9000',
        mobile: 'Móvil: 315 000 0000',
        email: 'contacto@deltacoretech.com',
        website: 'www.deltacoretech.com'
    },
    footerLegalNotice: 'Documento Oficial de Ingeniería & Arquitectura Cloud • Confidencial',
    footerContactLine: 'Soporte Cloud: soporte@deltacoretech.com • Bogotá D.C., Colombia'
};

/**
 * Brand Preset: Ingyemel Mantenimiento (Confiabilidad Industrial ISO 55001)
 */
export const INGYEMEL_BRAND: CorporateBrandConfig = {
    companyName: 'Ingyemel Mantenimiento S.A.S.',
    legalId: 'NIT 900.555.333-2',
    taxRegime: 'Régimen Común',
    businessLine: 'Ingeniería de Confiabilidad • Mantenimiento Electromecánico ISO 55001',
    logoUrl: '/logo.png',
    logoHeight: '48px',
    primaryColor: '#1E293B',
    accentColor: '#D97706',
    headquarters: {
        label: 'Planta de Ingeniería & Diagnóstico',
        address: 'Zona Industrial Montevideo • Calle 17 # 68-30',
        city: 'Bogotá D.C. • Colombia',
        pbx: 'PBX: (601) 420 5000',
        mobile: 'Cel: 312 400 5000',
        email: 'ingenieria@ingyemel.com',
        website: 'www.ingyemel.com'
    },
    footerLegalNotice: 'Gestión de Activos Físicos & Auditoría RCM • Ingyemel Mantenimiento',
    footerContactLine: 'Atención Técnica 24/7: soporte@ingyemel.com • PBX: (601) 420 5000'
};
