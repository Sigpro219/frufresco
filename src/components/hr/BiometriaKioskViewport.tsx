'use client';

import React from 'react';
import { CameraOff, Eye, Sun } from 'lucide-react';

interface BiometriaKioskViewportProps {
    videoRef: React.RefObject<HTMLVideoElement | null>;
    canvasRef: React.RefObject<HTMLCanvasElement | null>;
    cameraReady: boolean;
}

export default function BiometriaKioskViewport({
    videoRef,
    canvasRef,
    cameraReady,
}: BiometriaKioskViewportProps) {
    return (
        <div
            style={{
                position: 'relative',
                flex: '0 0 auto',
                height: 'clamp(250px, 36dvh, 320px)',
                margin: '0.25rem 0',
                borderRadius: '16px',
                overflow: 'hidden',
                backgroundColor: '#022C22',
                border: '2px solid #10B981',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
            }}
        >
            <div
                style={{
                    position: 'absolute',
                    top: '8px',
                    left: '8px',
                    right: '8px',
                    zIndex: 10,
                    backgroundColor: '#022C22',
                    border: '1px solid #34D399',
                    borderRadius: '10px',
                    padding: '7px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    color: '#FFFFFF',
                    fontSize: '0.75rem',
                    fontWeight: 800,
                    textAlign: 'center',
                }}
            >
                <Sun size={14} color="#FDE68A" style={{ flexShrink: 0 }} />
                <span>Retire gorra, cofia y tapabocas · Mire de frente a la luz</span>
            </div>

            <video
                ref={videoRef}
                playsInline
                muted
                style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)', display: cameraReady ? 'block' : 'none' }}
            />
            <canvas ref={canvasRef} style={{ display: 'none' }} />

            {cameraReady && (
                <div
                    style={{
                        position: 'absolute',
                        height: '62%',
                        width: 'auto',
                        aspectRatio: '3 / 4',
                        borderRadius: '50%',
                        border: '3px dashed rgba(167, 243, 208, 0.92)',
                        pointerEvents: 'none',
                    }}
                />
            )}

            <div
                style={{
                    position: 'absolute',
                    bottom: '10px',
                    left: '50%',
                    transform: 'translateX(-50%)',
                    zIndex: 10,
                    backgroundColor: 'rgba(2, 44, 34, 0.92)',
                    border: '1px solid #34D399',
                    borderRadius: '999px',
                    padding: '5px 14px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    color: '#FFFFFF',
                    fontSize: '0.72rem',
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                    pointerEvents: 'none',
                }}
            >
                <Eye size={13} color="#6EE7B7" />
                <span>Centra tu rostro en el óvalo</span>
            </div>

            {!cameraReady && (
                <div
                    style={{
                        position: 'absolute',
                        zIndex: 8,
                        inset: '46px 16px 46px 16px',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '10px',
                        textAlign: 'center',
                        padding: '1.25rem',
                        borderRadius: '12px',
                        backgroundColor: 'rgba(2, 44, 34, 0.96)',
                        color: '#FFFFFF',
                    }}
                >
                    <CameraOff size={32} color="#FDE68A" />
                    <div style={{ fontSize: '0.88rem', fontWeight: 800, maxWidth: '280px', lineHeight: 1.4 }}>
                        Cámara frontal no detectada o sin permiso.
                    </div>
                    <div style={{ fontSize: '0.78rem', color: '#E2E8F0', maxWidth: '280px', lineHeight: 1.4 }}>
                        Habilita la cámara o usa el botón QR / Cédula abajo.
                    </div>
                </div>
            )}
        </div>
    );
}