// ============================================================================
//  BINGO 2027 - "scan-news" EDGE FUNCTION
//
//  Paste this whole file into the Supabase website (see README.md, step 4).
//  The function name must be exactly:  scan-news
//
//  What it does: looks for headlines about ONE prediction per call.
//  It tries Google News first. If that fails, it tries GDELT.
//  It needs no extra keys: Supabase provides everything automatically.
// ============================================================================

// Which edition of Google News to search.
const GOOGLE_EDITION = "hl=en-US&gl=US&ceid=US:en";
// GDELT covers many languages. The site is in English, so only English news.
const GDELT_LANGUAGE = "sourcelang:english";

const MATCHES_SHOWN = 3;
const MATCHES_SAVED = 15; // a few spares, so dismissing one can reveal another
const TOTAL_TIME_MS = 110_000; // Supabase stops free functions after 150 seconds

type Headline = { title: string; source: string; date: string; url: string };

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ---------------------------------------------------------------------------
//  Words and ranking
// ---------------------------------------------------------------------------

const SMALL_WORDS = new Set(
  ("a an and any are as at be been before by for from had has have he her his i if in into is it its " +
    "least less more most of off on one or our out over she than that the their them there they this " +
    "to under until up was we were will with won't would you your happens happen gets get")
    .split(" "),
);

// Splits "keywords" into search terms. Words inside "double quotes" stay together.
export function searchTerms(keywords: string, text: string): string[] {
  const useKeywords = keywords.trim() !== "";
  const input = useKeywords ? keywords : text;
  const terms: string[] = [];
  for (const found of input.replace(/[“”]/g, '"').matchAll(/"([^"]+)"|[^\s"]+/g)) {
    if (found[1] !== undefined) {
      const phrase = found[1].replace(/[^\p{L}\p{N}\s.&'-]/gu, " ").replace(/\s+/g, " ").trim();
      if (phrase) terms.push(phrase.includes(" ") ? `"${phrase}"` : phrase);
      continue;
    }
    const word = found[0].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").replace(/[:()]/g, "");
    if (word && !SMALL_WORDS.has(word.toLowerCase())) terms.push(word);
  }
  return [...new Set(terms)].slice(0, useKeywords ? 10 : 6);
}

// "Elections" and "election" should count as the same word.
export function plainWords(text: string): string[] {
  return (text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/['’]s\b/g, "")
    .match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => !SMALL_WORDS.has(word))
    .map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));
}

// How many of the wanted words appear in the headline.
export function overlap(title: string, terms: string[]): number {
  const wanted = new Set(plainWords(terms.join(" ")));
  const present = new Set(plainWords(title));
  let count = 0;
  for (const word of wanted) if (present.has(word)) count++;
  return count;
}

const titleKey = (title: string) => plainWords(title).join(" ");

// Keeps headlines from the start date onward that share at least one word,
// best overlap first, without duplicates. Equal headlines stay in the order of
// the news source, which puts the most relevant ones first.
export function rankHeadlines(headlines: Headline[], terms: string[], newsFrom: string): Headline[] {
  const seen = new Set<string>();
  return headlines
    .filter((h) => /^https?:\/\//i.test(h.url) && h.title && h.date.slice(0, 10) >= newsFrom)
    .map((h) => ({ h, score: overlap(h.title, terms) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .filter(({ h }) => {
      const key = titleKey(h.title);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MATCHES_SAVED)
    .map(({ h }) => h);
}

export function withoutDismissed(headlines: Headline[], dismissed: { url: string; title: string }[]): Headline[] {
  const urls = new Set(dismissed.map((d) => d.url));
  const titles = new Set(dismissed.map((d) => titleKey(d.title)).filter(Boolean));
  return headlines.filter((h) => !urls.has(h.url) && !titles.has(titleKey(h.title)));
}

// ---------------------------------------------------------------------------
//  News sources
//  A source that cannot be read must throw an error. It must never return an
//  empty list, because that would look like "there is no news".
// ---------------------------------------------------------------------------

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function explain(error: unknown): string {
  if (error instanceof DOMException && error.name === "TimeoutError") return "did not answer in time";
  if (error instanceof TypeError) return "could not be reached";
  return error instanceof Error ? error.message : "unknown problem";
}

function decodeXml(text: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] !== "#") return named[code.toLowerCase()] ?? whole;
      const number = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : "";
    })
    .replace(/\s+/g, " ")
    .trim();
}

export function parseGoogleNews(xml: string): Headline[] {
  if (!/<rss[\s>]/i.test(xml) || !/<channel[\s>]/i.test(xml)) {
    throw new Error("sent a page that is not a news feed");
  }
  const headlines: Headline[] = [];
  for (const [, item] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const read = (tag: string) => decodeXml(item.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i"))?.[1] ?? "");
    const source = read("source");
    let title = read("title");
    // Google adds " - Source name" to the end of each headline.
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    const time = Date.parse(read("pubDate"));
    if (!title || Number.isNaN(time)) continue;
    headlines.push({
      title: title.slice(0, 300),
      source: source.slice(0, 100) || "Unknown source",
      date: new Date(time).toISOString(),
      url: read("link"),
    });
  }
  return headlines;
}

async function searchGoogleNews(terms: string[], newsFrom: string): Promise<Headline[]> {
  // "after:" leaves out the day itself, so ask for one day earlier.
  const dayBefore = new Date(Date.parse(newsFrom) - 86_400_000).toISOString().slice(0, 10);
  const query = encodeURIComponent(`${terms.join(" ")} after:${dayBefore}`);
  const url = `https://news.google.com/rss/search?q=${query}&${GOOGLE_EDITION}`;

  for (let attempt = 1; ; attempt++) {
    try {
      const answer = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; Bingo2027/1.0)", Accept: "application/rss+xml, text/xml" },
        signal: AbortSignal.timeout(12_000),
      });
      if (!answer.ok) throw new Error(`answered with error ${answer.status}`);
      return parseGoogleNews(await answer.text());
    } catch (error) {
      if (attempt >= 2) throw new Error(explain(error));
      await sleep(1500);
    }
  }
}

export function parseGdelt(body: string): Headline[] {
  if (!body.trim().startsWith("{")) {
    // GDELT explains problems in plain text, even with a "success" status.
    throw new Error(`answered: ${body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "nothing"}`);
  }
  let data: { articles?: { title?: string; domain?: string; seendate?: string; url?: string }[] };
  try {
    data = JSON.parse(body);
  } catch {
    try {
      // GDELT sometimes sends control characters or stray backslashes.
      data = JSON.parse(body.replace(/[\u0000-\u001f]/g, " ").replace(/\\(?!["\\/bfnrtu])/g, "\\\\"));
    } catch {
      throw new Error("sent an answer that could not be read");
    }
  }
  const headlines: Headline[] = [];
  for (const article of data.articles ?? []) {
    const d = String(article.seendate ?? "").match(/^(\d{4})(\d\d)(\d\d)T?(\d\d)(\d\d)(\d\d)Z?$/);
    if (!d || !article.title || !article.url) continue;
    headlines.push({
      title: decodeXml(article.title).slice(0, 300),
      source: String(article.domain ?? "Unknown source").slice(0, 100),
      date: `${d[1]}-${d[2]}-${d[3]}T${d[4]}:${d[5]}:${d[6]}.000Z`,
      url: article.url,
    });
  }
  return headlines;
}

async function searchGdelt(terms: string[], newsFrom: string, deadline: number): Promise<Headline[]> {
  // GDELT refuses searches that contain very short words.
  const usable = terms.filter((term) => term.replace(/"/g, "").length >= 3);
  if (usable.length === 0) throw new Error("needs a keyword with at least 3 letters");
  const stamp = (date: Date) => date.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const url = "https://api.gdeltproject.org/api/v2/doc/doc?query=" +
    encodeURIComponent(`${usable.join(" ")} ${GDELT_LANGUAGE}`) +
    `&mode=artlist&format=json&maxrecords=75&sort=hybridrel` +
    `&startdatetime=${stamp(new Date(newsFrom))}&enddatetime=${stamp(new Date())}`;

  let problem = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    // The database hands out turns, so everybody together stays below
    // one request every 5 seconds.
    const wait = Number(await database("scan_gdelt_wait", {}));
    if (Date.now() + wait + 20_000 > deadline) {
      throw new Error(problem || "is busy with other scans, please try again in a minute");
    }
    await sleep(wait);
    try {
      const answer = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      const body = await answer.text();
      if (answer.status === 429 || /limit requests/i.test(body.slice(0, 300))) {
        problem = "is receiving too many requests (error 429)";
        continue;
      }
      if (answer.status >= 500) {
        problem = `answered with error ${answer.status}`;
        continue;
      }
      if (!answer.ok) throw new Error(`answered with error ${answer.status}`);
      return parseGdelt(body);
    } catch (error) {
      problem = explain(error);
      if (!(error instanceof DOMException || error instanceof TypeError)) break; // trying again will not help
    }
  }
  throw new Error(problem);
}

// ---------------------------------------------------------------------------
//  Database
// ---------------------------------------------------------------------------

// Supabase puts this key into the function automatically. It never leaves the
// server. Newer projects use SUPABASE_SECRET_KEYS, older ones the second name.
function secretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    const key = keys.default ?? Object.values(keys)[0];
    if (key) return String(key);
  } catch { /* fall through to the older name */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

async function database(name: string, input: unknown) {
  const key = secretKey();
  const headers: Record<string, string> = { apikey: key, "Content-Type": "application/json" };
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`; // older style of key
  const answer = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers,
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await answer.text();
  if (!answer.ok) throw new Error(`Database function ${name} failed (${answer.status}): ${body.slice(0, 300)}`);
  return body ? JSON.parse(body) : null;
}

// ---------------------------------------------------------------------------
//  The function itself
// ---------------------------------------------------------------------------

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export async function handle(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return reply(405, { ok: false, error: "bad_request" });

  const started = Date.now();
  try {
    let input: { code?: unknown; prediction_id?: unknown } | null = null;
    try {
      input = await request.json();
    } catch { /* handled just below */ }
    const code = input?.code;
    const id = input?.prediction_id;
    if (typeof code !== "string" || typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
      return reply(400, { ok: false, error: "bad_request" });
    }

    // 1. The database checks the group code and slows down repeated guesses.
    const visitor = request.headers.get("cf-connecting-ip") ??
      request.headers.get("x-forwarded-for")?.split(",")[0] ?? "unknown";
    const job = await database("scan_begin", { p_code: code, p_prediction_id: id, p_visitor: visitor });
    if (!job.ok) return reply(job.error === "too_many_guesses" ? 429 : 403, job);
    if (job.checked) return reply(409, { ok: false, error: "already_checked" });
    if (new Date().toISOString().slice(0, 10) < job.news_from) return reply(409, { ok: false, error: "too_early" });

    const terms = searchTerms(job.keywords, job.text);
    if (terms.length === 0) return reply(422, { ok: false, error: "no_keywords" });
    const query = terms.join(" ");

    // 2. Reuse results from the last 24 hours if the keywords are still the same.
    if (job.saved && job.saved.query === query) {
      return reply(200, {
        ok: true,
        cached: true,
        source: job.saved.source,
        scanned_at: job.saved.scanned_at,
        matches: withoutDismissed(job.saved.matches, job.dismissed).slice(0, MATCHES_SHOWN),
      });
    }

    // 3. Google News first, GDELT only if Google News fails.
    const failures: { source: string; reason: string }[] = [];
    let found: Headline[] | null = null;
    let source = "Google News";
    try {
      found = await searchGoogleNews(terms, job.news_from);
    } catch (error) {
      failures.push({ source, reason: explain(error) });
      source = "GDELT";
      try {
        found = await searchGdelt(terms, job.news_from, started + TOTAL_TIME_MS);
      } catch (error) {
        failures.push({ source, reason: explain(error) });
      }
    }
    // Failed searches are not saved, so the next scan really tries again.
    if (found === null) return reply(502, { ok: false, error: "news_failed", failures });

    const ranked = rankHeadlines(found, terms, job.news_from);
    try {
      await database("scan_save", { p_prediction_id: id, p_query: query, p_source: source, p_matches: ranked });
    } catch (error) {
      console.error("Could not save the results:", error); // still show them
    }
    return reply(200, {
      ok: true,
      cached: false,
      source,
      scanned_at: new Date().toISOString(),
      failures, // not empty when GDELT had to step in
      matches: withoutDismissed(ranked, job.dismissed).slice(0, MATCHES_SHOWN),
    });
  } catch (error) {
    console.error(error); // details are only visible in the Supabase logs
    return reply(500, { ok: false, error: "server" });
  }
}

export default { fetch: handle };
