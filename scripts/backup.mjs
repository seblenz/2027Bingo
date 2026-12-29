// Saves the public card data as a dated file in the "backups" folder.
// GitHub runs this automatically (see .github/workflows/backup.yml).
// It reads only what every visitor can see. The group code is never included.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// Reads config.js without running anything else.
const window = {};
new Function("window", fs.readFileSync(path.join(root, "config.js"), "utf8"))(window);
const url = (window.BINGO_CONFIG?.SUPABASE_URL ?? "").trim().replace(/\/(rest\/v1\/?)?$/, "");
const key = (window.BINGO_CONFIG?.SUPABASE_PUBLISHABLE_KEY ?? "").trim();

if (!url || !key) {
  console.log("config.js is not filled in yet (demo mode), so there is nothing to back up.");
  process.exit(0);
}
if (key.startsWith("sb_secret_")) {
  console.error("config.js contains a SECRET key. Remove it and create a new one in Supabase.");
  process.exit(1);
}

const headers = { apikey: key };
if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`; // older style of key

async function read(query) {
  const answer = await fetch(`${url}/rest/v1/${query}`, { headers, signal: AbortSignal.timeout(30_000) });
  if (!answer.ok) throw new Error(`Supabase answered with error ${answer.status} for "${query.split("?")[0]}".`);
  return answer.json();
}

try {
  // Columns are listed one by one, so nothing private can slip in later.
  // Each player comes with their own predictions, because Supabase sends at most
  // 1000 rows per list and 50 full cards have 1200 predictions.
  const [settings, cards] = await Promise.all([
    read("settings?select=lock_at,max_players,categories,news_from,news_until"),
    read("players?select=id,name,created_at,predictions!predictions_player_id_fkey(id,player_id,position,text,category,keywords,created_at,updated_at,checked_at,checked_by,news_url,event_date)&order=created_at,id&predictions.order=position"),
  ]);
  const players = cards.map(({ id, name, created_at }) => ({ id, name, created_at }));
  const predictions = cards.flatMap((card) => card.predictions);
  if (!settings.length) throw new Error("The database is empty. Was setup.sql run?");
  console.log(`Read ${players.length} players and ${predictions.length} predictions.`);

  if (process.env.SAVE_BACKUP === "true") {
    const saved_at = new Date().toISOString();
    const file = path.join("backups", `${saved_at.slice(0, 10)}.json`);
    fs.mkdirSync(path.join(root, "backups"), { recursive: true });
    fs.writeFileSync(path.join(root, file), JSON.stringify({ saved_at, settings: settings[0], players, predictions }, null, 2) + "\n");
    console.log(`Saved ${file}.`);
  }
} catch (error) {
  console.error(`The backup failed: ${error.message}`);
  console.error("If the Supabase project is paused, open supabase.com and press \"Resume project\".");
  process.exit(1);
}
