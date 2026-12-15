/**
 * Liveness does not touch PostgreSQL. Readiness checks connectivity and the
 * tables this application owns. ImageFlow does not use a database session store
 * (ACE SSO is a JWT cookie), so readiness does not query one.
 */
import type { Express } from "express";
import { getPool, isDatabaseConfigured } from "./db";
import { redactConnectionSecrets } from "./pgConfig";
import { findMissingObjects, REQUIRED_OBJECTS } from "./schemaBootstrap";

export type ReadinessChecks = {
  database: "ok" | "fail" | "skipped";
  objects: "ok" | "fail" | "skipped";
  session: "not_used";
};

export type ReadinessBody = {
  status: "ok" | "unavailable";
  checks: ReadinessChecks;
  missing: string[];
  error?: string;
};

export type ReadinessProbe = {
  configured: boolean;
  select1: () => Promise<void>;
  missingObjects: () => Promise<string[]>;
};

function unavailable(checks: ReadinessChecks, missing: string[], error: string): ReadinessBody {
  return {
    status: "unavailable",
    checks,
    missing,
    error: redactConnectionSecrets(error),
  };
}

export async function evaluateReadiness(probe?: ReadinessProbe): Promise<ReadinessBody> {
  const configured = probe?.configured ?? isDatabaseConfigured();
  if (!configured) {
    return unavailable(
      { database: "fail", objects: "skipped", session: "not_used" },
      [],
      "DATABASE_URL is not set",
    );
  }

  const select1 =
    probe?.select1 ??
    (async () => {
      await getPool().query("SELECT 1");
    });
  try {
    await select1();
  } catch (err) {
    return unavailable(
      { database: "fail", objects: "skipped", session: "not_used" },
      [],
      err instanceof Error ? err.message : String(err),
    );
  }

  const missingObjects =
    probe?.missingObjects ??
    (async () => {
      const client = await getPool().connect();
      try {
        return await findMissingObjects(client, REQUIRED_OBJECTS);
      } finally {
        client.release();
      }
    });
  try {
    const missing = await missingObjects();
    if (missing.length) {
      return unavailable(
        { database: "ok", objects: "fail", session: "not_used" },
        missing,
        `Missing required database objects: ${missing.join(", ")}`,
      );
    }
  } catch (err) {
    return unavailable(
      { database: "ok", objects: "fail", session: "not_used" },
      [],
      err instanceof Error ? err.message : String(err),
    );
  }

  return { status: "ok", checks: { database: "ok", objects: "ok", session: "not_used" }, missing: [] };
}

export function registerHealthRoutes(app: Express): void {
  app.get("/health/live", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  app.get("/health/ready", async (_req, res) => {
    try {
      const body = await evaluateReadiness();
      res.status(body.status === "ok" ? 200 : 503).json(body);
    } catch (err) {
      res.status(503).json(
        unavailable(
          { database: "fail", objects: "skipped", session: "not_used" },
          [],
          err instanceof Error ? err.message : String(err),
        ),
      );
    }
  });
}
