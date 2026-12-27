// Talks to the real Supabase project. Used once config.js is filled in.
// It offers the same four things as js/demo.js: now, getState, call and scan.
(function () {
  "use strict";

  class ApiError extends Error {
    constructor(code) { super(code); this.code = code; }
  }

  // A secret key must never be used in a public page, so refuse to start with one.
  function isSecretKey(key) {
    if (key.startsWith("sb_secret_")) return true;
    try {
      return JSON.parse(atob(key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role === "service_role";
    } catch {
      return false;
    }
  }

  function createLiveApi(config) {
    const base = config.SUPABASE_URL.trim().replace(/\/(rest\/v1\/?)?$/, "");
    const key = config.SUPABASE_PUBLISHABLE_KEY.trim();
    if (isSecretKey(key)) throw new ApiError("secret_key");

    const headers = { apikey: key, "Content-Type": "application/json" };
    if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`; // older style of key

    async function request(path, options = {}, timeout = 20000) {
      let answer;
      try {
        answer = await fetch(base + path, { ...options, headers, signal: AbortSignal.timeout(timeout) });
      } catch {
        throw new ApiError("offline");
      }
      let body = null;
      try { body = await answer.json(); } catch { /* not every error has a readable body */ }
      return { status: answer.status, body };
    }

    async function read(path) {
      const { status, body } = await request(`/rest/v1/${path}`);
      if (status === 200 && Array.isArray(body)) return body;
      if (status === 404) throw new ApiError("setup_missing");
      if (status === 401 || status === 403) throw new ApiError("bad_key");
      throw new ApiError("offline");
    }

    return {
      demo: false,
      now: () => new Date(),

      async getState() {
        const [settings, players, predictions] = await Promise.all([
          read("settings?select=lock_at,max_players,categories,news_from,news_until"),
          read("players?select=id,name,created_at&order=created_at"),
          read("predictions?select=id,player_id,position,text,category,keywords,checked_at,checked_by,news_url,event_date&order=position"),
        ]);
        if (!settings[0]) throw new ApiError("setup_missing");
        return { settings: settings[0], players, predictions };
      },

      // Runs one database function. The answer always looks like
      // { ok: true, ... } or { ok: false, error: "reason" }.
      async call(name, input) {
        const { status, body } = await request(`/rest/v1/rpc/${name}`, { method: "POST", body: JSON.stringify(input) });
        if (body && typeof body.ok === "boolean") return body;
        return { ok: false, error: status === 404 ? "setup_missing" : "server" };
      },

      async scan(code, predictionId) {
        const { status, body } = await request("/functions/v1/scan-news", {
          method: "POST",
          body: JSON.stringify({ code, prediction_id: predictionId }),
        }, 160000);
        if (body && typeof body.ok === "boolean") return body;
        if (status === 404) return { ok: false, error: "scan_missing" };
        if (status === 401) return { ok: false, error: "scan_refused" };
        return { ok: false, error: "server" };
      },
    };
  }

  window.BingoLive = { createLiveApi, ApiError };
})();
