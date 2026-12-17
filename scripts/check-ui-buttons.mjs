import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const telegram = fs.readFileSync('src/services/telegram.ts', 'utf8');
const groupDashboard = fs.readFileSync('src/services/groupPinnedDashboard.ts', 'utf8');
const terminalHtml = fs.readFileSync('src/views/terminal.html', 'utf8');
const terminalRoutes = fs.readFileSync('src/routes/terminal.ts', 'utf8');

for (const match of keyboardSources.matchAll(/callback_data:\s*(['"])(.*?)\1/g)) {
const callbackIds = new Set();
for (const match of keyboardSources.matchAll(/callback_data:\s*(['"])(.*?)\\1/g)) {
  callbackIds.add(match[2]);
}
for (const match of keyboardSources.matchAll(/callback_data:\s*`([^`]+)`/g)) {
  const dynamicPrefix = match[1].split('${')[0];
  callbackIds.add(dynamicPrefix);
}

for (const callbackId of callbackIds) {
  if (callbackId === 'daily_card_') {
    assert.match(telegram, /data\?\.startsWith\('daily_card_'\)/, 'daily-card navigation callback must be handled');
  } else {
    assert.ok(
      telegram.includes(`data === '${callbackId}'`) ||
      telegram.includes(`data === "${callbackId}"`),
      `Telegram callback "${callbackId}" has no handler`
    );
  }
}

assert.doesNotMatch(
  keyboardSources,
  /callback_data:\s*['"](?:cmd_wallet|cmd_admin_set_wallet|cmd_admin_sweep_fees|sell_quick_[^'"]*)['"]/,
  'Removed wallet, fee-transfer and trade-execution controls must not be reintroduced'
);
assert.doesNotMatch(terminalHtml, /<button[^>]*(?:paper.?trad|sell|buy)/i, 'Terminal must not expose trading buttons');
assert.doesNotMatch(terminalHtml, /href=["']#["']/, 'Terminal links must not use inert placeholder destinations');

for (const id of ['filter-all-btn', 'filter-flops-btn', 'btn-copy-mint']) {
  assert.ok(terminalHtml.includes(`id="${id}"`), `Expected terminal control ${id}`);
}
assert.match(terminalHtml, /function setRadarFilter\(filter\)/, 'Radar filters must have a handler');
assert.match(terminalHtml, /copyMintButton\.addEventListener\('click', copyActiveMint\)/, 'Copy-mint button must have a click handler');

for (const endpoint of ['/api/trending', '/api/flops', '/api/events', '/api/token/']) {
  assert.ok(terminalHtml.includes(endpoint), `Terminal should call ${endpoint}`);
}
for (const route of ["fastify.get('/api/trending'", "fastify.get('/api/flops'", "fastify.get('/api/events'", "fastify.get('/api/token/:mint'"]) {
  assert.ok(terminalRoutes.includes(route), `Terminal endpoint ${route} must exist`);
}
const scripts = [...terminalHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
const scripts = [...terminalHtml.matchAll(/<script\\b[^>]*>([\\s\\S]*?)<\\/script>/gi)];
assert.ok(scripts.length > 0, 'Terminal must include its client script');
for (const [, source] of scripts) {
  if (source.trim()) new vm.Script(source, { filename: 'terminal-inline-script.js' });
}

console.log(`Button contract checks passed: ${callbackIds.size} Telegram callback patterns, terminal controls, routes and inline JavaScript syntax.`);
