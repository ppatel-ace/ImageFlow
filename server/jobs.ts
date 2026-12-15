/**
 * In-process timers. Each job takes a PostgreSQL session advisory lock so only
 * one replica runs it. There is no separate worker process.
 */
import { isDatabaseConfigured, getPool } from "./db";
import { redactConnectionSecrets } from "./pgConfig";

export type LockOutcome = "ran" | "skipped" | "failed" | "stopped";

type StopFn = () => Promise<void> | void;

const stops: StopFn[] = [];
let stopped = false;

export function isSchedulingStopped(): boolean {
  return stopped;
}

export function trackStop(fn: StopFn): void {
  stops.push(fn);
}

export function resetSchedulingForTests(): void {
  stopped = false;
  stops.length = 0;
}

export async function stopScheduling(): Promise<void> {
  stopped = true;
  const fns = stops.splice(0, stops.length);
  for (const fn of fns) {
    try {
      await fn();
    } catch (err) {
      console.error(
        "[cron] stop failed",
        redactConnectionSecrets(err instanceof Error ? err.message : String(err)),
      );
    }
  }
}

type QueryClient = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ locked?: boolean }> }>;
  release: () => void;
};

async function defaultConnect(): Promise<QueryClient> {
  return getPool().connect();
}

function failureLine(job: string, started: number, err: unknown): string {
  const detail = redactConnectionSecrets(err instanceof Error ? err.message : String(err));
  return `[cron] ${job} failure runtimeMs=${Date.now() - started} ${detail}`;
}

/**
 * One-shot job. Logs start, lock acquired or skipped, then complete or failure.
 */
export async function runWithAdvisoryLock(
  job: string,
  key: number,
  fn: () => Promise<void>,
  connect: () => Promise<QueryClient> = defaultConnect,
): Promise<LockOutcome> {
  const started = Date.now();
  console.log(`[cron] ${job} start`);
  if (stopped) {
    console.log(`[cron] ${job} lock skipped`);
    return "stopped";
  }
  if (!isDatabaseConfigured()) {
    console.error(failureLine(job, started, new Error("DATABASE_URL is not set")));
    return "failed";
  }

  let client: QueryClient;
  try {
    client = await connect();
  } catch (err) {
    console.error(failureLine(job, started, err));
    return "failed";
  }

  let locked = false;
  try {
    const res = await client.query("SELECT pg_try_advisory_lock($1) AS locked", [key]);
    locked = Boolean(res.rows[0]?.locked);
    if (!locked) {
      console.log(`[cron] ${job} lock skipped`);
      return "skipped";
    }
    console.log(`[cron] ${job} lock acquired`);
    await fn();
    console.log(`[cron] ${job} complete runtimeMs=${Date.now() - started}`);
    return "ran";
  } catch (err) {
    console.error(failureLine(job, started, err));
    return "failed";
  } finally {
    if (locked) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [key]);
      } catch (err) {
        console.error(failureLine(job, started, err));
      }
    }
    client.release();
  }
}

export type HeldLock = {
  release: (error?: unknown) => Promise<void>;
};

/**
 * Holds a session lock until release. Used by loops that stay running.
 * Logs start and lock acquired or skipped immediately, then complete or
 * failure when the lock is released.
 */
export async function acquireJobLock(
  job: string,
  key: number,
  connect: () => Promise<QueryClient> = defaultConnect,
): Promise<HeldLock | null> {
  const started = Date.now();
  console.log(`[cron] ${job} start`);
  if (stopped) {
    console.log(`[cron] ${job} lock skipped`);
    return null;
  }
  if (!isDatabaseConfigured()) {
    console.error(failureLine(job, started, new Error("DATABASE_URL is not set")));
    return null;
  }

  let client: QueryClient;
  try {
    client = await connect();
  } catch (err) {
    console.error(failureLine(job, started, err));
    return null;
  }

  let locked = false;
  try {
    const res = await client.query("SELECT pg_try_advisory_lock($1) AS locked", [key]);
    locked = Boolean(res.rows[0]?.locked);
  } catch (err) {
    client.release();
    console.error(failureLine(job, started, err));
    return null;
  }

  if (!locked) {
    client.release();
    console.log(`[cron] ${job} lock skipped`);
    return null;
  }
  console.log(`[cron] ${job} lock acquired`);

  let released = false;
  const release = async (error?: unknown) => {
    if (released) return;
    released = true;
    try {
      await client.query("SELECT pg_advisory_unlock($1)", [key]);
      if (error) console.error(failureLine(job, started, error));
      else console.log(`[cron] ${job} complete runtimeMs=${Date.now() - started}`);
    } catch (err) {
      console.error(failureLine(job, started, err));
    } finally {
      client.release();
    }
  };
  trackStop(() => release());
  return { release };
}

export function trackInterval(timer: ReturnType<typeof setInterval>): void {
  trackStop(() => clearInterval(timer));
}

export function trackTimeout(timer: ReturnType<typeof setTimeout>): void {
  trackStop(() => clearTimeout(timer));
}

export function trackCron(task: { stop: () => void }): void {
  trackStop(() => task.stop());
}
