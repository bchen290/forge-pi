// Adds the models on forge (https://llm.brianhomelab.house) to pi.
// Install: pi install git:github.com/bchen290/forge-pi   Then /login forge-online and sign in in the browser.
// There are no keys in here: pi keeps your personal sign-in in ~/.pi/agent/auth.json. Don't share that file.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const API = "https://llm.brianhomelab.house/v1";
const SSO = "https://sso.brianhomelab.house/application/o";
const CLIENT_ID = "llm-api";
const CACHE = join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "forge-models.json"); // last model list, so pi starts without waiting

async function tokens(form: Record<string, string>, signal?: AbortSignal, oldRefresh = "") {
  const response = await fetch(`${SSO}/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...form }).toString(),
    signal,
  });
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error(`forge sign-in failed (${data.error ?? response.status}). Try /login again.`);
  return {
    access: data.access_token as string,
    refresh: (data.refresh_token ?? oldRefresh) as string,
    expires: Date.now() + data.expires_in * 1000 - 5 * 60 * 1000, // renew five minutes early
  };
}

async function login(callbacks: any) {
  const verifier = randomBytes(48).toString("base64url");
  const state = randomBytes(24).toString("base64url");
  let finish!: (code: string) => void;
  let fail!: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => ((finish = resolve), (fail = reject)));

  // The browser comes back to this one-time page, which only this computer can reach.
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback" || url.searchParams.get("state") !== state) {
      res.writeHead(404).end();
      return;
    }
    const got = url.searchParams.get("code");
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
    res.end(got ? "Signed in. You can close this tab and go back to pi." : "Sign-in was refused. Go back to pi.");
    if (got) finish(got);
    else fail(new Error(`forge sign-in refused: ${url.searchParams.get("error") ?? "no access"}`));
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const redirect = `http://127.0.0.1:${(server.address() as any).port}/callback`;
  const timer = setTimeout(() => fail(new Error("forge sign-in timed out after 5 minutes")), 5 * 60 * 1000);
  callbacks.signal?.addEventListener("abort", () => fail(new Error("Sign-in cancelled")), { once: true });
  try {
    callbacks.onAuth({
      url: `${SSO}/authorize/?${new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: redirect,
        response_type: "code",
        scope: "openid offline_access llm",
        state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      })}`,
      instructions: "Finish signing in in the browser.",
    });
    const form = { grant_type: "authorization_code", code: await code, redirect_uri: redirect, code_verifier: verifier };
    return await tokens(form, callbacks.signal);
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

function toModels(data: any[]) {
  return data.map((m) => {
    const thinking = m.meta?.llamaswap?.thinking; // "toggle" | "effort" | "none"
    const contextWindow = m.context_length || 32768;
    return {
      id: m.id as string,
      name: `${m.id} (forge online)`,
      reasoning: thinking === "toggle" || thinking === "effort",
      input: (m.architecture?.input_modalities?.includes("image") ? ["text", "image"] : ["text"]) as ("text" | "image")[],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow,
      maxTokens: Math.min(8192, Math.floor(contextWindow / 4)),
      compat: {
        supportsDeveloperRole: false,
        supportsReasoningEffort: thinking === "effort",
        maxTokensField: "max_tokens" as const,
        ...(thinking === "toggle" ? { thinkingFormat: "qwen-chat-template" as const } : {}),
      },
    };
  });
}

function cached() {
  try {
    return toModels(JSON.parse(readFileSync(CACHE, "utf8")));
  } catch {
    return [];
  }
}

export default function (pi: ExtensionAPI) {
  pi.registerProvider("forge-online", {
    name: "forge online",
    baseUrl: API,
    api: "openai-completions",
    models: cached(),
    async refreshModels({ credential, allowNetwork, signal }: any) {
      if (!allowNetwork || credential?.type !== "oauth") return cached();
      const response = await fetch(`${API}/models`, {
        headers: { Authorization: `Bearer ${credential.access}` },
        redirect: "manual", // a redirect means "not signed in"
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      });
      if (response.status === 403) throw new Error("forge: your account has no access. Ask the owner.");
      if (response.status !== 200) throw new Error(`forge: not reachable or not signed in (${response.status}). Try /login.`);
      const { data } = (await response.json()) as { data: any[] };
      writeFileSync(CACHE, JSON.stringify(data));
      return toModels(data);
    },
    oauth: {
      name: "forge online (Authentik sign-in)",
      login,
      refreshToken: (old: any, signal: AbortSignal) =>
        tokens({ grant_type: "refresh_token", refresh_token: old.refresh, scope: "openid offline_access llm" }, signal, old.refresh),
      getApiKey: (credentials: any) => credentials.access,
    },
  });
}
