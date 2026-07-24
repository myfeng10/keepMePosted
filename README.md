# Window Seat

Window Seat is a live control room for long-running AI work. It discovers recent
Codex JSONL sessions from `~/.codex/sessions`, lets the user select which tasks
to watch, visualizes how each context window is filling, then zooms from one
focused task out to an army of agents.

Chat Live uses the OpenAI Realtime API as a voice manager across the selected
sessions. When the user explicitly asks for outside examples or current public
guidance, Chat Live can call the Octen-backed search route.

## Prerequisites

- Node.js `>=22.13.0`

## Local demo

```bash
npm install
OPENAI_API_KEY=... OCTEN_API_KEY=... CLOUDFLARE_INCLUDE_PROCESS_ENV=true npm run dev
npm run build
npm test
```

The API keys stay server-side. Do not prefix them with `NEXT_PUBLIC_`.

## Demo path

1. Run locally and select from the automatically discovered Codex sessions.
2. Start with one full-screen context window.
3. Choose “Zoom out to the agent army.”
4. Connect Chat Live, allow microphone access, and ask for a status report.
5. Ask what other teams are doing to trigger the Octen outside lookup.
