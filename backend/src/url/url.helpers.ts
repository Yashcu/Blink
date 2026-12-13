/**
 * URL helper functions for the shortening service.
 * Centralized utilities for code generation, validation, and normalization.
 */

import { customAlphabet } from 'nanoid';
import { validateUrl } from '../shared/url.validator';
import { normalizeCode } from '../shared/normalize';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const DEFAULT_LENGTH = 7;
const nanoid = customAlphabet(ALPHABET, DEFAULT_LENGTH);

/**
 * Generates a random short code using nanoid.
 * @param length - Code length (default: 7, ~3.5 trillion combinations)
 * @returns Random short code string
 */
export function generateShortCode(length = DEFAULT_LENGTH): string {
    if (length === DEFAULT_LENGTH) {
        return nanoid();
    }
    return nanoid(length);
}

/**
 * Normalizes a short code or alias for consistent storage and lookup.
 * Trims whitespace and converts to lowercase.
 * @param value - Raw code/alias string
 * @returns Normalized lowercase string
 */
export function normalizeAlias(value: string): string {
    return normalizeCode(value);
}

/**
 * Validates and sanitizes a URL for shortening.
 * Prevents SSRF by blocking localhost, private IPs, and non-HTTP(S) protocols.
 * @param raw - Raw URL string from user input
 * @returns Parsed URL object (validated)
 * @throws Error if URL is invalid
 */
export function validateAndSanitizeUrl(raw: string): URL {
    return validateUrl(raw);
}

/**
 * Shortens a URL by generating a short code and validating the long URL.
 * @param longUrl - The full URL to shorten
 * @param _customAlias - Optional custom alias (must be normalized and unique)
 * @returns Object with short code and validation result
 */
export function shortenUrl(
    longUrl: string,
    _customAlias?: string
): { shortCode: string; valid: boolean; error?: string } {
    let valid = true;
    let error: string | undefined;

    try {
        validateAndSanitizeUrl(longUrl);
    } catch (err: any) {
        valid = false;
        error = err.message;
    }

    const shortCode = generateShortCode();

    return {
        shortCode,
        valid,
        error,
    };
}