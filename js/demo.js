// Demo mode: sample cards that live only in the visitor's browser.
// It follows the same rules as supabase/setup.sql, so the site behaves the same.
(function () {
  "use strict";

  const { CENTER, isLocked, safeUrl } = window.BingoLogic;
  const CODE = "demo";

  const SETTINGS = {
    lock_at: "2027-01-11T05:00:00Z", // end of January 10, 2027 in New York
    max_players: 50,
    categories: ["Social", "Economic", "Political"],
    news_from: "2027-01-01",
    news_until: "2027-12-31",
  };

  // Invented predictions: [text, category, keywords]
  const SAMPLES = [
    ["A film without any spoken words wins a major award", "Social", "silent film wins award"],
    ["The Fed cuts interest rates at least twice", "Economic", "Fed cuts interest rates"],
    ["Voter turnout in a national election is above 80%", "Political", "election turnout 80%"],
    ["It snows in Rome before March", "Social", "snow Rome"],
    ["Coffee prices fall by more than 20%", "Economic", "coffee prices fall"],
    ["A country lowers its voting age to 16", "Political", "voting age 16"],
    ["Someone in our group runs a full marathon", "Social", "marathon"],
    ["A new country joins the euro", "Economic", "country joins euro"],
    ["Two countries sign a new peace agreement", "Political", "peace agreement signed"],
    ["A person older than 115 gives a TV interview", "Social", "oldest person interview"],
    ["Bitcoin loses half of its value within three months", "Economic", "Bitcoin price halves"],
    ["A head of government resigns before summer", "Political", "prime minister resigns"],
    ["A song from the 1980s is number one again", "Social", "1980s song number one"],
    ["An airline offers flights powered only by electricity", "Economic", "electric airline flights"],
    ["A capital city makes public transport free", "Political", "free public transport capital"],
    ["Our group chat passes 10,000 messages", "Social", ""],
    ["Oil costs less than 50 dollars a barrel", "Economic", "oil price barrel"],
    ["A parliament votes for a four-day work week", "Political", "parliament four-day week"],
    ["A wild wolf is photographed in a big city centre", "Social", "wolf city centre"],
    ["A supermarket chain stops accepting cash", "Economic", "supermarket stops cash"],
    ["The United Nations elects its first woman as leader", "Political", "UN secretary-general woman"],
    ["A chess player under 15 beats the world champion", "Social", "chess world champion teenager"],
    ["Chocolate becomes cheaper than last year", "Economic", "chocolate prices"],
    ["A national flag is officially changed", "Political", "new national flag"],
    ["A lost painting is found in somebody's attic", "Social", "lost painting found attic"],
    ["A carmaker brings back a model from the 1990s", "Economic", "carmaker revives 1990s model"],
    ["A referendum is decided by less than one percent", "Political", "referendum close result"],
    ["Two of us meet by accident in another country", "Social", ""],
    ["A stock market closes for a day because of a computer failure", "Economic", "stock exchange outage"],
    ["A mayor is elected who is younger than 25", "Political", "youngest mayor elected"],
    ["A new Olympic sport is announced", "Social", "new Olympic sport"],
    ["A four-day sale breaks the online shopping record", "Economic", "online shopping record"],
  ];

  // For each player: which sample comes first, how many squares are filled in
  // January, and which squares are checked by June (square: [day, checked by]).
  const PLAYERS = [
    { name: "Maya", offset: 0, january: 24, june: {
      0: ["02-03", 0], 6: ["02-20", 1], 18: ["04-11", 0], 24: ["05-30", 2],
      10: ["01-19", 0], 11: ["03-02", 0], 13: ["04-28", 3], 14: ["06-02", 0], 3: ["03-15", 1], 21: ["06-10", 0] } },
    { name: "Ben", offset: 9, january: 24, june: {
      2: ["01-22", 1], 7: ["02-14", 1], 17: ["03-08", 0], 22: ["04-01", 1], 4: ["05-05", 1], 15: ["05-19", 2], 16: ["06-08", 1] } },
    { name: "Zoe", offset: 17, january: 17, june: {
      1: ["02-09", 2], 5: ["03-21", 2], 8: ["04-17", 0], 9: ["05-02", 2], 13: ["05-11", 2], 19: ["05-28", 1], 20: ["06-04", 2], 23: ["06-12", 2] } },
    { name: "Omar", offset: 25, january: 9, june: { 4: ["01-30", 3], 8: ["03-12", 3], 16: ["06-01", 0] } },
  ];

  function sampleState(month) {
    const players = PLAYERS.map((p, i) => ({ id: `demo-player-${i}`, name: p.name, created_at: `2027-01-0${i + 1}T10:00:00Z` }));
    const predictions = [];
    PLAYERS.forEach((p, i) => {
      let n = 0;
      for (let position = 0; position < 25; position++) {
        if (position === CENTER) continue;
        const [text, category, keywords] = SAMPLES[(p.offset + n) % SAMPLES.length];
        n++;
        if (month === "january" && n > p.january) continue;
        const check = month === "june" ? p.june[position] : (i === 1 && position === 7 ? ["01-03", 1] : null);
        predictions.push({
          id: `demo-${i}-${position}`, player_id: players[i].id, position, text, category, keywords,
          checked_at: check ? `2027-${check[0]}T18:30:00Z` : null,
          checked_by: check ? players[check[1]].id : null,
          event_date: check ? `2027-${check[0]}` : null,
          news_url: check && position % 2 === 0 ? "https://example.com/sample-article" : null,
        });
      }
    });
    return { players, predictions, dismissed: [], scans: {} };
  }

  // Two moments to try out: while cards are being filled in, and mid-year.
  const PREVIEWS = {
    june: { label: "June 15 (cards locked)", start: "2027-06-15T12:00:00Z" },
    january: { label: "January 5 (still filling in)", start: "2027-01-05T12:00:00Z" },
  };

  function createDemoApi() {
    const opened = Date.now();
    let states, preview = "june", counter = 0;
    const copy = (value) => JSON.parse(JSON.stringify(value));
    const pause = (ms) => new Promise((done) => setTimeout(done, ms));
    const reset = () => { states = { june: sampleState("june"), january: sampleState("january") }; };
    const now = () => new Date(Date.parse(PREVIEWS[preview].start) + Date.now() - opened);
    const fail = (error) => ({ ok: false, error });
    const tidy = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
    reset();

    // The same functions as in supabase/setup.sql.
    const functions = {
      check_group_code: () => ({ ok: true }),

      add_player(state, { p_name }) {
        const name = tidy(p_name);
        if (isLocked(now(), SETTINGS.lock_at)) return fail("locked");
        if (name.length < 1 || name.length > 20) return fail("bad_name");
        if (state.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) return fail("name_taken");
        if (state.players.length >= SETTINGS.max_players) return fail("game_full");
        const id = `demo-new-${++counter}`;
        state.players.push({ id, name, created_at: now().toISOString() });
        return { ok: true, player_id: id };
      },

      save_prediction(state, { p_player_id, p_position, p_text, p_category, p_keywords }) {
        const text = tidy(p_text), keywords = tidy(p_keywords);
        if (isLocked(now(), SETTINGS.lock_at)) return fail("locked");
        if (text.length < 3 || text.length > 140) return fail("bad_text");
        if (keywords.length > 100) return fail("bad_keywords");
        if (!SETTINGS.categories.includes(p_category)) return fail("bad_category");
        const old = state.predictions.find((p) => p.player_id === p_player_id && p.position === p_position);
        if (old?.checked_at) return fail("already_checked");
        const values = { text, keywords, category: p_category };
        if (old) Object.assign(old, values);
        else {
          state.predictions.push({ id: `demo-new-${++counter}`, player_id: p_player_id, position: p_position, ...values,
            checked_at: null, checked_by: null, event_date: null, news_url: null });
        }
        return { ok: true };
      },

      delete_prediction(state, { p_prediction_id }, prediction) {
        if (isLocked(now(), SETTINGS.lock_at)) return fail("locked");
        if (prediction.checked_at) return fail("already_checked");
        state.predictions = state.predictions.filter((p) => p.id !== p_prediction_id);
        return { ok: true };
      },

      shuffle_card(state, { p_player_id }) {
        if (isLocked(now(), SETTINGS.lock_at)) return fail("locked");
        const spots = [...Array(25).keys()].filter((s) => s !== CENTER);
        for (let i = spots.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [spots[i], spots[j]] = [spots[j], spots[i]];
        }
        state.predictions.filter((p) => p.player_id === p_player_id).forEach((p, i) => { p.position = spots[i]; });
        return { ok: true };
      },

      set_keywords(state, { p_keywords }, prediction) {
        prediction.keywords = tidy(p_keywords).slice(0, 100);
        delete state.scans[prediction.id];
        return { ok: true };
      },

      check_square(state, { p_player_id, p_news_url, p_event_date }, prediction) {
        if (prediction.checked_at) return fail("already_checked");
        if (p_news_url && !safeUrl(p_news_url)) return fail("bad_link");
        if (p_event_date && (p_event_date < SETTINGS.news_from || p_event_date > now().toISOString().slice(0, 10))) return fail("bad_date");
        Object.assign(prediction, { checked_at: now().toISOString(), checked_by: p_player_id,
          news_url: p_news_url || null, event_date: p_event_date || null });
        return { ok: true };
      },

      uncheck_square(state, input, prediction) {
        Object.assign(prediction, { checked_at: null, checked_by: null, news_url: null, event_date: null });
        return { ok: true };
      },

      dismiss_headline(state, { p_url }) {
        state.dismissed.push(p_url);
        return { ok: true };
      },
    };

    return {
      demo: true, code: CODE, previews: PREVIEWS, now, reset,
      get preview() { return preview; },
      set preview(value) { preview = value; },

      async getState() {
        const { players, predictions } = states[preview];
        const shuffled_at = isLocked(now(), SETTINGS.lock_at) ? SETTINGS.lock_at : null;
        return copy({ settings: { ...SETTINGS, shuffled_at }, players, predictions });
      },

      async call(name, input) {
        await pause(60);
        if (String(input.p_code).trim() !== CODE) return fail("wrong_code");
        const state = states[preview];
        const prediction = input.p_prediction_id && state.predictions.find((p) => p.id === input.p_prediction_id);
        if (input.p_prediction_id && !prediction) return fail("no_prediction");
        return copy(functions[name](state, input, prediction));
      },

      // Pretends to search: some predictions get matches, some none, some fail.
      async scan(code, predictionId) {
        await pause(150);
        if (code.trim() !== CODE) return fail("wrong_code");
        const state = states[preview];
        const prediction = state.predictions.find((p) => p.id === predictionId);
        if (!prediction) return fail("no_prediction");
        const spot = prediction.position;
        if (spot % 9 === 5) {
          return { ok: false, error: "news_failed", failures: [
            { source: "Google News", reason: "answered with error 503" },
            { source: "GDELT", reason: "is receiving too many requests (error 429)" },
          ] };
        }
        const cached = Boolean(state.scans[predictionId]);
        state.scans[predictionId] = true;
        const day = (back) => new Date(now().getTime() - back * 86400000).toISOString();
        const matches = spot % 4 !== 1 ? [] : [1, 2, 3].slice(0, 1 + spot % 3).map((n) => ({
          title: `Sample headline ${n} about: ${prediction.keywords || prediction.text}`,
          source: ["Sample Times", "Example Post", "Demo Daily"][n - 1],
          date: day(n * 2),
          url: `https://example.com/${predictionId}/${n}`,
        }));
        return {
          ok: true, cached, source: spot % 9 === 8 ? "GDELT" : "Google News", scanned_at: now().toISOString(),
          failures: spot % 9 === 8 ? [{ source: "Google News", reason: "did not answer in time" }] : [],
          matches: matches.filter((m) => !state.dismissed.includes(m.url)),
        };
      },
    };
  }

  window.BingoDemo = { createDemoApi };
})();
