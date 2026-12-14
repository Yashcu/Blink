import { Express, NextFunction, Request, Response } from 'express';
import { AuthService } from './auth.service';
import { resetLoginRateLimit } from './login-rate-limit';
import { requireAuth, AuthenticatedRequest } from '../middleware/auth.middleware';
import { registerSchema, loginSchema } from './auth.validation';
import { validateBody, rateLimitRegister } from '../middleware/validation.middleware';
import { loginIpRateLimiter, loginEmailRateLimiter } from '../rate-limit/express-rate-limit';
import { AuthError } from '../shared/errors';
import { getCookieOptions } from '../config/auth';
import { randomBytes } from 'crypto';
import { getClientIp } from '../utils/ip';
import z from 'zod';

const service = new AuthService();
const CSRF_COOKIE = 'csrf';

/**
 * Returns CSRF token for cross-origin setups where document.cookie can't read
 * the backend-set cookie. Frontend should call this on app init and cache in memory.
 */
function issueCsrfToken(req: Request, res: Response): string {
    // Idempotent: if a csrf cookie already exists, reuse it. Re-issuing a new
    // token on every call rotates the cookie and invalidates the token cached
    // by other tabs/pages (the cause of CSRF 403 cascades in production).
    const existing = req.cookies?.[CSRF_COOKIE];
    if (existing) {
        return existing;
    }
    const token = randomBytes(32).toString('hex');
    res.cookie(CSRF_COOKIE, token, getCookieOptions({
        maxAge: 60 * 60 * 1000, // 1 hour
        httpOnly: true,
        // sameSite/secure inherit from authConfig ('none'+secure in production,
        // 'lax' in dev) so the cookie is actually sent on cross-origin XHRs
    }));
    return token;
}

export function registerAuthRoutes(app: Express) {
    // GET /api/auth/csrf - Returns CSRF token in response body for cross-origin setups
    app.get(
        '/api/auth/csrf',
        async (_req: Request, res: Response, next: NextFunction) => {
            try {
                const token = issueCsrfToken(_req, res);
                res.json({ success: true, csrfToken: token });
            } catch (err) {
                next(err);
            }
        },
    );

    app.post(
        '/api/auth/register',
        rateLimitRegister,
        validateBody(registerSchema),
        async (req: Request, res: Response, next: NextFunction) => {
            try {
                const { email, password } = req.body as z.infer<typeof registerSchema>;
                const fingerprint = req.headers['x-session-fingerprint'] as string | undefined;

                const { token, userId } = await service.register(email, password, fingerprint, req);

                res.cookie('auth', token, getCookieOptions())
                    .status(201)
                    .json({
                        success: true,
                        message: 'Account created successfully',
                        token,
                        user: { id: userId, email },
                    });
            } catch (err) {
                next(err);
            }
        },
    );

    app.post(
        '/api/auth/login',
        validateBody(loginSchema),
        // Rate limit by IP
        async (req: Request, res: Response, next: NextFunction) => {
            getClientIp(req);
            const rl = loginIpRateLimiter;
            rl(req, res, next);
        },
        // Rate limit by email
        async (req: Request, res: Response, next: NextFunction) => {
            const rl = loginEmailRateLimiter;
            rl(req, res, next);
        },
        async (req: Request, res: Response, next: NextFunction) => {
            try {
                const { email, password } = req.body as z.infer<typeof loginSchema>;
                const ip = getClientIp(req);
                const fingerprint = req.headers['x-session-fingerprint'] as string | undefined;

                const { token, user } = await service.login(email, password, fingerprint, req);

                await resetLoginRateLimit(ip, email);

                res.cookie('auth', token, getCookieOptions())
                    .status(200)
                    .json({
                        success: true,
                        token,
                        user: { id: user.id, email: user.email },
                    });
            } catch (err) {
                next(err);
            }
        },
    );

    app.get(
        '/api/auth/me',
        requireAuth,
        async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
            try {
                const user = await service.getUserById(req.user!.userId);
                if (!user) {
                    return next(new AuthError('User not found'));
                }
                res.json({
                    success: true,
                    user: {
                        id: user.id,
                        email: user.email,
                    },
                    data: {
                        userId: user.id,
                        email: user.email,
                    },
                });
            } catch (err) {
                next(err);
            }
        },
    );

    app.post(
        '/api/auth/logout',
        requireAuth,
        async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
            try {
                const sessionId = req.user!.sessionId;
                await service.logout(sessionId, req);

                res.clearCookie('auth', getCookieOptions())
                    .status(200)
                    .json({ success: true });
            } catch (err) {
                next(err);
            }
        },
    );
}
