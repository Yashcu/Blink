import { redisClient } from '../infra/redis.client';
import { logger } from '../shared/logger';

/**
 * Resets login rate limit counters for an IP/email after successful login.
 * Checks Promise.allSettled results for rejections and logs errors with context.
 *
 * @param ip - Client IP address
 * @param email - Email used for login
 */
export async function resetLoginRateLimit(ip: string, email: string): Promise<void> {
    const results = await Promise.allSettled([
        redisClient.del(`rl:login:ip:${ip}`),
        redisClient.del(`rl:login:email:${email}`),
    ]);

    const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failures.length > 0) {
        logger.error(
            {
                failures: failures.map((f) => f.reason),
                ip,
                email,
            },
            'Failed to reset login rate limit - manual intervention may be needed'
        );
    }
}