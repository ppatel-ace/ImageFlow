import assert from "node:assert/strict";
import test from "node:test";
import { getAzureCredentialMode, sharePointCredentialsPresent, sharePointUsesManagedIdentity } from "./sharepoint";

test("managed identity is selected only by SHAREPOINT_AUTH_MODE", () => {
  const previous = process.env.SHAREPOINT_AUTH_MODE;
  const flag = process.env.ENABLE_SHAREPOINT;
  delete process.env.SHAREPOINT_AUTH_MODE;
  assert.equal(sharePointUsesManagedIdentity(), false);

  process.env.SHAREPOINT_AUTH_MODE = "managed-identity";
  delete process.env.ENABLE_SHAREPOINT;
  assert.equal(getAzureCredentialMode(), "managed-identity");
  assert.equal(sharePointCredentialsPresent(), false);

  process.env.ENABLE_SHAREPOINT = "true";
  assert.equal(sharePointCredentialsPresent(), true);

  if (previous === undefined) delete process.env.SHAREPOINT_AUTH_MODE;
  else process.env.SHAREPOINT_AUTH_MODE = previous;
  if (flag === undefined) delete process.env.ENABLE_SHAREPOINT;
  else process.env.ENABLE_SHAREPOINT = flag;
});
