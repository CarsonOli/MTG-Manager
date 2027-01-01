# MTG Manager

Magic: The Gathering Commander deck tracker with React + Vite frontend and ASP.NET backend.

## Local Setup

### Backend

1. Set these values as local environment variables or .NET user secrets:
`ConnectionStrings:DefaultConnection`, `Jwt:Secret`, `Jwt:Issuer`, `Jwt:Audience`.
2. Run:

```bash
dotnet run --project backend/MtgManager/MtgManager
```

API default URL: `http://localhost:5131`

### Frontend

1. Create `frontend/.env` from `frontend/.env.example`.
2. Run:

```bash
cd frontend
npm install
npm run dev
```

## Deployment

### Render (Backend API)

Use either Blueprint deploy (`render.yaml` at repo root) or manual service config:

- Runtime: `.NET`
- Root Directory: `backend/MtgManager/MtgManager`
- Build Command: `dotnet restore && dotnet publish -c Release -o out`
- Start Command: `dotnet out/MtgManager.dll`

Set these environment variables in Render:

- `ASPNETCORE_ENVIRONMENT=Production`
- `ASPNETCORE_URLS=http://0.0.0.0:$PORT`
- `ConnectionStrings__DefaultConnection=<your-postgres-connection-string>`
- `Jwt__Secret=<long-random-secret-32+-chars>`
- `Jwt__Issuer=MtgManagerApi`
- `Jwt__Audience=MtgManagerClient`
- `Cors__AllowedOrigins__0=https://mtg-manager-frontend.onrender.com`

Why you saw `Couldn't find a package.json file in "/opt/render/project/src"`:
Render was trying to run a Node build at repo root. Your backend is .NET, so it must use the .NET runtime and backend root directory above.

### Render static site (Frontend)

Use the existing Render static site with these settings:

- Root Directory: `frontend`
- Build Command: `npm run build`
- Output Directory: `dist`

Set this environment variable on the static site:

- `VITE_API_BASE_URL=<your-render-backend-url>`

The frontend sends credentialed requests to the exact backend URL. Set the API origin allowlist to the frontend HTTPS origin without a trailing slash. Browser sessions use a partitioned HttpOnly cookie and expire after one hour.

## Database Notes

- For new Supabase installs, apply the migrations in filename order. Existing installs apply only pending migrations.
- Use `seed.sql` to seed lookup records.
- Supabase GitHub integration can use the `supabase/` directory at the repository root.
- When Supabase asks for the relative path to the directory containing your `supabase/` folder, enter `.`.
- `decks` includes `wins` and `losses` columns used by deck statistics.

## Decklists and photo import

Choose **Add cards** or **View decklist** on a saved deck to paste a list, scan a photo, or copy a quantity-and-name list. Include the commander if it is part of the physical list. Partial lists are supported. Existing decks start with an empty list and retain their game records.

For an existing installation, apply only the new Supabase migration `supabase/migrations/20261216000000_decklists.sql` after the previous migrations. The root schema also includes the table for fresh databases. The API's database role needs access to the private table (table owner or a backend role with RLS bypass). No new seed rows are required.

For a scan without an API key, choose **On-device text scan**, enter the number of evenly spaced columns in the photo, and tap **Scan on this device**. The browser downloads the English OCR engine and Scryfall name catalog, then reads the image locally. Check each column for missed titles and remove any extra readings before saving.

To enable **OpenAI vision**, set `OpenAI__ApiKey` in the **backend** environment (or `OpenAI:ApiKey` in .NET user secrets). The default vision model is `gpt-6.1-terra`. Override it with `OpenAI__Model` using a Responses API model that supports original-detail images and structured output. Scans use billed API requests, with a per-user limit of 30 requests per hour per running backend instance. Manual decklists work without a provider key.

Use HTTPS or localhost for the in-page camera. Upload accepts JPEG, PNG and WebP up to 12 MB. Tap **Scan photo with OpenAI** to send the image. The app sends the photo with response storage disabled and does not keep a copy in its database. Review the titles and per-column counts, then add the reviewed cards to the draft. Scryfall checks detected names against its English catalog; unreadable or unrecognized titles can be corrected manually. Repeat with another photo or paste missing cards, then save. Repeated names combine into quantities. A revision check prevents stale saves from overwriting a newer list.

## Security rollout

1. In the Supabase SQL Editor, apply `supabase/migrations/20261217000000_secure_access.sql` after the decklists migration. This requires the database owner. The existing backend connects as the owner. If you use a dedicated role instead, confirm its private schema privileges and owner access policies first.
2. Set `Jwt__Secret` to at least 32 random bytes on the Render API, update `ConnectionStrings__DefaultConnection` with the rotated password, and set `Cors__AllowedOrigins__0` to the exact Render frontend origin. Remove stale origins. Keep `OpenAI__ApiKey` on the API.
3. Set `OpenAI__DailyScanLimit` on the API if desired. The default is 60 paid scan requests per UTC day across all users and instances. Zero pauses AI scanning. Each user is also limited to 30 attempts per hour per API instance. Sign-in and registration are limited to 20 and 5 attempts per ten minutes per connection address per API instance.
4. Deploy the backend first, then rebuild the static frontend. Sign in again, reload, open Collection, and sign out. Rotating the signing secret invalidates existing tokens.

## Collection and scan review

Apply `supabase/migrations/20270101000000_collection_cards.sql` **before deploying the updated API**, then deploy the frontend. This migration creates the private, invoker-rights inventory view. It reads existing decklists in place, so there is no backfill or seed change. Installations using a dedicated API role also need schema usage and SELECT on this view, in addition to their existing owner-scoped access to the source tables.

Collection opens with all saved cards combined across decks. Filter by deck, search by name, sort by copies or mana value, and expand a card to open its deck. A saved decklist links back to its filtered collection. Scan reviews keep physical column order and require confirmation for uncertain included titles. Add each photo to the draft, then save the decklist to update Collection.

## Commander variants

Apply `supabase/migrations/20270102000000_commander_variants.sql` before deploying the updated API and frontend. Existing commander records are copied into the new command-zone card data. Decks can then store one or two command-zone cards, a Background role, and one Companion separately from the saved owned-card list. Commander eligibility and the common Partner, Friends forever, Doctor's companion, Partner with, and choose a Background pairings are checked against Scryfall card data. The Companion must be a Commander-legal card with the companion ability.
