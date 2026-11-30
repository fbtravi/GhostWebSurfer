'use strict';

const path = require('node:path');
const { parseArgs } = require('node:util');

const { NETWORK_PROFILES } = require('./throttling');
const { buildScenarios, ScenarioError } = require('./scenarios');

const OUTPUT_MODES = ['file', 'dashboard', 'quiet', 'json'];
const BROWSERS = ['chromium', 'firefox', 'webkit'];
const REPORT_FORMATS = ['json', 'csv', 'html'];
const DEFAULT_URL = 'https://google.com/';
const SENSITIVE = '***';

class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

/**
 * Every setting is resolved as: CLI flag > environment variable > default.
 * `type` drives parsing and validation; `0` and `false` are valid values.
 */
const SETTINGS = [
  { key: 'TOTAL_USERS', flag: 'users', type: 'int', min: 1, def: 5 },
  { key: 'CONCURRENCY', flag: 'concurrency', type: 'int', min: 1, def: 5 },
  { key: 'WAIT_MS', flag: 'wait', type: 'int', min: 0, def: 2000 },
  { key: 'PAGE_LOAD_TIMEOUT_MS', flag: 'timeout', type: 'int', min: 1, def: 60000 },
  { key: 'OUTPUT_MODE', flag: 'mode', type: 'enum', values: OUTPUT_MODES, def: 'file' },
  { key: 'OUTPUT_DIR', flag: 'output', type: 'string', def: 'output' },
  { key: 'LOG_FILE', flag: 'log-file', type: 'string', def: null },
  { key: 'REPORT_FORMATS', flag: 'format', env: 'REPORT_FORMAT', type: 'list', values: REPORT_FORMATS, def: [] },
  { key: 'HEADLESS', type: 'bool', def: true },
  { key: 'BROWSER', flag: 'browser', type: 'enum', values: BROWSERS, def: 'chromium' },
  { key: 'BROWSER_INSTANCES', flag: 'browser-instances', type: 'int', min: 1, def: 1 },
  { key: 'BROWSER_ARGS', flag: 'browser-arg', type: 'list', def: [] },
  { key: 'BROWSER_RETRIES', flag: 'retries', type: 'int', min: 0, def: 1 },
  { key: 'PROXY_SERVER', flag: 'proxy', env: ['PROXY', 'HTTP_PROXY', 'http_proxy'], type: 'url', def: null },
  { key: 'IGNORE_HTTPS_ERRORS', flag: 'ignore-https-errors', type: 'bool', def: false },
  { key: 'RAMP_UP_SECONDS', flag: 'ramp-up', type: 'number', min: 0, def: 0 },
  { key: 'THINK_TIME', flag: 'think-time', env: 'THINK_TIME_MS', type: 'range', def: { min: 0, max: 0 } },
  { key: 'ITERATIONS', flag: 'iterations', type: 'int', min: 1, def: 1 },
  { key: 'DURATION_SECONDS', flag: 'duration', type: 'number', min: 0, def: 0 },
  { key: 'SCENARIO_FILE', flag: 'scenario', type: 'string', def: null },
  { key: 'NETWORK_PROFILE', flag: 'network', type: 'enum', values: ['none', ...Object.keys(NETWORK_PROFILES)], def: 'none' },
  { key: 'CPU_SLOWDOWN', flag: 'cpu-slowdown', type: 'number', min: 1, def: 1 },
  { key: 'DEVICE', flag: 'device', type: 'string', def: null },
  { key: 'USER_AGENT', flag: 'user-agent', type: 'string', def: null },
  { key: 'VIEWPORT', flag: 'viewport', type: 'viewport', def: null },
  { key: 'BASIC_AUTH', flag: 'basic-auth', type: 'basicAuth', def: null },
  { key: 'DISABLE_CACHE', flag: 'no-cache', type: 'bool', def: false },
  { key: 'STEALTH', flag: 'stealth', type: 'bool', def: false },
  { key: 'COLLECT_WEB_VITALS', type: 'bool', def: true },
  { key: 'FAIL_ON_HTTP_STATUS', flag: 'fail-on-status', type: 'int', min: 0, max: 599, def: 400 },
  { key: 'MAX_ERROR_RATE', flag: 'max-error-rate', type: 'number', min: 0, max: 100, def: 0 },
  { key: 'MAX_P95_MS', flag: 'max-p95', type: 'number', min: 0, def: null },
  { key: 'MAX_REGRESSION_PERCENT', flag: 'max-regression', type: 'number', min: 0, def: null },
  { key: 'BASELINE_FILE', flag: 'baseline', type: 'string', def: null },
  { key: 'STATSD_ADDR', flag: 'statsd', type: 'hostPort', def: null },
  { key: 'PUSHGATEWAY_URL', flag: 'pushgateway', type: 'url', def: null },
  { key: 'INFLUX_URL', flag: 'influx-url', type: 'url', def: null },
  { key: 'INFLUX_TOKEN', type: 'string', def: null },
  { key: 'NETWORK_IDLE_TIMEOUT_MS', type: 'int', min: 0, def: 15000 },
  { key: 'SETTLE_BUFFER_MS', type: 'int', min: 0, def: 500 },
  { key: 'TOP_N', type: 'int', min: 1, def: 10 },
  { key: 'CHART_WINDOW', type: 'int', min: 1, def: 50 },
  { key: 'LOG_URL_MAX_LENGTH', type: 'int', min: 0, def: 0 },
  { key: 'EXCLUDE_RESOURCE_TYPES', flag: 'exclude-type', type: 'list', def: ['xhr', 'fetch', 'other'] },
];

const CLI_OPTIONS = {
  url: { type: 'string', short: 'u', multiple: true },
  users: { type: 'string', short: 'n' },
  concurrency: { type: 'string', short: 'c' },
  wait: { type: 'string', short: 'w' },
  timeout: { type: 'string', short: 't' },
  output: { type: 'string', short: 'o' },
  mode: { type: 'string', short: 'm' },
  headed: { type: 'boolean' },
  dashboard: { type: 'boolean', short: 'd' },
  quiet: { type: 'boolean', short: 'q' },
  header: { type: 'string', multiple: true },
  cookie: { type: 'string', multiple: true },
  'no-web-vitals': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};
for (const setting of SETTINGS) {
  if (!setting.flag || CLI_OPTIONS[setting.flag]) continue;
  CLI_OPTIONS[setting.flag] =
    setting.type === 'bool' ? { type: 'boolean' } : { type: 'string', multiple: setting.type === 'list' };
}

const USAGE = `GhostWebSurfer - simulate concurrent real-browser users with Playwright

Usage: ghost-web-surfer [options]

Target
  -u, --url <url>            Target URL (repeatable or comma separated)      [TARGET_URL]
      --scenario <file>      JSON file with scenarios (weighted, scripted)   [SCENARIO_FILE]
Load
  -n, --users <n>            Number of simulated users (default 5)           [TOTAL_USERS]
  -c, --concurrency <n>      Max users running at once (default 5)           [CONCURRENCY]
      --iterations <n>       Sessions per user (default 1)                   [ITERATIONS]
      --duration <seconds>   Keep each user looping for this long            [DURATION_SECONDS]
      --ramp-up <seconds>    Spread user start times over this period        [RAMP_UP_SECONDS]
      --think-time <ms|a-b>  Random pause between steps/iterations           [THINK_TIME_MS]
  -w, --wait <ms>            Extra wait after page load (default 2000)       [WAIT_MS]
  -t, --timeout <ms>         Navigation timeout (default 60000)              [PAGE_LOAD_TIMEOUT_MS]
Browser
      --browser <name>       chromium | firefox | webkit                     [BROWSER]
      --headed               Show the browser window                         [HEADLESS=false]
      --browser-instances <n> Spread users over n browser processes          [BROWSER_INSTANCES]
      --browser-arg <arg>    Extra browser launch argument (repeatable)      [BROWSER_ARGS]
      --retries <n>          Retries after a browser crash (default 1)       [BROWSER_RETRIES]
      --proxy <url>          Proxy server                                    [PROXY / HTTP_PROXY]
      --ignore-https-errors  Ignore TLS certificate errors                   [IGNORE_HTTPS_ERRORS]
Emulation
      --network <profile>    none | slow-3g | fast-3g | 4g (chromium)        [NETWORK_PROFILE]
      --cpu-slowdown <x>     CPU throttling factor, e.g. 4 (chromium)        [CPU_SLOWDOWN]
      --device <name>        Playwright device descriptor, e.g. "iPhone 13"  [DEVICE]
      --viewport <WxH>       Viewport size, e.g. 1280x720                    [VIEWPORT]
      --user-agent <ua>      Custom User-Agent                               [USER_AGENT]
      --header "K: V"        Extra request header (repeatable)               [EXTRA_HEADERS JSON]
      --cookie "k=v"         Cookie for the target (repeatable)              [COOKIES]
      --basic-auth <u:p>     HTTP basic auth credentials                     [BASIC_AUTH]
      --no-cache             Send cache-busting headers on every request     [DISABLE_CACHE]
      --stealth              Hide automation hints (opt-in, use responsibly) [STEALTH]
      --no-web-vitals        Do not collect FCP/LCP/CLS                      [COLLECT_WEB_VITALS=false]
Output
  -m, --mode <mode>          file | dashboard | quiet | json (default file)  [OUTPUT_MODE]
  -d, --dashboard            Shortcut for --mode dashboard
  -q, --quiet                Shortcut for --mode quiet
  -o, --output <dir>         Output directory (default ./output)             [OUTPUT_DIR]
      --log-file <path>      Exact log file path (disables timestamped name) [LOG_FILE]
      --format <list>        Extra reports: json,csv,html                    [REPORT_FORMAT]
Thresholds (non-zero exit code when violated)
      --fail-on-status <n>   Main document status treated as failure (0=off) [FAIL_ON_HTTP_STATUS]
      --max-error-rate <pct> Allowed error rate in percent (default 0)       [MAX_ERROR_RATE]
      --max-p95 <ms>         Maximum p95 page load time                      [MAX_P95_MS]
      --baseline <file>      Previous JSON report to compare against         [BASELINE_FILE]
      --max-regression <pct> Max allowed p95 regression vs baseline          [MAX_REGRESSION_PERCENT]
Metrics export
      --statsd <host:port>   Send metrics via StatsD (UDP)                   [STATSD_ADDR]
      --pushgateway <url>    Push metrics to a Prometheus Pushgateway        [PUSHGATEWAY_URL]
      --influx-url <url>     Write metrics to InfluxDB (token: INFLUX_TOKEN) [INFLUX_URL]
  -h, --help                 Show this help
  -v, --version              Show version

Only run this tool against systems you own or are explicitly authorised to test.`;

function parseCliArgs(argv = []) {
  try {
    return parseArgs({ args: argv, options: CLI_OPTIONS, strict: true, allowPositionals: false }).values;
  } catch (error) {
    throw new ConfigError(error.message);
  }
}

function pick(setting, flags, env) {
  if (setting.flag && flags[setting.flag] !== undefined) return { value: flags[setting.flag], source: `--${setting.flag}` };
  for (const name of [].concat(setting.env || setting.key)) {
    if (env[name] !== undefined && env[name] !== '') return { value: env[name], source: name };
  }
  return { value: undefined, source: setting.key };
}

function splitList(value) {
  return []
    .concat(value)
    .flatMap((item) => String(item).split(','))
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseNumber(raw, { source, min, max, integer }) {
  const text = String(raw).trim();
  const value = Number(text);
  if (text === '' || !Number.isFinite(value) || (integer && !Number.isInteger(value))) {
    throw new ConfigError(`${source} must be ${integer ? 'an integer' : 'a number'}, got "${raw}"`);
  }
  if (min !== undefined && value < min) throw new ConfigError(`${source} must be >= ${min}, got ${value}`);
  if (max !== undefined && value > max) throw new ConfigError(`${source} must be <= ${max}, got ${value}`);
  return value;
}

function parseBool(raw, source) {
  if (typeof raw === 'boolean') return raw;
  const text = String(raw).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(text)) return true;
  if (['false', '0', 'no', 'off'].includes(text)) return false;
  throw new ConfigError(`${source} must be a boolean (true/false), got "${raw}"`);
}

function parseUrl(raw, source) {
  try {
    new URL(raw);
  } catch {
    throw new ConfigError(`${source} must be a valid URL, got "${raw}"`);
  }
  return String(raw);
}

function parseValue(setting, raw, source) {
  switch (setting.type) {
    case 'int':
      return parseNumber(raw, { ...setting, source, integer: true });
    case 'number':
      return parseNumber(raw, { ...setting, source });
    case 'bool':
      return parseBool(raw, source);
    case 'string':
      return String(raw);
    case 'url':
      return parseUrl(raw, source);
    case 'enum': {
      const value = String(raw).trim().toLowerCase();
      if (!setting.values.includes(value)) throw new ConfigError(`${source} must be one of ${setting.values.join(', ')}, got "${raw}"`);
      return value;
    }
    case 'list': {
      const items = splitList(raw);
      if (items.length === 1 && items[0].toLowerCase() === 'none') return [];
      for (const item of items) {
        if (setting.values && !setting.values.includes(item)) {
          throw new ConfigError(`${source} entries must be in ${setting.values.join(', ')}, got "${item}"`);
        }
      }
      return items;
    }
    case 'range': {
      const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(String(raw).trim());
      if (!match) throw new ConfigError(`${source} must be "<ms>" or "<min>-<max>", got "${raw}"`);
      const min = Number(match[1]);
      const max = match[2] === undefined ? min : Number(match[2]);
      if (max < min) throw new ConfigError(`${source} range must have min <= max, got "${raw}"`);
      return { min, max };
    }
    case 'viewport': {
      const match = /^(\d+)x(\d+)$/i.exec(String(raw).trim());
      if (!match || Number(match[1]) < 1 || Number(match[2]) < 1) throw new ConfigError(`${source} must look like 1280x720, got "${raw}"`);
      return { width: Number(match[1]), height: Number(match[2]) };
    }
    case 'basicAuth': {
      const text = String(raw);
      const index = text.indexOf(':');
      if (index < 1) throw new ConfigError(`${source} must look like "user:password"`);
      return { username: text.slice(0, index), password: text.slice(index + 1) };
    }
    case 'hostPort': {
      const match = /^([^:\s]+):(\d{1,5})$/.exec(String(raw).trim());
      if (!match) throw new ConfigError(`${source} must look like host:port, got "${raw}"`);
      return { host: match[1], port: Number(match[2]) };
    }
    default:
      return raw;
  }
}

function parseHeaders(flags, env) {
  const headers = {};
  if (env.EXTRA_HEADERS) {
    let parsed;
    try {
      parsed = JSON.parse(env.EXTRA_HEADERS);
    } catch {
      throw new ConfigError('EXTRA_HEADERS must be a JSON object, e.g. {"X-Test":"1"}');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ConfigError('EXTRA_HEADERS must be a JSON object');
    Object.assign(headers, parsed);
  }
  for (const entry of flags.header || []) {
    const index = entry.indexOf(':');
    if (index < 1) throw new ConfigError(`--header must look like "Name: value", got "${entry}"`);
    headers[entry.slice(0, index).trim()] = entry.slice(index + 1).trim();
  }
  return headers;
}

function parseCookies(flags, env, baseUrl) {
  const cookies = [];
  const fromPairs = (text) =>
    String(text)
      .split(';')
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const index = pair.indexOf('=');
        if (index < 1) throw new ConfigError(`Cookie must look like "name=value", got "${pair}"`);
        return { name: pair.slice(0, index), value: pair.slice(index + 1), url: baseUrl };
      });

  if (env.COOKIES) {
    if (env.COOKIES.trim().startsWith('[')) {
      try {
        cookies.push(...JSON.parse(env.COOKIES));
      } catch {
        throw new ConfigError('COOKIES must be a JSON array or "name=value; name2=value2"');
      }
    } else {
      cookies.push(...fromPairs(env.COOKIES));
    }
  }
  for (const entry of flags.cookie || []) cookies.push(...fromPairs(entry));
  return cookies;
}

function formatTimestamp(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  return `${day}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/**
 * Builds and validates the runtime configuration.
 * @param {{argv?: string[], env?: NodeJS.ProcessEnv, now?: Date, cwd?: string}} [options]
 * @returns {object} The resolved configuration object.
 * @throws {ConfigError}
 */
function loadConfig({ argv = [], env = process.env, now = new Date(), cwd = process.cwd() } = {}) {
  const flags = parseCliArgs(argv);
  const config = {};

  const urlRaw = flags.url !== undefined ? flags.url : env.TARGET_URL;
  const explicitUrls = urlRaw === undefined ? [] : splitList(urlRaw);

  for (const setting of SETTINGS) {
    const { value, source } = pick(setting, flags, env);
    config[setting.key] = value === undefined ? setting.def : parseValue(setting, value, source);
  }

  if (flags.headed) config.HEADLESS = false;
  if (flags['no-web-vitals']) config.COLLECT_WEB_VITALS = false;
  if (flags.dashboard) config.OUTPUT_MODE = 'dashboard';
  if (flags.quiet) config.OUTPUT_MODE = 'quiet';

  try {
    const urls = explicitUrls.length === 0 && !config.SCENARIO_FILE ? [DEFAULT_URL] : explicitUrls;
    config.SCENARIOS = buildScenarios({ urls, file: config.SCENARIO_FILE, baseDir: cwd });
  } catch (error) {
    if (error instanceof ScenarioError) throw new ConfigError(error.message);
    throw error;
  }
  config.URL = config.SCENARIOS[0].url;
  config.URLS = [...new Set(config.SCENARIOS.map((scenario) => scenario.url))];

  config.EXTRA_HEADERS = parseHeaders(flags, env);
  config.COOKIES = parseCookies(flags, env, config.URL);

  if (config.BROWSER !== 'chromium' && (config.NETWORK_PROFILE !== 'none' || config.CPU_SLOWDOWN > 1)) {
    throw new ConfigError('--network and --cpu-slowdown are only supported with the chromium browser');
  }

  const stamp = formatTimestamp(now);
  config.LOG_FILE = path.resolve(cwd, config.LOG_FILE || path.join(config.OUTPUT_DIR, `ghostwebsurfer-${stamp}.log`));
  config.REPORT_BASE = config.LOG_FILE.replace(/\.[^./\\]+$/, '');
  config.STARTED_AT = now.toISOString();

  return config;
}

function maskProxy(value) {
  try {
    const url = new URL(value);
    if (url.username || url.password) {
      url.username = SENSITIVE;
      url.password = '';
    }
    return url.toString();
  } catch {
    return SENSITIVE;
  }
}

/**
 * Returns a copy of the config that is safe to print or store (no secrets).
 * @param {object} config
 */
function redactConfig(config) {
  const copy = JSON.parse(JSON.stringify(config));
  if (copy.BASIC_AUTH) copy.BASIC_AUTH = { username: copy.BASIC_AUTH.username, password: SENSITIVE };
  if (copy.INFLUX_TOKEN) copy.INFLUX_TOKEN = SENSITIVE;
  if (copy.PROXY_SERVER) copy.PROXY_SERVER = maskProxy(copy.PROXY_SERVER);
  if (copy.INFLUX_URL) {
    const url = new URL(copy.INFLUX_URL);
    if (url.password) url.password = SENSITIVE;
    copy.INFLUX_URL = url.toString();
  }
  copy.EXTRA_HEADERS = Object.fromEntries(Object.keys(copy.EXTRA_HEADERS || {}).map((name) => [name, SENSITIVE]));
  copy.COOKIES = (copy.COOKIES || []).map((cookie) => ({ ...cookie, value: SENSITIVE }));
  for (const scenario of copy.SCENARIOS || []) {
    for (const step of scenario.steps) if (step.action === 'fill') step.value = SENSITIVE;
  }
  return copy;
}

module.exports = {
  loadConfig,
  parseCliArgs,
  redactConfig,
  ConfigError,
  USAGE,
  OUTPUT_MODES,
  BROWSERS,
  REPORT_FORMATS,
};
