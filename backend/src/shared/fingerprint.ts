import { Request } from 'express';
import { createHash, randomBytes } from 'crypto';

const FINGERPRINT_PREFIX = 'fp-';
const FALLBACK_PREFIX = 'fallback-';
const MAX_UA_LENGTH = 200;
const MAX_ACCEPT_LANG_LENGTH = 100;
const MAX_ACCEPT_ENC_LENGTH = 100;

/**
 * Generates a session fingerprint from request characteristics (excluding IP).
 * IP is excluded from the strict hash to avoid invalidating sessions when mobile
 * users switch between Wi-Fi and cellular networks. IP changes are logged as
 * soft signals only.
 * Uses SHA-256 truncated to 128 bits for collision resistance.
 *
 * @param req - Express request object (optional for testing)
 * @returns Fingerprint string (e.g., "fp-abc123...") or fallback for non-request contexts
 */
export function generateSessionFingerprint(req?: Request): string {
    if (!req) {
        // Fallback for non-request contexts (e.g., tests) - use cryptographically secure random
        return `${FALLBACK_PREFIX}${randomBytes(16).toString('hex')}`;
    }

    const userAgent = (req.headers['user-agent'] || 'unknown').substring(0, MAX_UA_LENGTH);
    const acceptLanguage = (req.headers['accept-language'] || 'unknown').substring(0, MAX_ACCEPT_LANG_LENGTH);
    const acceptEncoding = (req.headers['accept-encoding'] || 'unknown').substring(0, MAX_ACCEPT_ENC_LENGTH);

    // Create a hash of the fingerprint components (EXCLUDING IP)
    const components = [userAgent, acceptLanguage, acceptEncoding].join('|');

    // SHA-256 truncated to 128 bits (32 hex chars) for collision resistance
    const hash = createHash('sha256').update(components).digest('hex').substring(0, 32);

    return `${FINGERPRINT_PREFIX}${hash}`;
}

/**
 * Validates if the request fingerprint matches the session fingerprint.
 * IP changes are logged as soft signals but do NOT invalidate the session.
 * Returns true if they match (or if session has no fingerprint - backward compat).
 *
 * @param sessionFingerprint - Fingerprint stored with the session (null = allow all)
 * @param req - Current request to validate
 * @returns true if valid, false if mismatch (potential hijacking)
 */
export function validateSessionFingerprint(sessionFingerprint: string | null, req: Request): boolean {
    // If session has no fingerprint (backward compatibility), allow
    if (!sessionFingerprint) {
        return true;
    }

    const currentFingerprint = generateSessionFingerprint(req);
    const isMatch = sessionFingerprint === currentFingerprint;

    // Log IP as soft signal on mismatch (not invalidating)
    // This helps detect potential hijacking without logging out mobile users on network changes
    if (!isMatch) {
        const currentIp = req.ip || 'unknown';
        console.warn?.(`[SECURITY] Session fingerprint mismatch from IP ${currentIp} - possible hijacking attempt`);
    }

    return isMatch;
}