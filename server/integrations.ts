/**
 * Explicit enable flags for optional integrations and in-process jobs.
 * An explicit true or false wins. Empty and unrecognized values are unset.
 */

export class IntegrationDisabledError extends Error {
  readonly status = 503;
  readonly code = "INTEGRATION_DISABLED";

  constructor(
    readonly integration: string,
    message?: string,
  ) {
    super(message ?? `${integration} is disabled`);
    this.name = "IntegrationDisabledError";
  }
}

export function integrationDisabledPayload(integration: string, message?: string) {
  return {
    error: message ?? `${integration} is disabled`,
    code: "INTEGRATION_DISABLED" as const,
    integration,
  };
}

export function parseExplicitFlag(value: string | undefined): boolean | null {
  const flag = value?.trim().toLowerCase();
  if (!flag) return null;
  if (flag === "1" || flag === "true" || flag === "on" || flag === "yes") return true;
  if (flag === "0" || flag === "false" || flag === "off" || flag === "no") return false;
  return null;
}

export function isProductionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.NODE_ENV || "").trim() === "production";
}

/**
 * In-process jobs. Unset is off in production and on in every other environment,
 * which is how these timers previously started during local development.
 */
export function isJobEnabled(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const explicit = parseExplicitFlag(env[name]);
  if (explicit !== null) return explicit;
  return !isProductionEnv(env);
}

/**
 * Optional integrations. Unset in production is enabled only when credentials
 * are already present. Unset outside production stays enabled, and the existing
 * missing-credential error still applies.
 */
export function isIntegrationEnabled(
  name: string,
  credentialsPresent: boolean,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const explicit = parseExplicitFlag(env[name]);
  if (explicit !== null) return explicit;
  if (isProductionEnv(env)) return credentialsPresent;
  return true;
}
