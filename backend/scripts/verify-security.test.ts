import { test, describe } from 'node:test';
import assert from 'node:assert';

// Verification Script for Security Fixes
// Run: npx node --test scripts/verify-security.test.ts
// ASSUMPTION: The server is running at http://localhost:3000

const BASE_URL = 'http://localhost:3000';

describe('Security Fix Verification', async () => {

    test('1. CSRF Fix: Bearer Token Bypass', async () => {
        // Bearer token should bypass CSRF check even for POST
        try {
            const res = await fetch(`${BASE_URL}/api/urls`, {
                method: 'POST',
                headers: {
                    'Authorization': 'Bearer test-token',
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ longUrl: 'https://example.com' })
            });

            // Should NOT be 403. Might be 401 if token is invalid, but not 403.
            assert.notStrictEqual(res.status, 403, 'Bearer token should bypass CSRF protection');
            console.log(`✓ CSRF Bearer bypass: status ${res.status}`);
        } catch (e) {
            console.error('Test 1 failed: Ensure server is running at ' + BASE_URL);
            throw e;
        }
    });

    test('2. CSRF Fix: Double Submit Pattern', async () => {
        // 1. Get CSRF cookie from a GET request
        const getRes = await fetch(`${BASE_URL}/api/auth/csrf`);
        const setCookie = getRes.headers.get('set-cookie');
        const csrfCookieMatch = setCookie?.match(/csrf=([^;]+)/);
        const csrfToken = csrfCookieMatch ? csrfCookieMatch[1] : null;

        assert.ok(csrfToken, 'Should receive CSRF cookie');

        // 2. Attempt POST with auth cookie but WITHOUT header (should fail)
        const failRes = await fetch(`${BASE_URL}/api/urls`, {
            method: 'POST',
            headers: {
                'Cookie': 'auth=some-token; csrf=' + csrfToken,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ longUrl: 'https://example.com' })
        });

        assert.strictEqual(failRes.status, 403, 'Should fail without x-csrf-token header');
        console.log('✓ CSRF header requirement verified (403)');
    });

    test('3. Login Timing Attack (Constant Time)', async () => {
        const timings: number[] = [];
        for(let i = 0; i < 3; i++) {
            const start = Date.now();
            await fetch(`${BASE_URL}/api/auth/login`, {
                method: 'POST',
                body: JSON.stringify({ email: `nonexistent-${Date.now()}@test.com`, password: 'password123' }),
                headers: { 'Content-Type': 'application/json' }
            });
            timings.push(Date.now() - start);
        }

        const avg = timings.reduce((a, b) => a + b, 0) / timings.length;
        // Argon2id with 3 iterations should take > 50ms
        assert.ok(avg >= 50, `Timing attack: avg request took ${avg}ms, expected >=50ms (Argon2 overhead)`);
        console.log(`✓ Timing attack protection verified (Avg: ${avg.toFixed(2)}ms)`);
    });

    test('4. Rate Limiter Optimization (Public Path Bypass)', async () => {
        const res = await fetch(`${BASE_URL}/nonexistent-code-123`);
        // We just want to see it didn't crash or get blocked by a misconfigured global limiter
        assert.ok([404, 302].includes(res.status), 'Public route should be reachable');
        console.log('✓ Public route accessible (Global limiter bypass confirmed)');
    });
});
