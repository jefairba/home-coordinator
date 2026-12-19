// Recipes: Claude writes a recipe as cookbook cards (overview, ingredients, one card per step), and the recipe box
// keeps the ones the family saves. The API key stays on the server: pasted on the Recipes card (settings.mjs, 0.10.0),
// or the app's anthropic_api_key option / ANTHROPIC_API_KEY. The card can also take an OpenAI or Google key.
//   POST /recipes/chat   {turns}    -> Claude's next line in a short chat before the recipe: a question, quick
//                                     answers to tap, and (once it knows enough) 2-3 dishes to pick from
//   POST /recipes/ask    {ask}      -> a recipe (not saved)
//   GET  /recipes                   -> the recipe box
//   POST /recipes/save   {recipe}   -> saved (gets an id)
//   POST /recipes/delete {id}
import Anthropic from '@anthropic-ai/sdk';
import { recipesKey } from './settings.mjs';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

const BOX = process.env.RECIPE_FILE || join(process.env.HOME || '/tmp', '.home-coordinator', 'recipes.json');
const MODEL = process.env.RECIPE_MODEL || 'claude-opus-5-5';
const OPENAI_MODEL = process.env.OPENAI_RECIPE_MODEL || 'gpt-6.3-astra';
const GOOGLE_MODEL = process.env.GOOGLE_RECIPE_MODEL || 'gemini-3.8-flash';

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'blurb', 'serves', 'time_total', 'time_active', 'ingredients', 'steps', 'tips'],
  properties: {
    title: { type: 'string' },
    blurb: { type: 'string', description: 'One or two friendly sentences, like the line under a cookbook title.' },
    serves: { type: 'string' },
    time_total: { type: 'string', description: 'e.g. "45 min"' },
    time_active: { type: 'string', description: 'hands-on time, e.g. "20 min"' },
    ingredients: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['amount', 'item', 'note'],
        properties: {
          amount: { type: 'string', description: 'e.g. "2 tbsp", "1 lb", "" if none' },
          item: { type: 'string', description: 'the ingredient as you would write it on a grocery list, e.g. "unsalted butter"' },
          note: { type: 'string', description: 'prep note like "finely chopped", or ""' },
        },
      },
    },
    steps: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['title', 'text', 'minutes'],
        properties: {
          title: { type: 'string', description: 'a short heading, e.g. "Brown the beef"' },
          text: { type: 'string', description: 'what to do, 1-4 short sentences a cook can read from across the kitchen' },
          minutes: { type: 'integer', description: 'how long this step waits on the stove or oven, 0 if not timed' },
        },
      },
    },
    tips: { type: 'array', items: { type: 'string' }, description: '0-3 short tips: make-ahead, swaps, kid-friendly changes' },
  },
};

const SYSTEM = `You write recipes for a family kitchen display, in the voice of a classic, friendly American cookbook (think Betty Crocker or How to Cook Everything): clear, warm, no fuss.
- US measurements. Ingredients in the order they're used. Grocery-list names for items.
- Steps are cards a cook reads from across the kitchen: one action per card, short sentences, the heat level and doneness cue in each step (e.g. "until golden, about 5 minutes").
- If the request is vague ("something with chicken"), pick one good, weeknight-friendly dish and write it. If it names a dish, write a reliable version of it.
- If the request is not about food or cooking, write a recipe for a simple family dinner and say in the blurb what you made instead.`;

// The chat before a recipe (2026-12-06): a question or two (do you have rice?), then a few dishes to pick from.
const CHAT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['say', 'quick_replies', 'options'],
  properties: {
    say: { type: 'string', description: 'What you say to the cook: one or two short, friendly sentences, ending with your question if you ask one.' },
    quick_replies: { type: 'array', items: { type: 'string' }, description: '0-4 short answers the cook can tap instead of typing, e.g. "Yes, I have rice", "No rice", "Under 30 minutes". Empty when you offer dishes.' },
    options: {
      type: 'array',
      description: '2-3 dishes to choose from once you know enough; otherwise empty.',
      items: {
        type: 'object', additionalProperties: false, required: ['title', 'blurb', 'time'],
        properties: {
          title: { type: 'string', description: 'the dish, e.g. "Chicken and Rice Skillet"' },
          blurb: { type: 'string', description: 'one sentence on why it fits what they said' },
          time: { type: 'string', description: 'total time, e.g. "40 min"' },
        },
      },
    },
  },
};

const CHAT_SYSTEM = `You help a family decide what to cook, on a kitchen display, before writing the recipe. Talk like a friendly, practical home cook: short and warm.
- Have a quick back-and-forth first, the way a friend would. Ask ONE short question at a time about what matters for the dish: what they have on hand to go with it (rice? pasta? potatoes? a vegetable?), how much time they have, or who's eating (kids, how many).
- Offer quick_replies for each question so they can tap an answer.
- After one or two answers (or right away if they already told you enough), offer 2 or 3 different dishes in options that fit what they said, and say something like "How about one of these?". Make them genuinely different (e.g. a skillet, a bake, a soup).
- If they say none of those, ask what they'd change and offer new ones.
- Never write the recipe itself here. The cook picks a dish and the recipe is written separately.
- If what they say isn't about food or cooking, steer gently back to dinner.`;

const clients = new Map();   // one Anthropic client per key
let keyCache = null, keyAt = 0;
async function key() {
  if (Date.now() - keyAt > 5000) { keyCache = await recipesKey(); keyAt = Date.now(); }
  return keyCache;
}
export function forgetKey() { keyAt = 0; }
export async function recipesConfigured() { return !!(await key()); }
const NO_KEY = 'Recipes need an AI key. Open Settings > Features > Recipes and paste one.';

// One structured answer from whichever AI the key is for. Throws with a plain reason.
async function askJson(k, { system, messages, schema, effort, maxTokens }) {
  if (k.provider === 'openai') {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', headers: { authorization: `Bearer ${k.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: OPENAI_MODEL, max_completion_tokens: maxTokens,
        messages: [{ role: 'system', content: system }, ...messages],
        response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(providerError(r.status, j.error?.message));
    const m = j.choices?.[0]?.message;
    if (m?.refusal) throw new Error("The AI couldn't answer that one. Try asking another way.");
    if (j.choices?.[0]?.finish_reason === 'length') throw new Error('The answer ran long. Try again.');
    return JSON.parse(m?.content || '{}');
  }
  if (k.provider === 'google') {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GOOGLE_MODEL}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': k.key, 'content-type': 'application/json' },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: { maxOutputTokens: maxTokens, responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: stripForGoogle(schema) } } } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(providerError(r.status, j.error?.message));
    const c = j.candidates?.[0];
    if (!c) throw new Error("The AI couldn't answer that one. Try asking another way.");
    if (c.finishReason === 'MAX_TOKENS') throw new Error('The answer ran long. Try again.');
    return JSON.parse((c.content?.parts || []).map((p) => p.text || '').join('') || '{}');
  }
  if (!clients.has(k.key)) clients.set(k.key, new Anthropic({ apiKey: k.key }));
  let response;
  try {
    response = await clients.get(k.key).beta.messages.create({
      model: MODEL, max_tokens: maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',                   // a declined request is retried on Anthropic's recommended fallback model
      system, output_config: { effort, format: { type: 'json_schema', schema } }, messages,
    });
  } catch (e) { throw new Error(providerError(e.status, e.error?.error?.message || e.message)); }
  if (response.stop_reason === 'refusal') throw new Error("Claude couldn't answer that one. Try asking another way.");
  if (response.stop_reason === 'max_tokens') throw new Error('Claude ran long. Try again.');
  return JSON.parse(response.content.filter((b) => b.type === 'text').map((b) => b.text).join(''));
}
// Google's schema dialect has no additionalProperties.
function stripForGoogle(x) {
  if (Array.isArray(x)) return x.map(stripForGoogle);
  if (!x || typeof x !== 'object') return x;
  const { additionalProperties, ...rest } = x;
  return Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, stripForGoogle(v)]));
}
function providerError(status, msg) {
  if (status === 401 || status === 403) return "The AI service didn't accept the key. Check it in Settings > Features > Recipes.";
  if (status === 429) return 'The AI service says the key is out of credit or busy. Try again in a minute, or check billing on its website.';
  return `The AI service had a problem${status ? ` (${status})` : ''}: ${String(msg || 'no details').slice(0, 200)}`;
}

// The Recipes card's Test: one tiny call with the pasted key, before it's saved.
export async function testKey(provider, apiKey) {
  const r = await askJson({ provider, key: apiKey }, {
    system: 'Reply with the JSON asked for.', maxTokens: 200, effort: 'low',
    messages: [{ role: 'user', content: 'Say ok.' }],
    schema: { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'string' } } },
  });
  if (!r || typeof r.ok !== 'string') throw new Error('The key worked, but the answer looked wrong. Try again.');
}

// turns: [{ role: 'user' | 'assistant', text }], oldest first, starting with the cook. Claude's earlier turns come
// back as the text it showed (its words plus the dishes it offered).
export async function chatRecipe(turns) {
  const k = await key();
  if (!k) throw new Error(NO_KEY);
  const messages = [];
  for (const t of (Array.isArray(turns) ? turns : []).slice(-20)) {
    const role = t && t.role === 'assistant' ? 'assistant' : 'user';
    const text = String((t && t.text) || '').slice(0, 1500).trim();
    if (!text) continue;
    if (!messages.length && role !== 'user') continue;          // must start with the cook
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.content += `\n${text}`; else messages.push({ role, content: text });
  }
  if (!messages.length || messages[messages.length - 1].role !== 'user') throw new Error('Say what you feel like cooking.');
  const reply = await askJson(k, { system: CHAT_SYSTEM, messages, schema: CHAT_SCHEMA, effort: 'low', maxTokens: 4000 });   // a chat: quick answers
  return { say: reply.say, quick_replies: (reply.quick_replies || []).slice(0, 4), options: (reply.options || []).slice(0, 3) };
}

export async function askRecipe(ask) {
  const k = await key();
  if (!k) throw new Error(NO_KEY);
  const recipe = await askJson(k, { system: SYSTEM, schema: SCHEMA, effort: 'medium', maxTokens: 16000,
    messages: [{ role: 'user', content: `Recipe request: ${String(ask).slice(0, 3000)}` }] });
  return { ...recipe, ask: String(ask).slice(0, 200), made: new Date().toISOString() };
}

async function readBox() {
  try { const r = JSON.parse(await readFile(BOX, 'utf8')); return Array.isArray(r) ? r : []; } catch { return []; }
}
async function writeBox(list) {
  await mkdir(dirname(BOX), { recursive: true });
  const tmp = BOX + '.tmp';
  await writeFile(tmp, JSON.stringify(list, null, 1));
  await rename(tmp, BOX);
}
export async function listRecipes() { return readBox(); }
export async function saveRecipe(recipe) {
  if (!recipe || typeof recipe.title !== 'string' || !Array.isArray(recipe.steps)) throw new Error('not a recipe');
  const list = await readBox();
  const id = recipe.id || randomUUID();
  const kept = { ...recipe, id, saved: new Date().toISOString() };
  await writeBox([kept, ...list.filter((r) => r.id !== id)].slice(0, 300));
  return kept;
}
export async function deleteRecipe(id) {
  const list = await readBox();
  await writeBox(list.filter((r) => r.id !== id));
}
