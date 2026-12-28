import { NextResponse } from 'next/server';
import { authenticateRequestUser, getB2BSupabaseAdmin } from '@/lib/b2b/b2bAuthServer';

export async function POST(request: Request) {
    try {
        const { password } = await request.json();

        if (!password || String(password).length < 6) {
            return NextResponse.json(
                { success: false, error: 'La contraseña debe tener al menos 6 caracteres' },
                { status: 400 }
            );
        }

        const adminSupabase = getB2BSupabaseAdmin();

        // 1. Autenticar por Authorization: Bearer <token> o cookies SSR
        const user = await authenticateRequestUser(request, adminSupabase);

        if (!user) {
            console.warn('No se encontró usuario autenticado para actualizar contraseña');
            return NextResponse.json(
                { success: false, error: 'Sesión de recuperación no encontrada o expirada. Solicita un nuevo enlace.' },
                { status: 401 }
            );
        }

        // 2. Actualizar contraseña y limpiar needs_password_change en user_metadata
        const { error: updateError } = await adminSupabase.auth.admin.updateUserById(user.id, {
            password: String(password),
            user_metadata: {
                ...(user.user_metadata || {}),
                needs_password_change: false,
            },
        });

        if (updateError) {
            console.error('Error actualizando contraseña vía admin:', updateError.message);
            return NextResponse.json(
                { success: false, error: updateError.message },
                { status: 500 }
            );
        }

        // 3. Compatibilidad legacy 1:1: desmarcar needs_password_change en profiles si aplica
        await adminSupabase
            .from('profiles')
            .update({ needs_password_change: false })
            .eq('id', user.id);

        console.log('Contraseña actualizada exitosamente en servidor para:', user.email);
        return NextResponse.json({ success: true });
    } catch (err: any) {
        console.error('Error inesperado en api/auth/update-password:', err);
        return NextResponse.json(
            { success: false, error: err.message || 'Error interno del servidor' },
            { status: 500 }
        );
    }
}
