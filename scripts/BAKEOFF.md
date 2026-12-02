# CLI model bake-off

Start with `npm run bakeoff -- --dry-run`. It reads `MODEL_REGISTRY` and `DEFAULT_MODEL_PRICING` directly from the cloud source, makes zero network requests, and prints the planned request count and estimated USD cost. Use `--only=text|image|spot|tts` to plan or run a single suite.

Live run:

```sh
npm run bakeoff -- --url=https://YOUR-CLOUD-API --token=bb_inst_YOUR_INSTALLATION_TOKEN
npm run bakeoff -- --only=text --url=https://YOUR-CLOUD-API --token=bb_inst_YOUR_INSTALLATION_TOKEN
```

The URL and token may also be supplied as `BUSHI_CLOUD_URL` and `BUSHI_BAKEOFF_TOKEN` (or `BUSHI_INSTALL_TOKEN`). An admin JWT can read `/admin/config`; set `BUSHI_BAKEOFF_INSTALL_TOKEN` as well for actual generation requests, which remain installation-authenticated and quota-bound. `BUSHI_BAKEOFF_ALLOWED_MODELS` optionally filters the local dry-run catalogue.

For live runs, the script filters the local server-owned model registry using the returned `routing.allowedModels`. The cloud API validates each requested provider/model against the task capability and allowlist before routing it. Provider API keys stay inside the cloud function; the renderer never receives them.

The text suite runs Arabic and English ten-page story JSON, safety, and skill compilation per text candidate and records schema pass rate, Arabic tashkeel density, latency, and estimated cost. The image suite generates three sequential scenes with the same English character anchor and passes the first image as a reference where the provider supports it. The spot suite generates five isolated age-9+ vignettes. The TTS suite runs matched 120-word vocalized Arabic and English passages and records audio players, characters, latency, estimated duration, and cost.

Each live run writes `summary.json` and a self-contained `report.html` with embedded image/audio comparisons to `out/bakeoff-<ISO-timestamp>/`. Pricing is read from `cloud/src/server/core/cost.ts` on each run. WAV and MP3 durations are decoded from the audio data; codecs that cannot be decoded are marked unavailable rather than guessed.
