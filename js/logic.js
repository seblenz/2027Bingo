// The rules of the game: lines, scores, dates and keyword suggestions.
// Nothing in this file touches the page or the internet, so it is easy to test.
(function (root) {
  "use strict";

  const SIZE = 5;
  const CENTER = 12; // squares are numbered 0 to 24, row by row

  // All 12 possible lines, each as a list of five square numbers.
  const LINES = [];
  for (let r = 0; r < SIZE; r++) LINES.push({ name: `Row ${r + 1}`, squares: [0, 1, 2, 3, 4].map((c) => r * SIZE + c) });
  for (let c = 0; c < SIZE; c++) LINES.push({ name: `Column ${c + 1}`, squares: [0, 1, 2, 3, 4].map((r) => r * SIZE + c) });
  LINES.push({ name: "Diagonal ↘", squares: [0, 6, 12, 18, 24] });
  LINES.push({ name: "Diagonal ↙", squares: [4, 8, 12, 16, 20] });

  // Score of one card. The free centre counts towards lines, not towards squares.
  function cardStats(predictions) {
    const checkedAt = new Map([[CENTER, 0]]);
    for (const p of predictions) if (p.checked_at) checkedAt.set(p.position, Date.parse(p.checked_at));

    const lines = LINES
      .filter((line) => line.squares.every((s) => checkedAt.has(s)))
      .map((line) => ({ ...line, completedAt: Math.max(...line.squares.map((s) => checkedAt.get(s))) }));

    return {
      filled: predictions.length,
      checked: checkedAt.size - 1,
      lines,
      lineSquares: new Set(lines.flatMap((line) => line.squares)),
      firstBingoAt: lines.length ? Math.min(...lines.map((line) => line.completedAt)) : null,
    };
  }

  // Completed lines first, then checked squares. Equal scores share a rank.
  function leaderboard(players, predictions) {
    const rows = players.map((player) => ({
      player,
      stats: cardStats(predictions.filter((p) => p.player_id === player.id)),
    }));
    rows.sort((a, b) =>
      b.stats.lines.length - a.stats.lines.length ||
      b.stats.checked - a.stats.checked ||
      a.player.name.localeCompare(b.player.name));
    rows.forEach((row, i) => {
      const above = rows[i - 1];
      const tied = above && above.stats.lines.length === row.stats.lines.length && above.stats.checked === row.stats.checked;
      row.rank = tied ? above.rank : i + 1;
    });
    return rows;
  }

  // The player whose first line was completed earliest (by time of checking off).
  function firstBingo(rows) {
    return rows
      .filter((row) => row.stats.firstBingoAt !== null)
      .sort((a, b) => a.stats.firstBingoAt - b.stats.firstBingoAt)[0] || null;
  }

  const isLocked = (now, lockAt) => now.getTime() >= Date.parse(lockAt);

  // The database notes when it shuffled all cards after the lock.
  const isShuffled = ({ shuffled_at, lock_at }) => Boolean(shuffled_at) && Date.parse(shuffled_at) >= Date.parse(lock_at);

  // The lock is midnight, so the last open day is one moment earlier.
  function lastOpenDay(lockAt) {
    return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "America/New_York" })
      .format(new Date(Date.parse(lockAt) - 1));
  }

  const formatMoment = (value) => new Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(new Date(value));

  // For plain days such as "2027-03-08", which must not shift between time zones.
  const formatDay = (day) =>
    new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

  // "2027-03-08" for a moment in the visitor's own time zone.
  function dayOf(date) {
    const two = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  }

  // Returns a cleaned link, or null unless it is a normal http(s) address.
  function safeUrl(text) {
    try {
      const url = new URL(String(text).trim());
      return (url.protocol === "https:" || url.protocol === "http:") && url.hostname ? url.href : null;
    } catch {
      return null;
    }
  }

  const SKIP = new Set((
    "a about after again all also an and any are as at be becomes been before being below between by can could did do " +
    "does during each ever every few first for from get gets give gives go goes going gone had happen happens has " +
    "have he her his how i if in into is it its last least less make makes more most my new next no not now of off " +
    "on one once only or our out over own reach reaches same see she should since so some somebody someone " +
    "something still such take takes than that the their them then there these they this those three through time " +
    "times to too twice two under until up us very was we were what when where which while who will with within " +
    "without would year you your january february march april may june july august september october november december"
  ).split(" "));

  // Picks up to five meaningful words. Names and numbers matter most.
  function suggestKeywords(text) {
    const words = [];
    for (const match of String(text).matchAll(/[\p{L}\p{N}][\p{L}\p{N}.'’&-]*/gu)) {
      const word = match[0].replace(/['’]s$/i, "").replace(/[.'’&-]+$/, "");
      if (/^\p{L}?$/u.test(word) || SKIP.has(word.toLowerCase()) || word === "2027") continue;
      if (words.some((w) => w.word.toLowerCase() === word.toLowerCase())) continue;
      const isName = /^\p{Lu}/u.test(word) && match.index > 0;
      words.push({ word, order: words.length, weight: (isName || /\d/.test(word) ? 100 : 0) + word.length });
    }
    return words
      .sort((a, b) => b.weight - a.weight).slice(0, 5)
      .sort((a, b) => a.order - b.order)
      .map((w) => w.word).join(" ").slice(0, 100);
  }

  const api = {
    SIZE, CENTER, LINES, cardStats, leaderboard, firstBingo, isLocked, isShuffled, lastOpenDay,
    formatMoment, formatDay, dayOf, safeUrl, suggestKeywords,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BingoLogic = api;
})(typeof window === "undefined" ? globalThis : window);
