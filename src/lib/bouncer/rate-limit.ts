import 'server-only';

const lastHitMap = new Map<string, number>();
const slidingWindowMap = new Map<string, number[]>();

export function checkCooldownRateLimit(key: string, cooldownMs: number): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const prev = lastHitMap.get(key) ?? 0;
  const elapsed = now - prev;
  if (elapsed < cooldownMs) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((cooldownMs - elapsed) / 1000),
    };
  }
  lastHitMap.set(key, now);
  return { allowed: true, retryAfterSeconds: 0 };
}

export function checkSlidingWindowLimit(
  key: string,
  maxAttempts: number,
  windowMs: number,
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const recent = (slidingWindowMap.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length > 0) {
    slidingWindowMap.set(key, recent);
  } else {
    slidingWindowMap.delete(key);
  }
  if (recent.length >= maxAttempts) {
    const oldest = recent[0] ?? now;
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
    };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordSlidingWindowFailure(key: string, windowMs: number): void {
  const now = Date.now();
  const cutoff = now - windowMs;
  const recent = (slidingWindowMap.get(key) ?? []).filter((ts) => ts > cutoff);
  recent.push(now);
  slidingWindowMap.set(key, recent);
}

export function clearSlidingWindowKey(key: string): void {
  slidingWindowMap.delete(key);
}

export function resetRateLimitStoreForTests(): void {
  lastHitMap.clear();
  slidingWindowMap.clear();
}
