# Pathlabs Utilization Dashboard

Node dashboard for the Pathlabs utilization sheet. It reads Google Sheets directly, supports overview and billable views, CSV exports, future-month toggling, and live refresh.

## Local Run

```powershell
npm start
```

Open `http://localhost:3000`.

## Configuration

The app can read config from either:

- [dashboard.config.json](./dashboard.config.json)
- environment variables

Supported environment variables:

- `SPREADSHEET_ID`
- `SPREADSHEET_URL`
- `GOOGLE_SERVICE_ACCOUNT_JSON`
- `GOOGLE_SERVICE_ACCOUNT_FILE`
- `INCLUDE_FUTURE_MONTHS`
- `UTILIZATION_THRESHOLD_UNDER`
- `UTILIZATION_THRESHOLD_OVER`

If the sheet is private, share it with the service account email.

## Render Deployment

This repo is ready for Render. A blueprint file is included at [render.yaml](./render.yaml).

### 1. Create a GitHub repo

In this folder:

```powershell
git init
git add .
git commit -m "Initial dashboard"
git branch -M main
git remote add origin <your-github-repo-url>
git push -u origin main
```

Do not commit your local service account JSON. It is already ignored by [.gitignore](./.gitignore).

### 2. Create the Render service

Two good options:

1. In Render, choose `New` -> `Blueprint` and select your repo.
2. Or choose `New` -> `Web Service` and connect the same repo manually.

If you use the blueprint, Render will read [render.yaml](./render.yaml) automatically.

### 3. Add environment variables in Render

Set these in the Render dashboard:

- `SPREADSHEET_ID`
  Use your Google Sheet ID, for example `1_7CTLRtpOz2swCYufLVO9gJnXPVzGaUZEhKuCZRB0CA`
- `GOOGLE_SERVICE_ACCOUNT_JSON`
  Paste the full service account JSON as one value

Optional:

- `INCLUDE_FUTURE_MONTHS=false`
- `UTILIZATION_THRESHOLD_UNDER=70`
- `UTILIZATION_THRESHOLD_OVER=100`

### 4. Deploy

After the first deploy finishes, open the Render URL.

The app will start with:

- build command: `npm install`
- start command: `npm start`

### 5. Update later

For code changes:

```powershell
git add .
git commit -m "Update dashboard"
git push
```

Render will auto-deploy on push.

## What It Supports

- Overview and billable dashboard views
- Month, account, platform, and resource filters
- Future month toggle
- Account totals, account-platform breakdown, resource utilization, and account-resource breakdown
- Billable distribution logic for non-billable hours
- Monthly trend and platform distribution charts
- Direct CSV export per card
- Live refresh from Google Sheets without restarting the server

## Sheet Shape

The dashboard expects the Pathlabs workbook structure used in `Pathlab Utilization.xlsx` / `Pathlab Utilization (1).xlsx`:

- One sheet per resource with task rows
- `Leaves Tracker` as the leave source of truth
- `DNU` only as fallback if `Leaves Tracker` is absent
- Standard task columns including month, date, resource, account, platform, and hours
