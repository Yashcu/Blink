import axios from "axios";
import { BACKEND_URL } from "@/config/env";
import { toast } from "sonner";

// In-memory CSRF token cache for cross-origin setups where document.cookie can't read the backend cookie
let csrfTokenCache: string | null = null;

export function getCachedCsrfToken(): string | null {
    return csrfTokenCache;
}

export function setCachedCsrfToken(token: string | null): void {
    csrfTokenCache = token;
}

/**
 * Fetches CSRF token from backend and caches it in memory.
 * Call this on app initialization for cross-origin setups.
 * Note: api interceptor returns response.data directly, so response is already unwrapped.
 */
export async function fetchCsrfToken(): Promise<void> {
    try {
        const rawAxios = axios.create({
            baseURL: BACKEND_URL,
            withCredentials: true,
            headers: { "Content-Type": "application/json" },
        });
        const response = await rawAxios.get<{ success: boolean; csrfToken: string }>('/api/auth/csrf');
        if (response.data.success && response.data.csrfToken) {
            csrfTokenCache = response.data.csrfToken;
        }
    } catch {
        // Ignore - will fall back to cookie-based approach
    }
}

export const api = axios.create({
    baseURL: BACKEND_URL,
    withCredentials: true,
    headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
    },
});

// CSRF token interceptor: use cached token (for cross-origin) or read from cookie (same-origin)
api.interceptors.request.use((config) => {
    const method = config.method?.toUpperCase();
    if (method && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        // Try cached token first (for cross-origin), then fall back to cookie
        const csrfToken = csrfTokenCache ||
            document.cookie
                .split('; ')
                .find(row => row.startsWith('csrf='))
                ?.split('=')[1];
        if (csrfToken && config.headers) {
            config.headers.set('x-csrf-token', csrfToken);
        }
    }
    return config;
});

api.interceptors.response.use(
    (response) => response.data,
    (error) => {
        const status = error.response?.status;
        const backendError = error.response?.data;

        if (status === 401) {
            // Cookie cleared by backend; just redirect
            if (!window.location.pathname.startsWith("/login") &&
                !window.location.pathname.startsWith("/register")) {
                window.location.href = "/login";
            }
        }

        if (status === 429) {
            toast.error(backendError?.error || "Too many requests. Please slow down.");
        }

        const message = backendError?.error || error.message || "An unexpected error occurred";
        const code = backendError?.code || "UNKNOWN_ERROR";

        return Promise.reject({ status, error: message, code });
    }
);

export const apiFetch = async <T>(path: string, options?: any): Promise<T> => {
    const method = options?.method || "GET";
    const data = options?.body ? JSON.parse(options.body) : undefined;

    return api.request<any, T>({
        url: path,
        method,
        data,
    });
};