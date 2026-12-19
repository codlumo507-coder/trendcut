# TrendCut — محرر تريند بالذكاء الاصطناعي

Mobile-first, RTL Arabic web video editor. Everything runs in the browser: no server, no build step at runtime, no uploads to any backend.

Live: https://codlumo507-coder.github.io/trendcut/

## Files

| File | What it is |
| --- | --- |
| `index.html` | **Generated.** The single-file app that GitHub Pages serves (CSS + JS inlined). Do not edit by hand. |
| `index.src.html` | Source HTML template (links `style.css` and `app.js`). |
| `style.css` | All styles. |
| `app.js` | All app code: media pipeline, canvas renderer, NLE timeline, manual tools, Groq model calls, and the in-app agent (action registry + Arabic parser). |
| `build.py` | Inlines `style.css` + `app.js` into `index.src.html` and writes `index.html`. |
| `demo.mp4` | Demo clip used by `?demo=1` (12s vertical b-roll with two silent gaps). |

## Build

```bash
python3 build.py        # writes index.html from index.src.html + style.css + app.js
```

No dependencies. Any Python 3 works.

## Run locally

```bash
python3 -m http.server 8000
# then open http://localhost:8000/
```

Open the file over HTTP (not `file://`) so `demo.mp4` loads. Useful URL flags:

- `?demo=1` — loads `demo.mp4` automatically
- `?demo=1&plan=1` — demo clip plus a sample caption plan
- `?debug=1` — shows a red banner with any JS error

## Deploy

The site is GitHub Pages from `main` / root. Edit the sources, run `python3 build.py`, then commit the regenerated `index.html` along with the sources. Pages takes ~40-60s to serve the new build; check the served file actually contains your change before reporting it live.

## Model / key

The AI director and the in-app agent call Groq (`https://api.groq.com/openai/v1`) with a key the user pastes in the ⚙ dialog. The key is stored only in `localStorage` (`tc_cfg`) and is sent only to the provider. Default model `qwen/qwen3.8-27b`, fallback `llama-3.3-70b-versatile`.

With a key: the model is the primary interpreter for agent commands (it gets the command plus the timeline state and returns a list of typed actions, each validated against the timeline before it runs). Without a key, or if the call fails, the deterministic Arabic parser in `app.js` (`detParse`) handles the known verbs. The debug line under the agent chat shows which path ran and any HTTP error.

## Known gaps

- Export records the canvas with `MediaRecorder`; recording starts and produces a file, but end-to-end playback of the exported file has not been verified on a real device.
- No music track, no sound effects, no background removal.
- Silence removal rebuilds the video track; texts/effects already placed are not re-timed.
- Adding an image is refused with a reason (no image support yet).
