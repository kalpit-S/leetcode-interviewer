// Simple bundler script - run with node to create bundle
const esbuild = require('esbuild');

esbuild.build({
  entryPoints: ['avatar-window-src.js'],
  bundle: true,
  outfile: 'avatar-window.js',
  format: 'iife',
  platform: 'browser',
  external: [],
  minify: false
}).catch(() => process.exit(1));
