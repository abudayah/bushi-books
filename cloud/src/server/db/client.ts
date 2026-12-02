import pg from 'pg';
import { createDatabaseConnector } from '@aws-amplifygen3/db-js';

let cachedPool: pg.Pool | null = null;

/**
 * Returns a memoized PostgreSQL connection pool backed by Amplify Gen 3's
 * `createDatabaseConnector()` (uses `AMPLIFY_BACKEND_URL` locally or
 * `AMPLIFY_BACKEND_BRANCH_ARN` when deployed).
 */
export async function createAmplifyPgPool(): Promise<pg.Pool> {
  if (cachedPool) return cachedPool;
  const db = createDatabaseConnector();
  const config = await db.pgConfig();
  cachedPool = new pg.Pool(config);
  return cachedPool;
}

/**
 * Creates a standalone PostgreSQL pool from an explicit connection string
 * (used for `TEST_DATABASE_URL` integration tests and local scripts).
 */
export function createUrlPgPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString });
}
