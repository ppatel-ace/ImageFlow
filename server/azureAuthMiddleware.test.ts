import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { registerAceSsoRoutes, requireAceSsoApp, syntheticLocalUserAllowed, isImageflowAdminUser } from "./aceSso";
import { encodeClientPrincipal } from "./azureAppServiceAuth";

const GROUP = "00000000-0000-0000-0000-000000000001";
const OBJECT_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

function validHeader(): string {
  return encodeClientPrincipal({
    auth_typ: "aad",
    claims: [
      { typ: "oid", val: OBJECT_ID },
      { typ: "preferred_username", val: "tech@example.com" },
      { typ: "name", val: "Technician" },
      { typ: "groups", val: GROUP },
    ],
  });
}

function mockResponse() {
  return {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
    send(body: unknown) {
      this.body = body;
      return this;
    },
  };
}

function envFor(t: TestContext, values: Record<string, string | undefined>): void {
  const keys = ["AUTH_MODE", "AZURE_AUTH_GROUP_IDS", "ENABLE_SSO", "NODE_ENV", "ENABLE_LOCAL_DEV_USER", "IMAGEFLOW_ADMIN_GROUP_IDS", "IMAGEFLOW_ADMIN_EMAILS"];
  const old = new Map(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  t.after(() => {
    for (const key of keys) {
      const value = old.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("production never enables the synthetic local-dev user", () => {
  assert.equal(syntheticLocalUserAllowed({ NODE_ENV: "production" }), false);
  assert.equal(syntheticLocalUserAllowed({ NODE_ENV: "production", ENABLE_LOCAL_DEV_USER: "true" }), false);
  assert.equal(syntheticLocalUserAllowed({ NODE_ENV: "development" }), true);
  assert.equal(syntheticLocalUserAllowed({ NODE_ENV: "development", ENABLE_LOCAL_DEV_USER: "false" }), false);
});

test("azure mode protects an API route when the principal is missing", (t) => {
  envFor(t, { AUTH_MODE: "azure-app-service", AZURE_AUTH_GROUP_IDS: GROUP, NODE_ENV: "production" });
  const req = { headers: {} } as any;
  const res = mockResponse();
  let called = false;
  requireAceSsoApp("imageflow")(req, res as any, () => { called = true; });
  assert.equal(called, false);
  assert.equal(res.statusCode, 401);
});

test("azure mode authorizes an API route and exposes the normalized user", (t) => {
  envFor(t, { AUTH_MODE: "azure-app-service", AZURE_AUTH_GROUP_IDS: GROUP, NODE_ENV: "production" });
  const req = { headers: { "x-ms-client-principal": validHeader() } } as any;
  const res = mockResponse();
  let called = false;
  requireAceSsoApp("imageflow")(req, res as any, () => { called = true; });
  assert.equal(called, true);
  assert.equal(req.aceSsoUser.id, OBJECT_ID);
  assert.equal(req.aceSsoUser.email, "tech@example.com");
});

test("legacy mode keeps non-production local development behavior when SSO is off", (t) => {
  envFor(t, { AUTH_MODE: "legacy", ENABLE_SSO: "false", NODE_ENV: "development" });
  const req = { headers: {} } as any;
  const res = mockResponse();
  let called = false;
  requireAceSsoApp("imageflow")(req, res as any, () => { called = true; });
  assert.equal(called, true);
  assert.equal(req.aceSsoUser.id, "local-dev");
});

test("legacy production without SSO fails closed instead of creating a synthetic user", (t) => {
  envFor(t, { AUTH_MODE: "legacy", ENABLE_SSO: "false", NODE_ENV: "production" });
  const req = { headers: {} } as any;
  const res = mockResponse();
  let called = false;
  requireAceSsoApp("imageflow")(req, res as any, () => { called = true; });
  assert.equal(called, false);
  assert.equal(res.statusCode, 500);
});


function mockAuthRoutes() {
  const handlers = new Map<string, (req: any, res: any) => unknown>();
  const app = {
    get(path: string, handler: (req: any, res: any) => unknown) {
      handlers.set(`GET ${path}`, handler);
      return app;
    },
    post(path: string, handler: (req: any, res: any) => unknown) {
      handlers.set(`POST ${path}`, handler);
      return app;
    },
  };
  registerAceSsoRoutes(app as any, "imageflow");
  return handlers;
}

test("azure mode protects the SSO logout routes when the principal is missing", (t) => {
  envFor(t, { AUTH_MODE: "azure-app-service", AZURE_AUTH_GROUP_IDS: GROUP, NODE_ENV: "production" });
  const handlers = mockAuthRoutes();
  for (const key of ["POST /api/auth/sso/logout", "GET /api/auth/sso/logout"]) {
    const res = mockResponse();
    handlers.get(key)?.({ headers: {} }, res as any);
    assert.equal(res.statusCode, 401, key);
  }
});

test("azure mode permits SSO logout for an authorized principal", (t) => {
  envFor(t, { AUTH_MODE: "azure-app-service", AZURE_AUTH_GROUP_IDS: GROUP, NODE_ENV: "production" });
  const handlers = mockAuthRoutes();
  const res = {
    ...mockResponse(),
    cookie() { return this; },
    clearCookie() { return this; },
    redirect() { return this; },
  };
  handlers.get("POST /api/auth/sso/logout")?.({ headers: { "x-ms-client-principal": validHeader() } }, res as any);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true });
});

test("azure mode grants admin via Entra group object IDs, not display names", (t) => {
  envFor(t, { AUTH_MODE: "azure-app-service", AZURE_AUTH_GROUP_IDS: GROUP, NODE_ENV: "production", IMAGEFLOW_ADMIN_GROUP_IDS: GROUP });
  const req = { headers: { "x-ms-client-principal": validHeader() } } as any;
  const res = mockResponse();
  requireAceSsoApp("imageflow")(req, res as any, () => {});
  assert.equal(isImageflowAdminUser(req.aceSsoUser), true);
});

test("a bare Entra group GUID is not admin unless IMAGEFLOW_ADMIN_GROUP_IDS lists it", (t) => {
  envFor(t, { AUTH_MODE: "azure-app-service", AZURE_AUTH_GROUP_IDS: GROUP, NODE_ENV: "production" });
  const user = { id: OBJECT_ID, sub: OBJECT_ID, email: "tech@example.com", name: "Tech", groups: [GROUP], apps: ["imageflow"] };
  assert.equal(isImageflowAdminUser(user as any), false);
});

test("admin roles claim and email allowlist work in every mode", (t) => {
  envFor(t, { NODE_ENV: "production", IMAGEFLOW_ADMIN_EMAILS: "boss@example.com" });
  assert.equal(isImageflowAdminUser({ id: "x", sub: "x", email: "t@e.com", name: "", roles: ["ImageFlow.Admin"] } as any), true);
  assert.equal(isImageflowAdminUser({ id: "x", sub: "x", email: "boss@example.com", name: "" } as any), true);
  assert.equal(isImageflowAdminUser({ id: "x", sub: "x", email: "t@e.com", name: "", roles: ["Estimator"] } as any), false);
});
