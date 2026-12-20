# Key proxy

The assistant can send its requests to OpenRouter, Ollama Cloud and ElevenLabs straight from your browser, or through this proxy. Browsers can't usually call Ollama Cloud directly, so the proxy is the default for Ollama Cloud.

[`proxy.js`](proxy.js) is the whole program, about 120 lines. For each request it:

- **checks the address:** only fixed addresses at `openrouter.ai`, `ollama.com` and `api.elevenlabs.io` are allowed, so it can't be used to reach anything else;
- **passes on three headers:** your key (`Authorization`, or `xi-api-key` for ElevenLabs), `Content-Type` and `Accept`, plus the body;
- **drops everything else:** cookies, your IP address, browser details, referrer and origin, and the query string. The provider sees Cloudflare's address, not yours;
- **streams the answer back** with only its content type;
- **keeps nothing:** there are no `console` calls, no storage, no timers and no other requests.

It runs in three places:

|                 | Where                                                                                                                | Who can see your key on the way              |
| --------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Hosted          | `https://music-editor-ed1.pages.dev/api` (the editor at https://music-editor-ed1.pages.dev uses it on the same site) | Cloudflare, and the owner of that deployment |
| Your own Worker | `https://<name>.<you>.workers.dev` (free plan is plenty)                                                             | Cloudflare and you                           |
| Sidecar         | `http://127.0.0.1:8787` on your computer: `node worker/sidecar.mjs`                                                  | Only you; nothing in between                 |

In the editor, open **Assistant → Settings**, tick **Send requests through the key proxy**, and put your proxy's address in **Proxy address**. Leave it empty to use the hosted copy. The ElevenLabs section has its own tickbox.

## Checking it yourself

```bash
node worker/audit.mjs
```

This needs no account and no network. The audit (46 checks):

1. **Reads the code.** It looks for any logging, storage, timers or extra network calls, and checks that the only addresses are the three providers.
2. **Checks `wrangler.toml`.** Logpush and Workers Logs must be off, and there must be no tail consumers and no bindings.
3. **Runs the proxy against a stand-in for the network.** It sends requests carrying a made-up "canary" key in every place a key could hide: the key headers, cookies, the query string and forwarding headers. It then checks:
   - exactly what leaves, header by header;
   - that the canary is never printed or sent back;
   - that a provider's key never goes to another provider;
   - that path tricks (`..`, other sites, other API paths) are refused.

To make sure the audit isn't just passing, add `console.log(request.headers.get('authorization'))` to `proxy.js` and run it again. It fails.

```bash
node worker/verify.mjs https://music-editor-ed1.pages.dev/api
```

This checks a **deployed** copy from the outside:

- it describes itself exactly as the published code does;
- every other path is refused;
- a made-up key reaches the real OpenRouter, Ollama Cloud and ElevenLabs, and each answers "bad key" itself;
- the key is never sent back, and no cookies or extra headers are added.

The owner of a deployment can also check its settings with a Cloudflare API token:

- `--pages <project>`: the project has no bindings or tail consumers;
- `--worker <name>`: the deployed code is byte for byte `proxy.js`, and logging is off.

## What can't be proved

Nobody can prove what someone else's server does with your key, now or after its next deploy. Here's what the checks above do cover, and what they don't:

- **Cloudflare's own tools hide your key.** Its live log (`wrangler tail`) and Workers Logs show `Authorization`, `xi-api-key` and other key-like headers as `REDACTED`; this is in Cloudflare's runtime source, `src/workerd/api/trace.c++`. But an owner can attach a _tail consumer_, which can read the original headers. `verify.mjs --worker` checks there is none, but only the owner can run it.
- **Pages deployments can't be compared byte for byte.** Cloudflare has no API to download a Pages deployment's code, so on Pages, `verify.mjs` checks the proxy's behaviour from outside, not its exact bytes.

**If you need to be sure, run your own.** It's free and takes a few minutes:

```bash
npx wrangler deploy        # from this folder; uses wrangler.toml (logging off, no bindings)
```

Or run it on your own computer, with nothing to install:

```bash
node worker/sidecar.mjs    # http://127.0.0.1:8787
```

Then check your own deployment:

```bash
CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… node worker/verify.mjs https://<your worker> --worker music-editor-key-proxy
```

Other ways to avoid sending your key through a proxy at all:

- **OpenRouter** accepts calls straight from the browser (untick the proxy).
- **Ollama Cloud** works through a local Ollama: run `ollama signin` and pick a `-cloud` model in the local Ollama option. Your key then never leaves your computer.

## Hosting the whole editor on Cloudflare Pages

```bash
npm run build:cf           # dist/ → cf-dist/_worker.js (the editor + pages.js + proxy.js, not minified)
```

```bash
npx wrangler pages deploy cf-dist --project-name <your project>
```

[`pages.js`](pages.js) serves:

- the editor's files, bundled into the Worker;
- `/api/…`, through the proxy;
- the tutorial videos, streamed from the GitHub Pages copy with only the `Range` header sent there.
