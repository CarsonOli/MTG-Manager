# MTG Manager

Magic: The Gathering Commander deck tracker with React + Vite frontend and ASP.NET backend.

## Local Setup

### Backend

1. Set these values in `backend/MtgManager/MtgManager/appsettings.json` or user secrets/environment variables:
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
- `Cors__AllowedOrigins__0=<your-vercel-frontend-url>`

Why you saw `Couldn't find a package.json file in "/opt/render/project/src"`:
Render was trying to run a Node build at repo root. Your backend is .NET, so it must use the .NET runtime and backend root directory above.

### Vercel (Frontend)

When creating the Vercel project:

- Framework Preset: `Vite`
- Root Directory: `frontend`
- Build Command: `npm run build`
- Output Directory: `dist`

Set this environment variable in Vercel:

- `VITE_API_BASE_URL=<your-render-backend-url>`

`frontend/vercel.json` includes an SPA rewrite so deep links resolve to `index.html`.

## Database Notes

- Use `schema (2).sql` to create tables and view.
- Use `seed.sql` to seed lookup records.
- Supabase GitHub integration can use the `supabase/` directory at the repository root.
- When Supabase asks for the relative path to the directory containing your `supabase/` folder, enter `.`.
- `decks` includes `wins` and `losses` columns used by deck statistics.

## Decklists and photo import

Open **Decklist** on a saved deck to type or paste a list, import a photo, or copy a quantity-and-name list. Include the commander if it is part of the physical list. Partial lists are supported. Existing decks start with an empty list and retain their game records.

For an existing installation, apply only the new Supabase migration `supabase/migrations/20261216000000_decklists.sql` after the previous migrations. The root schema also includes the table for fresh databases. The API's database role needs access to the private table (table owner or a backend role with RLS bypass). No new seed rows are required.

For a scan without an API key, choose **On-device text scan**, enter the number of evenly spaced columns in the photo, and tap **Scan on this device**. The browser downloads the English OCR engine and Scryfall name catalog, then reads the image locally. Check each column for missed titles and remove any extra readings before saving.

To enable **OpenAI vision**, set `OpenAI__ApiKey` in the **backend** environment (or `OpenAI:ApiKey` in .NET user secrets). The default vision model is `gpt-5.4-mini`. Override it with `OpenAI__Model` using a Responses API model that supports original-detail images and structured output. Scans use billed API requests, with a per-user limit of 30 requests per hour per running backend instance. Manual decklists work without a provider key.

Use HTTPS or localhost for the in-page camera. Upload accepts JPEG, PNG and WebP up to 12 MB. Tap **Scan photo with OpenAI** to send the image. The app sends the photo with response storage disabled and does not keep a copy in its database. Review the titles and per-column counts, then add the reviewed cards to the draft. Scryfall checks detected names against its English catalog; unreadable or unrecognized titles can be corrected manually. Repeat with another photo or paste missing cards, then save. Repeated names combine into quantities. A revision check prevents stale saves from overwriting a newer list.
