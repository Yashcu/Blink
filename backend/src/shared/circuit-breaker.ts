// shared/circuit-breaker.ts
// Redis-backed distributed circuit breaker for Redis failures.
// Prevents cascading failures when Redis is unavailable.
// Works across multiple instances (PM2, Kubernetes, ECS, etc.).

import { redisClient } from '../infra/redis.client';

const FAILURE_THRESHOLD = 5;
const OPEN_DURATION_MS = 30_000; // 30 seconds

const FAILURES_KEY = 'circuit:redis:failures';
const OPEN_UNTIL_KEY = 'circuit:redis:open';

/**
 * Records a Redis failure. Opens circuit after threshold reached.
 * Uses Redis atomic operations for distributed coordination.
 */
export async function recordRedisFailure(): Promise<void> {
    const multi = redisClient.multi();
    multi.incr(FAILURES_KEY);
    multi.pexpire(FAILURES_KEY, OPEN_DURATION_MS);
    const results = await multi.exec();

    const count = (results?.[0]?.[1] as number) ?? 0;
    if (count >= FAILURE_THRESHOLD) {
        await redisClient.set(OPEN_UNTIL_KEY, String(Date.now() + OPEN_DURATION_MS), 'PX', OPEN_DURATION_MS);
    }
}

/**
 * Records a Redis success. Resets failure count and closes circuit.
 */
export async function recordRedisSuccess(): Promise<void> {
    await redisClient.del(FAILURES_KEY, OPEN_UNTIL_KEY);
}

/**
 * Checks if circuit breaker is open (failing fast).
 * Auto-closes when OPEN_DURATION_MS has elapsed.
 *
 * @returns true if circuit is open, false otherwise
 */
export async function isRedisCircuitOpen(): Promise<boolean> {
    const openUntil = await redisClient.get(OPEN_UNTIL_KEY);
    if (!openUntil) return false;

    const until = parseInt(openUntil, 10);
    if (Date.now() >= until) {
        await redisClient.del(OPEN_UNTIL_KEY);
        return false;
    }
    return true;
}
