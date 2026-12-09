import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { createAiInspection } from '../src/services/seed/ai-inspection.service.js'

const FARM = '11111111-1111-4111-8111-111111111111'
const BATCH = '22222222-2222-4222-8222-222222222222'
const OTHER_BATCH = '22222222-2222-4222-8222-222222222223'
const PHOTO = '77777777-7777-4777-8777-777777777777'
const ME = 'user-me'
const realFetch = globalThis.fetch
const savedEnv = { ...process.env }

beforeEach(() => {
  Object.assign(process.env, { CLOUDINARY_CLOUD_NAME: 'demo', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' })
  // Cloudinary says the photo exists in this batch's folder.
  globalThis.fetch = async () => ({
    status: 200, ok: true,
    json: async () => ({
      public_id: PHOTO, format: 'jpg', bytes: 1000, resource_type: 'image', secure_url: `https://res.cloudinary.com/demo/${PHOTO}.jpg`,
      asset_folder: `chillshrimp/farms/${FARM}/seed-batches/${BATCH}/ai-inspections`,
    }),
  })
})
afterEach(() => {
  resetPrismaClientForTests()
  globalThis.fetch = realFetch
  process.env = { ...savedEnv }
})

const stored = (over = {}) => ({
  id: 'insp-1', batchId: BATCH, createdBy: ME, mediaPublicId: PHOTO, samplingMethod: 'manual', sampleVolumeMl: new Prisma.Decimal('2.5'),
  notes: 'ghi chú', status: 'pending', creator: { id: ME, displayName: 'Tôi' }, ...over,
})

// `rows` = inspections already saved; `raceOnCreate` makes the create lose to another request with the same photo.
function fakePrisma({ rows = [], raceOnCreate = false } = {}) {
  const created = []
  setPrismaClientForTests({
    seedBatch: { findFirst: async () => ({ id: BATCH, batchCode: 'B1', tank: { id: 't', name: 'T', code: 'T' } }) },
    aiInspection: {
      findUnique: async ({ where }) => rows.find((row) => row.mediaPublicId === where.mediaPublicId) ?? null,
      create: async ({ data }) => {
        if (raceOnCreate) {
          rows.push(stored())
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
        }
        const row = { id: `insp-${rows.length + 1}`, ...data, creator: { id: ME, displayName: 'Tôi' } }
        rows.push(row); created.push(row)
        return row
      },
    },
  })
  return { rows, created }
}

const send = (input = {}, batchId = BATCH, actorId = ME) => createAiInspection({
  farmId: FARM, batchId, membership: { role: 'OWNER', areaId: null }, actor: { id: actorId }, filters: {},
  input: { mediaPublicId: PHOTO, samplingMethod: 'manual', sampleVolumeMl: 2.5, notes: 'ghi chú', ...input },
})

test('a new photo makes a new inspection', async () => {
  const { created } = fakePrisma()
  const item = await send()
  assert.equal(created.length, 1)
  assert.equal(item.status, 'pending')
})

test('sending the same save again returns the same record and makes no second one', async () => {
  const { rows, created } = fakePrisma({ rows: [stored()] })
  const item = await send()
  assert.equal(item.id, 'insp-1')
  assert.equal(rows.length, 1)
  assert.equal(created.length, 0)
})

test('the resend is recognised without asking Cloudinary', async () => {
  fakePrisma({ rows: [stored()] })
  globalThis.fetch = async () => { throw new Error('Cloudinary must not be called') }
  assert.equal((await send()).id, 'insp-1')
})

test('the same photo with a different sample volume or note is refused', async () => {
  const { rows } = fakePrisma({ rows: [stored()] })
  await assert.rejects(send({ sampleVolumeMl: 5 }), { status: 409 })
  await assert.rejects(send({ notes: 'khác' }), { status: 409 })
  await assert.rejects(send({ samplingMethod: 'ai' }), { status: 409 })
  assert.equal(rows.length, 1)
})

test('a missing volume and note match a record saved without them', async () => {
  fakePrisma({ rows: [stored({ sampleVolumeMl: null, notes: null })] })
  const item = await send({ sampleVolumeMl: undefined, notes: undefined })
  assert.equal(item.id, 'insp-1')
})

test('the same photo from another person or for another batch is refused', async () => {
  const { rows } = fakePrisma({ rows: [stored({ createdBy: 'someone-else' })] })
  await assert.rejects(send(), { status: 409 })
  rows[0] = stored({ batchId: OTHER_BATCH })
  await assert.rejects(send(), { status: 409 })
})

test('two requests at once: the one that loses reads what the winner saved', async () => {
  const { rows } = fakePrisma({ raceOnCreate: true })
  const item = await send()
  assert.equal(item.id, 'insp-1')
  assert.equal(rows.length, 1)
})

test('a lost race against a different request is refused, not a server error', async () => {
  fakePrisma({ raceOnCreate: true })
  await assert.rejects(send({ notes: 'khác' }), { status: 409 })
})

test('other database errors are not hidden', async () => {
  setPrismaClientForTests({
    seedBatch: { findFirst: async () => ({ id: BATCH, batchCode: 'B1', tank: { id: 't', name: 'T', code: 'T' } }) },
    aiInspection: { findUnique: async () => null, create: async () => { throw Object.assign(new Error('boom'), { code: 'P2003' }) } },
  })
  await assert.rejects(send(), { message: 'boom' })
})

test('a photo that is not in this batch folder is refused as before', async () => {
  fakePrisma()
  globalThis.fetch = async () => ({ status: 404, ok: false, json: async () => ({}) })
  await assert.rejects(send(), { status: 400 })
})
