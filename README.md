# Audio Ambience for Owlbear Rodeo

Audio Ambience synchronizes a shared YouTube™ audio stream across every participant in an Owlbear Rodeo session. Game masters keep full control of the soundtrack while players automatically stay in sync.

## Features
- Load any public YouTube URL or video ID and strip the video to audio-only playback in the popover.
- Real-time state sharing (video, position, play/pause, rate) via Owlbear Rodeo room metadata.
- Per-player local volume control with an optional "Suivre le MJ" reset.
- GM-only transport controls with player-safe read-only UI.
- Browser-friendly “prime audio” flow so each participant can opt-in to autoplay once.

## Getting Started
1. Install dependencies: `npm install`
2. Start the development server: `npm run dev`
3. In Owlbear Rodeo, add the extension using the manifest URL exposed by Vite (default `http://localhost:5173/public/manifest.json`).

When you load the add-on inside Owlbear Rodeo, the GM can paste a YouTube link, hit **Charger**, then manage playback. Players simply click **Activer l'audio** once to begin hearing the shared ambience.

## Commands
- `npm run dev` – Launches Vite with hot reload in the popover.
- `npm run build` – Runs a strict type-check and emits a production bundle under `dist/`.
- `npm run preview` – Serves the built bundle to validate manifest paths.
- `npm run typecheck` – Executes TypeScript without emitting files.

## Project Layout
```
public/           # extension manifest + static icons
index.html        # popover shell rendered inside Owlbear Rodeo
global.d.ts       # global type references for the YouTube API
src/main.ts       # UI wiring + Owlbear metadata sync logic
```

## License
MIT © 2025 Heolia
