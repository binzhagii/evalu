# Putting evalU online

This guide is for whoever sets up the server (UB's IT office or the team). It takes evalU from a laptop to a real web
address with HTTPS, backups and, if wanted, email. Read the checklist at the end before the first real evaluation period.

## What you need

- A server that stays on: a Linux virtual machine is easiest (2 CPU cores, 4 GB memory, 20 GB disk is plenty).
  Windows works too, with Docker Desktop or with Node 24.
- A web address for it, for example `evalu.ubaguio.edu`, pointed at the server by UB's IT office.
- Ports 80 and 443 open to the people who will use evalU (campus network or the internet).

## Option A: Docker (recommended)

1. Install Docker on the server, and copy the evalU folder to it (`git clone https://github.com/binzhagii/evalu.git`).
2. Copy `.env.example` to `.env` and fill in `EVALU_DOMAIN` (the web address). The email settings are optional.
3. Start it:
   ```
   docker compose up -d --build
   ```
4. Read the first HR account from the log:
   ```
   docker compose logs evalu
   ```
   It shows `First HR account: username hrmc  temporary password ……`. This password is shown only once.
5. Open `https://<your address>`, sign in with it and choose your own password.

Caddy (the second container) gets the HTTPS certificate by itself when the address is reachable from the internet.
For an address that only works on campus, edit `deploy/Caddyfile` as its comments say (`tls internal`, or UB's own
certificate).

## Option B: without Docker

1. Install Node.js 24 or newer, then in the evalU folder:
   ```
   npm ci
   npm run build
   ```
2. Run it as a service that starts with the server and restarts if it stops, with these settings:
   ```
   NODE_ENV=production
   EVALU_TRUST_PROXY=1
   PORT=3000
   EVALU_BACKUP_DIR=/srv/evalu-backups      (a folder on another disk if possible)
   ```
   On Linux, a systemd service with `ExecStart=/usr/bin/node /opt/evalu/server/index.js`, `Restart=always` and those
   lines as `Environment=`. On Windows, NSSM or the Task Scheduler ("at startup", "restart on failure").
3. Put a web server with HTTPS in front of it: Caddy (copy `deploy/Caddyfile`, change `evalu:3000` to
   `localhost:3000`) or Nginx (`proxy_pass http://localhost:3000;` and a certificate).
4. Read the first HR username and one-time password in the service's log, then sign in and choose your own password.

`EVALU_TRUST_PROXY=1` must be set **only** when evalU is behind your own proxy, as above. It makes the sign-in limits
count the visitor's address instead of the proxy's.

## Settings

| Setting | What it does | Default |
| --- | --- | --- |
| `NODE_ENV=production` | The session cookie is sent only over HTTPS; browsers are told to always use HTTPS | off |
| `PORT` | The port evalU listens on | 3000 |
| `EVALU_DATA_DIR` | Folder of the database, key, backups and logs | `server/data` |
| `EVALU_BACKUP_DIR` | Folder for the automatic backups | `server/data/backups` |
| `EVALU_LOG_DIR` | Folder for the daily log files | `server/data/logs` |
| `EVALU_TRUST_PROXY=1` | Behind your own proxy only: sign-in limits use the visitor's address | off |
| `EVALU_ADMIN`, `EVALU_ADMIN_EMAIL` | Username and email of the first HR account of a new database | `hrmc` |
| `EVALU_SECRET` | The key that encrypts comments, instead of the `secret.key` file | the file |
| `EVALU_SMTP_HOST`, `EVALU_SMTP_PORT`, `EVALU_SMTP_USER`, `EVALU_SMTP_PASS`, `EVALU_SMTP_FROM`, `EVALU_APP_URL` | Emails (see below) | off |
| `EVALU_GOOGLE_CLIENT_ID`, `EVALU_GOOGLE_CLIENT_SECRET` | "Sign in with your UB account" (see below) | off |
| `EVALU_DEMO=1` | Demo mode with the sample data. Never on a real server | off |

## Backups

evalU copies the database by itself:

- every day, kept for 14 days (`daily-….db`);
- before the database is upgraded to a new version, the last 10 kept (`before-….db`).

Each copy is made safely while evalU is running. `secret.key` is copied next to them: without it, the comments in a
backup can't be read. **Also copy the backup folder to another place** (another disk, a drive HR keeps) at least
once a week.

### Restore a backup

1. Stop evalU (`docker compose stop evalu`, or stop the service).
2. In the data folder, delete `evalu.db-wal` and `evalu.db-shm`, then copy the backup over `evalu.db`.
3. Make sure `secret.key` in the data folder is the one from the backup folder.
4. Start evalU again and sign in to check.

Practise this once before the first real period, on a copy of the server.

## Email (optional)

With a mail account set, evalU emails each person at their UB address: their account (username and first password),
a password reset, and a copy of every notice (reminders, participation alerts, results released). Without it, the
emails wait in the outbox (People & sign-in → Emails) and notices stay inside evalU.

| Setting | Example |
| --- | --- |
| `EVALU_SMTP_HOST` | `smtp.gmail.com` (or the UB mail server) |
| `EVALU_SMTP_PORT` | `465` (default) or `587` |
| `EVALU_SMTP_USER` / `EVALU_SMTP_PASS` | the sending account and its password (for Google: an *app password*) |
| `EVALU_SMTP_FROM` | `evalU UB HRMC <hrmc@ubaguio.edu>` (default: the user) |
| `EVALU_APP_URL` | `https://evalu.ubaguio.edu`, put in every email as the link to open |

Emails go out within a minute, at most 40 a minute. Failures are retried and shown to HR in the outbox; they never stop
evalU. Google Workspace sends about 2,000 messages a day per account, so a reminder to every student can take more than a day.

## Sign in with your UB account (optional)

Adds a **Sign in with your UB account** button (UB's email runs on Google Workspace). It only signs people in to accounts
HR already made; it never makes one. Ask UB's IT office to:

1. In Google Cloud Console, with a UB account: create a project; **OAuth consent screen → Internal**.
2. **Credentials → OAuth client ID → Web application**, with the redirect URI `https://<EVALU_DOMAIN>/api/auth/google/callback`.
3. Put the Client ID and secret in `.env` as `EVALU_GOOGLE_CLIENT_ID` and `EVALU_GOOGLE_CLIENT_SECRET`, then `docker compose up -d`.

If UB's Google admin limits outside apps, the IT office must also trust the new client ID (Admin console → Security →
API controls). Details: README, "Signing in".

## Logs and monitoring

- One log file a day in the data folder's `logs` (kept 30 days): every request (time, status, user id, duration)
  and every error. No passwords, answers or comments.
- `https://<your address>/api/health` answers `{"ok":true}` while evalU and its database work. Point an uptime
  monitor at it; the Docker setup already checks it every 30 seconds.

## Updating to a new version

```
git pull
docker compose up -d --build          (Docker)
npm ci && npm run build               (without Docker; then restart the service)
```

A backup is made by itself before the database is upgraded.

## If nobody in HR can sign in

On the server, in the evalU folder (stop evalU first):

```
npm run reset-hr -- hrmc                              (without Docker)
docker compose run --rm evalu node server/reset-hr.js hrmc   (Docker)
```

It prints a new temporary password for that HR account.

## Checklist before the first real evaluation period

- [ ] evalU opens at `https://…` with a valid certificate, and `http://` sends people to `https://`.
- [ ] `NODE_ENV=production` is set and `EVALU_DEMO` is not.
- [ ] Every HR account has its own password. No account named "(Sample)" is left.
- [ ] A VP account exists, so results can be approved and released.
- [ ] The backup folder is on another disk or copied elsewhere, and a restore was practised once.
- [ ] The QR code address (Class lists → QR codes) is the real web address, not `localhost`.
- [ ] A pilot period with one department went well before the whole university.
