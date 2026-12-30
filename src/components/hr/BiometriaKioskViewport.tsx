'use client';

import React from 'react';
import { Eye, Sun } from 'lucide-react';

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
                flex: 1,
                margin: '0.6rem 0',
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
                    backgroundColor: 'rgba(2, 44, 34, 0.92)',
                    border: '1px solid #34D399',
                    borderRadius: '10px',
                    padding: '6px 10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    color: '#ECFDF5',
                    fontSize: '0.72rem',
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
                style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }}
            />
            <canvas ref={canvasRef} style={{ display: 'none' }} />

            <div
                style={{
                    position: 'absolute',
                    width: '64%',
                    aspectRatio: '3 / 4',
                    borderRadius: '50%',
                    border: '3px dashed rgba(167, 243, 208, 0.88)',
                    pointerEvents: 'none',
                }}
            />

            <div
                style={{
                    position: 'absolute',
                    bottom: '10px',
                    left: '50%',
                    transform: 'translateX(-50%)',
                    zIndex: 10,
                    backgroundColor: 'rgba(2, 44, 34, 0.9)',
                    border: '1px solid #10B981',
                    borderRadius: '999px',
                    padding: '4px 12px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    color: '#D1FAE5',
                    fontSize: '0.7rem',
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                    pointerEvents: 'none',
                }}
            >
                <Eye size={12} color="#6EE7B7" />
                <span>Centra tu rostro en el óvalo</span>
            </div>

            {!cameraReady && (
                <div
                    style={{
                        position: 'absolute',
                        textAlign: 'center',
                        padding: '1rem',
                        fontSize: '0.85rem',
                        color: '#A7F3D0',
                    }}
                >
                    Cámara frontal no disponible — usa el botón QR / Cédula abajo.
                </div>
            )}
        </div>
    );
}
