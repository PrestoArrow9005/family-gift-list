# Family Gift List

A private gift-list website for your family. It's free to run.

- Everyone keeps a list of gifts they'd like.
- Others tick off ("claim") what they'll buy, so nobody doubles up.
- **You never see what's been claimed on your own list.** That rule is enforced by the database, not just hidden on screen.
- You can add **secret gift ideas** to someone else's list. Everyone except that person can see them.
- There's a birthday calendar with countdowns, plus anniversaries and other family dates.
  A birthday can be saved with no year, or with only a year.
- Pages update live, so a claim shows up on everyone's screen straight away.
- Dark and light themes. Christmas colours show from 31 October to 26 December.

**Nobody has a password.** Each person gets a **personal link**. Opening it once signs them in on that device for good.

---

## What you need

- About **30–45 minutes**, on a computer (not a phone) for the setup.
- Three free accounts. Sign up with the same email for all three to keep things simple:
  - **GitHub** (github.com): stores your copy of the website.
  - **Supabase** (supabase.com): the database. Sign in with GitHub to save a step.
  - **Render** (render.com): puts the website on the internet. Sign in with GitHub too.

None of these need a credit card for what this site uses.

### Quicker: let an AI assistant do most of it

If you use an AI assistant that can connect to your accounts (for example **Claude** with its **Supabase** and **GitHub**
connectors, or Claude Code), it can do steps 2–4 and 7 for you in a few minutes. It creates the database,
runs `setup.sql`, fills in `config.js` and starts the keepalive. You still do step 1 and step 5 (Render)
yourself, and click to approve anything it asks.

1. Do **step 1** below (make your own copy), and connect the assistant to your GitHub and Supabase accounts.
2. Give it this message, with your name and repository filled in:

   > Set up the Family Gift List in my GitHub repository **OWNER/REPO**, following its README.
   > Create a new free Supabase project, run `supabase/setup.sql` in it with the admin name **YOUR NAME**,
   > then put the project URL and publishable key in `public/config.js` and commit it.
   > Don't show me the `#k=` admin code in the chat. Save it to a file I can open, or tell me the SQL to get it myself.
   > Then run the keepalive workflow and tell me when it's green.

3. Do **step 5** (Render) yourself, then **step 6** to open your admin link.

The `#k=` code is a password to your site. That's why the message asks the assistant not to repeat it in the chat.
If it does show up, you can make a new one any time: Admin → **New link** next to your name.

---

## Setup, step by step

### Step 1: Make your own copy of this project

1. Sign in to GitHub and open this project's page.
2. Click the green **Use this template** button (top right), then **Create a new repository**.
3. Pick a name (for example `our-gift-list`) and choose **Private**.
4. Click **Create repository**. You now have your own copy. Every step below uses *your* copy.

### Step 2: Create the database

1. Go to supabase.com → **New project**.
2. Choose any name (e.g. `gift-list`) and the region closest to you.
3. For **Database password**, click *Generate a password* and save it somewhere safe. You won't need it for anything below.
4. Click **Create new project** and wait a minute or two until it's ready.

### Step 3: Set up the tables and get your admin link

1. In your copy on GitHub, open the `supabase` folder → **`setup.sql`**.
2. Click the **Copy raw file** button (two overlapping squares, top right of the file).
3. In Supabase, click **SQL Editor** in the left sidebar, then the **+** (new query).
4. Paste everything into the big box.
5. Scroll to the **very bottom**. Change `'Your name'` to your name, keeping the quotes, e.g. `'Sarah'`.
6. Click **Run** (bottom right, or Ctrl+Enter). If Supabase warns that the query has destructive operations, click **Run this query**. It's only creating new tables.
7. A result appears below, starting with **`#k=`** followed by a long jumble of letters and numbers.
   **Copy it and save it somewhere private.** It's the end of your admin link (step 6).
   Anyone who has it can act as you, so treat it like a password.

> Lost it later? In the SQL Editor run `select name, '#k=' || key from members where is_admin;`

**Optional but reassuring:** open `supabase/rls-test.sql` the same way, paste it into a new query and Run.
It pretends to be several family members and tries to break every privacy rule, then undoes everything.
The result should say **`ALL RLS CHECKS PASSED`**.

### Step 4: Connect the website to the database

1. In Supabase, click the **Connect** button at the top of your project.
2. Copy the **Project URL** (looks like `https://abcdefghijklmnop.supabase.co`).
3. Copy the **Publishable key** (starts with `sb_publishable_`). **Never the secret key.**
   (Can't see Connect? The key is also under **Project Settings → API Keys**, and the URL under **Integrations → Data API**.)
4. In your copy on GitHub, open `public` → **`config.js`** → click the **pencil icon** (Edit).
5. Replace `https://YOUR-PROJECT.supabase.co` with your Project URL, and `YOUR-PUBLISHABLE-KEY` with your publishable key.
   Keep the quotes around both. It should look like:
   ```js
   export const SUPABASE_URL = 'https://abcdefghijklmnop.supabase.co';
   export const SUPABASE_KEY = 'sb_publishable_AbC123...';
   ```
6. Click **Commit changes…** → **Commit changes**.

These two values are meant to be public. The database rules do the protecting.

### Step 5: Put the website online

1. Go to render.com → **New +** (top right) → **Blueprint**.
2. Connect your GitHub account if asked, and give Render access to your gift-list repository.
3. Choose your repository and click **Connect**.
   Render reads the `render.yaml` file in the repo, which sets everything up for you:
   - a free static site
   - security settings
   - a friendly "Oops" page for wrong addresses
4. Click **Apply** (or **Deploy Blueprint**). Wait until the site shows **Live** (a minute or two).
5. Click the site name. Near the top is its address, like **`https://family-gift-list-abcd.onrender.com`**.
   Copy it.

Any later change you commit on GitHub goes live by itself within a minute or two.

### Step 6: Open your admin link

Your admin link is **the website address from step 5, then the `#k=…` code from step 3**, with nothing between them.

> Website address: `https://family-gift-list-abcd.onrender.com/`
> Code from step 3: `#k=4f9c2e7a1b8d4c6e9f0a3b5c7d9e1f2a`
> **Admin link:** `https://family-gift-list-abcd.onrender.com/#k=4f9c2e7a1b8d4c6e9f0a3b5c7d9e1f2a`

Open it on your phone (and computer, if you like). The `#k=…` part disappears from the address bar.
That's normal: the site remembers you on that device. Bookmark the site or "Add to Home Screen".

You should see your name in the top right and an **Admin** tab.

### Step 7: Keep the database awake

Free Supabase projects go to sleep after 7 days with no visitors. A small automatic job pings the database every 3 days to stop that.

1. In your copy on GitHub, click the **Actions** tab.
   If you see a message about workflows, click **I understand my workflows, go ahead and enable them**.
2. Click **keepalive** on the left → **Run workflow** → **Run workflow**.
3. After a few seconds it should show a **green tick**.
   A red cross means `config.js` (step 4) isn't filled in correctly.

### Step 8 (optional): Turn off Supabase sign-ups

The site doesn't use Supabase's own logins.
Supabase → **Authentication** → **Sign In / Providers**, then turn off **Allow new users to sign up** → Save.

**You're done!** 🎁

---

## Adding your family

Open the **Admin** tab:

1. Type a person's name → **Add**.
2. Next to their name, click **Copy link** (or **Share** on a phone) and send it to them, e.g. by text or WhatsApp.
3. They open it once and they're in. They can add their birthday from the menu under their name.

- **Kids, or anyone who won't use the site:** add them anyway. Others can add gift ideas to their list.
- **Someone lost their link** (new phone, cleared browser): copy their link again and resend it. It doesn't change.
- **A link got passed around:** click **New link** next to that person. The old link stops working; send them the new one.
- **Fix anything:** the Admin tab shows every list, claim and secret idea. You can edit, remove and unclaim anything there.
- ⚠ The Admin tab also shows what's been bought **for you**. Avoid it before your birthday or Christmas if you like surprises.
- **🛡 Security log:** if anyone pokes at the site with a wrong link or tries the fake admin pages, it's recorded here. A red number appears on the Admin tab when there's something new.
- **Download backup** (bottom of the Admin tab): saves everything to a file.
- **Other celebratory dates** (anniversaries, etc.): add, rename and change them in Admin. They appear in a dropdown under the
  birthday list and as purple dots on the calendar. A date can be just a year if you don't know the day.

**Birthdays of relatives who won't have a list** (grandparents, etc.) can be added to the birthday calendar in Supabase → **SQL Editor**:

```sql
insert into extra_birthdays (name, birthday) values ('Grandad', '1950-06-15');
-- no year known? use 0004 as the year:  ('Aunty Sue', '0004-04-29')
```

## Updating to a new version

New versions are listed on this project's **Releases** page. To update a site you've already set up:

1. **Website:** in your copy on GitHub, replace the files in the `public` folder with the new version's ones,
   **except `config.js`** (keep yours, with your Supabase address and key). The easy way: download the new
   release's zip, then in your copy on GitHub open `public` → **Add file → Upload files**, drag in everything
   from the zip's `public` folder except `config.js`, and **Commit changes**. Render updates the site by itself.
2. **Database:** if the release has an `upgrade-….sql` file, paste it into Supabase → **SQL Editor** → **Run**, once.
   - **v1.0 → v1.1:** run `supabase/upgrade-1.1.sql`.
   - **v1.1 → v1.2 → v1.3 → v1.4:** no database step, just the website files.

Do the database step first if there is one: the new website expects it.

## A new year

Gifts show the month and year they were added. To clear out last year's, delete them in the Admin tab, or run this in Supabase → SQL Editor (change the date):

```sql
delete from items where created_at < '2027-01-01';  -- removes their claims too
```

---

## Something's not right?

| What you see | What to do |
|---|---|
| "This page needs your personal link" | The link is missing its `#k=…` ending, or was opened in a different browser. Open the full link again. |
| "Loading…" for a while, then "Oops, something went wrong" | Check `config.js` (step 4): the address and key, with quotes kept. Or Supabase may have paused the project: open supabase.com and click **Restore project**. |
| The keepalive job has a red cross | `config.js` isn't filled in yet, or has a typo. |
| Changes don't appear on other screens until they refresh | Supabase → **Realtime** → **Settings**: make sure **Private channels only** is turned off. |
| Render says the deploy failed | Open the site in Render → **Events**/**Logs**. Usually it just needs **Manual Deploy → Deploy latest commit**. |
| You lost your own admin link | Supabase → SQL Editor: `select name, '#k=' || key from members where is_admin;` |

To change the site's name, edit the two `Family Gift List` lines in `public/index.html` and `public/404.html` on GitHub.

---

## How it works (for the curious)

| Piece | Job | Cost |
|---|---|---|
| `public/` on **Render** | The website: plain HTML and JavaScript, no build step | Free |
| **Supabase** Postgres | Stores people, gifts and claims. Row Level Security enforces every privacy rule | Free |
| **GitHub** | Holds the code; Render redeploys on every change; the `keepalive` job runs here | Free |

- **Links:** each personal link's secret sits after the `#`. Browsers never send that part to any server or link-preview bot. The site sends it to the database with every request, and the database decides what that person may see.
- **Privacy:** claims live in their own table, and you can't even read the claims on your own gifts. Search engines are told to stay away.
- **Files:**
  - `supabase/setup.sql`: everything in one go. The separate `schema.sql`, `honeypot.sql`, `take_over_claim.sql`, `birthdays.sql`,
    `celebrations.sql`, `birth_year.sql` and `celebration_year.sql` are the same pieces, for reading.
  - `supabase/upgrade-1.1.sql`: brings a v1.0 database up to v1.1.
  - `supabase/rls-test.sql`: the privacy self-test.
  - `public/app.js`: the whole website.
  - `public/config.js`: your two Supabase values.
  - `render.yaml`: the Render settings, including the security headers.
  - `.github/workflows/keepalive.yml`: the every-3-days ping.
