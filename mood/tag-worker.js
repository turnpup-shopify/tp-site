// Cloudflare Worker that lets the /mood board change tags on existing images.
// Changing tags needs the Cloudinary API Secret, which can't live in a static site,
// so it lives here as a Worker secret instead. This file holds no secrets itself.
//
// Worker settings → Variables and secrets:
//   CLOUD_NAME      csu3pm6x
//   API_KEY         from Cloudinary → Settings → API Keys
//   API_SECRET      same place (add as type "Secret")
//   PASSPHRASE      anything you like; the board asks for it once (type "Secret")
//   ALLOWED_ORIGIN  comma-separated, e.g. https://alexturney.com,http://localhost:8000
//
// POST { public_id, add: ["space"], remove: ["light"] }  with header X-Passphrase
// → { public_id, tags: [...] }

const TAG = /^[a-z0-9_-]{1,40}$/;

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGIN || "").split(",").map((s) => s.trim());
    const cors = {
      "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Passphrase",
      "Vary": "Origin"
    };
    const reply = (status, body) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method !== "POST") return reply(405, { error: "POST only" });
    if (!allowed.includes(origin)) return reply(403, { error: "Origin not allowed" });
    if (!env.PASSPHRASE || request.headers.get("X-Passphrase") !== env.PASSPHRASE) {
      return reply(401, { error: "Wrong passphrase" });
    }

    let body;
    try { body = await request.json(); } catch { return reply(400, { error: "Bad JSON" }); }
    const { public_id } = body;
    const add = (body.add || []).filter((t) => TAG.test(t));
    const remove = (body.remove || []).filter((t) => TAG.test(t));
    if (typeof public_id !== "string" || !public_id || (!add.length && !remove.length)) {
      return reply(400, { error: "Need public_id and tags to add or remove" });
    }

    const auth = "Basic " + btoa(`${env.API_KEY}:${env.API_SECRET}`);
    const url = `https://api.cloudinary.com/v1_1/${env.CLOUD_NAME}/resources/image/upload/` +
      public_id.split("/").map(encodeURIComponent).join("/");

    // Read current tags first so tags the board doesn't know about are kept
    const cur = await fetch(url, { headers: { Authorization: auth } });
    const curData = await cur.json();
    if (!cur.ok) return reply(cur.status, { error: curData.error?.message || "Lookup failed" });

    const tags = new Set(curData.tags || []);
    add.forEach((t) => tags.add(t));
    remove.forEach((t) => tags.delete(t));

    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tags: [...tags].join(",") })
    });
    const data = await res.json();
    if (!res.ok) return reply(res.status, { error: data.error?.message || "Update failed" });
    return reply(200, { public_id, tags: data.tags || [] });
  }
};
