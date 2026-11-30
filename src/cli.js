'use strict';

const { loadConfig, parseCliArgs, ConfigError, USAGE } = require('./config');
const { runSimulation } = require('./runner');
const { version } = require('../package.json');

const EXIT_OK = 0;
const EXIT_FAILED = 1;
const EXIT_CONFIG = 2;
const EXIT_SIGNAL = { SIGINT: 130, SIGTERM: 143, quit: 130 };

/**
 * Command line entry point.
 * Exit codes: 0 ok, 1 failed/thresholds violated/fatal error, 2 invalid configuration,
 * 130/143 interrupted by SIGINT/SIGTERM (partial results are still written).
 * @param {string[]} [argv]
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Promise<number>}
 */
async function main(argv = process.argv.slice(2), env = process.env) {
  let config;
  try {
    const flags = parseCliArgs(argv);
    if (flags.help) {
      console.log(USAGE);
      return EXIT_OK;
    }
    if (flags.version) {
      console.log(version);
      return EXIT_OK;
    }
    config = loadConfig({ argv, env });
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(`Configuration error: ${error.message}\nRun with --help to see all options.`);
    return EXIT_CONFIG;
  }

  const controller = new AbortController();
  const handlers = Object.fromEntries(
    ['SIGINT', 'SIGTERM'].map((name) => [
      name,
      () => {
        if (controller.signal.aborted) {
          console.error(`\nReceived ${name} again, exiting immediately.`);
          process.exit(EXIT_SIGNAL[name]);
        }
        console.error(`\nReceived ${name}, shutting down gracefully (press Ctrl+C again to force)...`);
        controller.abort(name);
      },
    ]),
  );
  for (const [name, handler] of Object.entries(handlers)) process.on(name, handler);

  try {
    const { report, files } = await runSimulation(config, {
      signal: controller.signal,
      onQuit: () => controller.abort('quit'),
    });

    if (config.OUTPUT_MODE === 'file' && files.length > 0) console.log(`Reports: ${files.join(', ')}`);
    if (report.interrupted) return EXIT_SIGNAL[controller.signal.reason] || EXIT_SIGNAL.SIGINT;
    if (!report.thresholds.passed) {
      for (const violation of report.thresholds.violations) console.error(`Threshold violated: ${violation}`);
      return EXIT_FAILED;
    }
    return EXIT_OK;
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`Configuration error: ${error.message}`);
      return EXIT_CONFIG;
    }
    console.error(`Fatal error: ${error.message}`);
    return EXIT_FAILED;
  } finally {
    for (const [name, handler] of Object.entries(handlers)) process.off(name, handler);
  }
}

module.exports = { main };
