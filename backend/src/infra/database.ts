import { Pool, types, PoolClient, QueryResultRow } from 'pg';
import { env } from '../config/env';
import { logger } from '../shared/logger';

types.setTypeParser(20, (val) => parseInt(val, 10));

const isProd = env.isProduction;

export const pool = new Pool({
    connectionString: env.DATABASE_URL,
    ssl: isProd
        ? {
            rejectUnauthorized: true,
            ca: env.DB_CA_PEM,
        }
        : false,
    max: Number(process.env.PG_POOL_MAX ?? 20),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
});

// Connection retry with exponential backoff for transient failures
const MAX_RETRIES = 3;
const BASE_RETRY_DELAY_MS = 100;

export async function queryWithRetry<T extends QueryResultRow>(
    text: string,
    params?: unknown[],
    retries = MAX_RETRIES,
): Promise<{ rows: T[] }> {
    try {
        return await pool.query<T>(text, params);
    } catch (err) {
        const pgError = err as { code?: string };
        // Retry on transient connection errors
        const isTransient = pgError.code === 'ECONNREFUSED' ||
            pgError.code === 'ETIMEDOUT' ||
            pgError.code === '57P01' || // admin shutdown
            pgError.code === '57P02' || // crash shutdown
            pgError.code === '57P03';   // cannot connect now

        if (isTransient && retries > 0) {
            const delay = BASE_RETRY_DELAY_MS * Math.pow(2, MAX_RETRIES - retries);
            logger.warn({ err, retriesLeft: retries, delay }, '[DB] Transient error, retrying...');
            await new Promise(resolve => setTimeout(resolve, delay));
            return queryWithRetry<T>(text, params, retries - 1);
        }
        throw err;
    }
}

// Helper to get a client with retry
export async function getClientWithRetry(): Promise<PoolClient> {
    await queryWithRetry<QueryResultRow>('SELECT 1');
    return pool.connect();
}

pool.on('error', (err) => {
    logger.error({ err }, '[DB] Unexpected error on idle client');
});

pool.on('connect', () => {
    logger.debug('[DB] New client connected');
});

// Pool monitoring
setInterval(() => {
    logger.debug({
        total: pool.totalCount,
        idle: pool.idleCount,
        waiting: pool.waitingCount,
    }, '[DB] Pool status');
}, 60_000);

pool.query('SELECT 1')
    .then(() => logger.info('[DB] Connected to PostgreSQL'))
    .catch((err) => {
        logger.fatal({ err }, '[DB] Failed to connect at startup');
    });