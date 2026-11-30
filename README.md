# Campus Bus Schedule Information System

A web app where students find college bus routes, boarding points, timings and bus details, and send transportation queries. Admins manage routes and read the queries.

Zero npm dependencies: Node 20+ (built-in HTTP server, test runner and `fetch`), vanilla JS front end, JSON-file storage. Nothing to install, so CI and Docker builds are fast and simple.

> **The bundled routes (R1-R5) are sample data.** Replace them with your college's real routes from the admin page.

## Features

**Students** (`/`)
- View all bus routes and their availability (Available / Delayed / Not running, with a note)
- Boarding points with times, plus departure and arrival timings
- Search by route number (also matches route name, bus registration and boarding point names)
- Bus information: registration, type (AC / Non-AC), seats, driver, running days
- Submit transportation queries (optionally linked to a route)

**Admin** (`/admin`, password protected)
- Add, edit and delete routes
- Update boarding points and modify departure/arrival timings
- View student queries, mark them resolved, delete them

## Run locally

```bash
npm run dev          # http://localhost:3000, admin password: admin123
npm test             # automated tests
npm run build        # syntax + route-data checks
```

In production (`NODE_ENV=production`) the server **refuses to start without `ADMIN_PASSWORD`**, so the default password can never go live by accident.

## Project layout

```
server.js          HTTP server + REST API + static files
lib/validate.js    all validation rules (shared by the API, the build and the CLI)
lib/store.js       JSON-file storage with atomic writes
data/routes.json   the routes (committed to Git)
public/            student page, admin page, CSS, JS
scripts/build.js   build step used by CI and Docker
scripts/add-route.js  add a route from the command line
test/              automated tests (node:test)
Dockerfile, render.yaml, .github/workflows/ci.yml
```

## API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/routes?q=&status=` | - | List / search routes |
| GET | `/api/routes/:id` | - | One route |
| POST | `/api/routes` | admin | Add a route |
| PUT / PATCH | `/api/routes/:id` | admin | Replace / partially update (e.g. just `departure` or `stops`) |
| DELETE | `/api/routes/:id` | admin | Delete a route |
| POST | `/api/queries` | - | Student submits a query (rate limited) |
| GET | `/api/queries` | admin | List queries |
| PATCH / DELETE | `/api/queries/:id` | admin | Mark `open`/`resolved`, delete |
| POST | `/api/admin/login` | - | `{ "password": "..." }` returns a signed token (8 h) |
| GET | `/api/health` | - | Status, version, deployed commit |

## DevOps

### Git and GitHub

```bash
git add . && git commit -m "Initial commit: campus bus schedule"
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

### CI (`.github/workflows/ci.yml`)

Runs on every push to `main` and every pull request:

1. **test-and-build**: `npm test`, then `npm run build` (syntax check of every JS file **and validation of every route in `data/routes.json`**, so a malformed route pushed to Git fails CI instead of reaching the live site)
2. **docker**: builds the image, starts the container and smoke-tests `/api/health`, `/api/routes` and `/`

### Docker

```bash
docker build -t campus-bus .
docker run -p 3000:3000 -e ADMIN_PASSWORD=choose-a-password campus-bus
```

### Deploy on Render (uses the Dockerfile)

1. Push the repo to GitHub.
2. In Render: **New > Blueprint**, select the repo. It reads `render.yaml`.
3. Enter `ADMIN_PASSWORD` when prompted.
4. `autoDeployTrigger: checksPass` makes Render deploy a commit only after the GitHub Actions checks pass.
5. Your live URL is shown on the service page (`https://<name>.onrender.com`). Check `/api/health`: its `commit` field shows which commit is live.

Any Docker-capable host works the same way (Railway, Fly.io, Azure Web Apps, ...). Vercel and Netlify are built for serverless/static sites and have no persistent disk, so this app is a poor fit for them.

### Data persistence: read this before the evaluation

Data is stored in JSON files, so what survives depends on the host:

| What | Free Render (no disk) | With a persistent disk |
|---|---|---|
| Routes committed in `data/routes.json` and pushed to Git | Always live after deploy | Only used the first time (the disk copy wins afterwards) |
| Routes/queries changed through the admin page | **Lost on restart or redeploy** (free services also restart after idling) | Kept |
| Student queries | **Lost on restart or redeploy** | Kept |

To keep admin changes and queries, attach a disk (e.g. mounted at `/data`) and set `ROUTES_FILE=/data/routes.json` and `QUERIES_FILE=/data/queries.json`. On first start the routes file is created from the bundled data. For many users or several instances, swap `lib/store.js` for a real database; the rest of the app does not need to change.

## Evaluation-day playbook

> "Add a new bus route from Erode to Campus with three boarding points."

**Option A: through Git (fastest to show CI + deploy).** Gets the change into the repo, through CI, and live:

```bash
git checkout -b erode-route          # or work on main
npm run add-route -- --number R6 --origin Erode --destination Campus \
  --departure 06:15 --arrival 08:10 \
  --stop "Erode Bus Stand@06:15" --stop "Perundurai Road@06:40" --stop "Kasipalayam@07:10"
npm test && npm run build            # same checks CI runs
git add data/routes.json && git commit -m "Add route R6: Erode to Campus"
git push                             # CI runs, then the host redeploys
```

The command validates the route exactly like the admin form (times in order, stops within the trip, no duplicate number). Add optional `--registration`, `--driver`, `--capacity`, `--type AC`, `--return 16:45`, `--days Mon,Tue,Wed`. Then open the live URL, search `R6`, and show `/api/health` to prove the new commit is serving.

**Option B: through the admin page.** Log in at `/admin`, click **Add route**, fill the form with three boarding points. Instant, but see the persistence table above: it will not be in Git and may not survive a restart on a free host. Best used as a complement to Option A, not a replacement.

Time zone and format notes: times are stored as 24-hour `HH:MM` and shown to students in 12-hour AM/PM.

## Security notes

- Admin password comes from the environment, compared in constant time, login attempts are rate limited, sessions are signed tokens that expire after 8 hours. Set `SESSION_SECRET` if you run more than one instance so tokens work across them.
- The front end builds all HTML with DOM APIs (never `innerHTML`) and the server sends a strict Content-Security-Policy, so student-submitted text cannot run as script.
- Student query submissions are rate limited per IP and size limited.
