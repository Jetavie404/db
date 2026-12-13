import JetavieDB from '@jetavie/db';

const db = new JetavieDB({
  adapter: 'sqlite',
  path: './database/example.db'
});

await db.connect();

try {
  await db.set('users:1001', { name: 'Example', visits: 0 });
  await db.increment('users:1001:visits');

  const user = await db.get('users:1001');
  console.log(user);
} finally {
  await db.close();
}
