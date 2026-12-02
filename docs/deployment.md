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
| `EVALU_SMTP_URL`, `EVALU_MAIL_FROM`, `EVALU_APP_URL` | Email copies of notices (see below) | off |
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

With `EVALU_SMTP_URL` set, every notice evalU shows (reminders, participation alerts, results released, development
plans) is also emailed to the person's UB address. Without it, notices stay inside evalU.

- Example for a Google Workspace account: `smtps://hrmc%40ubaguio.edu:APP-PASSWORD@smtp.gmail.com:465` (an *app
  password*, not the normal password; `%40` stands for `@`).
- `EVALU_MAIL_FROM` is the sender people see, for example `evalU <hrmc@ubaguio.edu>`.
- `EVALU_APP_URL` (for example `https://evalu.ubaguio.edu`) is added under each message as the link to open.
- Mail goes out a few at a time after each change; failures are written to the log and never stop evalU.
  Google Workspace sends about 2,000 messages a day per account, so a reminder to every student can take more than a day.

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
