# Bingo 2027

A small website where a group of friends collects predictions for 2027 on 5×5 bingo cards.

- **Website address** (after step 6): `https://seblenz.github.io/2027Bingo/`
- Until step 5 is done, the site runs in **demo mode** with sample cards. The demo group code is `demo`.

This guide needs no programming and no terminal. Do the steps in order.
If you would like to see the design first, do step 6 now and come back to step 1 afterwards.

**Contents:**
[1. Supabase project](#step-1-create-the-supabase-project) ·
[2. Database](#step-2-set-up-the-database) ·
[3. Group code](#step-3-set-the-group-code) ·
[4. News scan](#step-4-add-the-news-scan) ·
[5. Connect the website](#step-5-connect-the-website) ·
[6. GitHub Pages](#step-6-turn-on-github-pages) ·
[7. Backups](#step-7-check-the-automatic-backup) ·
[Change settings](#change-a-setting-later) ·
[Troubleshooting](#troubleshooting)

---

## Before you start: make `main` the default branch

`main` is the branch that holds the finished website. GitHub only runs the automatic backup from the default branch.

1. Merge the pull request that adds the website, if you have not done so yet.
2. Click **Settings** at the top of the repository. Stay on the page **General**.
3. Under **Default branch**, click the icon with the two arrows, choose `main`, and click **Update**.
4. Confirm with **I understand, update the default branch**.

✅ **It worked if** `main` is shown under **Default branch**, and the front page of the repository shows this guide.

## Step 1: Create the Supabase project

Supabase is the free service that stores the cards.

1. Open [supabase.com](https://supabase.com) and click **Start your project**.
2. Sign in, for example with **Continue with GitHub**.
3. If Supabase asks you to create an organization, enter any name and choose the **Free** plan.
4. Click **New project** and fill in:
   - **Project name:** `bingo-2027`
   - **Database password:** click **Generate a password** and save it in your password manager. The website does not need it.
   - **Region:** the one closest to your group.
   - Leave everything else as it is. **Enable Data API** must stay ticked.
5. Click **Create new project**.

✅ **It worked if** you see your project's page after a minute or two and nothing says "Setting up" any more.

## Step 2: Set up the database

1. Here on GitHub, open the file [`supabase/setup.sql`](supabase/setup.sql).
2. Click the **Copy raw file** icon (two overlapping squares, at the top right of the file).
3. In Supabase, click **SQL Editor** in the left menu. If you do not see an empty text area, click **+** and create a new snippet.
4. Click into the empty area and paste.
5. Click **Run**.
6. Supabase asks you to confirm, because the file "includes destructive operations". That is expected: the site must be able to delete a prediction when a player asks for it. Click **Run query**.

✅ **It worked if** you see this below the text: `Bingo 2027 database is ready. Players allowed: 50. Group code: not set yet, see README step 3.`

**Updating later:** if `setup.sql` has changed, do this step again. Your players, predictions and group code stay as they are, and the message then ends with `Group code: already set.`

## Step 3: Set the group code

The group code is the shared password for your friends. Whoever has it can change cards.
Use at least 10 characters. Three random words work well, such as `purple tiger lamp` (but do not use this example).

1. In the **SQL Editor**, delete all the text in the text area.
2. Paste this line and replace the part between the quotation marks with your own code. Do not use the character `'` in the code.

   ```sql
   select private.set_group_code('put your own code here');
   ```

3. Click **Run**.
4. Afterwards, delete the line from the text area, so the code does not stay in your saved snippets.

✅ **It worked if** you see `Group code saved. Only a scrambled version of it is stored.`

Send the code to your friends privately. **Never write it into a file on GitHub**, because everything here is public.
To change the code later, repeat this step. Everybody is then asked for the new code.

## Step 4: Add the news scan

1. Here on GitHub, open [`supabase/functions/scan-news/index.ts`](supabase/functions/scan-news/index.ts) and click the **Copy raw file** icon.
2. In Supabase, click **Edge Functions** in the left menu.
3. Click **Deploy a new function**, then **Via Editor**.
4. Click into the code area, select everything (Ctrl+A, on a Mac Cmd+A), delete it, and paste.
5. Find the field for the function name. Replace the suggested name with exactly:

   ```text
   scan-news
   ```

6. Click **Deploy function** and wait up to a minute.
7. Open the new function **scan-news** and find its **settings** or **details**. Make sure **Verify JWT with legacy secret** is switched **off**. If you changed it, click **Save changes**. This is safe, because the function checks the group code itself.

✅ **It worked if** the list under **Edge Functions** shows `scan-news`, and the address next to it ends with `/functions/v1/scan-news`.

You do not need to add any keys or secrets. Supabase gives the function what it needs.

## Step 5: Connect the website

You need two values from Supabase. Both are meant to be public.

1. In Supabase, click **Connect** at the top of your project page. Copy the **Project URL**. It looks like `https://abcdefghijkl.supabase.co`.
2. Click the gear icon (**Project Settings**), then **API Keys**. Copy the **Publishable key**. It starts with `sb_publishable_`.
   ⚠️ Do not copy the *secret* key (`sb_secret_…`).
3. Here on GitHub, open [`config.js`](config.js) and click the **pencil icon** (Edit this file).
4. Paste both values between the quotation marks, so that it looks like this:

   ```js
   SUPABASE_URL: "https://abcdefghijkl.supabase.co",
   SUPABASE_PUBLISHABLE_KEY: "sb_publishable_abc123...",
   ```

5. Click **Commit changes…**, leave **Commit directly to the `main` branch** selected, and click **Commit changes**.

✅ **It worked if** the yellow demo bar disappears from the website a few minutes later. (If you have not done step 6 yet, do it now.) The site then says "No players yet".

## Step 6: Turn on GitHub Pages

This publishes the website.

1. Here on GitHub, click **Settings** at the top of the repository.
2. In the left menu, click **Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
4. Under **Branch**, choose `main` and `/ (root)`. Click **Save**.
5. Wait two minutes and reload the page.

✅ **It worked if** you see "Your site is live at `https://seblenz.github.io/2027Bingo/`" and the link opens the website.

**Final test:** open the website, click **Join**, enter your group code, add your name and save one prediction. Then open the website on your phone. Your prediction should be there too.

## Step 7: Check the automatic backup

A small robot on GitHub reads the cards once a day, which keeps Supabase awake.
On Mondays and Thursdays it also saves a dated copy in the folder `backups`, which keeps the robot itself awake.
It reads only what every visitor can see. The group code is never included.

1. On GitHub, click the **Actions** tab. If a green button asks you to enable workflows, click it.
2. Click **Backup and keep alive** on the left, then **Run workflow**, and again **Run workflow**.
3. Reload the page after a minute.

✅ **It worked if** the run has a green tick and there is a new file in the `backups` folder, for example `backups/2027-01-04.json`.

---

## Good to know

- **Everything is public.** Anyone with the link can see names and predictions. Backups stay in this public repository, even if you delete something from a card later. Please use only first names or nicknames.
- **There are no accounts.** Whoever has the group code can pick any name. This works on trust.
- **The final shuffle:** when the cards lock, every card is shuffled once, so nobody can plan a line. The first visit to the website after the lock starts it. Texts, checks and links stay with their prediction. It happens only once.
- **After the lock,** the database refuses changes to texts and positions, and nobody new can join. Checking off, undoing and changing the news keywords still work all year.
- **"First bingo"** goes by the time a line was checked off, not by the event date.
- **The news scan only makes suggestions.** It compares words and cannot understand an article. You decide.
- **Private use only.** Google allows its news feed only for personal, non-commercial use. Please do not turn this site into a business.

## Change a setting later

In Supabase, open the **SQL Editor**, paste one of these, change the value and click **Run**.
Then reload the website.

Move the lock date. Always enter the day **after** the last open day (this example locks at the end of January 17). If the cards were already shuffled, they are shuffled again at the new date:

```sql
update public.settings set lock_at = timestamp '2027-01-18 00:00' at time zone 'America/New_York' where id = 1;
```

Change how many players may join. The highest possible number is 50:

```sql
update public.settings set max_players = 30 where id = 1;
```

Change the categories. Existing predictions keep their old category:

```sql
update public.settings set categories = array['Social', 'Economic', 'Political', 'Sport'] where id = 1;
```

✅ **It worked if** you see `Success. No rows returned`.

## Troubleshooting

**The site still shows the yellow demo bar.**
Wait five minutes and reload. Then open `config.js` on GitHub and check that both values are between quotation marks, and that each of the two lines ends with a comma.

**"The cards could not be loaded"**
The free Supabase project is probably paused. Open [supabase.com/dashboard](https://supabase.com/dashboard), click the project and then **Resume project**. Nothing is lost. Supabase sends you an email about a week before it pauses a project. If you get one, open the project in the dashboard and use the website a little.

**"Supabase refused the key in config.js"**
Copy the publishable key again (step 5). It is easy to miss the last characters.

**"The database is not set up yet"**
Repeat step 2. Running it again never deletes cards.

**"That group code is not right" or nobody remembers the code**
Set a new one with step 3.

**"Too many wrong guesses"**
Wait 15 minutes. This protects your group code. To unlock right away, repeat step 3.

**"The scan-news function was not found"**
The name must be exactly `scan-news`. A function cannot be renamed, so create a new one with step 4 and delete the old one.

**"Supabase blocked the scan"**
Switch off **Verify JWT with legacy secret** (step 4, point 7).

**"The search failed for … predictions"**
Google News or GDELT did not answer. Both are free services and sometimes block or slow down requests. Try again later. A failed search is never shown as "no matches".

**The scan finds nothing useful.**
Tap the square, then **Change keywords**. Three or four typical headline words work best.

**The backup has a red cross.**
Click the run and then the step with the red cross to read why. If Supabase is paused, see above.

**GitHub says the scheduled workflow was disabled.**
Open **Actions**, click **Backup and keep alive**, then **Enable workflow**.

**Somebody misspelled their name or should be removed.**
In Supabase, open **Table Editor** and then **players**. Double-click a name to correct it. Deleting a player also deletes that player's card.

---

## What is in this repository

| File | Purpose |
| --- | --- |
| `config.js` | Your two connection values. The only file you need to edit. |
| `index.html`, `style.css`, `icon.svg` | The page and its look |
| `js/logic.js` | Rules: lines, leaderboard, lock date, keyword suggestions |
| `js/app.js` | Draws the pages and reacts to clicks |
| `js/api.js` | Talks to Supabase |
| `js/demo.js` | Sample cards for demo mode |
| `supabase/setup.sql` | Creates the database, its rules and its protection |
| `supabase/functions/scan-news/index.ts` | Searches the news |
| `scripts/backup.mjs`, `.github/workflows/backup.yml` | The backup robot |
| `tests/` | Automatic checks for developers (`node --test`) |
