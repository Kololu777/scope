# Local Scope development

Use the development instance at `http://127.0.0.1:5174/` for agent work, including `/?review=scope`. Start it with `npm run dev`. Run browser tests with `npm test` (port 5175).

Port 5173 is the user's persistent review instance. It serves a fixed release with `npm start`. Keep source edits, routine builds and test runs on the development side. Run `npm run release:local` when the user requests an update to the review instance. Leave the user's active tabs and drafts open.

When publishing a fix for an exported feedback item, include its completion record in the local release as described in README. Preserve existing records. Verify the published record against the user's exported feedback, including the actual review origin and workspace. The user's browser applies it to that workspace's saved note.
