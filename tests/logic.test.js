// Checks the rules of the game. Run with:  node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../js/logic.js");

const card = (player, squares, day = "2027-03-01") =>
  squares.map((s) => (Array.isArray(s) ? s : [s, day])).map(([position, d]) => ({ player_id: player, position, checked_at: `${d}T12:00:00Z` }));

test("there are 12 lines: 5 rows, 5 columns, 2 diagonals", () => {
  assert.equal(L.LINES.length, 12);
  for (const line of L.LINES) assert.equal(new Set(line.squares).size, 5);
});

test("every single line is recognised, with the centre as a free square", () => {
  for (const line of L.LINES) {
    const needed = line.squares.filter((s) => s !== L.CENTER);
    assert.deepEqual(L.cardStats(card("a", needed)).lines.map((l) => l.name), [line.name]);
    assert.equal(L.cardStats(card("a", needed.slice(1))).lines.length, 0, `${line.name} with one square missing`);
  }
});

test("the free centre is not counted as a checked square", () => {
  assert.equal(L.cardStats([]).checked, 0);
  const all = [...Array(25).keys()].filter((s) => s !== 12);
  const stats = L.cardStats(card("a", all));
  assert.equal(stats.checked, 24);
  assert.equal(stats.lines.length, 12);
});

test("unchecked predictions do not count", () => {
  const stats = L.cardStats([0, 1, 2, 3, 4].map((position) => ({ position, checked_at: position === 4 ? null : "2027-02-01T00:00:00Z" })));
  assert.deepEqual([stats.filled, stats.checked, stats.lines.length], [5, 4, 0]);
});

test("leaderboard: lines first, then squares, equal scores share a rank", () => {
  const players = ["d", "c", "b", "a"].map((id) => ({ id, name: id.toUpperCase() }));
  const rows = L.leaderboard(players, [
    ...card("a", [0, 1, 2, 3, 4]),                // 1 line, 5 squares
    ...card("b", [0, 1, 3, 5, 6, 8, 9, 15, 16]),  // 0 lines, 9 squares
    ...card("c", [5, 6, 7, 8, 9]),                // 1 line, 5 squares
  ]);
  assert.deepEqual(rows.map((r) => [r.rank, r.player.name]), [[1, "A"], [1, "C"], [3, "B"], [4, "D"]]);
});

test("first bingo goes to the line that was completed earliest", () => {
  const players = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
  const rows = L.leaderboard(players, [
    ...card("a", [0, 1, 2, 3, [4, "2027-06-01"], 5, 6, 7, 8, [9, "2027-05-01"]]), // two lines, first one in May
    ...card("b", [0, 1, 2, 3, [4, "2027-04-01"]]),                                // one line, in April
  ]);
  assert.equal(rows[0].player.name, "A");
  assert.equal(L.firstBingo(rows).player.name, "B");
  assert.equal(L.firstBingo(L.leaderboard(players, [])), null);
});

test("the final shuffle counts only if it happened after the lock", () => {
  const lock_at = "2027-01-11T05:00:00+00:00";
  assert.equal(L.isShuffled({ lock_at, shuffled_at: null }), false);
  assert.equal(L.isShuffled({ lock_at }), false);
  assert.equal(L.isShuffled({ lock_at, shuffled_at: "2027-01-10T12:00:00+00:00" }), false);
  assert.equal(L.isShuffled({ lock_at, shuffled_at: "2027-01-11T05:00:01+00:00" }), true);
});

test("cards lock exactly at the end of January 10 in New York", () => {
  const lock = "2027-01-11T05:00:00+00:00";
  assert.equal(L.isLocked(new Date("2027-01-10T23:59:59-05:00"), lock), false);
  assert.equal(L.isLocked(new Date("2027-01-11T00:00:00-05:00"), lock), true);
  assert.equal(L.lastOpenDay(lock), "January 10, 2027");
});

test("only http and https links are accepted", () => {
  assert.equal(L.safeUrl(" https://example.com/a?b=1 "), "https://example.com/a?b=1");
  assert.equal(L.safeUrl("http://example.com"), "http://example.com/");
  for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "example.com", "ftp://a.b", "", null]) {
    assert.equal(L.safeUrl(bad), null, String(bad));
  }
});

test("keyword suggestions keep names, numbers and long words", () => {
  assert.equal(L.suggestKeywords("The Fed cuts interest rates at least twice in 2027"), "Fed cuts interest rates");
  assert.equal(L.suggestKeywords("Someone from Spain wins the Tour de France before July"), "Spain wins Tour de France");
  assert.equal(L.suggestKeywords("Will it be a b?"), "");
  assert.ok(L.suggestKeywords("word ".repeat(5) + "x".repeat(300)).length <= 100);
});

test("event dates do not shift between time zones", () => {
  assert.equal(L.formatDay("2027-03-08"), "March 8, 2027");
  assert.equal(L.dayOf(new Date(2027, 2, 8, 23, 59)), "2027-03-08");
});
