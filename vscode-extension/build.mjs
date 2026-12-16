import esbuild from 'esbuild';

const isWatch = process.argv.includes('--watch');

const extensionOptions = {
  entryPoints: ['src/extension/extension.js'],
  outfile: 'dist/extension.js',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  external: ['vscode'],
  sourcemap: true,
  logLevel: 'info',
};

const webviewOptions = {
  entryPoints: ['src/webview/main.jsx'],
  outfile: 'dist/webview.js',
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: ['chrome114'],
  jsx: 'automatic',
  loader: {
    '.js': 'jsx',
    '.jsx': 'jsx',
    '.css': 'css',
  },
  sourcemap: true,
  logLevel: 'info',
};

async function run() {
  if (isWatch) {
    const extCtx = await esbuild.context(extensionOptions);
    const webCtx = await esbuild.context(webviewOptions);
    await Promise.all([extCtx.watch(), webCtx.watch()]);
    console.log('[lumina-agent] Watching extension and webview...');
  } else {
    await Promise.all([
      esbuild.build(extensionOptions),
      esbuild.build(webviewOptions),
    ]);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
