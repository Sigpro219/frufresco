'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { reportErrorToBlackBox } from '@/lib/telemetry/gembaBlackBox';

export default function GlobalError({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    const [traceCode, setTraceCode] = useState<string | null>(null);

    useEffect(() => {
        const code = reportErrorToBlackBox({
            source: 'global-error',
            severity: 'fatal',
            module: 'app-router',
            error,
            metadata: error?.digest ? { digest: error.digest } : undefined,
        });
        setTraceCode(code);
    }, [error]);

    return (
        <html lang="es">
            <body
                style={{
                    margin: 0,
                    minHeight: '100vh',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: '#0B1120',
                    color: '#F8FAFC',
                    fontFamily: 'system-ui, -apple-system, sans-serif',
                    padding: '1.5rem',
                }}
            >
                <div
                    style={{
                        maxWidth: '440px',
                        width: '100%',
                        backgroundColor: '#111827',
                        border: '1px solid #334155',
                        borderRadius: '14px',
                        padding: '1.75rem',
                        textAlign: 'center',
                    }}
                >
                    <div
                        style={{
                            width: '48px',
                            height: '48px',
                            margin: '0 auto 1rem',
                            borderRadius: '12px',
                            backgroundColor: 'rgba(245, 158, 11, 0.14)',
                            color: '#FBBF24',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}
                    >
                        <AlertTriangle size={24} />
                    </div>
                    <h1 style={{ fontSize: '1.15rem', fontWeight: 700, margin: '0 0 0.5rem' }}>
                        Ocurrió un fallo inesperado
                    </h1>
                    <p style={{ fontSize: '0.88rem', color: '#94A3B8', margin: '0 0 1rem', lineHeight: 1.5 }}>
                        El incidente fue registrado automáticamente en la telemetría del sistema. Puedes reintentar sin perder tu sesión.
                    </p>
                    {traceCode && (
                        <p
                            style={{
                                fontSize: '0.78rem',
                                fontFamily: 'monospace',
                                color: '#FBBF24',
                                backgroundColor: 'rgba(245, 158, 11, 0.1)',
                                border: '1px solid rgba(245, 158, 11, 0.25)',
                                borderRadius: '8px',
                                padding: '0.4rem 0.75rem',
                                margin: '0 0 1.25rem',
                            }}
                        >
                            Reporte código #{traceCode}
                        </p>
                    )}
                    <button
                        type="button"
                        onClick={() => reset()}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            padding: '0.65rem 1.2rem',
                            borderRadius: '10px',
                            border: 'none',
                            backgroundColor: '#10B981',
                            color: '#031810',
                            fontWeight: 700,
                            fontSize: '0.88rem',
                            cursor: 'pointer',
                        }}
                    >
                        <RotateCcw size={16} />
                        Reintentar pantalla
                    </button>
                </div>
            </body>
        </html>
    );
}
