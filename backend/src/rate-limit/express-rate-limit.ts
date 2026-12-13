import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import { redisClient } from '../infra/redis.client';

const createRedisStore = (prefix: string) => new RedisStore({
    sendCommand: (command: string, ...args: string[]) => redisClient.call(command, ...args) as Promise<any>,
    prefix,
});

const createRateLimiter = (options: Parameters<typeof rateLimit>[0] & { prefix?: string } = {}) => {
    const { prefix = 'rl:', ...rateLimitOptions } = options;
    return rateLimit({
        ...rateLimitOptions,
        store: rateLimitOptions.store ?? createRedisStore(prefix),
        keyGenerator: rateLimitOptions.keyGenerator ?? ((req) => ipKeyGenerator(req.ip ?? '127.0.0.1')),
    });
};

export const globalRateLimiter = createRateLimiter({
    prefix: 'rl:global:',
    windowMs: 60 * 1000,
    max: 100,
    message: 'Too many requests from this IP, please try again later.',
});

export const loginIpRateLimiter = createRateLimiter({
    prefix: 'rl:login:ip:',
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: 'Too many login attempts from this IP, please try again later.',
});

export const loginEmailRateLimiter = createRateLimiter({
    prefix: 'rl:login:email:',
    windowMs: 15 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => `login:email:${(req.body as Record<string, string>)?.email ?? 'unknown'}`,
    message: 'Too many login attempts for this email, please try again later.',
});

export const registerRateLimiter = createRateLimiter({
    prefix: 'rl:register:',
    windowMs: 60 * 60 * 1000,
    max: 3,
    message: 'Too many registration attempts from this IP, please try again later.',
});

export const createUrlRateLimiter = createRateLimiter({
    prefix: 'rl:url:create:',
    windowMs: 60 * 1000,
    max: 10,
    message: 'Too many URL creation requests, please try again later.',
});

export const redirectRateLimiter = createRateLimiter({
    prefix: 'rl:redirect:',
    windowMs: 60 * 1000,
    max: 60,
    message: 'Too many redirect requests, please try again later.',
});