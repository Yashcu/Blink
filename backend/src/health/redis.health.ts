// health/redis.health.ts
import { redisClient } from '../infra/redis.client';
import {
    isRedisCircuitOpen,
    recordRedisSuccess,
    recordRedisFailure,
} from '../shared/circuit-breaker';
import { Gauge } from 'prom-client';

// Prometheus metrics for monitoring
export const redisHealthyGauge = new Gauge({
    name: 'redis_healthy',
    help: '1 if Redis is considered healthy, 0 otherwise',
});

export const redisCircuitOpen = new Gauge({
    name: 'redis_circuit_open',
    help: '1 if Redis circuit breaker is open (failing fast)',
});

export interface RedisHealthResult {
    healthy: boolean;
    details: string;
}

/**
 * Checks Redis connectivity and circuit breaker status.
 * Updates Prometheus metrics for monitoring.
 *
 * @returns Redis health status with details
 */
export async function checkRedis(): Promise<RedisHealthResult> {
    const isOpen = await isRedisCircuitOpen();

    redisCircuitOpen.set(isOpen ? 1 : 0);

    if (isOpen) {
        redisHealthyGauge.set(0);
        return {
            healthy: false,
            details: 'Circuit breaker is open due to repeated failures',
        };
    }

    try {
        const result = await redisClient.ping();
        if (result === 'PONG') {
            await recordRedisSuccess();
            redisHealthyGauge.set(1);
            return { healthy: true, details: 'PONG received' };
        }

        await recordRedisFailure();
        redisHealthyGauge.set(0);
        return { healthy: false, details: `Unexpected ping response: ${result}` };
    } catch (err) {
        await recordRedisFailure();
        redisHealthyGauge.set(0);

        const errorMsg = err instanceof Error ? err.message : String(err);
        return { healthy: false, details: `Ping failed: ${errorMsg}` };
    }
}
