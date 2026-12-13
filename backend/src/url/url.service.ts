import { v7 as uuidv7 } from 'uuid';
import { UrlRepository } from '../repositories/url.repository';
import { validateUrl } from '../shared/url.validator';
import { generateShortCode } from '../shared/short-code';
import { redisCache } from '../infra/redis.cache';
import { logger } from '../shared/logger';
import { cacheHits, cacheMisses } from '../metrics/metrics';

interface UrlResponse {
    shortCode: string;
    longUrl: string;
    customAlias: string | null;
    createdAt?: Date;
    expiresAt?: Date | null;
}

interface CreateUrlParams {
    longUrl: string;
    userId: string;
    customAlias?: string;
}

interface UpdateUrlParams {
    longUrl?: string;
    expiresAt?: Date | null;
}

/**
 * URL service handling shorten, redirect, and management operations.
 * Uses cache-aside pattern for reads, direct cache invalidation for writes.
 * Optimized for redirect performance with alias cache and negative caching.
 */
export class UrlService {
    private repo = new UrlRepository();
    private readonly CACHE_TTL_SECONDS = 86400; // 24 hours
    private readonly MISS_TTL_SECONDS = 300; // 5 minutes for negative cache
    private readonly MIN_TTL_SECONDS = 60;
    private readonly MAX_TTL_SECONDS = 86400 * 7;
    private readonly MAX_CODE_RETRIES = 3;

    // --- READ PATH (Cache-Aside for performance) ---

    /**
     * Resolves a short code to its long URL (for management API).
     * Checks Redis cache first, falls back to database, warms cache on miss.
     * Uses unified cache schema: { longUrl, expiresAt }
     *
     * @param code - Short code or custom alias
     * @returns Long URL string or null if not found/expired
     */
    async resolve(code: string): Promise<string | null> {
        // 1. Check Cache
        const cached = await redisCache.get(`short:${code}`);
        if (cached) {
            try {
                const data = JSON.parse(cached) as { longUrl: string; expiresAt: string | null };
                if (data?.longUrl && !this.isExpired(data.expiresAt, Date.now())) {
                    return data.longUrl;
                }
            } catch {
                // Ignore parse errors, fall through to DB
            }
        }

        // 2. Check DB
        const url = await this.repo.findByShortCode(code);
        if (!url) return null;

        // 3. Warm Cache (Self-healing read) - use unified schema
        await this.warmCache(`short:${code}`, {
            long_url: url.longUrl,
            expiry_at: url.expiresAt,
        });

        return url.longUrl;
    }

    /**
     * Resolves a short code to its long URL (optimized for redirect path).
     * Cache hierarchy: alias cache -> short code cache -> database -> negative cache.
     * All cache operations are fail-open (never block redirect on cache errors).
     *
     * @param code - Short code or custom alias (trimmed)
     * @returns Long URL string or null if not found/expired
     */
    async resolveForRedirect(code: string): Promise<string | null> {
        code = code.trim();
        const now = Date.now();

        // Negative caching check (Fail-Open)
        try {
            if (await redisCache.get(`miss:${code}`)) return null;
        } catch {
            // fail-open: cache is best-effort
        }

        // 1. Try custom alias cache (Fail-Open)
        let aliasCache: string | null = null;
        try {
            aliasCache = await redisCache.get(`alias:${code}`);
        } catch {
            // fail-open: cache is best-effort
        }

        if (aliasCache) {
            try {
                const parsed = JSON.parse(aliasCache) as { longUrl: string; expiresAt: string | null };
                if (parsed?.longUrl && !this.isExpired(parsed.expiresAt, now)) {
                    cacheHits.inc({ type: 'alias' });
                    return parsed.longUrl;
                }
            } catch {
                // corrupt/invalid JSON -> treat as miss (silent)
            }
        }
        cacheMisses.inc({ type: 'alias' });

        // 2. Try short code cache (Fail-Open)
        let shortCache: string | null = null;
        try {
            shortCache = await redisCache.get(`short:${code}`);
        } catch {
            // fail-open: cache is best-effort
        }

        if (shortCache) {
            try {
                const parsed = JSON.parse(shortCache) as { longUrl: string; expiresAt: string | null };
                if (parsed?.longUrl && !this.isExpired(parsed.expiresAt, now)) {
                    cacheHits.inc({ type: 'short' });
                    return parsed.longUrl;
                }
            } catch {
                // corrupt -> miss
            }
        }
        cacheMisses.inc({ type: 'short' });

        // 3. DB fallback: custom alias
        const aliasRow = await this.repo.findByCustomAlias(code);
        if (aliasRow) {
            await this.warmCache(`alias:${code}`, aliasRow);
            return aliasRow.long_url;
        }

        // 4. DB fallback: short code
        const shortRow = await this.repo.findByShortCode(code);
        if (shortRow) {
            await this.warmCache(`short:${code}`, {
                long_url: shortRow.longUrl,
                expiry_at: shortRow.expiresAt,
            });
            return shortRow.longUrl;
        }

        // Negative caching (5 min TTL)
        try {
            await redisCache.set(`miss:${code}`, '1', { ex: this.MISS_TTL_SECONDS });
        } catch {
            // fail-open: cache is best-effort
        }

        return null;
    }

    /**
     * Gets URL details by code with ownership verification.
     *
     * @param code - Short code or custom alias
     * @param userId - Owner's user ID
     * @returns URL details or null if not found/unauthorized
     */
    async getUrlByCode(code: string, userId: string): Promise<UrlResponse | null> {
        const url = await this.repo.findOwnedByCode(code, userId);
        if (!url) return null;
        return {
            shortCode: url.shortCode,
            longUrl: url.longUrl,
            customAlias: url.customAlias,
            createdAt: url.createdAt,
            expiresAt: url.expiresAt,
        };
    }

    /**
     * Gets all URLs owned by a user.
     *
     * @param userId - Owner's user ID
     * @returns Array of user's URLs
     */
    async getUserUrls(userId: string): Promise<UrlResponse[]> {
        return this.repo.getUrlsByUserId(userId);
    }

    // --- WRITE PATHS (Direct cache invalidation) ---

    /**
     * Creates a new short URL.
     * Generates unique code, stores in DB, warms cache directly.
     *
     * @param params - URL creation parameters
     * @returns Created URL details
     * @throws Error if unique code generation fails after retries
     */
    async createUrl(params: CreateUrlParams): Promise<UrlResponse> {
        const url = validateUrl(params.longUrl);
        let shortCode = params.customAlias || this.generateCode();
        let retries = 0;

        while (retries < this.MAX_CODE_RETRIES) {
            const id = uuidv7();
            try {
                await this.repo.insertUrl({
                    id,
                    shortCode,
                    longUrl: url.toString(),
                    userId: params.userId,
                    customAlias: params.customAlias ?? undefined,
                });
                break;
            } catch (err) {
                const pgError = err as { code?: string };
                if (pgError.code === '23505' && !params.customAlias) {
                    shortCode = this.generateCode();
                    retries++;
                    continue;
                }
                throw err;
            }
        }

        if (retries >= this.MAX_CODE_RETRIES) throw new Error('Failed to generate unique code');

        // Warm cache directly (no event bus)
        await this.warmCacheOnCreate(shortCode, url.toString(), params.customAlias);

        return {
            shortCode,
            longUrl: url.toString(),
            customAlias: params.customAlias ?? null,
            createdAt: new Date(),
        };
    }

    /**
     * Updates an existing URL (longUrl and/or expiresAt).
     * Verifies ownership and non-expiration before updating.
     *
     * @param code - Short code or custom alias
     * @param userId - Owner's user ID
     * @param params - Fields to update
     * @returns Updated URL details or null if not found
     * @throws Error if URL is expired
     */
    async updateUrl(code: string, userId: string, params: UpdateUrlParams): Promise<UrlResponse | null> {
        const url = await this.repo.findOwnedByCode(code, userId);
        if (!url) return null;

        if (url.expiresAt && url.expiresAt <= new Date()) throw new Error('Cannot update expired URL');

        let nextLongUrl: string | undefined;
        if (params.longUrl !== undefined) {
            nextLongUrl = validateUrl(params.longUrl).toString();
        }

        await this.repo.updateUrlById(url.id, {
            longUrl: nextLongUrl,
            expiresAt: params.expiresAt !== undefined ? params.expiresAt : (url.expiresAt ?? null),
        });

        // Invalidate cache directly
        await this.invalidateUrlCache(url.shortCode, url.customAlias);

        return {
            shortCode: url.shortCode,
            longUrl: nextLongUrl ?? url.longUrl,
            customAlias: url.customAlias,
            expiresAt: params.expiresAt ?? url.expiresAt ?? null,
        };
    }

    /**
     * Deletes a URL by code with ownership verification.
     * Invalidates cache directly.
     *
     * @param code - Short code or custom alias
     * @param userId - Owner's user ID
     * @returns true if deleted, false if not found
     */
    async deleteUrl(code: string, userId: string): Promise<boolean> {
        const url = await this.repo.findOwnedByCode(code, userId);
        if (!url) return false;

        await this.repo.deleteById(url.id);

        // Invalidate cache directly
        await this.invalidateUrlCache(url.shortCode, url.customAlias);

        return true;
    }

    // --- Cache Helpers ---

    private isExpired(expiresAt: string | null, now: number): boolean {
        if (!expiresAt) return false;
        return new Date(expiresAt).getTime() <= now;
    }

    private async warmCache(key: string, row: { long_url: string; expiry_at: Date | null }): Promise<void> {
        const ttlSeconds = row.expiry_at
            ? Math.max(
                Math.floor((new Date(row.expiry_at).getTime() - Date.now()) / 1000),
                this.MIN_TTL_SECONDS,
            )
            : this.CACHE_TTL_SECONDS;

        const cappedTtl = Math.min(ttlSeconds, this.MAX_TTL_SECONDS);

        // Safe set - never throws
        await redisCache.set(
            key,
            {
                longUrl: row.long_url,
                expiresAt: row.expiry_at?.toISOString() ?? null,
            },
            { ex: cappedTtl },
        );
    }

    private async warmCacheOnCreate(shortCode: string, longUrl: string, customAlias?: string): Promise<void> {
        try {
            const cacheValue = { longUrl, expiresAt: null };
            await redisCache.set(`short:${shortCode}`, cacheValue, { ex: this.CACHE_TTL_SECONDS });
            if (customAlias) {
                await redisCache.set(`alias:${customAlias}`, { ...cacheValue, shortCode }, { ex: this.CACHE_TTL_SECONDS });
            }
            logger.debug({ shortCode }, 'Cache warmed');
        } catch (err) {
            logger.error({ err, shortCode }, 'Cache warm failed');
        }
    }

    private async invalidateUrlCache(shortCode: string, customAlias?: string | null): Promise<void> {
        try {
            const keys = [`short:${shortCode}`];
            if (customAlias) keys.push(`alias:${customAlias}`);
            await redisCache.del(keys);
            logger.debug({ shortCode }, 'Cache invalidated');
        } catch (err) {
            logger.error({ err, shortCode }, 'Cache invalidation failed');
        }
    }

    private generateCode(): string {
        return generateShortCode(7).trim();
    }
}
