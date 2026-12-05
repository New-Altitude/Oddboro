// NEW-1705: a thread whose last run ended waiting, with nothing it raised still
// on the owner's desk, does not stay "under way" for good. What keeps a thread
// open is what will move it: a run to come, a park, or an item it raised that
// is still open. How its last run ended does not. The office's own code on
// every migration, in an in-memory PGlite that stands in for db.ts (pglite.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import { asks, followUps, staff, tasks, threads } from '../src/schema.ts';
import { db } from './pglite.ts';

const H = await import('../src/hand-offs.ts');
const O = await import('../src/office.ts');

const odd = (id: string, name: string) => ({
  id,
  name,
  role: 'Tester',
  remit: 'Tests.',
  variant: 'a',
  portrait: 'a',
  permission: 'draft' as const,
  desk: `You are ${name}.`
});
await db.insert(staff).values([odd('lead', 'Lena'), odd('paige', 'Paige')]);

type Row = typeof followUps.$inferSelect;
const byId = async (id: number): Promise<Row> =>
  (await db.select().from(followUps).where(eq(followUps.id, id)))[0];
async function runs(f: Row, outcome: 'done' | 'waiting', text: string) {
  assert.ok(await O.startFollowUp(f.id), `follow-up ${f.id} could not start`);
  await O.finishFollowUp(f, f.handOff?.title ?? 'work', outcome, text);
}
const openOnDesk = async () =>
  (await db.select().from(asks).where(eq(asks.status, 'open'))).length +
  (await db.select().from(tasks).where(eq(tasks.status, 'open'))).length;

test("a lead's run that ends waiting with nothing raised ends its thread", async () => {
  const r = await H.handOff({
    from: 'lead',
    to: 'paige',
    work: { title: 'Make the moving list', brief: 'Make it.' },
    thread: { title: 'The office move' }
  });
  assert.ok('id' in r);
  const h = await byId(r.id);
  // Paige ends waiting with nothing on the desk: it still goes back to the lead.
  await runs(h, 'waiting', 'The list waits for the owner to confirm the dates.');
  const [back] = await db.select().from(followUps).where(eq(followUps.kind, 'handed_back'));
  assert.ok(back, 'the waiting result goes back to the lead');
  // The lead's pick-up also ends waiting, and raises nothing.
  await runs(back, 'waiting', 'Waiting for the owner.');
  assert.equal(await openOnDesk(), 0, 'nothing is on the desk');
  const pending = (await db.select().from(followUps)).filter(
    (f) => f.threadId === h.threadId && !f.doneAt
  );
  assert.equal(pending.length, 0, 'no run is queued or going on the thread');
  const [t] = await db.select().from(threads).where(eq(threads.id, h.threadId!));
  assert.equal(t.status, 'done', 'a thread with nothing to move it does not stay under way');
});

test('a run that ends waiting on something it raised keeps its thread open', async () => {
  const r = await H.handOff({
    from: 'lead',
    to: 'paige',
    work: { title: 'Price the movers', brief: 'Price them.' },
    thread: { title: 'Movers' }
  });
  assert.ok('id' in r);
  const h = await byId(r.id);
  // Paige gives the owner a task on the thread, then ends waiting on it.
  await db.insert(tasks).values({
    staffId: 'paige',
    title: 'Pick a mover',
    why: 'Two quotes.',
    steps: [],
    threadId: h.threadId,
    handOffId: h.id
  });
  await runs(h, 'waiting', 'Waiting for the owner to pick a mover.');
  const [t] = await db.select().from(threads).where(eq(threads.id, h.threadId!));
  assert.equal(t.status, 'open', 'what it raised is still on the desk, so the thread stays open');
});
