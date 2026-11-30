#!/usr/bin/env node
'use strict';

require('../src/cli')
  .main()
  .then((code) => {
    process.exitCode = code;
    // Safety net: never hang on a leftover handle (e.g. a terminal that was not released).
    setTimeout(() => process.exit(code), 2000).unref();
  })
  .catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
