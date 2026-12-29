'use client';

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSearchParams, usePathname } from 'next/navigation';
import { translations, Locale } from '../lib/translations';
import { B2B_SUPPORT_WHATSAPP_E164 } from '../lib/constants';

import { ClipboardList, Truck, Clock, Headphones, Building2, PhoneCall, Sparkles, CalendarClock, BookmarkCheck } from 'lucide-react';
import { parseStoreVacationConfig, resolveEffectiveStoreStatus, StoreVacationConfig, calculateStandardMinDeliveryDate, addDaysISO } from '../lib/colombianHolidays';

function formatSpanishDate(dateVal: string | Date): string {
    let d: Date;
    if (typeof dateVal === 'string') {
        const parts = dateVal.split('-');
        if (parts.length === 3) {
            d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        } else {
            d = new Date(dateVal);
        }
    } else {
        d = dateVal;
    }
    const days = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
    const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
    return `${days[d.getDay()]} ${d.getDate()} de ${months[d.getMonth()]}`;
}

export default function GlobalBanner() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const locale = (searchParams.get('lang') === 'en' ? 'en' : 'es') as Locale;
  const t = translations[locale];
  const [bannerText, setBannerText] = useState<string | null>(null);
  const [customDeliveryDate, setCustomDeliveryDate] = useState<string | null>(null);
  const [cutoffEnabled, setCutoffEnabled] = useState(false);
  const [cutoffHourPublic, setCutoffHourPublic] = useState(17);
  const [storeStatus, setStoreStatus] = useState<'open' | 'vacation_preorder' | 'closed'>('open');
  const [vacationConfig, setVacationConfig] = useState<StoreVacationConfig | null>(null);
  const [allowSundays, setAllowSundays] = useState(false);
  const [allowHolidays, setAllowHolidays] = useState(false);

  const [messageIndex, setMessageIndex] = useState(0);
  const [fadeState, setFadeState] = useState(true);

  const isCheckout = pathname === '/checkout';
  const isB2B = pathname?.startsWith('/b2b');
  const [b2bBannerEl, setB2bBannerEl] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isB2B || !b2bBannerEl) {
      document.documentElement.style.removeProperty('--b2b-banner-height');
      return;
    }
    const updateHeight = () => {
      document.documentElement.style.setProperty('--b2b-banner-height', `${b2bBannerEl.offsetHeight}px`);
    };
    updateHeight();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateHeight);
      observer.observe(b2bBannerEl);
    }
    window.addEventListener('resize', updateHeight);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateHeight);
      document.documentElement.style.removeProperty('--b2b-banner-height');
    };
  }, [isB2B, b2bBannerEl]);

  useEffect(() => {
    let isMounted = true;
    async function fetchBanner() {
      try {
        const { data } = await supabase
          .from('app_settings')
          .select('key, value')
          .in('key', [
            locale === 'en' ? 'global_banner_en' : 'global_banner',
            'enable_cutoff_rules',
            'cutoff_hour_public',
            'store_status',
            'store_vacation_config',
            'allow_sunday_deliveries',
            'allow_holiday_deliveries'
          ]); 
        
        if (!isMounted) return;

        if (data) {
          data.forEach(s => {
            if (s.key === 'enable_cutoff_rules') {
              setCutoffEnabled(s.value === 'true');
            }
            if (s.key === 'cutoff_hour_public') {
              const parsed = parseInt(s.value, 10);
              if (!isNaN(parsed) && parsed > 0) setCutoffHourPublic(parsed);
            }
            if (s.key === 'store_status') {
              if (s.value === 'closed' || s.value === 'vacation_preorder' || s.value === 'open') {
                setStoreStatus(s.value);
              }
            }
            if (s.key === 'store_vacation_config') {
              setVacationConfig(parseStoreVacationConfig(s.value));
            }
            if (s.key === 'allow_sunday_deliveries') {
              setAllowSundays(s.value === 'true');
            }
            if (s.key === 'allow_holiday_deliveries') {
              setAllowHolidays(s.value === 'true');
            }
            if (s.key === (locale === 'en' ? 'global_banner_en' : 'global_banner')) {
              let text = s.value;
              if (text) text = text.replace(/Logistic\s*Pro/gi, 'FruFresco');
              setBannerText(text || t.bannerText);
            }
          });
        } else {
          setBannerText(t.bannerText);
        }
      } catch (err: unknown) {
        if (!isMounted) return;
        setBannerText(t.bannerText);
      }
    }
    fetchBanner();
    return () => { isMounted = false; };
  }, [locale]);

  useEffect(() => {
    if (!isCheckout && !isB2B) return;
    if (isCheckout) {
      const checkDate = () => {
        const stored = localStorage.getItem('checkout_selected_delivery_date');
        setCustomDeliveryDate(stored || null);
      };
      checkDate();
      window.addEventListener('storage', checkDate);
    }

    const interval = setInterval(() => {
      setFadeState(false);
      setTimeout(() => {
        setMessageIndex(prev => (prev + 1) % (isB2B ? 4 : 2));
        setFadeState(true);
      }, 300);
    }, 6000);

    return () => {
      if (isCheckout) window.removeEventListener('storage', () => {});
      clearInterval(interval);
    };
  }, [pathname]);

  const { effectiveStatus, isVacationRecessActive } = resolveEffectiveStoreStatus(storeStatus, vacationConfig);

  // OVERRIDE 1: TIENDA CERRADA TEMPORALMENTE (MODO VITRINA / CARRITO GUARDADO - CERO WHATSAPP)
  if (effectiveStatus === 'closed') {
    const returnDayFormatted = vacationConfig?.endDate
      ? formatSpanishDate(addDaysISO(vacationConfig.endDate, 1))
      : null;

    return (
      <div style={{
        position: 'sticky',
        top: 0,
        zIndex: 1100,
        background: 'linear-gradient(90deg, #0F172A 0%, #1E293B 50%, #0F172A 100%)',
        color: '#F8FAFC',
        padding: '0.65rem 1rem',
        fontSize: '0.82rem',
        fontWeight: 600,
        letterSpacing: '0.01em',
        boxShadow: '0 4px 15px rgba(15, 23, 42, 0.35)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '10px',
        flexWrap: 'wrap',
        fontFamily: 'var(--font-outfit), var(--font-inter), sans-serif',
        borderBottom: '1.5px solid #F59E0B'
      }}>
        <span style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          backgroundColor: 'rgba(245, 158, 11, 0.2)',
          border: '1px solid rgba(245, 158, 11, 0.45)',
          padding: '3px 10px',
          borderRadius: '20px',
          color: '#FDE68A',
          fontWeight: 800,
          fontSize: '0.73rem',
          letterSpacing: '0.05em',
          textTransform: 'uppercase'
        }}>
          <Sparkles size={13} strokeWidth={2.2} />
          Planta en Preparación
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#E2E8F0' }}>
          <BookmarkCheck size={14} style={{ color: '#38BDF8', flexShrink: 0 }} />
          <span>
            {vacationConfig?.customMessage || 'Estamos renovando inventario fresco directo del campo.'}{' '}
            <b>Puedes explorar el catálogo y guardar tu carrito</b>
            {returnDayFormatted ? (
              <> — Reabrimos toma de pedidos el <b>{returnDayFormatted} ({vacationConfig?.reopenTime || '06:00 AM'})</b>.</>
            ) : (
              <> para nuestra próxima apertura ({vacationConfig?.reopenTime || '06:00 AM'}).</>
            )}
          </span>
        </span>
      </div>
    );
  }

  // OVERRIDE 2: MODO PREVENTA / RECESO OPERATIVO ACTIVO (SEMANA SANTA / VACACIONES - CERO WHATSAPP)
  if (effectiveStatus === 'vacation_preorder' || isVacationRecessActive) {
    const nextValidDate = calculateStandardMinDeliveryDate(
      cutoffEnabled,
      cutoffHourPublic,
      allowSundays,
      allowHolidays,
      vacationConfig
    );
    const formattedReturnDelivery = formatSpanishDate(nextValidDate);

    if (effectiveStatus === 'vacation_preorder') {
      return (
        <div
          style={{
          position: 'sticky',
          top: 0,
          zIndex: 1100,
          background: 'linear-gradient(90deg, #064E3B 0%, #047857 50%, #064E3B 100%)',
          color: '#FFFFFF',
          padding: '0.65rem 1rem',
          fontSize: '0.82rem',
          fontWeight: 600,
          letterSpacing: '0.01em',
          boxShadow: '0 4px 15px rgba(6, 78, 59, 0.3)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '10px',
          flexWrap: 'wrap',
          fontFamily: 'var(--font-outfit), var(--font-inter), sans-serif',
          borderBottom: '1.5px solid #34D399'
        }}>
          <span style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            backgroundColor: 'rgba(254, 240, 138, 0.2)',
            border: '1px solid rgba(254, 240, 138, 0.5)',
            padding: '3px 10px',
            borderRadius: '20px',
            color: '#FEF08A',
            fontWeight: 900,
            fontSize: '0.73rem',
            letterSpacing: '0.05em',
            textTransform: 'uppercase'
          }}>
            <CalendarClock size={13} strokeWidth={2.2} />
            Preventa Activa · {vacationConfig?.reasonTitle || 'Receso Operativo'}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#ECFDF5' }}>
            <Truck size={14} style={{ color: '#A7F3D0', flexShrink: 0 }} />
            <span>
              {vacationConfig?.customMessage ? (
                <>{vacationConfig.customMessage} — Próxima ruta garantizada: <b>{formattedReturnDelivery}</b>.</>
              ) : (
                <>Tienda abierta 24/7 en preventa: Agenda tu pedido hoy y recíbelo con <b>Prioridad #1 de Abastecimiento</b> el <b>{formattedReturnDelivery}</b>.</>
              )}
            </span>
          </span>
        </div>
      );
    }
  }

  // MODE B2B INSTITUCIONAL (ROTADOR FADE POSITIVO CON HORA DE CORTE DINÁMICA)
  if (isB2B) {
    const isEn = locale === 'en';
    const formatCutoffHour = (hour: number, english: boolean): string => {
      const normalized = Number.isFinite(hour) ? Math.max(0, Math.min(23, Math.floor(hour))) : 17;
      if (normalized === 0) return english ? '12:00 a.m.' : '12:00 a. m.';
      if (normalized < 12) return `${normalized}:00 ${english ? 'a.m.' : 'a. m.'}`;
      if (normalized === 12) return english ? '12:00 p.m.' : '12:00 p. m.';
      return `${normalized - 12}:00 ${english ? 'p.m.' : 'p. m.'}`;
    };
    const cutoffLabel = formatCutoffHour(cutoffHourPublic, isEn);

    const messages = isEn ? [
      {
        tag: 'Order cutoff',
        color: '#FDE047',
        icon: <Clock size={14} strokeWidth={2.2} style={{ color: '#FDE047', flexShrink: 0 }} />,
        text: `Confirm before ${cutoffLabel} to schedule your delivery for tomorrow morning.`
      },
      {
        tag: 'Time saver',
        color: '#6EE7B7',
        icon: <Sparkles size={14} strokeWidth={2.2} style={{ color: '#6EE7B7', flexShrink: 0 }} />,
        text: 'Load your last order in one click with Repeat Order and adjust only what you need.'
      },
      {
        tag: 'Guaranteed quality',
        color: '#FEF08A',
        icon: <BookmarkCheck size={14} strokeWidth={2.2} style={{ color: '#FEF08A', flexShrink: 0 }} />,
        text: 'Early-morning selected harvest with weight and quality inspection at the dock.'
      },
      {
        tag: 'Direct support',
        color: '#93C5FD',
        icon: <Headphones size={14} strokeWidth={2.2} style={{ color: '#93C5FD', flexShrink: 0 }} />,
        text: 'Need an off-agreement item or branch assistance? Reach out via B2B Support.'
      }
    ] : [
      {
        tag: 'Corte de ruta',
        color: '#FDE047',
        icon: <Clock size={14} strokeWidth={2.2} style={{ color: '#FDE047', flexShrink: 0 }} />,
        text: `Confirma antes de las ${cutoffLabel} para programar tu entrega mañana a primera hora.`
      },
      {
        tag: 'Ahorro de tiempo',
        color: '#6EE7B7',
        icon: <Sparkles size={14} strokeWidth={2.2} style={{ color: '#6EE7B7', flexShrink: 0 }} />,
        text: 'Carga tu último pedido en un clic con Repetir Pedido y ajusta solo lo necesario.'
      },
      {
        tag: 'Calidad garantizada',
        color: '#FEF08A',
        icon: <BookmarkCheck size={14} strokeWidth={2.2} style={{ color: '#FEF08A', flexShrink: 0 }} />,
        text: 'Cosecha seleccionada de madrugada con verificación de peso y calidad en muelle.'
      },
      {
        tag: 'Atención directa',
        color: '#93C5FD',
        icon: <Headphones size={14} strokeWidth={2.2} style={{ color: '#93C5FD', flexShrink: 0 }} />,
        text: '¿Necesitas un producto fuera de convenio o soporte en tu sede? Usa Soporte B2B.'
      }
    ];

    const activeMessage = messages[messageIndex % messages.length];

    return (
      <>
        <style dangerouslySetInnerHTML={{ __html: `
          @media (max-width: 640px) {
            .b2b-banner-badge-text {
              display: none;
            }
          }
        `}} />

        <div
          ref={setB2bBannerEl}
          style={{
          position: 'sticky',
          top: 0,
          zIndex: 1100,
          background: 'linear-gradient(90deg, #044E38 0%, #065F46 45%, #044E38 100%)',
          color: '#FFFFFF',
          padding: '0.55rem 0.75rem',
          fontSize: '0.82rem',
          fontWeight: '600',
          letterSpacing: '0.01em',
          boxShadow: '0 4px 15px rgba(4, 78, 56, 0.35)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.65rem',
          fontFamily: 'var(--font-outfit), var(--font-inter), sans-serif',
          borderBottom: '1.5px solid #10B981',
          overflow: 'hidden',
          maxWidth: '100vw'
        }}>
          {/* Left Static Badge */}
          <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0, zIndex: 2 }}>
            <span style={{ 
              display: 'inline-flex', 
              alignItems: 'center', 
              gap: '6px', 
              backgroundColor: 'rgba(16, 185, 129, 0.25)',
              border: '1px solid rgba(52, 211, 153, 0.45)',
              padding: '4px 10px', 
              borderRadius: '20px', 
              color: '#FEF08A', 
              fontWeight: '900', 
              fontSize: '0.73rem',
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              boxShadow: '0 0 12px rgba(16, 185, 129, 0.25)',
              backdropFilter: 'blur(4px)'
            }}>
              <Building2 size={13} strokeWidth={2.2} />
              <span className="b2b-banner-badge-text">{isEn ? 'Institutional Portal' : 'Portal Institucional'}</span>
            </span>
          </div>

          {/* Center Soft-Fade Rotator */}
          <button
            type="button"
            onClick={() => {
              setFadeState(false);
              setTimeout(() => {
                setMessageIndex(prev => (prev + 1) % messages.length);
                setFadeState(true);
              }, 150);
            }}
            title={isEn ? 'Click to view next tip' : 'Clic para ver el siguiente aviso'}
            style={{
              flex: 1,
              minWidth: 0,
              background: 'transparent',
              border: 'none',
              padding: '0 0.5rem',
              color: 'inherit',
              fontFamily: 'inherit',
              fontSize: 'inherit',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              opacity: fadeState ? 1 : 0,
              transition: 'opacity 0.3s ease',
              textAlign: 'center',
              overflow: 'hidden',
            }}
          >
            {activeMessage.icon}
            <span
              style={{
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              <strong style={{ color: activeMessage.color, fontWeight: 800 }}>
                {activeMessage.tag} ·{' '}
              </strong>
              <span style={{ color: '#F8FAFC', fontWeight: 500 }}>
                {activeMessage.text}
              </span>
            </span>
          </button>

          {/* Right Static Action Chip */}
          <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0, zIndex: 2 }}>
            <a 
              href={`https://wa.me/${B2B_SUPPORT_WHATSAPP_E164}?text=Hola%20Servicio%20al%20Cliente%20FruFresco%20B2B,%20requiero%20asistencia%20institucional`} 
              target="_blank" 
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                backgroundColor: 'rgba(255, 255, 255, 0.16)',
                color: '#FFFFFF',
                textDecoration: 'none',
                fontSize: '0.75rem',
                fontWeight: '800',
                padding: '4px 12px',
                borderRadius: '8px',
                border: '1px solid rgba(255, 255, 255, 0.3)',
                boxShadow: '0 2px 6px rgba(0,0,0,0.1)',
                backdropFilter: 'blur(4px)',
                whiteSpace: 'nowrap'
              }}
            >
              <Headphones size={14} strokeWidth={2.2} /> {isEn ? 'B2B Support' : 'Soporte B2B'}
            </a>
          </div>
        </div>
      </>
    );
  }

  if (isCheckout) {
    // Calculate Bogota hour (UTC-5)
    const now = new Date();
    const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
    const bogotaNow = new Date(utc + (3600000 * -5));
    const currentHour = bogotaNow.getHours();
    const isAfterCutoff = cutoffEnabled && currentHour >= cutoffHourPublic;

    const daysToAdd = isAfterCutoff ? 2 : 1;
    const defaultTargetDate = new Date(bogotaNow);
    defaultTargetDate.setDate(defaultTargetDate.getDate() + daysToAdd);
    const formattedDefaultDate = formatSpanishDate(defaultTargetDate);

    return (
      <div style={{
        background: 'linear-gradient(90deg, #044E38 0%, #0D7A57 50%, #056848 100%)',
        color: '#FFFFFF',
        textAlign: 'center',
        padding: '0.65rem 1rem',
        fontSize: '0.85rem',
        fontWeight: '700',
        letterSpacing: '0.02em',
        boxShadow: '0 2px 10px rgba(13, 122, 87, 0.25)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '10px',
        flexWrap: 'wrap',
        fontFamily: 'var(--font-outfit), var(--font-inter), sans-serif',
        borderBottom: '1px solid rgba(255, 255, 255, 0.15)'
      }}>
        <span style={{ 
          display: 'inline-flex', 
          alignItems: 'center', 
          gap: '6px', 
          backgroundColor: 'rgba(255, 255, 255, 0.18)', 
          padding: '3px 10px', 
          borderRadius: '20px', 
          color: '#FEF08A', 
          fontWeight: '900', 
          fontSize: '0.75rem',
          letterSpacing: '0.05em'
        }}>
          <Truck size={14} strokeWidth={2.5} />
          ENTREGAS HOGAR
        </span>
        <div style={{ 
          display: 'inline-flex', 
          alignItems: 'center', 
          gap: '6px',
          opacity: fadeState ? 1 : 0,
          transform: fadeState ? 'translateY(0)' : 'translateY(-3px)',
          transition: 'all 0.3s ease-in-out'
        }}>
          {messageIndex === 0 ? (
            <>
              <Clock size={14} strokeWidth={2} style={{ color: '#A7F3D0' }} />
              <span>
                {customDeliveryDate ? (
                  <>Tu pedido llegará el <b>{formatSpanishDate(customDeliveryDate)}</b> de <b>8:00 a.m. a 5:00 p.m.</b></>
                ) : cutoffEnabled && !isAfterCutoff ? (
                  <>¡Pide antes de las <b>5:00 p.m.</b> y recibe <b>MAÑANA ({formattedDefaultDate})</b> de <b>8:00 a.m. a 5:00 p.m.</b>!</>
                ) : cutoffEnabled && isAfterCutoff ? (
                  <>Corte de las 5:00 p.m. cerrado: Tu pedido llegará <b>PASADO MAÑANA ({formattedDefaultDate})</b> de <b>8:00 a.m. a 5:00 p.m.</b></>
                ) : (
                  <>Tu pedido llegará <b>MAÑANA ({formattedDefaultDate})</b> de <b>8:00 a.m. a 5:00 p.m.</b></>
                )}
              </span>
            </>
          ) : (
            <>
              <PhoneCall size={14} strokeWidth={2} style={{ color: '#FEF08A' }} />
              <span>
                Nos pondremos en contacto contigo <b>1 hora antes</b> de la entrega de tu pedido.
              </span>
            </>
          )}
        </div>
      </div>
    );
  }

  if (!bannerText) return null;

  return (
    <div style={{
      backgroundColor: '#0a1a0f',
      color: 'rgba(255, 255, 255, 0.95)',
      textAlign: 'center',
      padding: '0.7rem',
      fontSize: '0.85rem',
      fontWeight: '600',
      letterSpacing: '0.04em',
      borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
      fontFamily: 'var(--font-inter), sans-serif'
    }}>
      {bannerText}
    </div>
  );
}
