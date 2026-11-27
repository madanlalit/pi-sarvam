# pi-sarvam-provider

[Sarvam AI](https://www.sarvam.ai) as a model provider in [Pi](https://pi.dev): Indian-language chat models behind Sarvam's OpenAI-compatible API at `https://api.sarvam.ai/v2`.

The extension registers the endpoint, credentials, and model catalog, then delegates requests to Pi's built-in `openai-completions` implementation. Tool calls, images, thinking, streaming, usage, and cost accounting work like any bundled provider.

## Install

```bash
# from npm (once published)
pi install npm:pi-sarvam-provider

# from git
pi install git:github.com/<you>/pi-sarvam-provider

# from a local checkout
pi install ./pi-sarvam-provider
```

Then set the key and pick a model:

```bash
export SARVAM_API_KEY=sk_...
pi --model sarvam/glm5.3
```

`pi list` shows installed packages, and `pi remove pi-sarvam-provider` uninstalls.

## Authenticate

Either export `SARVAM_API_KEY`, or run `/login` and choose **Sarvam AI** to store the key in `~/.pi/agent/auth.json`. Pi hides the provider's models until one of those is available.

## Models

| Model | Context | Max output | Thinking | Images |
| --- | --- | --- | --- | --- |
| `sarvam/sarvam-105b` | 128K | 128K | low/medium/high | – |
| `sarvam/sarvam-105b-conversations` | 32K | 32K | – | – |
| `sarvam/glm5.3` | 1.0M | 131K | low/high/max | – |
| `sarvam/glm5.3-flash` | 1.0M | 131K | low/high/max | ✓ |
| `sarvam/gemma4` | 262K | 32K | none/low/high/max | ✓ |
| `sarvam/deepseekv4.1-flash-1017` | 1.0M | 384K | none/low/high/max | ✓ |
| `sarvam/deepseekv4.1-flash-1017-interactive` | 1.0M | 384K | none/low/high/max | ✓ |

A bundled snapshot keeps these available offline and before the first refresh. `/thinking` offers only the levels each model declares.

## Live catalog

`refreshModels` overlays the live [`sarvam`](https://models.dev/?provider=sarvam) entry from [models.dev](https://models.dev), so new Sarvam models, limits, prices, and thinking options appear without updating the extension. Pi stores the fetched catalog in its model store, which means:

- it survives restarts and is restored before any network access, so the provider works offline;
- it is re-checked at most once every 24 hours, with `If-None-Match` revalidation;
- `pi update --models` is not aware of extension providers, so open `/model` (or restart Pi) to force a check;
- if models.dev fails or omits `sarvam`, the cached or bundled catalog stays in place and Pi reports the refresh error.

## Environment

| Variable | Purpose |
| --- | --- |
| `SARVAM_API_KEY` | API key used when no stored `/login` credential exists |
| `SARVAM_BASE_URL` | Override the API endpoint, e.g. a gateway or proxy (default `https://api.sarvam.ai/v2`) |
| `SARVAM_CATALOG_URL` | Override the catalog source (default `https://models.dev/api.json`) |
| `SARVAM_DISABLE_REASONING_EFFORT` | Set to `1` to stop sending `reasoning_effort` if an endpoint rejects it |

## Request compatibility

Sarvam accepts `max_tokens` (not `max_completion_tokens`) and has no `developer` role or strict tool schemas, so every model registers:

```ts
compat: {
  supportsStore: false,
  supportsDeveloperRole: false,
  supportsStrictMode: false,
  supportsReasoningEffort: true,
  maxTokensField: "max_tokens",
}
```

Reasoning arrives as `reasoning_content`, which Pi parses into thinking blocks without extra configuration.

## Development

```bash
node --test test/          # unit tests, no network and no dependencies
pi -e . --list-models sarvam   # load the package for one invocation
```

The tests cover catalog mapping, offline restore, cache freshness, ETag revalidation, empty catalogs, failures, and aborts. To exercise a real request without hitting Sarvam, point `SARVAM_BASE_URL` at a local mock of `POST /v2/chat/completions`.
