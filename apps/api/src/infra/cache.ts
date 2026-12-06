import Redis from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

interface CacheEntry {
  value: string;
  expiresAt: number;
}

class CacheService {
  private redis: Redis | null = null;
  private redisReady = false;
  private memory = new Map<string, CacheEntry>();

  constructor() {
    if (env.redisUrl && env.nodeEnv !== 'test') {
      try {
        this.redis = new Redis(env.redisUrl, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          retryStrategy: () => null,
        });
        this.redis.on('ready', () => {
          this.redisReady = true;
          logger.info('Redis cache connected');
        });
        this.redis.on('error', () => {
          this.redisReady = false;
        });
        this.redis.connect().catch(() => {
          this.redisReady = false;
        });
      } catch {
        this.redis = null;
      }
    }
  }

  async get<T>(key: string): Promise<T | null> {
    if (this.redis && this.redisReady) {
      try {
        const raw = await this.redis.get(key);
        return raw ? (JSON.parse(raw) as T) : null;
      } catch {
        this.redisReady = false;
      }
    }
    const entry = this.memory.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.memory.delete(key);
      return null;
    }
    return JSON.parse(entry.value) as T;
  }

  async set(key: string, value: unknown, ttlSeconds = 30): Promise<void> {
    const serialized = JSON.stringify(value);
    if (this.redis && this.redisReady) {
      try {
        await this.redis.set(key, serialized, 'EX', ttlSeconds);
        return;
      } catch {
        this.redisReady = false;
      }
    }
    if (this.memory.size > 500) {
      const oldestKey = this.memory.keys().next().value;
      if (oldestKey) this.memory.delete(oldestKey);
    }
    this.memory.set(key, {
      value: serialized,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async invalidatePrefix(prefix: string): Promise<void> {
    for (const k of this.memory.keys()) {
      if (k.startsWith(prefix)) this.memory.delete(k);
    }
    if (this.redis && this.redisReady) {
      try {
        const keys = await this.redis.keys(`${prefix}*`);
        if (keys.length > 0) await this.redis.del(...keys);
      } catch {
        this.redisReady = false;
      }
    }
  }

  status(): { backend: 'redis' | 'memory' } {
    return { backend: this.redisReady ? 'redis' : 'memory' };
  }

  async close(): Promise<void> {
    if (this.redis) {
      await this.redis.quit().catch(() => undefined);
      this.redis = null;
      this.redisReady = false;
    }
  }
}

export const cache = new CacheService();
