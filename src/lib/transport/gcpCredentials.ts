export type GcpServiceAccountData = {
    client_email: string;
    private_key: string;
    project_id?: string;
};

export type GcpCredentialResolutionStatus =
    | 'service_account'
    | 'api_key'
    | 'missing'
    | 'invalid';

export type GcpCredentialResolution = {
    status: GcpCredentialResolutionStatus;
    serviceAccount: GcpServiceAccountData | null;
    projectId: string | null;
    apiKey: string | null;
    reason: string | null;
};

export type ResolveGcpCredentialsInput = {
    rawServiceAccountKey?: string | null;
    rawProjectId?: string | null;
    rawOptimizationKey?: string | null;
    fileServiceAccountJson?: string | null;
};

function stripQuotesAndTrim(val?: string | null): string {
    let cleaned = (val ?? '').trim();
    if (
        cleaned.length >= 2 &&
        ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
            (cleaned.startsWith("'") && cleaned.endsWith("'")))
    ) {
        cleaned = cleaned.slice(1, -1).trim();
    }
    return cleaned;
}

function parseServiceAccountString(raw: string): GcpServiceAccountData | null {
    const cleaned = stripQuotesAndTrim(raw);
    if (!cleaned) return null;

    try {
        const jsonText = cleaned.startsWith('{')
            ? cleaned
            : Buffer.from(cleaned.replace(/\s+/g, ''), 'base64').toString('utf8');
        const parsed: unknown = JSON.parse(jsonText);

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return null;
        }

        const record = parsed as Record<string, unknown>;
        const clientEmail =
            typeof record.client_email === 'string' ? record.client_email.trim() : '';
        const rawPrivateKey =
            typeof record.private_key === 'string' ? record.private_key : '';

        if (!clientEmail || !rawPrivateKey.trim()) {
            return null;
        }

        const privateKey = rawPrivateKey.replace(/\\n/g, '\n');
        const projectId =
            typeof record.project_id === 'string' && record.project_id.trim()
                ? record.project_id.trim()
                : undefined;

        return {
            client_email: clientEmail,
            private_key: privateKey,
            ...(projectId ? { project_id: projectId } : {}),
        };
    } catch {
        return null;
    }
}

/**
 * Pure resolver for Google Route Optimization credentials (Service Account JSON/Base64,
 * local fallback file, or Project ID + API Key). Never leaks secret fragments in `reason`.
 */
export function resolveGcpOptimizerCredentials(
    input: ResolveGcpCredentialsInput
): GcpCredentialResolution {
    const cleanProjectId = stripQuotesAndTrim(input.rawProjectId);
    const cleanApiKey = stripQuotesAndTrim(input.rawOptimizationKey);
    const cleanRawSa = stripQuotesAndTrim(input.rawServiceAccountKey);

    if (cleanRawSa) {
        const parsed = parseServiceAccountString(cleanRawSa);
        if (parsed) {
            return {
                status: 'service_account',
                serviceAccount: parsed,
                projectId: cleanProjectId || parsed.project_id || null,
                apiKey: cleanApiKey || null,
                reason: null,
            };
        }

        if (cleanProjectId && cleanApiKey) {
            return {
                status: 'api_key',
                serviceAccount: null,
                projectId: cleanProjectId,
                apiKey: cleanApiKey,
                reason: 'service_account_invalid_fallback_api_key',
            };
        }

        return {
            status: 'invalid',
            serviceAccount: null,
            projectId: cleanProjectId || null,
            apiKey: null,
            reason: 'invalid_json_or_missing_fields',
        };
    }

    if (input.fileServiceAccountJson) {
        const fileParsed = parseServiceAccountString(input.fileServiceAccountJson);
        if (fileParsed) {
            return {
                status: 'service_account',
                serviceAccount: fileParsed,
                projectId: cleanProjectId || fileParsed.project_id || null,
                apiKey: cleanApiKey || null,
                reason: null,
            };
        }
    }

    if (cleanProjectId && cleanApiKey) {
        return {
            status: 'api_key',
            serviceAccount: null,
            projectId: cleanProjectId,
            apiKey: cleanApiKey,
            reason: null,
        };
    }

    return {
        status: 'missing',
        serviceAccount: null,
        projectId: cleanProjectId || null,
        apiKey: null,
        reason: 'no_gcp_credentials_configured',
    };
}
