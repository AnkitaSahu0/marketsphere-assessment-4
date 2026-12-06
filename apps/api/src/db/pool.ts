import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { logger } from '../infra/logger.js';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<QueryResult<T>>;
}

let pgPool: pg.Pool | null = null;
let pgliteInstance: PGlite | null = null;
let pgliteTxQueue: Promise<unknown> = Promise.resolve();

export async function getDb(): Promise<{
  query: DbClient['query'];
  withTransaction: <T>(fn: (client: DbClient) => Promise<T>) => Promise<T>;
  execRaw: (sql: string) => Promise<void>;
  close: () => Promise<void>;
  driver: 'pg' | 'pglite';
}> {
  if (env.usePglite) {
    if (!pgliteInstance) {
      if (env.nodeEnv === 'test') {
        pgliteInstance = new PGlite();
      } else {
        fs.mkdirSync(env.pgliteDataDir, { recursive: true });
        pgliteInstance = new PGlite(env.pgliteDataDir);
      }
      await pgliteInstance.waitReady;
      logger.info('Connected to embedded PostgreSQL (PGlite)', {
        dataDir: env.nodeEnv === 'test' ? ':memory:' : env.pgliteDataDir,
      });
    }
    const db = pgliteInstance;

    const query: DbClient['query'] = async <T = Record<string, unknown>>(
      sql: string,
      params: unknown[] = []
    ): Promise<QueryResult<T>> => {
      const res = await db.query<T>(sql, params);
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
      };
    };

    const withTransaction = async <T>(
      fn: (client: DbClient) => Promise<T>
    ): Promise<T> => {
      const run = async () => {
        return db.transaction(async (tx) => {
          const client: DbClient = {
            query: async <R = Record<string, unknown>>(
              sql: string,
              params: unknown[] = []
            ) => {
              const res = await tx.query<R>(sql, params);
              return {
                rows: res.rows,
                rowCount: res.affectedRows ?? res.rows.length,
              };
            },
          };
          return fn(client);
        });
      };
      const queued = pgliteTxQueue.then(run, run);
      pgliteTxQueue = queued.catch(() => undefined);
      return queued;
    };

    const execRaw = async (sql: string) => {
      await db.exec(sql);
    };

    const close = async () => {
      if (pgliteInstance) {
        await pgliteInstance.close();
        pgliteInstance = null;
      }
    };

    return { query, withTransaction, execRaw, close, driver: 'pglite' };
  }

  if (!pgPool) {
    pgPool = new pg.Pool({
      connectionString: env.databaseUrl,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
    logger.info('Connected to PostgreSQL pool');
  }

  const pool = pgPool;

  const query: DbClient['query'] = async <T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<QueryResult<T>> => {
    const res = await pool.query<T & pg.QueryResultRow>(sql, params);
    return {
      rows: res.rows,
      rowCount: res.rowCount ?? res.rows.length,
    };
  };

  const withTransaction = async <T>(
    fn: (client: DbClient) => Promise<T>
  ): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const wrapped: DbClient = {
        query: async <R = Record<string, unknown>>(
          sql: string,
          params: unknown[] = []
        ) => {
          const res = await client.query<R & pg.QueryResultRow>(sql, params);
          return {
            rows: res.rows,
            rowCount: res.rowCount ?? res.rows.length,
          };
        },
      };
      const result = await fn(wrapped);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  };

  const execRaw = async (sql: string) => {
    await pool.query(sql);
  };

  const close = async () => {
    if (pgPool) {
      await pgPool.end();
      pgPool = null;
    }
  };

  return { query, withTransaction, execRaw, close, driver: 'pg' };
}

export function resetTestDbHandle() {
  pgliteInstance = null;
  pgliteTxQueue = Promise.resolve();
}

export function getMigrationsDir(): string {
  return path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../db/migrations');
}
