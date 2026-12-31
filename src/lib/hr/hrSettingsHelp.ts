/**
 * Ayudas en lenguaje claro de Talento Humano para los campos de Configuración HR.
 * Cada descripción refleja el uso y la unidad real verificados en el motor de nómina,
 * exportaciones bancarias, World Office, PILA, tienda de colaboradores y vacaciones.
 */

export const HR_SETTINGS_HELP: Record<string, string> = {
    // Parámetros Legales
    hr_payroll_smlv:
        'Salario mínimo legal mensual vigente en pesos. Base para aprendices SENA (incluido su cupo de compras), tope de auxilio de transporte (2 mínimos), aportes mínimos y máximos (25 mínimos), fondo de solidaridad, exoneración e indemnización (< 10 mínimos). Ej.: 1750905.',
    hr_payroll_transport_allowance:
        'Valor mensual completo del auxilio legal de transporte en pesos. Aplica proporcional a días trabajados para salarios hasta 2 mínimos cuando el colaborador tiene activo este beneficio (no aplica a aprendices ni salario integral) y suma a la base prestacional de liquidaciones.',
    hr_payroll_health_employee_pct:
        'Porcentaje descontado al colaborador sobre su base de cotización para salud en la nómina (ej.: 4 = 4%). Aprendices SENA están exentos. La planilla PILA usa tarifas legales fijas.',
    hr_payroll_pension_employee_pct:
        'Porcentaje descontado al colaborador sobre su base de cotización para pensión en la nómina (ej.: 4 = 4%). Aprendices SENA están exentos. La planilla PILA usa tarifas legales fijas.',
    hr_payroll_purchase_cap_pct:
        'Porcentaje máximo del salario mensual (o apoyo de sostenimiento en aprendices SENA) que puede consumirse en compras por nómina (ej.: 30 = 30%). Un tope individual en la ficha del colaborador lo reemplaza.',
    hr_payroll_weekly_legal_hours:
        'Referencia informativa de la jornada semanal legal vigente (p. ej. 42 o 44 horas). El valor de la hora para extras y recargos se calcula con el Divisor Valor Hora.',
    hr_payroll_monthly_hours_divisor:
        'Horas al mes por las que se divide el salario mensual para calcular 1 hora normal (usado en extras y recargos). Ej.: con 220, un salario de $2.200.000 da $10.000 por hora.',
    hr_payroll_overtime_cap_fortnight:
        'Máximo de horas extras salariales por quincena (solo aplica a horas extras diurnas, nocturnas y festivas; no a recargos). Las horas adicionales pasan a un bono no salarial por exceso según la tarifa configurada. Ej.: 24 horas.',
    hr_payroll_mult_hed:
        'Multiplicador para hora extra diurna sobre la hora normal. Ej.: 1.25 equivale al 125% de la hora normal (+25% de recargo).',
    hr_payroll_mult_hen:
        'Multiplicador para hora extra nocturna sobre la hora normal. Ej.: 1.75 equivale al 175% de la hora normal (+75% de recargo).',
    hr_payroll_mult_rn:
        'Recargo nocturno ordinario adicional sobre la hora normal (no es multiplicador total). Ej.: 0.35 suma +35% sin repetir la hora base ya incluida en el salario.',
    hr_payroll_sunday_surcharge_pct:
        'Porcentaje adicional por trabajar en domingo o festivo (ej.: 80 = +80% sobre la hora normal). También se acumula en extras y recargos nocturnos festivos.',
    hr_payroll_min_net_pay_value:
        'Piso neto mínimo de la quincena; si los descuentos lo perforan, el sistema bloquea el cierre de la quincena hasta ajustar o posponer deducciones. Por defecto es porcentaje del salario de la quincena (ej.: 50 = mínimo 50%).',
    hr_payroll_cutover_date:
        'Fecha de inicio de la nómina en el sistema (año-mes-día, ej.: 2026-12-15). Excluye compras de inventario anteriores no marcadas, ancla saldos iniciales de vacaciones (si hay saldo de apertura) y, cuando el día es mayor a 1, permite exportar la planilla de aportes del mes inicial solo con la segunda quincena cerrada.',
    employee_free_shipping_min:
        'Valor mínimo del pedido en pesos (antes de descuento y excluyendo canastillas) para envío gratis en la tienda de colaboradores. Ej.: 150000. El retiro en bodega siempre tiene envío $0.',

    // Membrete y World Office
    hr_payroll_company_name:
        'Nombre legal de la empresa impreso en desprendibles, liquidaciones, constancias de vacaciones, recibos de préstamo, paz y salvo, consentimientos, carnets, planilla de aportes y cabecera de Banco de Bogotá.',
    hr_payroll_company_nit:
        'Identificación tributaria de la empresa (ej.: 901393217-5). Obligatoria para la planilla de aportes; en archivos bancarios y World Office existe respaldo por defecto si se deja vacío.',
    hr_payroll_company_phone:
        'Teléfono de contacto impreso en el encabezado de desprendibles/documentos de Talento Humano y en el reverso del carnet de planta.',
    hr_payroll_company_address:
        'Dirección física de la empresa mostrada en el membrete de desprendibles y comprobantes impresos.',
    hr_payroll_wo_doc_type:
        'Código del tipo de comprobante contable con el que se importan nómina y liquidaciones en World Office. Ej.: CC.',
    hr_payroll_wo_prefix:
        'Letras iniciales que identifican los comprobantes exportados a World Office. Ej.: NOM.',
    hr_payroll_wo_next_consecutive:
        'Número asignado al próximo lote contable en World Office. Avanza automáticamente al cerrar una quincena o un lote de liquidaciones (no al descargar el archivo).',

    // Cuenta Dispersora
    hr_payroll_payer_bank:
        'Referencia informativa del banco pagador de nómina y liquidaciones. Actualmente no se escribe dentro de la cabecera de los archivos bancarios generados.',
    hr_payroll_payer_account:
        'Número de cuenta bancaria débito de la empresa. Obligatorio en archivos de banco (no en Excel). En el formato actual se toman hasta los últimos 11 dígitos.',
    hr_payroll_payer_account_type:
        'Indica si la cuenta dispersora es de Ahorros o Corriente. Usado al generar archivos de Bancolombia y Davivienda (no en Banco de Bogotá ni Excel).',
    hr_payroll_payer_bancolombia_agreement:
        'Código de convenio exigido para habilitar la exportación de Bancolombia (pagos masivos). Nota: el sistema valida que no esté vacío, aunque la trama actual no lo escribe en el archivo.',
    hr_payroll_payer_davivienda_agreement:
        'Código de convenio asignado por Davivienda para dispersión de pagos. Obligatorio y escrito en el archivo al exportar Davivienda.',
    hr_payroll_payer_bogota_agreement:
        'Código de convenio asignado por Banco de Bogotá para pagos masivos. Obligatorio y escrito en el archivo al exportar Banco de Bogotá.',

    // Estación Biométrica
    hr_biometrics_kiosk_station:
        'Vincula el celular o tableta de marcación con el sistema. Al generar un nuevo código, el anterior deja de funcionar de inmediato y el nuevo se muestra una sola vez.',
};
