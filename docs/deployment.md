# Install and operate Ledgerline

## Developer setup

1. Install Node.js 24 or newer. Run `npm ci` at the project root.
2. Run `npm run dev` and open `http://localhost:5173`. The sample workspace uses embedded PostgreSQL data in `.ledger-data/`. Set `LEDGER_DATA_DIR` to keep a separate local demo. Run one local server per data directory. After a forced stop, a leftover lock can take up to 30 seconds to expire.
3. Add `NVIDIA_API_KEY` to the ignored `.env` file or to the process environment to enable formula suggestions. Restart after changing server settings.

The React and TypeScript sources are in `frontend/src/`. The Node API, PostgreSQL schema, formula evaluator, and data validation are in `server/`. Shared types are in `shared/`.

## Deploy on Streamlit Community Cloud

Use these settings in [Streamlit Community Cloud](https://share.streamlit.io/deploy).

| Setting | Value |
| --- | --- |
| Repository | `Badal-Singh-DB/Spreadsheet-Based-Collaborative-Database-Platform` |
| Branch | `main` |
| Main file path | `streamlit_app.py` |
| Python | `3.12` |

Connect your GitHub account in Streamlit before deploying. If you deploy a private fork, [grant Streamlit access to private repositories](https://docs.streamlit.io/deploy/streamlit-community-cloud/get-started/connect-your-github-account).

With no secrets, the deployment opens a read-only sample workbook. For a writable workspace, create a PostgreSQL database reachable from Community Cloud and enter these values in **Advanced settings → Secrets** before starting the app. Use the database provider's connection and TLS settings.

```toml
LEDGER_DATABASE_URL = "postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require"
LEDGER_OWNER_EMAIL = "owner@example.com"
LEDGER_OWNER_PASSWORD = "choose-a-new-password-at-least-12-characters"
# NVIDIA_API_KEY = "add-a-new-server-side-key-to-enable-formula-suggestions"
```

The Streamlit interface starts the shared Node API on the internal loopback interface. Python dependencies include Node.js 24. On the first startup the app installs the locked npm dependencies if needed. Allow startup to complete before refreshing. Edit views use **Refresh data** to fetch the latest workbook.

To run the same entrypoint locally, install the requirements into a separate Python environment and run `python -m streamlit run streamlit_app.py`. To enable writes locally, use `.streamlit/secrets.toml` or server environment variables. The React frontend remains available with the original Node commands.

## Deploy a preview on Render

The root [render.yaml](../render.yaml) defines a Node.js web service and a PostgreSQL database on the free plans. The app connects to PostgreSQL over Render's private network.

1. Sign in to [Render Blueprints](https://dashboard.render.com/blueprints). Connect GitHub and give the Render GitHub App access to this repository.
2. Create a Blueprint from the repository's `main` branch using the root `render.yaml`.
3. Enter your `LEDGER_OWNER_EMAIL` and a new `LEDGER_OWNER_PASSWORD` (12 to 128 characters) in Render's setup form.
4. Deploy, then open the web service URL and sign in with the owner account. Set a new `NVIDIA_API_KEY` in the web service's environment if you want formula suggestions.

The free database expires after 30 days. Use a durable PostgreSQL plan for data you intend to keep. [Render free plan limits](https://render.com/docs/free)

## PostgreSQL deployment

Provision a dedicated PostgreSQL database and a database role with DDL and read/write access to the application's schema. The application creates its tables on first start. Supply the following through your deployment environment or secret manager.

| Setting | Purpose |
| --- | --- |
| `LEDGER_DATABASE_URL` | Dedicated PostgreSQL connection URL. Use TLS options appropriate for your provider. |
| `LEDGER_ORIGIN` | Public HTTPS origin, including the scheme and without a trailing slash. |
| `LEDGER_OWNER_EMAIL` | Initial owner email. Required for a new database. |
| `LEDGER_OWNER_PASSWORD` | Initial owner password, 12 to 128 characters. Required for a new database. Remove the bootstrap secret after the owner exists. |
| `LEDGER_OWNER_NAME` | Optional display name for the initial owner. |
| `LEDGER_WORKSPACE_NAME` | Optional workspace name shown in the navigation. |
| `LEDGER_HOST` and `LEDGER_PORT` | Default to `127.0.0.1` and `5173`. Bind to the private address reachable by your proxy. |
| `NVIDIA_API_KEY` | Optional server-side NVIDIA credential. |

Build and run the application on the private interface.

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run start:production
```

Terminate TLS at the reverse proxy and forward the original public origin. Keep the Node listener private. Configure the proxy to allow streaming responses for `/api/assistant` and an upstream timeout of at least 80 seconds. Use `GET /api/health` for the readiness check. Production disables demo access, uses Secure session cookies, and requires a remote PostgreSQL connection setting. Manage PostgreSQL backups and restores through your hosting or infrastructure tools.

Owners create local member accounts and provide initial passwords through their organization's approved channel. Members change their passwords in the account dialog. Role changes, password changes, and member removal revoke active sessions.

## Verification commands

```sh
npm test
npm run typecheck
npm run build
npm run test:browser
```

The default automated suite uses embedded PostgreSQL. To run the same API checks against a PostgreSQL server, set `LEDGER_TEST_DATABASE_URL` to a test database that permits schema creation. The tests create and remove a randomly named schema. The browser tests use a disposable workspace and the built frontend. On Windows they use installed Chrome when available. Elsewhere, install Chromium with `npx playwright-core install chromium` or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to an installed browser.
