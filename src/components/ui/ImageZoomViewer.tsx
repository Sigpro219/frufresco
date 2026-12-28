'use client';

import React, { useState, useRef, useEffect } from 'react';
import { ZoomIn, ZoomOut, RotateCw, RefreshCw, Maximize2, Minimize2 } from 'lucide-react';

export function isImageFileLike(file?: { name?: string | null; type?: string | null } | null): boolean {
    if (!file) return false;
    const type = String(file.type || '').toLowerCase();
    if (type.startsWith('image/')) return true;
    return /\.(png|jpe?g|webp|gif|bmp)$/i.test(String(file.name || '').trim());
}

export default function ImageZoomViewer({ src, alt }: { src: string; alt: string }) {
    const [scale, setScale] = useState(1);
    const [rotation, setRotation] = useState(0);
    const [position, setPosition] = useState({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
    const [isFullscreen, setIsFullscreen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        setScale(1);
        setRotation(0);
        setPosition({ x: 0, y: 0 });
    }, [src]);

    useEffect(() => {
        if (!isFullscreen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setIsFullscreen(false);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isFullscreen]);

    const handleZoomIn = () => setScale(prev => Math.min(Number((prev + 0.25).toFixed(2)), 4));
    const handleZoomOut = () => setScale(prev => Math.max(Number((prev - 0.25).toFixed(2)), 0.5));
    const handleReset = () => {
        setScale(1);
        setRotation(0);
        setPosition({ x: 0, y: 0 });
    };
    const handleRotate = () => setRotation(prev => (prev + 90) % 360);

    const handleMouseDown = (e: React.MouseEvent) => {
        if (scale > 1 || isFullscreen) {
            e.preventDefault();
            setIsDragging(true);
            setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
        }
    };

    const handleMouseMove = (e: React.MouseEvent) => {
        if (isDragging) {
            e.preventDefault();
            setPosition({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
        }
    };

    const handleMouseUp = () => setIsDragging(false);

    const handleWheel = (e: React.WheelEvent) => {
        e.stopPropagation();
        if (e.deltaY < 0) {
            setScale(prev => Math.min(Number((prev + 0.15).toFixed(2)), 4));
        } else {
            setScale(prev => Math.max(Number((prev - 0.15).toFixed(2)), 0.5));
        }
    };

    const handleDoubleClick = () => {
        if (scale > 1.05) {
            handleReset();
        } else {
            setScale(2);
        }
    };

    return (
        <div
            ref={containerRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
            onWheel={handleWheel}
            onDoubleClick={handleDoubleClick}
            style={{
                position: isFullscreen ? 'fixed' : 'relative',
                top: isFullscreen ? 0 : undefined,
                left: isFullscreen ? 0 : undefined,
                width: isFullscreen ? '100vw' : '100%',
                height: isFullscreen ? '100vh' : '100%',
                zIndex: isFullscreen ? 99999 : 1,
                backgroundColor: '#0F172A',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                cursor: scale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in',
                borderRadius: isFullscreen ? '0' : '8px',
                userSelect: 'none'
            }}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                style={{
                    position: 'absolute',
                    top: '12px',
                    left: '50%',
                    transform: 'translateX(-50%)',
                    zIndex: 20,
                    backgroundColor: 'rgba(15, 23, 42, 0.88)',
                    backdropFilter: 'blur(8px)',
                    border: '1px solid rgba(255, 255, 255, 0.18)',
                    borderRadius: '30px',
                    padding: '5px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
                    color: 'white'
                }}
            >
                <button
                    type="button"
                    onClick={handleZoomOut}
                    title="Alejar (-)"
                    style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}
                >
                    <ZoomOut size={16} />
                </button>

                <span
                    onClick={handleReset}
                    title="Click para restablecer al 100%"
                    style={{ fontSize: '0.76rem', fontWeight: '800', color: '#38BDF8', minWidth: '44px', textAlign: 'center', cursor: 'pointer' }}
                >
                    {Math.round(scale * 100)}%
                </span>

                <button
                    type="button"
                    onClick={handleZoomIn}
                    title="Acercar (+)"
                    style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}
                >
                    <ZoomIn size={16} />
                </button>

                <div style={{ width: '1px', height: '14px', backgroundColor: 'rgba(255, 255, 255, 0.2)' }} />

                <button
                    type="button"
                    onClick={handleRotate}
                    title="Girar 90°"
                    style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}
                >
                    <RotateCw size={15} />
                </button>

                <button
                    type="button"
                    onClick={handleReset}
                    title="Restablecer posición y zoom"
                    style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}
                >
                    <RefreshCw size={13} />
                </button>

                <div style={{ width: '1px', height: '14px', backgroundColor: 'rgba(255, 255, 255, 0.2)' }} />

                <button
                    type="button"
                    onClick={() => setIsFullscreen(!isFullscreen)}
                    title={isFullscreen ? 'Cerrar Pantalla Completa (Esc)' : 'Ver en Pantalla Completa'}
                    style={{ background: 'none', border: 'none', color: '#FCD34D', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}
                >
                    {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>
            </div>

            <div
                style={{
                    transform: `translate(${position.x}px, ${position.y}px) scale(${scale}) rotate(${rotation}deg)`,
                    transition: isDragging ? 'none' : 'transform 0.15s ease-out',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    maxWidth: '100%',
                    maxHeight: '100%'
                }}
            >
                <img
                    src={src}
                    alt={alt}
                    draggable={false}
                    style={{
                        maxWidth: isFullscreen ? '90vw' : '100%',
                        maxHeight: isFullscreen ? '90vh' : '100%',
                        objectFit: 'contain',
                        borderRadius: '6px',
                        boxShadow: '0 8px 32px rgba(0, 0, 0, 0.5)',
                        pointerEvents: 'none'
                    }}
                />
            </div>

            <div style={{ position: 'absolute', bottom: '8px', right: '12px', fontSize: '0.65rem', color: 'rgba(255,255,255,0.45)', pointerEvents: 'none' }}>
                Rueda: Zoom · Doble clic: 200% · Arrastrar: Mover
            </div>
        </div>
    );
}
