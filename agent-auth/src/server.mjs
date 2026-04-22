import { createHash, randomBytes } from "node:crypto";
import { promises as fs, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.dirname(__dirname);
const publicDir = path.join(rootDir, "public");
const dataDir = path.join(rootDir, "data");
const dbPath = path.join(dataDir, "poc-db.json");

const env = loadEnv(path.join(rootDir, ".env"));
const config = {
  port: Number(env.PORT || 3000),
  appBaseUrl: env.APP_BASE_URL || "http://localhost:3000",
  microsoftClientId: env.MICROSOFT_CLIENT_ID || "",
  microsoftClientSecret: env.MICROSOFT_CLIENT_SECRET || "",
  microsoftTenantId: env.MICROSOFT_TENANT_ID || "common",
  microsoftRedirectPath: env.MICROSOFT_REDIRECT_PATH || "/auth/microsoft/callback",
  microsoftScopes: splitScopes(
    env.MICROSOFT_SCOPES || "openid profile email offline_access User.Read"
  ),
  sessionCookieName: env.SESSION_COOKIE_NAME || "agent_auth_session",
  demoInternalUserDomain: env.DEMO_INTERNAL_USER_DOMAIN || "contoso.local"
};

const redirectUri = new URL(config.microsoftRedirectPath, config.appBaseUrl).toString();
const sessions = new Map();
const pendingBinds = new Map();

await ensureDb();

const server = http.createServer(async (req, res) => {
  try {
    await route(req, res);
  } catch (error) {
    console.error(error);
    sendJson(res, 500, {
      error: "internal_error",
      message: error.message
    });
  }
});

server.listen(config.port, () => {
  console.log(`Agent Auth POC listening on ${config.appBaseUrl}`);
});

async function route(req, res) {
  const url = new URL(req.url, config.appBaseUrl);
  const method = req.method || "GET";

  if (method === "GET" && url.pathname === "/") {
    return serveFile(res, path.join(publicDir, "index.html"), "text/html; charset=utf-8");
  }

  if (method === "GET" && url.pathname === "/app.js") {
    return serveFile(res, path.join(publicDir, "app.js"), "text/javascript; charset=utf-8");
  }

  if (method === "GET" && url.pathname === "/styles.css") {
    return serveFile(res, path.join(publicDir, "styles.css"), "text/css; charset=utf-8");
  }

  if (method === "GET" && url.pathname === "/api/session") {
    const session = getSession(req);
    if (!session) {
      return sendJson(res, 200, { authenticated: false });
    }
    return sendJson(res, 200, {
      authenticated: true,
      user: session.user
    });
  }

  if (method === "POST" && url.pathname === "/api/session/login") {
    const body = await readJsonBody(req);
    const displayName = `${body.displayName || ""}`.trim();
    const emailAlias = sanitizeAlias(body.emailAlias);

    if (!displayName || !emailAlias) {
      return sendJson(res, 400, {
        error: "invalid_login_request",
        message: "displayName and emailAlias are required."
      });
    }

    const sessionId = randomId("sess");
    const user = {
      internalUserId: randomId("usr"),
      displayName,
      email: `${emailAlias}@${config.demoInternalUserDomain}`
    };

    sessions.set(sessionId, { sessionId, user, createdAt: new Date().toISOString() });
    setCookie(res, config.sessionCookieName, sessionId, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      maxAge: 60 * 60 * 8
    });

    return sendJson(res, 200, {
      authenticated: true,
      user
    });
  }

  if (method === "POST" && url.pathname === "/api/auth/microsoft/bind/start") {
    const session = requireSession(req, res);
    if (!session) {
      return;
    }

    if (!config.microsoftClientId) {
      return sendJson(res, 400, {
        error: "missing_client_id",
        message: "Set MICROSOFT_CLIENT_ID in .env before starting the bind flow."
      });
    }

    const body = await readJsonBody(req);
    const requestedScopes = normalizeRequestedScopes(body.requestedScopes, config.microsoftScopes);
    const state = randomId("state");
    const nonce = randomId("nonce");
    const codeVerifier = randomBytes(48).toString("base64url");
    const codeChallenge = createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");
    const returnUrl = typeof body.returnUrl === "string" ? body.returnUrl : "/";

    pendingBinds.set(state, {
      sessionId: session.sessionId,
      internalUserId: session.user.internalUserId,
      requestedScopes,
      codeVerifier,
      nonce,
      returnUrl,
      createdAt: Date.now()
    });

    const authorizeUrl = new URL(
      `https://login.microsoftonline.com/${config.microsoftTenantId}/oauth2/v2.0/authorize`
    );
    authorizeUrl.searchParams.set("client_id", config.microsoftClientId);
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("redirect_uri", redirectUri);
    authorizeUrl.searchParams.set("response_mode", "query");
    authorizeUrl.searchParams.set("scope", requestedScopes.join(" "));
    authorizeUrl.searchParams.set("state", state);
    authorizeUrl.searchParams.set("nonce", nonce);
    authorizeUrl.searchParams.set("code_challenge", codeChallenge);
    authorizeUrl.searchParams.set("code_challenge_method", "S256");

    return sendJson(res, 200, {
      bindRequestId: state,
      authorizeUrl: authorizeUrl.toString(),
      expiresIn: 600
    });
  }

  if (method === "GET" && url.pathname === config.microsoftRedirectPath) {
    return handleMicrosoftCallback(req, res, url);
  }

  if (method === "GET" && url.pathname === "/api/auth/microsoft/bind/status") {
    const session = getSession(req);
    if (!session) {
      return sendJson(res, 200, {
        bound: false,
        reason: "not_logged_in"
      });
    }

    const db = await readDb();
    const binding = db.bindings.find(
      (item) =>
        item.internalUserId === session.user.internalUserId &&
        item.provider === "microsoft" &&
        item.status !== "revoked"
    );

    if (!binding) {
      return sendJson(res, 200, {
        bound: false,
        internalUserId: session.user.internalUserId
      });
    }

    return sendJson(res, 200, {
      bound: true,
      internalUserId: binding.internalUserId,
      provider: binding.provider,
      loginHint: binding.loginHint,
      accountType: binding.accountType,
      tenantId: binding.tenantId,
      objectId: binding.objectId,
      scopes: binding.consentedScopes,
      tokenHealth: binding.token?.refreshToken ? "healthy" : "reauth_required",
      boundAt: binding.boundAt,
      lastTokenAt: binding.token?.savedAt || null
    });
  }

  if (method === "POST" && url.pathname === "/api/auth/microsoft/unbind") {
    const session = requireSession(req, res);
    if (!session) {
      return;
    }

    const db = await readDb();
    let updated = false;
    db.bindings = db.bindings.map((binding) => {
      if (
        binding.internalUserId === session.user.internalUserId &&
        binding.provider === "microsoft" &&
        binding.status !== "revoked"
      ) {
        updated = true;
        return {
          ...binding,
          status: "revoked",
          revokedAt: new Date().toISOString()
        };
      }
      return binding;
    });
    await writeDb(db);

    return sendJson(res, 200, {
      ok: true,
      updated
    });
  }

  return sendJson(res, 404, {
    error: "not_found"
  });
}

async function handleMicrosoftCallback(req, res, url) {
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  const errorDescription = url.searchParams.get("error_description");

  if (!state || !pendingBinds.has(state)) {
    return redirect(res, "/?bindStatus=invalid_state");
  }

  const pending = pendingBinds.get(state);
  pendingBinds.delete(state);

  if (error) {
    const bindStatus = encodeURIComponent(error);
    return redirect(res, `${pending.returnUrl}?bindStatus=${bindStatus}`);
  }

  if (!code) {
    return redirect(res, `${pending.returnUrl}?bindStatus=missing_code`);
  }

  const tokenResponse = await exchangeCodeForToken(code, pending);
  const claims = decodeJwtClaims(tokenResponse.id_token);
  if (pending.nonce && claims.nonce && pending.nonce !== claims.nonce) {
    return redirect(res, `${pending.returnUrl}?bindStatus=invalid_nonce`);
  }

  const db = await readDb();
  db.bindings = db.bindings.filter(
    (binding) =>
      !(
        binding.internalUserId === pending.internalUserId &&
        binding.provider === "microsoft" &&
        binding.status !== "revoked"
      )
  );

  db.bindings.push({
    id: randomId("link"),
    internalUserId: pending.internalUserId,
    provider: "microsoft",
    homeAccountId: claims.sub,
    tenantId: claims.tid || config.microsoftTenantId,
    objectId: claims.oid || null,
    subject: claims.sub || null,
    loginHint: claims.preferred_username || claims.email || null,
    accountType:
      claims.tid === "9188040d-6c67-4c5b-b112-36a304b66dad" ? "msa" : "aad_or_external",
    consentedScopes: tokenResponse.scope ? tokenResponse.scope.split(" ") : pending.requestedScopes,
    status: "active",
    boundAt: new Date().toISOString(),
    token: {
      accessToken: tokenResponse.access_token || null,
      refreshToken: tokenResponse.refresh_token || null,
      expiresIn: Number(tokenResponse.expires_in || 0),
      savedAt: new Date().toISOString()
    },
    rawClaims: claims
  });

  await writeDb(db);

  setCookie(res, config.sessionCookieName, pending.sessionId, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: 60 * 60 * 8
  });

  const status = errorDescription ? "partial" : "success";
  return redirect(res, `${pending.returnUrl}?bindStatus=${encodeURIComponent(status)}`);
}

async function exchangeCodeForToken(code, pending) {
  const body = new URLSearchParams();
  body.set("client_id", config.microsoftClientId);
  body.set("grant_type", "authorization_code");
  body.set("code", code);
  body.set("redirect_uri", redirectUri);
  body.set("scope", pending.requestedScopes.join(" "));
  body.set("code_verifier", pending.codeVerifier);
  if (config.microsoftClientSecret) {
    body.set("client_secret", config.microsoftClientSecret);
  }

  const response = await fetch(
    `https://login.microsoftonline.com/${config.microsoftTenantId}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body
    }
  );

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error_description || payload.error || "Token exchange failed.");
  }

  return payload;
}

function requireSession(req, res) {
  const session = getSession(req);
  if (!session) {
    sendJson(res, 401, {
      error: "not_authenticated",
      message: "Login to the demo app before binding a Microsoft account."
    });
    return null;
  }
  return session;
}

function getSession(req) {
  const cookies = parseCookies(req.headers.cookie || "");
  const sessionId = cookies[config.sessionCookieName];
  if (!sessionId) {
    return null;
  }
  return sessions.get(sessionId) || null;
}

async function ensureDb() {
  await fs.mkdir(dataDir, { recursive: true });
  try {
    await fs.access(dbPath);
  } catch {
    await writeDb({ bindings: [] });
  }
}

async function readDb() {
  const raw = await fs.readFile(dbPath, "utf8");
  return JSON.parse(raw);
}

async function writeDb(db) {
  await fs.writeFile(dbPath, JSON.stringify(db, null, 2), "utf8");
}

function loadEnv(filePath) {
  try {
    const raw = readFileSync(filePath, "utf8");
    const fileEnv = Object.fromEntries(
      raw
        .split(/\r?\n/)
        .filter((line) => line && !line.trim().startsWith("#"))
        .map((line) => {
          const index = line.indexOf("=");
          if (index === -1) {
            return [line.trim(), ""];
          }
          const key = line.slice(0, index).trim();
          const value = line.slice(index + 1).trim();
          return [key, value];
        })
    );
    return {
      ...process.env,
      ...fileEnv
    };
  } catch {
    return process.env;
  }
}

function splitScopes(scopeValue) {
  return scopeValue
    .split(/\s+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function normalizeRequestedScopes(requestedScopes, fallbackScopes) {
  const scopes = Array.isArray(requestedScopes) ? requestedScopes : fallbackScopes;
  return [...new Set(scopes.map((scope) => `${scope}`.trim()).filter(Boolean))];
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) {
    return {};
  }
  return JSON.parse(raw);
}

async function serveFile(res, filePath, contentType) {
  const content = await fs.readFile(filePath);
  res.writeHead(200, {
    "Content-Type": contentType
  });
  res.end(content);
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8"
  });
  res.end(JSON.stringify(payload, null, 2));
}

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function parseCookies(cookieHeader) {
  return Object.fromEntries(
    cookieHeader
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const index = part.indexOf("=");
        if (index === -1) {
          return [part, ""];
        }
        return [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
      })
  );
}

function setCookie(res, name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (options.maxAge) {
    parts.push(`Max-Age=${options.maxAge}`);
  }
  if (options.httpOnly) {
    parts.push("HttpOnly");
  }
  if (options.sameSite) {
    parts.push(`SameSite=${options.sameSite}`);
  }
  if (options.path) {
    parts.push(`Path=${options.path}`);
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}

function sanitizeAlias(value) {
  const alias = `${value || ""}`
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "");
  return alias;
}

function randomId(prefix) {
  return `${prefix}_${randomBytes(12).toString("hex")}`;
}

function decodeJwtClaims(token) {
  if (!token) {
    return {};
  }
  const [, payload = ""] = token.split(".");
  const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
}
