// Sliding-window in-memory rate limiter for HR & Biometrics endpoints.

interface BucketEntry {
    timestamps: number[];
}

const buckets = new Map<string, BucketEntry>();
let lastPruneAt = 0;

export interface RateLimitResult {
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
}

export function getClientIp(req: Request): string {
    const xff = req.headers.get('x-forwarded-for');
    if (xff) {
        const first = xff.split(',')[0]?.trim();
        if (first) return first;
    }
    const realIp = req.headers.get('x-real-ip')?.trim();
    if (realIp) return realIp;
    return 'unknown';
}

export function checkHrRateLimit(
    key: string,
    limit: number,
    windowMs: number
): RateLimitResult {
    const now = Date.now();
    const cutoff = now - windowMs;

    if (now - lastPruneAt > windowMs) {
        lastPruneAt = now;
        for (const [k, entry] of buckets.entries()) {
            const active = entry.timestamps.filter((ts) => ts > cutoff);
            if (active.length === 0) buckets.delete(k);
            else entry.timestamps = active;
        }
    }

    const existing = buckets.get(key);
    const active = existing ? existing.timestamps.filter((ts) => ts > cutoff) : [];

    if (active.length >= limit) {
        const oldest = active[0] ?? now;
        const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
        buckets.set(key, { timestamps: active });
        return {
            allowed: false,
            remaining: 0,
            retryAfterSeconds,
        };
    }

    active.push(now);
    buckets.set(key, { timestamps: active });
    return {
        allowed: true,
        remaining: Math.max(0, limit - active.length),
        retryAfterSeconds: 0,
    };
}
