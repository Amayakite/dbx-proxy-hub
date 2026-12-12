import path from 'node:path';
import { spawnSync } from 'node:child_process';
const result = spawnSync(
  process.execPath,
  ['node_modules/@dbx-app/plugin-cli/bin/dbx-plugin.js', 'dev', ...process.argv.slice(2)],
  {
    stdio: 'inherit',
    env: { ...process.env, DBX_PLUGIN_DATA_DIR: path.resolve('.dbx-dev/hub') },
  },
);
process.exitCode = result.status ?? 1;
