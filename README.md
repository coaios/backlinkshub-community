# Backlinks Hub — Community Edition

Self-hosted, single-organization backlink outreach workbench for AI agents and SEO operators.

- **Web workbench (`/app`)**: inspect your resource library, products, campaigns, submissions, outreach accounts, work logs, and API keys.
- **MCP server**: connect AI agents via **Streamable HTTP** (`POST /mcp` with `Authorization: Bearer bhk_…`) or local **stdio** (`npm run mcp`), exposing all outreach tools and live playbooks (`sop_list`, `sop_get`, and MCP prompts).
- **CLI (`hub`)**: query resources, rank daily candidates, and record submission facts from the terminal.
- **Storage**: SQLite by default; PostgreSQL via `DATABASE_URL`.

Prefer not to self-host? The managed version is at [backlinkshub.io](https://backlinkshub.io).

## Quick start (Docker)

```bash
docker compose up --build -d
```

Open `http://127.0.0.1:8787`. The first signup creates the installation owner. Invite teammates with single-use links under **Settings → Members**.

## Quick start (Node.js 22.13+)

```bash
npm install
npm run build
npm start
```

## Connect an AI agent (MCP)

1. Sign in to `/app` and create a workspace-scoped API key (`bhk_…`) under **Settings → API tokens**.
2. Point your MCP client at `http://127.0.0.1:8787/mcp` with header `Authorization: Bearer bhk_…`, or run stdio locally:

```bash
HUB_TOKEN=bhk_… npm run mcp
```

## Tests

```bash
npm test
```

## License

Apache-2.0. See [LICENSE](./LICENSE).
