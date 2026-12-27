# humdrum

A groovebox in the browser: six tracks, a step sequencer, synths and drums. Everything runs on your own device, and nothing is sent anywhere.

## Run

You need Node 22.18 or later and Make.

```bash
make dev
```

Then open http://localhost:4860 (`make dev PORT=5000` picks another port). Browsers allow sound after the first tap or key press. Add `?debug=true` to see processor load and delay. `make help` lists the other commands.

Sound needs a secure page. `localhost` counts as one; to open humdrum on another device it has to be served over HTTPS, which comes with the Docker setup.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/ui` | The page: controls, pictures, keyboard |
| `src/sound` | The bridge between the page and the engine |
| `src/engine` | The sound engine and sequencer |
| `test` | Tests for timing, sound, processor load and the page |
| `docs` | [How the engine works](docs/engine-plan.md) and the [roadmap](docs/roadmap.md) |
| `design/directions` | The first design sketches |
