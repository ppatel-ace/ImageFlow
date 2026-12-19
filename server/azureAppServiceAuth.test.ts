import assert from "node:assert/strict";
import test from "node:test";
import {
  authorizeAzurePrincipal,
  configuredGroupIds,
  encodeClientPrincipal,
  isAnonymousHealthPath,
  resolveAuthMode,
} from "./azureAppServiceAuth";

const GROUP = "00000000-0000-0000-0000-000000000001";
const OTHER = "00000000-0000-0000-0000-000000000002";

function principal(groups: string[]): string {
  return encodeClientPrincipal({
    auth_typ: "aad",
    claims: [
      { typ: "http://schemas.microsoft.com/identity/claims/objectidentifier", val: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
      { typ: "preferred_username", val: "tech@example.com" },
      { typ: "name", val: "Technician" },
      ...groups.map((group) => ({ typ: "groups", val: group })),
    ],
  });
}

const env = { AZURE_AUTH_GROUP_IDS: GROUP } as NodeJS.ProcessEnv;

test("AUTH_MODE defaults to legacy and rejects unknown values", () => {
  assert.equal(resolveAuthMode({}), "legacy");
  assert.equal(resolveAuthMode({ AUTH_MODE: "portainer" }), "legacy");
  assert.equal(resolveAuthMode({ AUTH_MODE: "azure-app-service" }), "azure-app-service");
  assert.throws(() => resolveAuthMode({ AUTH_MODE: "magic" }));
});

test("legacy mode is selected by an empty AUTH_MODE", () => {
  assert.equal(resolveAuthMode({ AUTH_MODE: "  " }), "legacy");
});

test("a valid principal in an allowed group is accepted", () => {
  const result = authorizeAzurePrincipal(principal([GROUP, OTHER]), env);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.principal.email, "tech@example.com");
    assert.equal(result.principal.groups.length, 2);
  }
});

test("a missing principal is rejected", () => {
  const result = authorizeAzurePrincipal(undefined, env);
  assert.deepEqual(result, { ok: false, status: 401, error: "malformed_principal" });
});

test("a malformed principal is rejected", () => {
  const result = authorizeAzurePrincipal("not-base64-json", env);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 401);
});

test("a principal without the allowed group is rejected", () => {
  const result = authorizeAzurePrincipal(principal([OTHER]), env);
  assert.deepEqual(result, { ok: false, status: 403, error: "group_not_authorized" });
});

test("a principal with no group claim is rejected", () => {
  const result = authorizeAzurePrincipal(principal([]), env);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error, "group_not_authorized");
});

test("azure mode fails closed when no group object id is configured", () => {
  const result = authorizeAzurePrincipal(principal([GROUP]), {});
  assert.deepEqual(result, { ok: false, status: 403, error: "group_not_configured" });
});

test("a display name without an object id is not authorized", () => {
  const header = encodeClientPrincipal({
    auth_typ: "aad",
    claims: [
      { typ: "name", val: "Production NJ" },
      { typ: "groups", val: GROUP },
    ],
  });
  const result = authorizeAzurePrincipal(header, env);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 401);
});

test("base64 data that is not JSON is rejected", () => {
  const result = authorizeAzurePrincipal(Buffer.from("not json", "utf8").toString("base64"), env);
  assert.deepEqual(result, { ok: false, status: 401, error: "malformed_principal" });
});

test("optional identity claims may be absent when object id and group are present", () => {
  const header = encodeClientPrincipal({
    claims: [
      { typ: "oid", val: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
      { typ: "groups", val: GROUP },
    ],
  });
  const result = authorizeAzurePrincipal(header, env);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.principal.email, null);
    assert.equal(result.principal.preferredUsername, null);
    assert.equal(result.principal.name, null);
    assert.equal(result.principal.displayName, null);
    assert.equal(result.principal.provider, null);
    assert.deepEqual(result.principal.roles, []);
  }
});

test("provider, preferred username, display name, and roles are normalized", () => {
  const header = encodeClientPrincipal({
    auth_typ: "aad",
    claims: [
      { typ: "oid", val: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
      { typ: "preferred_username", val: "tech@example.com" },
      { typ: "name", val: "Technician" },
      { typ: "groups", val: GROUP },
      { typ: "roles", val: ["Estimator", "Supervisor"] },
    ],
  });
  const result = authorizeAzurePrincipal(header, env);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.principal.userId, "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
    assert.equal(result.principal.provider, "aad");
    assert.equal(result.principal.preferredUsername, "tech@example.com");
    assert.equal(result.principal.displayName, "Technician");
    assert.deepEqual(result.principal.roles, ["Estimator", "Supervisor"]);
  }
});

test("only health live and ready are anonymous Azure probe paths", () => {
  assert.equal(isAnonymousHealthPath("/health/live"), true);
  assert.equal(isAnonymousHealthPath("/health/ready"), true);
  assert.equal(isAnonymousHealthPath("/health"), false);
  assert.equal(isAnonymousHealthPath("/health/db"), false);
  assert.equal(isAnonymousHealthPath("/api/health/db"), false);
});

test("the principal parser never writes headers or claims to console logs", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./azureAppServiceAuth.ts", import.meta.url), "utf8");
  assert.equal(source.includes("console."), false);
  assert.equal(source.includes("console.log"), false);
});

test("display names are not accepted as group configuration", () => {
  assert.deepEqual(configuredGroupIds({ AZURE_AUTH_GROUP_IDS: "Production NJ" }), []);
  const result = authorizeAzurePrincipal(principal([GROUP]), { AZURE_AUTH_GROUP_IDS: "Production NJ" });
  assert.deepEqual(result, { ok: false, status: 403, error: "group_not_configured" });
});

test("base64 with invalid characters is rejected even when the payload otherwise decodes", () => {
  const result = authorizeAzurePrincipal(`!${principal([GROUP])}`, env);
  assert.deepEqual(result, { ok: false, status: 401, error: "malformed_principal" });
});

test("a non-GUID object id is rejected", () => {
  const header = encodeClientPrincipal({
    auth_typ: "aad",
    claims: [
      { typ: "oid", val: "not-a-guid" },
      { typ: "groups", val: GROUP },
    ],
  });
  const result = authorizeAzurePrincipal(header, env);
  assert.deepEqual(result, { ok: false, status: 401, error: "malformed_principal" });
});

test("role values containing spaces are preserved as single roles", () => {
  const header = encodeClientPrincipal({
    auth_typ: "aad",
    claims: [
      { typ: "oid", val: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" },
      { typ: "groups", val: GROUP },
      { typ: "roles", val: "Shop Supervisor" },
    ],
  });
  const result = authorizeAzurePrincipal(header, env);
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.principal.roles, ["Shop Supervisor"]);
});
