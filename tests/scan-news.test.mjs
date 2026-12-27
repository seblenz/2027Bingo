// Checks the news scan with sample answers. It never contacts a real website.
// Run with:  node --test    (needs Node.js 22.18 or newer)
import test from "node:test";
import assert from "node:assert/strict";
import * as scan from "../supabase/functions/scan-news/index.ts";

const rss = (...items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items.join("")}</channel></rss>`;
const item = (title, source, date, link = "https://news.google.com/rss/articles/1") =>
  `<item><title>${title} - ${source}</title><link>${link}</link><pubDate>${date}</pubDate><source url="https://x.com">${source}</source></item>`;

test("search terms: quotes stay together, small words are dropped", () => {
  assert.deepEqual(scan.searchTerms('"interest rates" the Fed, cut!', "ignored"), ['"interest rates"', "Fed", "cut"]);
  assert.deepEqual(scan.searchTerms("", "A new country joins the euro"), ["new", "country", "joins", "euro"]);
  assert.deepEqual(scan.searchTerms("  ", "is it?"), []);
});

test("Google News feed is read correctly", () => {
  const [h] = scan.parseGoogleNews(rss(item("Fish &amp; chips &#8211; &lt;b&gt;50%&lt;/b&gt; up", "The Post", "Fri, 15 Jan 2027 08:00:00 GMT")));
  assert.deepEqual(h, { title: "Fish & chips – <b>50%</b> up", source: "The Post", date: "2027-01-15T08:00:00.000Z", url: "https://news.google.com/rss/articles/1" });
  assert.deepEqual(scan.parseGoogleNews(rss()), []);
});

test("an answer that is not a feed is a failure, not 'no news'", () => {
  assert.throws(() => scan.parseGoogleNews("<html>Before you continue</html>"));
  assert.throws(() => scan.parseGoogleNews(""));
  assert.throws(() => scan.parseGdelt("Please limit requests to one every 5 seconds"), /limit requests/);
  assert.throws(() => scan.parseGdelt(""));
  assert.throws(() => scan.parseGdelt('{"articles": [ broken'));
});

test("GDELT answers are read correctly, also with stray characters", () => {
  const body = '{"articles":[{"url":"https://a.org/1","title":"Fed \\cuts\trates","seendate":"20270120T101500Z","domain":"a.org"}]}';
  assert.deepEqual(scan.parseGdelt(body), [{ title: "Fed \\cuts rates", source: "a.org", date: "2027-01-20T10:15:00.000Z", url: "https://a.org/1" }]);
  assert.deepEqual(scan.parseGdelt("{}"), []);
});

test("ranking: only 2027, best overlap first, then the order of the source, no duplicates, no bad links", () => {
  const h = (title, date, url = "https://a.org/" + title) => ({ title, date, url, source: "s" });
  const ranked = scan.rankHeadlines([
    h("Fed cuts rate", "2026-12-31T23:59:59.000Z"),
    h("Fed news", "2027-01-05T00:00:00.000Z"),
    h("Fed cuts interest rates", "2027-01-01T00:00:00.000Z"),
    h("FED cuts interest rate!", "2027-01-01T00:00:00.000Z"),
    h("Weather", "2027-02-01T00:00:00.000Z"),
    h("The Fed again", "2027-03-01T00:00:00.000Z"),
    h("Fed cuts interest", "2027-02-01T00:00:00.000Z", "javascript:alert(1)"),
  ], ["Fed", "cuts", '"interest rates"'], "2027-01-01");
  assert.deepEqual(ranked.map((x) => x.title), ["Fed cuts interest rates", "Fed news", "The Fed again"]);
});

test("dismissed headlines stay hidden, even under a new link", () => {
  const list = [{ title: "One thing", url: "https://a.org/1" }, { title: "Two things", url: "https://a.org/2" }];
  assert.deepEqual(scan.withoutDismissed(list, [{ url: "https://a.org/1", title: "" }]).map((h) => h.title), ["Two things"]);
  assert.deepEqual(scan.withoutDismissed(list, [{ url: "https://other", title: "Two things" }]).map((h) => h.title), ["One thing"]);
});
