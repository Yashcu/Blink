import { Request } from 'express';

/**
 * Extracts client IP address from request, respecting trust proxy configuration.
 * Only parses x-forwarded-for when trust proxy is enabled.
 *
 * @param req - Express request object
 * @returns Client IP address string
 */
export function getClientIp(req: Request): string {
    // Only trust x-forwarded-for if trust proxy is configured
    if (req.app.get('trust proxy')) {
        const forwarded = req.headers['x-forwarded-for'];
        if (forwarded) {
            const ips = (Array.isArray(forwarded) ? forwarded[0] : forwarded)
                .split(',')
                .map(ip => ip.trim());
            // Return the leftmost IP (original client)
            return ips[0] || req.ip || '127.0.0.1';
        }
    }
    // Fallback to req.ip (socket address) when trust proxy is not configured
    return req.ip || '127.0.0.1';
}