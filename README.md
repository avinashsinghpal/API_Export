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

ExportLeads runs in **Local Demo Mode** out of the box using realistic pre-seeded US buyer directory data. To execute live searches against real US businesses, configure one or both discovery providers:

### 2.1 Free Discovery with Geoapify (OpenStreetMap) — Recommended & Free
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

### 2.2 Google Places API (New) — Optional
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

## 6. Testing

Run the full Vitest unit test suite (57 passing tests across 15 test files):
```bash
npm test
```
The test suite validates:
- **Geoapify Places & Geocoding:** 30-day geocode caching, spatial rect bounding box construction, 429 exponential backoff, 401/403 actionable auth handling, API key query redaction, and OpenStreetMap feature parsing without Austin/Texas defaults (`tests/geoapify-provider.test.ts`, `tests/geoapify-comprehensive.test.ts`).
- **Buyer Type Taxonomy:** Category validation against official Geoapify Places OpenAPI fixtures, 11 buyer profile configurations, and request cap limits (`tests/buyer-type-map.test.ts`).
- **Daily Credit Budgeting:** 2,500 daily credit limit enforcement, request estimation, cached vs uncached request counting (`tests/geoapify-quota.test.ts`).
- **Provider Registry & Discovery Route:** Multi-provider iteration, failure isolation, 400 response on missing keys, and fair resultCap per-slice allocation (`tests/registry.test.ts`, `tests/discovery-route.test.ts`).
- **Settings & Security:** Key masking (`••••••••1234`), credential persistence, and provider status reporting (`tests/settings.test.ts`).
- **Contact Normalization & Deduplication:** E.164 phone normalization, root-domain extraction, state mapping, and Jaro-Winkler company matching (`tests/normalizer.test.ts`, `tests/dedupe.test.ts`).
- **Email Hygiene & Anti-Spam:** RFC-822 syntax, disposable domains, and DNS MX resolution (`tests/dns.test.ts`, `tests/spam-risk.test.ts`).
- **Polite Crawler & Gemini AI:** robots.txt compliance, SSRF rejection, and semantic B2B classification (`tests/crawler.test.ts`, `tests/gemini.test.ts`).

---

### Attribution
Data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors — Powered by [Geoapify](https://www.geoapify.com/).
