# Repository Guidelines

## Project Structure & Module Organization
The add-on is built as a Vite + TypeScript project. Source modules live under `src/` (UI components in `src/ui/`, OBR sync logic in `src/obr/`, shared utilities in `src/lib/`). Static assets and extension metadata belong in `public/` (`manifest.json`, `icon.png`, `background.html`). Place manual experiments or throwaway notes inside `sandbox/` so they stay out of builds. Keep end-to-end fixtures, mock manifests, and audio samples under `tests/fixtures/` to avoid shipping them with production bundles.

## Build, Test, and Development Commands
Run `npm install` once to pull dependencies. Start a local extension host with `npm run dev`, which launches Vite on port 5173 and enables hot reload inside Owlbear Rodeo. Ship builds with `npm run build` (emits the `dist/` bundle referenced by the manifest). Use `npm run preview` before publishing to verify asset paths. Lint the codebase via `npm run lint`; fixable issues can be auto-resolved with `npm run lint -- --fix`.

## Coding Style & Naming Conventions
We write strict TypeScript, target ES2020, and rely on ESLint + Prettier (2-space indentation, semicolons off, single quotes). Prefer `camelCase` for functions and variables, `PascalCase` for React-style components or classes, and `UPPER_SNAKE_CASE` for shared constants such as metadata keys. Use descriptive file names like `ambient-controller.ts` to reflect the primary export. Leave TODO comments in the `// TODO(username): description` format for easier tracking.

## Testing Guidelines
Vitest is the default framework; keep specs alongside implementation as `*.spec.ts`. Name scenarios using the ambient audio behaviour being verified (e.g., 'sync pauses when GM stops playback'). Execute the suite with `npm run test`; add `--runInBand` when debugging race conditions. Target at least basic coverage (`npm run test -- --coverage`) on OBR metadata synchronization and YouTube player wrappers before merging.

## Commit & Pull Request Guidelines
Adopt Conventional Commit prefixes (`feat:`, `fix:`, `refactor:`, `docs:`) followed by a short imperative summary. Group work on dedicated branches like `feature/seek-slider`. Each PR should: explain the user-facing change, list key verification steps (`npm run test`, manual OBR check), link the related issue or plan bullet, and include screenshots or clips when the UI changes. Keep PRs under ~400 lines to ease review and call out follow-up tasks explicitly.
