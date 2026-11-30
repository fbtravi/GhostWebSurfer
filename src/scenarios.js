'use strict';

const fs = require('node:fs');
const path = require('node:path');

const STEP_ACTIONS = ['goto', 'click', 'fill', 'press', 'scroll', 'wait', 'waitForSelector'];
const REQUIRED_FIELDS = {
  goto: ['url'],
  click: ['selector'],
  fill: ['selector', 'value'],
  press: ['selector', 'key'],
  waitForSelector: ['selector'],
};

class ScenarioError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ScenarioError';
  }
}

function assertHttpUrl(value, where) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new ScenarioError(`${where}: "${value}" is not a valid URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ScenarioError(`${where}: "${value}" must use http or https`);
  }
}

function normalizeStep(step, where) {
  if (!step || typeof step !== 'object' || !STEP_ACTIONS.includes(step.action)) {
    throw new ScenarioError(`${where}: "action" must be one of ${STEP_ACTIONS.join(', ')}`);
  }
  for (const field of REQUIRED_FIELDS[step.action] || []) {
    if (step[field] === undefined || step[field] === null || step[field] === '') {
      throw new ScenarioError(`${where}: "${step.action}" requires "${field}"`);
    }
  }
  if (step.action === 'goto') assertHttpUrl(step.url, where);
  if (step.action === 'wait' && !(Number(step.ms) >= 0)) {
    throw new ScenarioError(`${where}: "wait" requires a non-negative "ms"`);
  }
  return { ...step };
}

function normalizeScenario(raw, index) {
  const where = `scenario #${index + 1}`;
  const scenario = typeof raw === 'string' ? { url: raw } : { ...raw };
  if (!scenario || typeof scenario !== 'object') throw new ScenarioError(`${where}: must be a URL or an object`);

  const weight = scenario.weight === undefined ? 1 : Number(scenario.weight);
  if (!Number.isFinite(weight) || weight <= 0) throw new ScenarioError(`${where}: "weight" must be a positive number`);

  const steps = (scenario.steps || []).map((step, i) => normalizeStep(step, `${where}, step #${i + 1}`));
  if (steps[0]?.action !== 'goto') {
    if (!scenario.url) throw new ScenarioError(`${where}: needs a "url" or a first "goto" step`);
    assertHttpUrl(scenario.url, where);
    steps.unshift({ action: 'goto', url: scenario.url });
  }
  const url = steps[0].url;
  return { name: scenario.name || url, url, weight, steps };
}

/**
 * Builds the list of scenarios from plain URLs and/or a JSON file.
 * The file may be an array or `{ "scenarios": [...] }`; items are URL strings or
 * `{ name, url, weight, steps: [{ action, ... }] }` objects.
 * @param {{urls?: string[], file?: string|null, baseDir?: string}} options
 */
function buildScenarios({ urls = [], file = null, baseDir = process.cwd() } = {}) {
  const raw = [...urls];
  if (file) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(path.resolve(baseDir, file), 'utf8'));
    } catch (error) {
      throw new ScenarioError(`Cannot read scenario file "${file}": ${error.message}`);
    }
    const list = Array.isArray(parsed) ? parsed : parsed.scenarios;
    if (!Array.isArray(list) || list.length === 0) {
      throw new ScenarioError(`Scenario file "${file}" must contain a non-empty array of scenarios`);
    }
    raw.push(...list);
  }
  return raw.map(normalizeScenario);
}

/**
 * Picks a scenario using weighted random selection.
 * @param {{weight: number}[]} scenarios
 * @param {() => number} [rng]
 */
function pickScenario(scenarios, rng = Math.random) {
  if (scenarios.length === 1) return scenarios[0];
  const total = scenarios.reduce((sum, s) => sum + s.weight, 0);
  let threshold = rng() * total;
  for (const scenario of scenarios) {
    threshold -= scenario.weight;
    if (threshold < 0) return scenario;
  }
  return scenarios[scenarios.length - 1];
}

module.exports = { buildScenarios, pickScenario, ScenarioError, STEP_ACTIONS };
