# ExportLeads — Localhost B2B Buyer-Discovery & Sourcing Engine

**ExportLeads** is a local-first B2B buyer-discovery, enrichment, and AI-classification dashboard tailored for Indian exporters targeting overseas markets.

- **Default Scenario:** Product = *Singing Bowls* (Category: *Home Decor / Wellness*), Origin = *India*, Destination = *United States*.
- **Tech Stack:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, shadcn/ui (New York style), Recharts, TanStack Query, Prisma ORM with local SQLite (`./data/app.db`), and Google Gemini 1.5 Flash.
- **Runs with ONE command:** `npm run dev` (no Docker, no Redis, no queue servers, no cloud database required).

---

## 1. Quick Start Guide

### 1.1 Prerequisites
- **Node.js:** v20.x or v22.x
- **Package Manager:** `npm` (v10+)
- **OS:** Windows, macOS, or Linux

### 1.2 Installation & Setup
```bash
# 1. Clone the repository
git clone https://github.com/avinashsinghpal/API_Export.git
cd API_Export

# 2. Install dependencies
npm install --legacy-peer-deps

# 3. Create your local environment file
cp .env.example .env.local

# 4. Generate Prisma Client & Initialize local SQLite database
npx prisma generate
npx prisma db push

# 5. (Optional) Pre-seed local database with singing bowls leads
node scripts/seed-sqlite.mjs

# 6. Start the local engine
npm run dev
```

Open your browser to: **[http://localhost:3000](http://localhost:3000)**

---

## 2. API Keys & Discovery Provider Setup

ExportLeads provides three discovery providers, prioritized to keep sourcing 100% free with no unexpected costs:

### 2.1 Free Discovery with Overture Maps Places (DuckDB GeoParquet) — 100% Free, No API Key
Overture Maps is an open-map data foundation backed by Amazon, Meta, Microsoft, and TomTom:
- **No API Key & No Sign-up Required:** Reads public GeoParquet files hosted in anonymous AWS S3 (`s3://overturemaps-us-west-2/release/<release>/theme=places/type=place/*`) using `@duckdb/node-api`.
- **DuckDB Spatial Pushdown:** Queries filter directly on the `bbox` struct column (`bbox.xmin`, `bbox.xmax`, `bbox.ymin`, `bbox.ymax`) so DuckDB reads only the exact Parquet row groups for the target radius (~5-25 km), preventing massive data downloads.
- **Worker Thread Execution:** DuckDB queries run off the Next.js request thread in a dedicated Node.js worker (`lib/overture-worker.mjs`) configured with 4 threads, 2GB memory cap, and a 120-second timeout.
- **30-Day Query Cache:** Completed spatial searches are saved in `data/query-cache.json` for 30 days, delivering instant 0ms responses on repeat searches.
- **Release Cadence & Schema v2.0.0:** Releases are monthly. The engine queries the Overture STAC catalog daily for the newest release and falls back to `OVERTURE_RELEASE="2026-11-18.0"`. Schema v2.0 uses `taxonomy.primary`, `taxonomy.hierarchy`, and `basic_category`.
- **Pipeline Funnel Visibility:** Built-in 6-stage pipeline funnel (`rawDiscovered` &rarr; `matchedBuyerType` &rarr; `missingContact` &rarr; `deduplicated` &rarr; `hygieneFiltered` &rarr; `saved`) shows exporters exactly where places are discovered, filtered, or merged.
- **Attribution & License:**
  > Places data © Overture Maps Foundation contributors, licensed under CDLA Permissive 2.0.
- **Live Smoke Test:**
  Verify DuckDB and S3 connectivity with:
  ```bash
  node scripts/overture-smoke.mjs
  ```

### 2.2 Free Discovery with Geoapify (OpenStreetMap) — Free Tier (3,000 credits/day)
ExportLeads supports free B2B discovery powered by OpenStreetMap via the Geoapify Places API:
1. Sign up for a free Geoapify account at [https://myprojects.geoapify.com/](https://myprojects.geoapify.com/) (no credit card required).
2. Create a project and copy your API key.
3. Add the key to `.env.local`:
   ```bash
   GEOAPIFY_API_KEY="your-geoapify-api-key-here"
   GEOAPIFY_DAILY_CREDIT_LIMIT="2500" # Optional: default 2,500 credits/day
   ```
4. **Daily Credit Budget Math:**
   - The free plan provides **3,000 credits per day** with a rate limit of up to 5 requests/sec.
   - Geocoding coordinates are cached locally for 30 days (costs 1 credit initially, 0 credits for repeat queries).
   - Places searches cost ~1 credit per buyer-type keyword combination.
   - ExportLeads enforces an automatic pre-run budget check (`GEOAPIFY_DAILY_CREDIT_LIMIT="2500"`) leaving a safe headroom below the 3,000 free tier.
5. **OpenStreetMap Data Coverage Caveats:**
   - OpenStreetMap contains extensive spatial listings for wholesale hubs, specialty gift shops, yoga studios, and showrooms across US metropolitan areas.
   - However, OSM data frequently lacks direct websites or contact email addresses. ExportLeads marks such records with a **"Needs website research"** badge rather than dropping them. You can then run the built-in polite website crawler (`/contact`, `/about`) or use the Manual Sourcing Playbook to enrich contacts.
6. **Live Smoke Test:**
   Verify your Geoapify key and connectivity anytime:
   ```bash
   node scripts/geoapify-smoke.mjs
   ```
7. **Attribution Requirement:**
   On the free plan, attribution is required. ExportLeads automatically renders this in the discovery interface:
   > *Data © OpenStreetMap contributors — Powered by Geoapify*

### 2.3 Apollo.io B2B Intelligence & Prospecting — Credit-Safe Prospecting
ExportLeads integrates Apollo.io's API for verified B2B buyer and decision-maker prospecting across the United States:
1. Obtain an API key from Apollo.io (Settings > Integrations > API Keys).
2. Configure in `.env.local` or directly in the UI under **Settings > Integrations**:
   ```bash
   APOLLO_API_KEY="your_apollo_api_key_here"
   APOLLO_MONTHLY_CREDIT_LIMIT="500" # Default 500 email reveal credits/month
   ```
3. **Credit Safety & Workflow Blueprint:**
   - **Discovery Search is 100% Free (0 credits):** Queries `POST /api/v1/mixed_people/api_search` using `x-api-key` header with title filters derived dynamically from target buyer types and locations (`["United States"]`, state/city).
   - **Selective Email Enrichment (1 credit/contact):** Discovered leads are tagged `"Needs enrichment"`. Only when you explicitly click **"Enrich with Apollo"** in the Leads Database are contacts enriched via `POST /api/v1/people/bulk_match` in batches of up to 10.
   - **Budget Safeguards:** Monthly credit usage is tracked in SQLite (`apiUsage`). If the monthly limit would be exceeded, enrichment is automatically blocked before incurring unexpected billing.
   - **Re-runnable & Scheduled Searches:** Save target discovery parameters with a schedule selector (None, Daily, Weekly) to continuously discover and deduplicate net-new buyer leads in the background.

### 2.4 Google Places API (New) — Optional
Google Places is supported alongside Geoapify for exporters who already have a Google Cloud billing account:
1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a project, enable **Places API (New)**, and generate an API key.
3. Add the key to `.env.local`:
   ```bash
   GOOGLE_PLACES_API_KEY="AIzaSyYourGeneratedPlacesKeyHere"
   ```
*(Note: If no Google key is set, ExportLeads automatically defaults to Geoapify and skips Google Places silently with an INFO log.)*

### 2.3 How to Set a Quota Cap & Budget Alert in Google Cloud
To guarantee you stay within Google Cloud's free tier credits:
1. In Google Cloud Console, navigate to **Billing &rarr; Budgets & alerts**.
2. Click **Create Budget**. Name it `ExportLeads Free Tier Guard`.
3. Set the budget amount to **$10.00 / month**. Check the alert boxes for **50% ($5.00)** and **90% ($9.00)**.
4. ExportLeads also enforces a local safety stop defined by `MONTHLY_PLACES_REQUEST_LIMIT="100"` in `.env.local`.

### 2.4 Google Gemini API (AI Classification)
1. Visit [Google AI Studio](https://aistudio.google.com/app/apikey).
2. Click **Create API key** (free tier includes 15 RPM).
3. Paste the key into `.env.local`:
   ```bash
   GEMINI_API_KEY="AIzaSyYourGeminiApiKeyHere"
   GEMINI_MODEL="gemini-3.5-flash" # Optional: primary model (defaults to gemini-3.5-flash; fallbacks: gemini-3.1-flash-lite, gemini-flash-latest)
   ```

---

## 3. First-Search Walkthrough (Step-by-Step)

Follow these steps to perform your first live buyer discovery:

1. **Open the Dashboard:** Navigate to [http://localhost:3000](http://localhost:3000).
2. **Go to Buyer Discovery:** Click **"Buyer Discovery"** in the sidebar.
3. **Configure Search Parameters:**
   - **Product:** `Singing Bowls`
   - **Category:** `Home Decor`
   - **Destination:** `United States`
   - **State:** `Texas`
   - **City:** `Austin`
   - **Target Buyer Types:** Select `Wholesalers`, `Showrooms`, `Importers`, and `Wellness Stores`.
   - Notice the **Pre-Run Estimate banner**: `Pre-Run Estimate: ~4 targeted queries (Austin, Texas) • 4 Places API Calls • 7d Cache Active`.
4. **Execute Discovery:**
   - Click the green **"Run Discovery"** button.
   - The live SSE terminal streams real-time queries:
     - `wholesaler Singing Bowls Austin Texas`
     - `showroom Singing Bowls Austin Texas`
     - Deduplication shielding cross-references root domains and email hashes.
5. **Enrich Discovered Contacts:**
   - Click **"Leads Database"** in the sidebar.
   - Select the newly discovered leads using the checkboxes.
   - Click **"Enrich Selected"** in the floating action bar. The polite crawler visits each company's `/contact` and `/about` pages, extracts direct buyer email addresses, phones, and decision-maker names, and sets the source URL reference.
6. **Validate Deliverability:**
   - Click **"Email Validation"** in the sidebar.
   - Inspect the **Deliverability Breakdown** chart. Click **"Run Hygiene Scan"** to perform live RFC syntax, disposable blocklist, and DNS MX checks.
7. **Inspect AI B2B Classification:**
   - Click **"AI Classification"** in the sidebar.
   - Observe the semantic classification results: B2B wholesalers vs consumer accounts, confidence gauges, and reasoning explanations.
   - Adjust the **Confidence Threshold** slider or use the inline `<Select>` on any row to manually override the decision.

---

## 4. Manual Sourcing Toolkit

For trade fair attendees and manual outreach, the **Manual Sourcing Toolkit** (accessible under **Buyer Discovery &rarr; Non-IT Exporter Sourcing Playbook**) generates customized search operators and direct deep links:

- **LinkedIn Recruiter String:** Dynamically generated query using active product keywords, buyer titles (`Buyer`, `Procurement Manager`, `Purchasing`), and target state/city. Includes one-click copy and direct link.
- **Google & Maps Dork Search:** Filtered queries eliminating retail consumer aggregators (`-amazon -walmart -ebay`).
- **8 Direct Trade Directories:**
  1. **ImportYeti:** US Customs bills of lading and container consignee records.
  2. **ThomasNet:** North American commercial and industrial distributors.
  3. **Faire:** Wholesale boutique and retail showroom marketplace.
  4. **Alibaba:** International buyer inquiries.
  5. **IndiaMART:** Exporter catalog comparisons.
  6. **Yellow Pages US:** State & city-level commercial business listings.
  7. **Yelp:** Regional acoustic, sound therapy, and gift showrooms.
  8. **Chamber of Commerce:** US metropolitan business chambers.

---

## 5. Cold-Calling & Sourcing Workflows

- **Call List Tab:** In the **Leads Database** section, click the **"Call List"** toggle to view only leads with phone numbers.
- **Caller Drawer:** Click any lead to open the slide-over Sheet. Toggle the **"Marked as Called"** badge, review decision-maker profiles, and type follow-up notes in the caller scratchpad. All notes persist directly to `./data/app.db`.
- **Database Backup & Reset:**
  - In **Settings &rarr; Data & Privacy**, click **"Download Backup"** to get a timestamped `.db` SQLite backup.
  - In **Settings &rarr; Danger Zone**, use the **"Wipe Database"** action to reset or purge local data with confirmation safeguards.

---

## 6. Cold Outreach via Gmail SMTP (App Password)

ExportLeads runs automated, CAN-SPAM compliant B2B email campaigns using standard SMTP with your Gmail account and a Google **App Password**.
No Google Cloud Console setup, OAuth consent verification, or billing is required.

### 6.1 Creating a Gmail App Password
1. Enable **2-Step Verification** on your Google Account: [https://myaccount.google.com/security](https://myaccount.google.com/security).
2. Go to **App Passwords**: [https://myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
3. Name your app (e.g., `ExportLeads Outreach`) and generate a 16-character password (e.g. `abcd efgh ijkl mnop`).
4. Add the credentials to `.env.local`:
   ```bash
   SMTP_HOST="smtp.gmail.com"
   SMTP_PORT="587"
   SMTP_SECURE="false"
   SMTP_USER="youremail@gmail.com"
   SMTP_PASS="abcdefghijklmnop"
   EMAIL_DRY_RUN="false"
   SMTP_DAILY_LIMIT="100"
   SMTP_WARMUP="true"
   ```

### 6.2 Simulation & Dry-Run Mode
To test campaigns and preview formatting without sending real emails across the network:
```bash
EMAIL_DRY_RUN="true"
```
In dry-run mode, emails are simulated, logged truthfully as simulated, and leads are never marked as "sent".

### 6.3 Automated Domain Warm-Up Schedule
To protect your Gmail reputation and prevent spam folder routing, ExportLeads automatically enforces a graduated sending ceiling based on days elapsed since your first send:

| Stage | Timeline | Daily Dispatch Limit | Notes |
|---|---|---|---|
| **Phase 1** | Days 1–3 | **10 emails / day** | Initial inbox warm-up |
| **Phase 2** | Days 4–7 | **20 emails / day** | Gradual volume increase |
| **Phase 3** | Days 8–14 | **30 emails / day** | Steady domain reputation building |
| **Phase 4** | Day 15+ | **Up to 400 / day** | Capped at `min(Settings.dailyCap, SMTP_DAILY_LIMIT, 400)` |

*(To disable warm-up and use full configured limits immediately, set `SMTP_WARMUP="false"` in `.env.local`.)*

### 6.4 Human-Like Throttles & Safeguards
- **Random Inter-Message Delays:** Random 60–180 second delays between sends emulate manual typing and prevent spam heuristics.
- **Auto-Stop on High Bounce Rate:** If the bounce rate exceeds 5.0% after at least 3 attempts, the campaign runner automatically pauses and notifies you.
- **Hard Bounce Suppression:** Any 5xx address rejection (e.g. 550 User Unknown) immediately flags the lead as bounced and adds the address to the suppression list to prevent future contact.
- **Strict Non-B2B Eligibility:** Campaigns target only verified valid B2B leads (`emailValid === true && aiClass === "b2b"`). Manually selected non-B2B leads require an explicit confirmation override.

### 6.5 CAN-SPAM Compliance & Sender Guard
Federal CAN-SPAM regulations require valid commercial outreach to include:
1. Clear sender identification (display name and functional reply email).
2. A valid physical postal address in the footer.
3. Functional unsubscribe mechanism (ExportLeads embeds mandatory `mailto:` unsubscribe headers and one-click HTTPS headers when `UNSUBSCRIBE_BASE_URL` is set).

The **Sender Compliance Guard** blocks live dispatch if your sender identity still matches sample/demo values. Update your details in **Settings &rarr; Email Defaults**.

### 6.6 SMTP Error Troubleshooting Guide

| Error Code / Category | Meaning | Actionable Fix |
|---|---|---|
| `535 5.7.8` / `AUTH` | Authentication credentials rejected | Verify `SMTP_USER` and ensure `SMTP_PASS` is a valid 16-character App Password (not your normal Google account password). |
| `550 5.4.5` / `QUOTA` | Daily sending quota exceeded | Gmail consumer accounts permit up to 500 emails/day; Google Workspace permits 2,000. Wait for the 24-hour quota window to reset. |
| `530 5.7.0` / `TLS` | STARTTLS command required | Ensure `SMTP_PORT="587"` and `SMTP_SECURE="false"`. |
| `550 5.1.1` / `HARD_BOUNCE` | Recipient mailbox unknown or invalid | Automatically suppressed by ExportLeads. No action needed. |
| `ECONNRESET` / `TRANSIENT` | Network timeout or temporary socket drop | Automatically retried up to 2 times with exponential backoff. |

---

## 7. Testing

Run the full Vitest automated test suite (119 passing tests across 24 test files):
```bash
npm test
```
The test suite validates:
- **SMTP Transport & Error Classification:** Connection pooling, credential redaction, error categorization (AUTH, QUOTA, TLS, TRANSIENT, HARD_BOUNCE), and verification (`tests/smtp-transport.test.ts`).
- **Email Builder & Compliance:** HTML escaping, `<br>` formatting, `Hello,` fallback for missing contact names, HMAC-signed unsubscribe tokens, and CAN-SPAM footers (`tests/email-builder.test.ts`).
- **Warm-Up Schedules & Rolling Budget:** Day 1-15+ bracket ceilings, rolling 24-hour count calculation, and SendLog Prisma model integration (`tests/smtp-budget.test.ts`).
- **Campaign Runner & Asynchronous Controls:** Non-blocking queueing, live progress polling, pause/resume/cancel controls, retry with backoff, and bounce auto-stop (`tests/campaign-runner.test.ts`).
- **Sender Compliance Guard & Suppression:** Rejection of sample identities, bulk suppression list parsing, and domain-level suppression matching (`tests/sender-guard.test.ts`).
- **Truthful Reporting & Zero Fake Success:** No simulated success responses, no fake random latencies, unconfigured 400 error guards (`tests/no-fake-success.test.ts`).
- **Geoapify Places & OpenStreetMap Discovery:** 30-day geocode caching, spatial bounding box filtering, 429 backoff, API key query redaction, and OpenStreetMap feature parsing without Austin/Texas defaults (`tests/geoapify-provider.test.ts`, `tests/geoapify-comprehensive.test.ts`).
- **Buyer Taxonomy & Deduplication:** Category validation against Geoapify Places OpenAPI fixtures, root-domain extraction, and Jaro-Winkler company matching (`tests/buyer-type-map.test.ts`, `tests/normalizer.test.ts`, `tests/dedupe.test.ts`).
- **Email Hygiene & AI Classification:** DNS MX resolution, RFC syntax checks, robots.txt crawler compliance, and Gemini AI semantic classification (`tests/dns.test.ts`, `tests/spam-risk.test.ts`, `tests/crawler.test.ts`, `tests/gemini.test.ts`).

---

### Attribution
Data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors — Powered by [Geoapify](https://www.geoapify.com/).
