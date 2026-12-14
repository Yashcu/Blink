import { Request, Response, NextFunction } from 'express';
import { randomBytes } from 'crypto';
import { getCookieOptions } from '../config/auth';

const CSRF_HEADER = 'x-csrf-token';
const CSRF_COOKIE = 'csrf';

// Auth endpoints are exempt from CSRF - they're the entry points where CSRF cookie isn't established yet
const CSRF_EXEMPT_PATHS = [
    '/api/auth/login',
    '/api/auth/register',
    '/api/auth/logout',
    '/api/auth/csrf',
];

function isExemptPath(path: string): boolean {
    return CSRF_EXEMPT_PATHS.some((exempt) => path === exempt || path.startsWith(exempt + '/'));
}

/**
 * Checks if the request uses cookie-based authentication (has auth cookie).
 * Requests with Authorization: Bearer header are API clients and don't need CSRF.
 */
function usesCookieAuth(req: Request): boolean {
    return !!(req.cookies?.auth);
}

/**
 * CSRF protection middleware using the double-submit cookie pattern.
 * - Issues a CSRF token cookie on safe methods (GET, HEAD, OPTIONS)
 * - Validates the CSRF token on unsafe methods (POST, PUT, DELETE, etc.)
 * - Exempts auth endpoints (login, register, logout, csrf)
 * - Token is sent via custom header `x-csrf-token` by the frontend
 * - Skips CSRF check for Bearer token authenticated requests (API clients)
 */
export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
    // Exempt auth endpoints from CSRF validation
    if (isExemptPath(req.path)) {
        return next();
    }

    // Skip CSRF for API clients using Bearer token auth
    if (req.headers.authorization?.startsWith('Bearer ')) {
        return next();
    }

    // Safe methods don't need CSRF validation - issue token for next request
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        if (!req.cookies?.[CSRF_COOKIE]) {
            const token = randomBytes(32).toString('hex');
            res.cookie(CSRF_COOKIE, token, getCookieOptions({
                maxAge: 60 * 60 * 1000, // 1 hour
                httpOnly: false, // Frontend JS must read this for double-submit pattern
                // sameSite/secure inherit from authConfig ('none'+secure in production,
                // 'lax' in dev) so the cookie is actually sent on cross-origin XHRs
            }));
        }
        return next();
    }

    // Unsafe methods: validate CSRF token (only for cookie-based auth)
    if (!usesCookieAuth(req)) {
        // No cookie auth and no Bearer token? Should be caught by auth middleware
        return next();
    }

    const cookieToken = req.cookies?.[CSRF_COOKIE];
    const headerToken = req.headers[CSRF_HEADER];

    if (!cookieToken || !headerToken || cookieToken !== headerToken) {
        // Do NOT clear the csrf cookie here — clearing it turns a single
        // mismatch into a cascade: every later POST on this page fails until
        // the client re-fetches a token. Just reject; client can recover by
        // calling GET /api/auth/csrf again.
        const err = new Error('CSRF validation failed') as Error & { status?: number; code?: string };
        err.status = 403;
        err.code = 'CSRF_VALIDATION_FAILED';
        return next(err);
    }

    next();
}