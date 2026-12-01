'use client';

import { useState, useEffect } from 'react';
import { ArrowUp } from 'lucide-react';
import { useCart } from '@/lib/cartContext';

export default function ScrollToTopButton() {
    const { totalItems } = useCart();
    const [visible, setVisible] = useState(false);
    const [hovered, setHovered] = useState(false);

    useEffect(() => {
        const handleScroll = () => {
            setVisible(window.scrollY > 500);
        };

        handleScroll();
        window.addEventListener('scroll', handleScroll, { passive: true });
        return () => window.removeEventListener('scroll', handleScroll);
    }, []);

    const handleScrollTop = () => {
        const prefersReduced =
            typeof window !== 'undefined' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({
            top: 0,
            behavior: prefersReduced ? 'auto' : 'smooth',
        });
    };

    return (
        <button
            type="button"
            onClick={handleScrollTop}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            aria-label="Volver arriba"
            title="Volver arriba"
            style={{
                position: 'fixed',
                right: '24px',
                bottom: totalItems > 0 ? '92px' : '24px',
                zIndex: 45,
                width: '46px',
                height: '46px',
                borderRadius: '9999px',
                backgroundColor: hovered ? '#0B4F3A' : '#FFFFFF',
                color: hovered ? '#FFFFFF' : '#0B4F3A',
                border: hovered ? '1px solid #0B4F3A' : '1px solid #D9E2DC',
                boxShadow: '0 8px 24px rgba(11, 79, 58, 0.14)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                opacity: visible ? 1 : 0,
                transform: visible ? 'translateY(0)' : 'translateY(12px)',
                pointerEvents: visible ? 'auto' : 'none',
                transition: 'opacity 0.2s ease, transform 0.2s ease, background-color 0.15s ease, color 0.15s ease, bottom 0.2s ease',
            }}
        >
            <ArrowUp size={20} strokeWidth={2.25} />
        </button>
    );
}
