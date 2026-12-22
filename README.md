# Claude Usage

Unofficial. Not affiliated with, endorsed by or supported by Anthropic. Claude is a trademark of Anthropic.

A macOS desktop widget for Claude Code usage: 5-hour and weekly limits, estimated cost and cache savings, trends, a footprint estimate, a focus timer and movement reminders.

## Run

```bash
npm install
npm start
```

## Install to /Applications

```bash
./build-app.sh
```

## Notes

- Reads local Claude Code transcripts in `~/.claude/projects`. Nothing is uploaded.
- Usage from claude.ai chat or the desktop app is not counted.
- Limits default to your own highest past session and week; set real ones in settings.
- Costs are API-rate estimates, not subscription billing. Rates are in `usage.js`.
- Energy, carbon and water figures are rough ranges, not measurements.

## Fonts

Fraunces, Space Grotesk and JetBrains Mono are bundled under the SIL Open Font License. License texts are in `fonts/`.
