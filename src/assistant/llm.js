// The assistant's language model, through LangChain: a local Ollama, Ollama Cloud (an API key), or OpenRouter (an
// API key, hundreds of models). The model gets the editor's tools (ops.js) and runs them in a loop until it has an
// answer. LangChain is loaded only when the assistant is first used, so the editor itself stays small.
import { SYSTEM_PROMPT, toolDefs, runTool } from './ops.js';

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

// the models the provider offers (for the model picker); [{ id, name, tools }]
export async function listModels(s) {
  const url = urlOf(s);
  const key = keyOf(s);
  const auth = key ? { Authorization: 'Bearer ' + key } : {};
  if (s.provider === 'openrouter') {
    const r = await fetch(url + '/models', { headers: auth });
    if (!r.ok) throw new Error(`OpenRouter said ${r.status}`);
    const j = await r.json();
    return (j.data || [])
      .map((m) => ({
        id: m.id,
        name: m.name || m.id,
        tools: (m.supported_parameters || []).includes('tools'),
        free: /:free$/.test(m.id),
      })) // prettier-ignore
      .sort((a, b) => b.tools - a.tools || a.id.localeCompare(b.id));
  }
  const r = await fetch(url + '/api/tags', { headers: auth });
  if (!r.ok) throw new Error(`Ollama said ${r.status}`);
  const j = await r.json();
  return (j.models || []).map((m) => ({ id: m.model || m.name, name: m.name, tools: true }));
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
  { onEvent = () => {}, signal, maxSteps = 16, forApp = true } = {},
) {
  const { SystemMessage, HumanMessage, AIMessage, ToolMessage } = await import('@langchain/core/messages');
  const model = (await chatModel(s)).bindTools(toolDefs(forApp));
  const msgs = [new SystemMessage(SYSTEM_PROMPT + `\n\nThe song open now:\n${describeBrief(ctx)}`), ...history.map(toLc), new HumanMessage(userText)]; // prettier-ignore
  const added = [{ role: 'user', content: userText }];
  for (let step = 0; step < maxSteps; step++) {
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    onEvent({ type: 'thinking', step });
    const ai = await model.invoke(msgs, { signal });
    msgs.push(ai);
    const calls = ai.tool_calls || [];
    const text = textOf(ai.content);
    added.push({ role: 'assistant', content: text, tool_calls: calls.map((c) => ({ id: c.id, name: c.name, args: c.args })) }); // prettier-ignore
    if (!calls.length) return { reply: text || 'Done.', history: [...history, ...added] };
    for (const c of calls) {
      const r = await runTool(ctx, c.name, c.args);
      onEvent({ type: 'tool', name: c.name, args: c.args, ...r });
      const id = c.id || `call_${step}_${c.name}`;
      msgs.push(new ToolMessage({ content: (r.ok ? '' : 'Error: ') + r.text, tool_call_id: id, name: c.name }));
      added.push({ role: 'tool', content: (r.ok ? '' : 'Error: ') + r.text, tool_call_id: id, name: c.name });
    }
  }
  return { reply: 'I stopped after many steps. Ask me to carry on if there is more to do.', history: [...history, ...added] }; // prettier-ignore

  function toLc(m) {
    if (m.role === 'user') return new HumanMessage(m.content);
    if (m.role === 'tool') return new ToolMessage({ content: m.content, tool_call_id: m.tool_call_id, name: m.name });
    return new AIMessage({ content: m.content || '', tool_calls: (m.tool_calls || []).map((c) => ({ ...c, type: 'tool_call' })) }); // prettier-ignore
  }
}
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : p.text || '')).join('') : '').trim(); // prettier-ignore
function describeBrief(ctx) {
  const s = ctx.song;
  return `“${s.name}”, ${Math.round(s.bpm)} bpm, ${s.bars} bars, tracks: ${s.tracks.map((t, i) => `${i + 1} ${t.name}`).join(', ') || 'none'}; patterns: ${s.pats.map((p, i) => `${i + 1} ${p.name}`).join(', ') || 'none'}.`; // prettier-ignore
}
