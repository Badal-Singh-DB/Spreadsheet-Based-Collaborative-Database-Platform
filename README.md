# Ledgerline

Ledgerline is a collaborative spreadsheet database built with React, TypeScript, Node.js, and PostgreSQL. The sample workspace includes Projects, Team, and Clients, with linked owners and clients and a calculated project service fee.

## Run locally

Install Node.js 24 or newer, then run the following from the project root.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open [http://localhost:5173](http://localhost:5173). The first start creates a sample workspace in a local PostgreSQL data directory using PGlite. The server watches frontend files and rebuilds when they change. Refresh the browser to see a new build. For a built preview, run `npm.cmd run build` followed by `npm.cmd start`. On macOS or Linux, use `npm` in place of `npm.cmd`.

## Use the workspace

- Double-click a cell or press Enter to edit it. Arrow keys move between cells. Use **New record** to enter several fields at once.
- Use the grid controls to search, filter choice fields, sort, hide fields, and export the visible rows and columns to CSV.
- Add text, number, date, choice, linked-record, and formula columns. Open a row number to inspect its record and follow links. Ledgerline blocks deletion of records that still have incoming links.
- Open **Formulas** to inspect a formula's inputs and dependent columns. Formulas accept arithmetic, parentheses, numeric field references such as `[Budget]`, and linked references such as `[Client.Budget]`. Functions include `SUM`, `AVG`, `MIN`, `MAX`, `ABS`, and `ROUND`. Blank numeric inputs evaluate to zero. Invalid or circular formulas are rejected when saved. Runtime errors appear on affected cells.
- Open **Members** to manage the Owner, Editor, and Viewer roles. Data changes appear in **Activity log**. Open sessions check for changes every 3.5 seconds and save against a workspace revision to detect conflicting edits.
- In a formula dialog, **Ask NVIDIA Nemotron** streams suggestions from `nvidia/nemotron-3.5-lightning-30b-a3b` when the server has an `NVIDIA_API_KEY`. It sends the request and numeric field names. Applying a suggestion requires a separate save and server-side validation.

## Production and verification

Streamlit Community Cloud uses [streamlit_app.py](./streamlit_app.py) on `main`. The [Streamlit deployment instructions](./docs/deployment.md#deploy-on-streamlit-community-cloud) cover private GitHub access and PostgreSQL setup.

See [the deployment guide](./docs/deployment.md) for PostgreSQL provisioning, environment variables, and checks. The verification workflow is in [SKILL.md](./SKILL.md).

The application supports one shared workspace per database, with up to 12 tables, 30 fields per table, and 250 records per table, and 2 MB of workbook data. PostgreSQL stores the workbook in JSONB and stores sessions, members, and the edit log in separate tables. Workbook saves and audit inserts commit together. The production adapter uses the PostgreSQL network driver.

The earlier LumaPress setup remains available under `backend/` and `src/`. Use `npm run dev:lumapress` for its frontend and its original Python requirements for its API.
