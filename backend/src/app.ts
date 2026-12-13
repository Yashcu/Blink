import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import hpp from 'hpp';
import pinoHttp from 'pino-http';
import { registerRoutes } from './routes';
import { errorHandler } from './middleware/error.middleware';
import { env } from './config/env';
import { requestIdMiddleware } from './middleware/request-id.middleware';
import { logger } from './shared/logger';
import { verifyRequestSource } from './middleware/security.middleware';
import { csrfProtection } from './middleware/csrf.middleware';
import { globalRateLimiter } from './middleware/rate-limit.middleware';

export function createApp() {
    const app = express();

    app.use(requestIdMiddleware);
    app.use(pinoHttp({
        logger,
        genReqId: (req) => req.headers['x-request-id'] as string,
        // Don't log request/response bodies in production
        quietReqLogger: env.isProduction,
        // Custom log level for successful responses
        customLogLevel: (_req, res, err) => {
            if (res.statusCode >= 500 || err) return 'error';
            if (res.statusCode >= 400) return 'warn';
            return env.isProduction ? 'info' : 'debug';
        },
        // Redact sensitive headers
        redact: {
            paths: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-session-fingerprint"]'],
            remove: true,
        },
    }));

    // Trust proxy configuration:
    // - In production behind Cloudflare/ALB/Nginx, trust multiple proxy hops
    // - TRUST_PROXY_HOPS can be a number (e.g., "2") or "true" to trust all
    // - Default to 2 for typical Cloudflare + ALB setup
    const trustProxyHops = env.TRUST_PROXY_HOPS ?? (env.isProduction ? 2 : 1);
    app.set('trust proxy', trustProxyHops === 'true' ? true : Number(trustProxyHops));

    app.use(helmet({
        // Prevent clickjacking
        frameguard: { action: 'deny' },
        // Control referrer information
        referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
        // Content Security Policy - scoped to HTML routes only (API routes don't need CSP)
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'none'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'"],
                imgSrc: ["'self'", 'data:'],
                fontSrc: ["'self'"],
                connectSrc: ["'self'"],
                frameAncestors: ["'none'"],
                formAction: ["'self'"],
                baseUri: ["'self'"],
                objectSrc: ["'none'"],
                ...(env.isProduction ? { upgradeInsecureRequests: [] } : {}),
            },
        },
        // HSTS - production (1 year) and staging (30 days)
        hsts: env.isProduction ? {
            maxAge: 31536000, // 1 year
            includeSubDomains: true,
            preload: true,
        } : env.NODE_ENV === 'staging' ? {
            maxAge: 2592000, // 30 days
            includeSubDomains: true,
            preload: false,
        } : false,
        // Disable X-Powered-By header
        hidePoweredBy: true,
        // X-Content-Type-Options
        noSniff: true,
        // X-DNS-Prefetch-Control
        dnsPrefetchControl: { allow: false },
        // X-Download-Options (IE)
        ieNoOpen: true,
        // X-Permitted-Cross-Domain-Policies
        permittedCrossDomainPolicies: { permittedPolicies: 'none' },
        // Cross-Origin-Embedder-Policy
        crossOriginEmbedderPolicy: env.isProduction ? { policy: 'require-corp' } : false,
        // Cross-Origin-Opener-Policy
        crossOriginOpenerPolicy: { policy: 'same-origin' },
        // Cross-Origin-Resource-Policy
        crossOriginResourcePolicy: { policy: 'same-origin' },
    }));

    // Permissions-Policy header - restrict powerful browser features
    app.use((_req, res, next) => {
        res.setHeader('Permissions-Policy', [
            'accelerometer=()',
            'ambient-light-sensor=()',
            'autoplay=()',
            'battery=()',
            'camera=()',
            'cross-origin-isolated=()',
            'display-capture=()',
            'document-domain=()',
            'encrypted-media=()',
            'execution-while-not-rendered=()',
            'execution-while-out-of-viewport=()',
            'fullscreen=()',
            'geolocation=()',
            'gyroscope=()',
            'hid=()',
            'idle-detection=()',
            'local-fonts=()',
            'magnetometer=()',
            'microphone=()',
            'midi=()',
            'otp-credentials=()',
            'payment=()',
            'picture-in-picture=()',
            'publickey-credentials-get=()',
            'screen=()',
            'serial=()',
            'speaker-selection=()',
            'sync-xhr=()',
            'usb=()',
            'web-share=()',
            'window-management=()',
            'xr-spatial-tracking=()',
        ].join(', '));
        next();
    });
    app.use(compression());
    app.use(hpp());

    // Parse allowed origins from ALLOWED_ORIGINS (comma-separated, trimmed, no trailing slashes)
    // Falls back to CORS_ORIGIN for backward compatibility
    const rawOrigins = (env.ALLOWED_ORIGINS || env.CORS_ORIGIN || '');
    const allowedOrigins = rawOrigins
        .split(',')
        .map((o) => o.trim().replace(/\/$/, ''))
        .filter(Boolean);

    // In production, never allow wildcard or empty origins with credentials
    if (env.isProduction && (allowedOrigins.includes('*') || allowedOrigins.length === 0)) {
        throw new Error('❌ [FATAL] ALLOWED_ORIGINS must be explicitly configured in production. Wildcard (*) is not allowed.');
    }

    app.use(cors({
        origin: (origin, callback) => {
            // Allow requests without Origin header (server-to-server, curl, webhooks, health checks).
            // Browsers always send Origin on cross-origin credentialed requests, so missing Origin
            // means non-browser client — safe to allow since they can't steal cookies via CSRF.
            if (!origin) {
                return callback(null, true);
            }

            const normalized = origin.replace(/\/$/, '');

            // Strict allowlist match only
            if (allowedOrigins.includes(normalized)) {
                return callback(null, true);
            }

            // In development, allow explicit localhost origins for DX
            if (!env.isProduction) {
                const devOrigins = [
                    'http://localhost:5173',
                    'http://localhost:3000',
                    'http://127.0.0.1:5173',
                    'http://127.0.0.1:3000',
                    'http://[::1]:5173',
                    'http://[::1]:3000',
                ];
                if (devOrigins.includes(normalized)) {
                    return callback(null, true);
                }
            }

            // Log rejected CORS attempts for security monitoring
            logger.warn({ origin: normalized, allowedOrigins }, 'CORS rejected origin');
            callback(new Error(`Origin ${origin} not allowed by CORS`), false);
        },
        credentials: true,
        // Allow CSRF token header in preflight
        allowedHeaders: ['Content-Type', 'x-csrf-token', 'x-requested-with', 'x-session-fingerprint'],
        // Expose CSRF token and other headers to frontend
        exposedHeaders: ['x-request-id', 'retry-after', 'x-csrf-token'],
        // Cache preflight for 24 hours
        maxAge: 86400,
    }));
    app.use(express.json({ limit: '10kb' }));
    app.use(express.urlencoded({ extended: true, limit: '10kb' }));
    app.use(cookieParser());
    app.use(verifyRequestSource);
    app.use(csrfProtection);

    app.use((req, res, next) => {
        if (req.path.startsWith('/')) {
            const parts = req.path.split('/');
            if (parts.length === 2 && parts[1] !== '') {
                return next();
            }
        }
        globalRateLimiter(req, res, next);
    });

    registerRoutes(app);

    app.use(errorHandler);

    return app;
}