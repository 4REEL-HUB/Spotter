// Push server for Spotter's alerts: a Cloudflare Worker with one Durable Object, which Cloudflare deploys from
// the repository (see wrangler.jsonc). It takes requests only from the site in ORIGIN, when that is set.
//
// The app asks for an alert at a time, with a message it encrypted for the device (RFC 8291),
// and may cancel it. At that time the Durable Object's alarm sends the message to the device's
// push endpoint, signed with this server's VAPID key (RFC 8292), which it creates on first use.
// It keeps one pending alert and nothing of it once it is sent.
//
// It belongs to one phone. The first that claims it with a secret of its own is the owner, and every request without
// that secret is refused. Of the secret it keeps only a hash. It logs nothing.
//
//   POST /claim     {secret}: {key}, the public VAPID key, for PushManager.subscribe
//   POST /schedule  {endpoint, at, body, ttl}: send body (base64url) to endpoint at `at` (ms since 1970); a phone
//                   that cannot be reached gets it up to `ttl` seconds later (two minutes when left out)
//   POST /cancel    {}: drop the pending alert
//
// Schedule and cancel hold the `secret` too.
//
// POST bodies are JSON sent as text/plain, so that a browser needs no preflight request.

const CONTACT = "https://4reel-hub.github.io/Spotter/";
/** Hosts of the browsers' push services; other endpoints are refused, so the server cannot be
 *  used to send requests elsewhere. */
const PUSH_HOSTS = /^(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w-]+\.notify\.windows\.com)$/;
const MAX_AHEAD = 8 * 24 * 3600 * 1000;
const MAX_TTL = 24 * 3600;
const MAX_BODY = 5000, MAX_REQUEST = 8000;

export default {
  async fetch(request, env) {
    // A browser may hide the site of a request ("null"). Only a claim must show it: the rest needs the secret.
    const origin = request.headers.get("Origin");
    const hidden = origin === "null" && new URL(request.url).pathname !== "/claim";
    if (env.ORIGIN && origin !== env.ORIGIN && !hidden) return cors(status(403));
    if (Number(request.headers.get("Content-Length")) > MAX_REQUEST) return cors(status(413));
    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));
    const scheduler = env.SCHEDULER.get(env.SCHEDULER.idFromName("main"));
    return cors(await scheduler.fetch(request));
  },
};

const cors = (response) => {
  const out = new Response(response.body, response);
  out.headers.set("Access-Control-Allow-Origin", "*");
  out.headers.set("Access-Control-Allow-Headers", "Content-Type");
  return out;
};
const status = (code) => new Response(null, { status: code });

function validEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && PUSH_HOSTS.test(url.hostname) && endpoint.length <= 1000;
  } catch {
    return false;
  }
}

export class Scheduler {
  constructor(ctx, env) {
    this.owner = `owner:${env?.OWNER ?? 1}`;
    this.ctx = ctx;
    this.storage = ctx.storage;
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method !== "POST") return status(404);
    let job;
    try {
      job = JSON.parse(await request.text());
    } catch {
      return status(400);
    }
    if (typeof job?.secret !== "string" || !/^[\w-]{43}$/.test(job.secret)) return status(403);
    const mine = toBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(job.secret))));
    const owner = await this.storage.get(this.owner);
    if (pathname === "/claim" && !owner) await this.storage.put(this.owner, mine);
    else if (owner !== mine) return status(403);
    if (pathname === "/claim") return Response.json({ key: (await this.keys()).publicKey });
    if (pathname === "/cancel") {
      await this.drop();
    } else if (pathname === "/schedule" && validEndpoint(job.endpoint) && Number.isFinite(job.at) && job.at - Date.now() < MAX_AHEAD
      && typeof job.body === "string" && job.body.length <= MAX_BODY) {
      await this.drop();
      await this.storage.put(`job:${job.endpoint}`, { endpoint: job.endpoint, at: job.at, body: job.body,
        ttl: Number.isFinite(job.ttl) ? Math.min(MAX_TTL, Math.max(0, Math.round(job.ttl))) : 120 });
    } else {
      return status(400);
    }
    await this.rearm();
    return status(204);
  }

  /** Forget the pending alert. */
  async drop() {
    for (const name of (await this.storage.list({ prefix: "job:" })).keys()) await this.storage.delete(name);
  }

  /** Send the alerts that are due, then wait for the next one. */
  async alarm() {
    const keys = await this.keys();
    for (const [name, job] of await this.storage.list({ prefix: "job:" })) {
      if (job.at > Date.now() + 500) continue;
      await this.storage.delete(name);
      await send(job, keys).catch(() => {});
    }
    await this.rearm();
  }

  /** Set the alarm to the earliest pending alert, or remove it when there is none. */
  async rearm() {
    const jobs = [...(await this.storage.list({ prefix: "job:" })).values()];
    if (jobs.length) await this.storage.setAlarm(Math.min(...jobs.map((j) => j.at)));
    else await this.storage.deleteAlarm();
  }

  /** The VAPID key pair as {publicKey (base64url, raw), privateKey (JWK)}, created once. */
  keys() {
    this.vapid ??= this.ctx.blockConcurrencyWhile(async () => {
      const stored = await this.storage.get("vapid");
      if (stored) return stored;
      const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
      const vapid = {
        publicKey: toBase64(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
        privateKey: await crypto.subtle.exportKey("jwk", pair.privateKey),
      };
      await this.storage.put("vapid", vapid);
      return vapid;
    });
    return this.vapid;
  }
}

/** Send an alert to its push endpoint (RFC 8030), authorized by a VAPID token (RFC 8292). */
export async function send(job, { publicKey, privateKey }) {
  const key = await crypto.subtle.importKey("jwk", privateKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const token = await signJwt({ aud: new URL(job.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 1800, sub: CONTACT }, key);
  return fetch(job.endpoint, {
    method: "POST",
    headers: {
      TTL: String(job.ttl ?? 120), Urgency: "high", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
      Authorization: `vapid t=${token}, k=${publicKey}`,
    },
    body: fromBase64(job.body),
  });
}

/** A JSON Web Token signed with ES256; WebCrypto's ECDSA signature is the r‖s form JWT needs. */
async function signJwt(claims, key) {
  const part = (value) => toBase64(new TextEncoder().encode(JSON.stringify(value)));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part(claims)}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${toBase64(new Uint8Array(signature))}`;
}

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64 = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
