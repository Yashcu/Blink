import argon2 from 'argon2';

// Argon2id parameters (OWASP recommended baseline)
const ARGON2_CONFIG = {
    type: argon2.argon2id,
    memoryCost: 2 ** 16, // 64 MB
    timeCost: 3, // 3 iterations
    parallelism: 1,
} as const;

/**
 * A valid Argon2id hash generated once at module load for constant-time verification
 * of non-existent users. Prevents timing attacks that would otherwise reveal
 * whether an email is registered by measuring response time.
 */
let DUMMY_ARGON2_HASH: string;

async function initDummyHash(): Promise<void> {
    DUMMY_ARGON2_HASH = await argon2.hash('dummy-password-for-timing-safety', ARGON2_CONFIG);
}

// Initialize immediately (top-level await in ES modules)
initDummyHash();

/**
 * Hashes a password using Argon2id with OWASP-recommended parameters.
 *
 * @param password - Plain text password
 * @returns Argon2id hash string (includes salt and parameters)
 */
export async function hashPassword(password: string): Promise<string> {
    return await argon2.hash(password, ARGON2_CONFIG);
}

/**
 * Verifies a password against an Argon2id hash.
 * Timing-safe by design (argon2.verify is constant-time).
 *
 * @param password - Plain text password to verify
 * @param hash - Stored Argon2id hash
 * @returns true if password matches, false otherwise
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
    try {
        return await argon2.verify(hash, password);
    } catch {
        return false;
    }
}

/**
 * Returns the pre-computed dummy hash for constant-time login verification
 * when the user does not exist.
 */
export function getDummyHash(): string {
    if (!DUMMY_ARGON2_HASH) {
        throw new Error('Dummy hash not initialized');
    }
    return DUMMY_ARGON2_HASH;
}
