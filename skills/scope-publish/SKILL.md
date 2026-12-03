---
name: scope-publish
description: Publish SPA screen-flow graphs (scope.graph.json) or static HTML UI prototypes directly to local Scope via the publish_scope_board MCP tool or PUT /api/artifacts/:slug API.
---

# Publishing Boards & Artifacts to Scope

Use Scope's declarative **Graph JSON** (`scope.graph.json`) to place screens, variants, and transition edges onto Scope's infinite canvas without manual UI setup.

## When to Use

1. **Reviewing a local SPA (`ghq` repo running on e.g. `http://localhost:3000`)**:
   - Read the repo's router definitions and `<Link>` / `navigate()` calls.
   - Optionally keep `scope.graph.json` at the repo root for Git history.
   - Publish the Graph JSON (`graph` only, no `files`) via `publish_scope_board`.
2. **Comparing UI prototypes / wireframes (HTML Artifacts)**:
   - Publish `graph` + `files` (HTML/CSS/JS/images) via `publish_scope_board`.
   - Scope serves them same-origin at `/artifacts/<slug>/...` for instant review and DOM inspection in browser or Electron.

## Graph JSON Schema (`version: 1`)

```json
{
  "version": 1,
  "project": "My App",
  "baseUrl": "http://localhost:3000",
  "cwd": "/path/to/repo",
  "viewport": { "width": 1280, "height": 800 },
  "groups": [
    { "id": "auth", "label": "認証" },
    { "id": "main", "label": "メイン" }
  ],
  "nodes": [
    {
      "id": "login",
      "label": "ログイン",
      "url": "/login",
      "group": "auth",
      "source": "src/pages/Login.tsx"
    },
    {
      "id": "home",
      "label": "ホーム",
      "url": "/home",
      "group": "main",
      "source": "src/pages/Home.tsx"
    }
  ],
  "edges": [{ "id": "login->home", "source": "login", "target": "home", "label": "ログイン成功" }]
}
```

### Rules

- Use **stable slug IDs** (`"login"`, `"plan-a"`), never random UUIDs — re-publishing with the same `slug` and `node.id` preserves all human annotations and manual card positions.
- For SPA dynamic routes (`/items/:id`), pass a concrete sample URL (`/items/demo`).
- For static Artifacts, omit `baseUrl` and pass relative URLs matching keys in `files` (e.g., `"plan-a.html"`).
- For binary assets in `files`, pass `{ "base64": "<base64-data>" }`.

## Publishing via MCP (Preferred, Works Inside Sandboxes)

Call `publish_scope_board`:

- `slug`: URL-safe identifier (`[a-z0-9][a-z0-9_-]{0,63}`)
- `graph`: Graph JSON object above
- `files`: optional map of relative paths to UTF-8 strings or `{ base64 }`
- `replace`: optional boolean (`false` merges with existing files; `true` replaces cleanly)

Return the resulting `url` to the user.

## Publishing via HTTP

```sh
curl -X PUT http://127.0.0.1:5173/api/artifacts/my-app \
  -H 'Content-Type: application/json' \
  -d '{"graph": { ... }, "files": { ... }}'
```
