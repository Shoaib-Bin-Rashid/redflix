import { getDeps } from '../src/server/deps.ts';

/** npm run make-admin -- person@example.com */
const deps = getDeps();
const { rowCount } = await deps.db.query('UPDATE accounts SET is_admin = true WHERE email = lower($1)', [process.argv[2] ?? '']);
console.log(rowCount ? 'This account can now add films.' : 'There is no account with this email.');
await deps.db.end();
