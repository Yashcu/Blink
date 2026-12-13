import { env } from './env';

if (!env.JWT_SECRET) {
    throw new Error('JWT_SECRET is required');
}
if (!env.NODE_ENV) {
    throw new Error('NODE_ENV is required');
}

// Determine cookie domain: only set when explicitly provided and non-empty
// Never pass `domain: undefined` or `""` to cookie serializer
const cookieDomain = env.COOKIE_DOMAIN?.trim() ?? '';
const hasExplicitCookieDomain = cookieDomain.length > 0;

const isProduction = env.NODE_ENV === 'production';

// SameSite logic:
// - In production: 'none' (required for cross-origin cookies with credentials)
// - In development: 'lax' (works for same-site and top-level navigations)
// This is independent of COOKIE_DOMAIN — when frontend/backend are on separate
// domains (e.g., Vercel + Render), COOKIE_DOMAIN is omitted (host-only) but
// SameSite=None + Secure=true is still required for cross-origin cookie sending.
const cookieSameSite = isProduction ? ('none' as const) : ('lax' as const);
const cookieSecure = isProduction;

// CHIPS (Cookies Having Independent Partitioned State) - partition cookies per top-level site
// Can break cross-subdomain auth. Make configurable via env var.
const cookiePartitioned = isProduction && env.COOKIE_PARTITIONED === 'true';

export const authConfig = {
    jwtSecret: env.JWT_SECRET,
    jwtExpiresInSeconds: Number(env.JWT_EXPIRES_IN_SECONDS ?? 900), // 15 min

    sessionExpiresInSeconds: Number(
        env.SESSION_EXPIRES_IN_SECONDS ?? 60 * 60 * 24 * 7, // 7 days
    ),

    cookie: {
        name: 'auth',
        secure: cookieSecure,
        sameSite: cookieSameSite,
        httpOnly: true,
        path: '/',
        maxAge: Number(env.SESSION_EXPIRES_IN_SECONDS ?? 604800) * 1000, // ms
        partitioned: cookiePartitioned,
        // Only include domain when explicitly set; otherwise omit for host-scoped cookies
        ...(hasExplicitCookieDomain ? { domain: cookieDomain } : {}),
    },
};

// Helper to get cookie options (reusable)
export function getCookieOptions(overrides: Partial<typeof authConfig.cookie> = {}) {
    return {
        ...authConfig.cookie,
        ...overrides,
    };
}
