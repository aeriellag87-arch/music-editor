// The assistant's language model, through LangChain: a local Ollama, Ollama Cloud (an API key), or OpenRouter (an
// API key, hundreds of models). The model gets the editor's tools (ops.js) and runs them in a loop until it has an
// answer. LangChain is loaded only when the assistant is first used, so the editor itself stays small.
import { SYSTEM_PROMPT, toolDefs, runTool, songGaps, describeSong } from './ops.js';

export const PROVIDERS = {
  ollama: {
    name: 'Ollama (on this computer or your network)',
    url: 'http://localhost:11434',
    needsKey: false,
    model: 'llama3.1',
    help: 'Run Ollama and allow this site to reach it: set OLLAMA_ORIGINS to this page’s address (or *) and restart Ollama. Pick a model that can use tools, such as llama3.1, qwen3, mistral-nemo or gpt-oss.',
  },
  'ollama-cloud': {
    name: 'Ollama Cloud (API key)',
    url: 'https://ollama.com',
    needsKey: true,
    model: 'gpt-oss:120b',
    via: 'proxy', // browsers usually can't call ollama.com directly, so it goes through the key proxy by default
    help: 'Make a key at ollama.com (Settings → Keys). Browsers can’t usually call Ollama Cloud directly, so requests go through the key proxy below. Or sign in to Ollama on your computer (ollama signin) and use the local Ollama option with a cloud model such as gpt-oss:120b-cloud: then your key never leaves your computer.',
  },
  openrouter: {
    name: 'OpenRouter (API key)',
    url: 'https://openrouter.ai/api/v1',
    needsKey: true,
    model: 'openai/gpt-4o-mini',
    via: 'direct',
    help: 'Make a key at openrouter.ai/keys. Any model there that supports tools works, from small free ones to the largest.',
  },
};

// The key proxy (worker/proxy.js): passes on only the key, the content type and the request, with your cookies, IP
// address and browser details dropped. On the Cloudflare Pages copy of the editor it is the same site (/api); from
// anywhere else the hosted copy is used, unless you point it at your own Worker or sidecar (node worker/sidecar.mjs).
export const HOSTED_PROXY = 'https://music-editor-ed1.pages.dev/api';
export const PROXY_SOURCE = 'https://github.com/aeriellag87-arch/music-editor/tree/main/worker';
export const defaultProxy = () =>
  typeof location !== 'undefined' && location.hostname.endsWith('.pages.dev') ? location.origin + '/api' : HOSTED_PROXY;
export const proxyOf = (s) => (s.proxyUrl || defaultProxy()).replace(/\/+$/, '');
export const viaProxy = (s) =>
  s.provider !== 'ollama' && ((s.via && s.via[s.provider]) || PROVIDERS[s.provider].via) === 'proxy';
// what the proxy says about itself (GET /): where it sends requests, what it passes on, where its source is
export async function checkProxy(s) {
  const r = await fetch(proxyOf(s) + '/');
  if (!r.ok) throw new Error(`The proxy said ${r.status}`);
  return r.json();
}

const KEY = 'musicEditor.assistant.v1';
const SECRET = 'musicEditor.assistant.key.v1';
// Settings. API keys (one per provider: Ollama Cloud, OpenRouter, and Ollama if it needs one) are kept in this
// browser's localStorage, so they are there next time; turn off "Remember" to keep them only until the tab closes
// (sessionStorage). They are only ever sent to the provider they belong to.
export function loadSettings() {
  let s = {};
  try {
    s = JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {}
  const out = {
    provider: 'openrouter',
    urls: {},
    models: {},
    via: {},
    proxyUrl: '',
    remember: true,
    speak: false,
    temperature: 0.4,
    voiceLang: '',
    ...s,
  };
  try {
    out.keys = JSON.parse((out.remember ? localStorage : sessionStorage).getItem(SECRET) || '{}');
  } catch {
    out.keys = {};
  }
  return out;
}
export function saveSettings(s) {
  const { keys, ...rest } = s;
  try {
    localStorage.setItem(KEY, JSON.stringify(rest));
    (s.remember ? localStorage : sessionStorage).setItem(SECRET, JSON.stringify(keys || {}));
    (s.remember ? sessionStorage : localStorage).removeItem(SECRET);
  } catch {}
}
export const urlOf = (s) =>
  viaProxy(s)
    ? proxyOf(s) + (s.provider === 'openrouter' ? '/openrouter/api/v1' : '/ollama')
    : (s.urls[s.provider] || PROVIDERS[s.provider].url).replace(/\/+$/, '');
export const modelOf = (s) => s.models[s.provider] || PROVIDERS[s.provider].model;
export const keyOf = (s) => (s.keys && s.keys[s.provider]) || '';

// The models the provider offers, for the model picker:
// [{ id, name, tools, free, ctx, price, vision, thinking, about }]. Only models that can use tools can edit music.
// The list is remembered (per provider) so the assistant panel can offer it without asking again.
const MODELS = 'musicEditor.assistant.models.v1';
const perM = (x) => (x == null || x === '' ? null : Number(x) * 1e6);
const money = (n) => (n == null ? '' : n === 0 ? '0' : n < 0.1 ? n.toFixed(3) : n < 100 ? n.toFixed(2) : n.toFixed(0));
const kTokens = (n) => (!n ? '' : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`);
export async function listModels(s) {
  const url = urlOf(s);
  const key = keyOf(s);
  const auth = key ? { Authorization: 'Bearer ' + key } : {};
  let out;
  if (s.provider === 'openrouter') {
    const r = await fetch(url + '/models', { headers: auth });
    if (!r.ok) throw new Error(`OpenRouter said ${r.status}`);
    const j = await r.json();
    out = (j.data || [])
      .filter((m) => !/:batch$/.test(m.id))
      .map((m) => {
        const pin = perM(m.pricing?.prompt);
        const pout = perM(m.pricing?.completion);
        const params = m.supported_parameters || [];
        const mods = m.architecture?.input_modalities || [];
        return {
          id: m.id,
          name: (m.name || m.id).replace(/\s*\(free\)$/i, ''),
          tools: params.includes('tools'),
          free: /:free$/.test(m.id) || (pin === 0 && pout === 0),
          ctx: m.context_length || 0,
          price: pin == null ? null : [pin, pout],
          vision: mods.includes('image'),
          thinking: params.includes('reasoning') || params.includes('include_reasoning'),
        };
      });
  } else {
    const r = await fetch(url + '/api/tags', { headers: auth });
    if (!r.ok) throw new Error(`Ollama said ${r.status}`);
    const j = await r.json();
    out = (j.models || []).map((m) => ({ id: m.model || m.name, name: m.name, caps: m.capabilities, size: m.size, details: m.details })); // prettier-ignore
    // an older or local Ollama doesn't say what each model can do in the list; ask each one (/api/show)
    await Promise.all(
      out.map(async (m) => {
        if (m.caps) return;
        try {
          const r2 = await fetch(url + '/api/show', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ model: m.id }) }); // prettier-ignore
          if (r2.ok) {
            const d = await r2.json();
            m.caps = d.capabilities || (/\.Tools/.test(d.template || '') ? ['tools'] : []);
            m.ctx = Object.entries(d.model_info || {}).find(([k]) => /context_length$/.test(k))?.[1];
          }
        } catch {}
      }),
    );
    out = out.map((m) => ({
      id: m.id,
      name: m.name,
      tools: m.caps ? m.caps.includes('tools') : true, // unknown: let it be tried
      free: s.provider === 'ollama',
      ctx: m.ctx || 0,
      price: null,
      vision: !!m.caps?.includes('vision'),
      thinking: !!m.caps?.includes('thinking'),
      size:
        m.details?.parameter_size || (m.size > 1e9 && s.provider === 'ollama' ? `${(m.size / 1e9).toFixed(1)} GB` : ''),
    }));
  }
  for (const m of out)
    m.about = [
      m.tools ? 'can edit music' : 'can’t use tools',
      m.free ? 'free' : m.price ? `$${money(m.price[0])} in / $${money(m.price[1])} out per million tokens` : '',
      m.ctx ? `${kTokens(m.ctx)} context` : '',
      m.size || '',
      m.vision ? 'sees images' : '',
      m.thinking ? 'thinks first' : '',
    ]
      .filter(Boolean)
      .join(' · ');
  out.sort((a, b) => b.tools - a.tools || a.name.localeCompare(b.name));
  try {
    const all = JSON.parse(localStorage.getItem(MODELS) || '{}');
    all[s.provider] = { at: Date.now(), url, list: out.map(({ id, name, tools, free, about }) => ({ id, name, tools, free, about })) }; // prettier-ignore
    localStorage.setItem(MODELS, JSON.stringify(all));
  } catch {}
  return out;
}
// the list last loaded for a provider (or [])
export function knownModels(provider) {
  try {
    return JSON.parse(localStorage.getItem(MODELS) || '{}')[provider]?.list || [];
  } catch {
    return [];
  }
}

// a LangChain chat model for the settings
export async function chatModel(s) {
  const key = keyOf(s);
  const model = modelOf(s);
  if (PROVIDERS[s.provider].needsKey && !key) throw new Error('Add your API key in the assistant’s settings first.');
  if (s.provider === 'openrouter') {
    const { ChatOpenAI } = await import('@langchain/openai');
    return new ChatOpenAI({
      model,
      apiKey: key,
      temperature: s.temperature,
      maxRetries: 1,
      configuration: {
        baseURL: urlOf(s),
        dangerouslyAllowBrowser: true,
        defaultHeaders: { 'HTTP-Referer': location.origin + location.pathname, 'X-Title': 'Music Editor' },
      },
    });
  }
  const { ChatOllama } = await import('@langchain/ollama');
  return new ChatOllama({
    model,
    baseUrl: urlOf(s),
    temperature: s.temperature,
    numCtx: 32768, // Ollama's default (a few thousand tokens) cuts off the instructions and tools: room for both
    headers: key ? { Authorization: 'Bearer ' + key } : undefined,
  });
}

// Run one turn: the history plus the person's message → the model calls tools until it answers.
// onEvent({ type: 'tool', name, args, ok, text } | { type: 'thinking' }) reports progress as it goes.
// Returns the reply text and the new history.
export async function runTurn(
  s,
  history,
  userText,
  ctx,
  { onEvent = () => {}, signal, maxSteps = 60, maxNudges = 8, forApp = true } = {},
) {
  const { SystemMessage, HumanMessage, AIMessage, ToolMessage } = await import('@langchain/core/messages');
  const model = (await chatModel(s)).bindTools(toolDefs(forApp));
  const msgs = [new SystemMessage(SYSTEM_PROMPT + `\n\nThe song open now:\n${describeBrief(ctx)}`), ...history.map(toLc), new HumanMessage(userText)]; // prettier-ignore
  const added = [{ role: 'user', content: userText }];
  // Models often stop early ("Done." after adding two empty tracks), or say they did more than they did. When the
  // model stops, the song is checked (songGaps): if a track is silent, a pattern is empty, a part covers too little
  // of the song, or there are fewer melodies or parts than were asked for, the model is told exactly what is
  // missing and which tools to call, and carries on. It keeps being sent back while that leads to progress.
  const want = askedFor(userText, history);
  let changes = 0;
  let nudges = 0;
  let idle = 0; // reminders in a row that led to no change
  let lastChanges = 0;
  for (let step = 0; step < maxSteps; step++) {
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    onEvent({ type: 'thinking', step });
    const ai = await invokeWithRetry(model, msgs, signal, onEvent);
    msgs.push(ai);
    const calls = ai.tool_calls || [];
    const text = textOf(ai.content);
    added.push({ role: 'assistant', content: text, tool_calls: calls.map((c) => ({ id: c.id, name: c.name, args: c.args })) }); // prettier-ignore
    if (!calls.length) {
      const gaps = want.building && (changes || want.followUp || want.full) ? songGaps(ctx.song, want) : []; // not for a tweak ("a bit slower")
      const terse = changes > 0 && text.replace(/[^a-z]/gi, '').length < 30;
      if (nudges) idle = changes > lastChanges ? 0 : idle + 1;
      lastChanges = changes;
      if ((gaps.length || terse) && nudges < maxNudges && idle < 2) {
        nudges++;
        const note = gaps.length
          ? `[Editor check, not from the person] The song isn’t finished yet. Still to do:\n- ${gaps.join('\n- ')}\nDo these now with tool calls (several at once is fine); don’t answer until they are done. Then describe what you made.` // prettier-ignore
          : '[Editor check, not from the person] Now tell the person, in two to four short sentences, what you made: the instruments, how the song unfolds and how it sounds. Offer to play it.'; // prettier-ignore
        onEvent({ type: 'nudge', gaps, text: gaps.length ? `Not finished yet, carrying on: ${gaps[0].split(' Next:')[0]}` : 'Describing what it made…' }); // prettier-ignore
        msgs.push(new HumanMessage(note));
        added.push({ role: 'user', content: note });
        continue;
      }
      // still nothing said about the work: say what the song has now
      let reply = terse || !text ? (changes ? 'Here is the song now. ' + describeSong(ctx.song) : text || 'Done.') : text; // prettier-ignore
      // and never let a claim stand that the song doesn't back up
      if (gaps.length) reply += `\n\nNot finished yet: ${gaps.map((g) => g.split(' Next:')[0]).join(' ')} Say “carry on” and I’ll keep going.`; // prettier-ignore
      return { reply, history: [...history, ...added], unfinished: gaps };
    }
    for (const c of calls) {
      const r = await runTool(ctx, c.name, c.args);
      if (r.ok && !/^(describe|list|get|check)_/.test(c.name)) changes++;
      onEvent({ type: 'tool', name: c.name, args: c.args, ...r });
      const id = c.id || `call_${step}_${c.name}`;
      msgs.push(new ToolMessage({ content: (r.ok ? '' : 'Error: ') + r.text, tool_call_id: id, name: c.name }));
      added.push({ role: 'tool', content: (r.ok ? '' : 'Error: ') + r.text, tool_call_id: id, name: c.name });
    }
  }
  const left = want.building ? songGaps(ctx.song, want) : [];
  return { reply: `I made ${changes} changes and stopped to check in. ${describeSong(ctx.song)}${left.length ? `\n\nNot finished yet: ${left.map((g) => g.split(' Next:')[0]).join(' ')}` : ''}\nSay “carry on” if you’d like more.`, history: [...history, ...added], unfinished: left }; // prettier-ignore

  function toLc(m) {
    if (m.role === 'user') return new HumanMessage(m.content);
    if (m.role === 'tool') return new ToolMessage({ content: m.content, tool_call_id: m.tool_call_id, name: m.name });
    return new AIMessage({ content: m.content || '', tool_calls: (m.tool_calls || []).map((c) => ({ ...c, type: 'tool_call' })) }); // prettier-ignore
  }
}
// What the person asked for, for the checks: from this message, and for a follow-up ("try again", "carry on",
// "make sure lead 2 has a melody") from the requests before it in the conversation.
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
export function askedFor(userText, history = []) {
  const asks = [userText, ...history.filter((m) => m.role === 'user' && !String(m.content).startsWith('[Editor check')).map((m) => String(m.content)).reverse().slice(0, 3)]; // prettier-ignore
  const count = (re) => {
    for (const t of asks) {
      const m = t.match(new RegExp(`\\b(\\d+|${Object.keys(NUM).join('|')})\\s+(?:[a-z-]+\\s+)?${re}`, 'i'));
      if (m) return NUM[m[1].toLowerCase()] || Number(m[1]) || 0;
    }
    return 0;
  };
  // building: asked to create something ("make a song", "add a melody"), or a follow-up ("try again", "make sure
  // lead 2 has a melody", "carry on"); not a tweak ("make it slower")
  const create = /\b(make|create|write|compose|build|generate|produce|add|arrange|extend)\b/i.test(userText) && /\b(song|beat|tune|melod|track|part|pattern|chord|bass|drum|layer|section|verse|chorus|intro|outro|ending|new one|piece|lead|pad|arp)/i.test(userText); // prettier-ignore
  const followUp = /\b(ensure|make sure|try again|again|carry on|continue|keep going|fix|finish|fill)\b/i.test(
    userText,
  );
  const named = /\b(beat|drum|bass|chord|melod|piano|pad|lead|string|arp|guitar|synth|keys|organ|flute|bell|brass)/i;
  const makeVerb = /\b(make|create|write|compose|build|new|generate|produce)\b/i;
  const req = asks.find((t) => makeVerb.test(t)) || userText;
  return {
    building: create || followUp,
    followUp,
    full: makeVerb.test(req) && (/\b(detail|full|complete|whole|proper|rich|lots|layer)/i.test(req) || (/\b(song|tune|piece)\b/i.test(req) && !named.test(req))), // prettier-ignore
    melodies: count('(?:melod|tunes|lead)'),
    parts: count('(?:tracks|parts|instruments|layers)'),
  };
}
// A model's reply can fail on the provider's side for a moment (Ollama: "the model returned a tool call that could
// not be parsed"; overloaded; dropped connection). Ask again, twice, before giving up.
async function invokeWithRetry(model, msgs, signal, onEvent) {
  for (let i = 0; ; i++) {
    try {
      return await model.invoke(msgs, { signal });
    } catch (e) {
      const m = String(e?.message || e);
      const passing = /could not be parsed|parse|invalid.*tool|malformed|unexpected (end|token)|overload|temporar|timeout|timed out|ECONNRESET|socket hang up|fetch failed|50[0234]|429/i.test(m); // prettier-ignore
      if (signal?.aborted || !passing || /401|402|403|404/.test(m) || i >= 2) throw e;
      onEvent({ type: 'nudge', text: /parse|malformed|invalid/i.test(m) ? 'The model’s answer came out garbled; asking it again…' : 'The model didn’t answer properly; asking again…' }); // prettier-ignore
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
}
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : p.text || '')).join('') : '').trim(); // prettier-ignore
function describeBrief(ctx) {
  const s = ctx.song;
  return `“${s.name}”, ${Math.round(s.bpm)} bpm, ${s.bars} bars, tracks: ${s.tracks.map((t, i) => `${i + 1} ${t.name}`).join(', ') || 'none'}; patterns: ${s.pats.map((p, i) => `${i + 1} ${p.name}`).join(', ') || 'none'}.`; // prettier-ignore
}
