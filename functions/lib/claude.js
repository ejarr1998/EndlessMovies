'use strict';
const Anthropic = require('@anthropic-ai/sdk');
const { betaJSONSchemaOutputFormat } = require('@anthropic-ai/sdk/helpers/beta/json-schema');

const MODEL = 'claude-opus-5-5';

let client;
function getClient(apiKey) {
  if (!client) client = new Anthropic({ apiKey });
  return client;
}

/**
 * One structured-output call. Returns the parsed JSON object.
 * Server-side fallbacks are on, so a rare safety decline is retried on a fallback model.
 */
async function askJSON(apiKey, { system, user, schema, effort = 'medium', maxTokens = 16000 }) {
  const res = await getClient(apiKey).beta.messages.parse({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    thinking: { type: 'adaptive' },
    output_config: { effort, format: betaJSONSchemaOutputFormat(schema) },
    system,
    messages: [{ role: 'user', content: user }],
  });
  askJSON.lastUsage = res.usage || null;
  if (res.stop_reason === 'refusal') throw new Error('Claude declined this request.');
  if (res.stop_reason === 'max_tokens') throw new Error('Claude ran out of room; try again.');
  if (!res.parsed_output) throw new Error('Claude returned an unreadable answer.');
  return res.parsed_output;
}

module.exports = { askJSON, MODEL };
