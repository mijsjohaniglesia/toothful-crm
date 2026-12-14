import type { Context } from "hono";

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  /** Optional Worker secret. If unset, lib/crypto.ts creates and stores a key on first use. */
  APP_ENCRYPTION_KEY?: string;
}

export interface Vars {
  userId: number;
}

export type AppEnv = { Bindings: Env; Variables: Vars };
export type Ctx = Context<AppEnv>;
