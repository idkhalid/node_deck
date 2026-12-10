import assert from "node:assert/strict";
import test from "node:test";
import { dispatchPowerAction } from "../src/providers/index.ts";

test("Contabo start action authenticates and posts to /actions/start", async () => {
  const calls: Array<{ url: string; method?: string; headers?: Record<string, string> }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push({
      url,
      method: init?.method,
      headers: init?.headers as Record<string, string>,
    });

    if (url.includes("openid-connect/token")) {
      return new Response(JSON.stringify({ access_token: "contabo-jwt" }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: [] }), { status: 201 });
  };

  const res = await dispatchPowerAction(
    "contabo",
    "12345",
    "start",
    {
      CONTABO_CLIENT_ID: "cid",
      CONTABO_CLIENT_SECRET: "csec",
      CONTABO_API_USER: "user@example.com",
      CONTABO_API_PASSWORD: "pw",
    },
    mockFetch
  );

  assert.equal(res.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, "https://api.contabo.com/v1/compute/instances/12345/actions/start");
  assert.equal(calls[1].headers?.Authorization, "Bearer contabo-jwt");
});

test("Biznet GIO stop action authenticates with Keystone and posts os-stop to Nova", async () => {
  const calls: Array<{ url: string; body?: string; headers?: Record<string, string> }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push({
      url,
      body: typeof init?.body === "string" ? init.body : undefined,
      headers: init?.headers as Record<string, string>,
    });

    if (url.includes("auth/tokens")) {
      return new Response("{}", {
        status: 201,
        headers: { "X-Subject-Token": "openstack-token-abc" },
      });
    }
    return new Response("", { status: 202 });
  };

  const res = await dispatchPowerAction(
    "biznetgio",
    "vm-uuid-999",
    "stop",
    {
      BIZNET_AUTH_URL: "https://keystone.neo.id/v3/auth/tokens",
      BIZNET_NOVA_URL: "https://nova.neo.id/v2.1/proj1",
      BIZNET_USERNAME: "admin",
      BIZNET_PASSWORD: "secret",
      BIZNET_PROJECT_ID: "proj1",
    },
    mockFetch
  );

  assert.equal(res.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, "https://nova.neo.id/v2.1/proj1/servers/vm-uuid-999/action");
  assert.equal(calls[1].headers?.["X-Auth-Token"], "openstack-token-abc");
  assert.equal(calls[1].body, JSON.stringify({ "os-stop": null }));
});

test("Unsupported provider returns 400 error", async () => {
  const res = await dispatchPowerAction("unknown", "123", "start", {});
  assert.equal(res.ok, false);
  assert.equal(res.status, 400);
});
