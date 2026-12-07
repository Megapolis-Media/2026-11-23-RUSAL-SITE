import test from 'node:test'
import assert from 'node:assert/strict'
import { ChatHistory } from '../public/chat-history.js'

function fixture(count = 70) {
  const state = { messages: Array.from({ length: count }, (_, index) => ({ id: String(index + 1), seq: index + 1 })), stamp: '' }
  const history = new ChatHistory(async before => {
    const page = state.messages.filter(item => !before || item.seq < before).sort((a, b) => b.seq - a.seq).slice(0, 31)
    return { messages: page.slice(0, 30), next: page.length > 30 ? page[29].seq : null, stamp: state.stamp }
  })
  return { state, history }
}

test('loads the entire history in chronological order without gaps or duplicates', async () => {
  const { history } = fixture()
  await history.refresh()
  assert.equal(history.messages.length, 30)
  while (history.hasOlder) await history.loadOlder()
  assert.deepEqual(history.messages.map(item => item.seq), Array.from({ length: 70 }, (_, index) => index + 1))
  await history.refresh()
  assert.equal(history.messages.length, 70)
})

test('fills a gap larger than one page when new messages arrive', async () => {
  const { state, history } = fixture(35)
  await history.refresh()
  state.messages.push(...Array.from({ length: 65 }, (_, index) => ({ id: String(index + 36), seq: index + 36 })))
  await history.refresh()
  while (history.hasOlder) await history.loadOlder()
  assert.deepEqual(history.messages.map(item => item.seq), Array.from({ length: 100 }, (_, index) => index + 1))
})

test('removes moderated messages from cached history and keeps history reachable', async () => {
  const { state, history } = fixture()
  await history.refresh()
  await history.loadOlder()
  state.messages = state.messages.filter(item => ![15, 69].includes(item.seq))
  state.stamp = 'moderated'
  await history.refresh()
  assert.equal(history.messages.some(item => [15, 69].includes(item.seq)), false)
  while (history.hasOlder) await history.loadOlder()
  assert.equal(history.messages.length, 68)
})

test('handles an empty chat and its first message', async () => {
  const { state, history } = fixture(0)
  await history.refresh()
  assert.equal(history.hasOlder, false)
  state.messages.push({ id: '1', seq: 1 })
  await history.refresh()
  assert.deepEqual(history.messages, state.messages)
})

test('keeps already loaded history when a request fails', async () => {
  let fail = false
  const history = new ChatHistory(async () => {
    if (fail) throw new Error('offline')
    return { messages: [{ id: '1', seq: 1 }], next: null, stamp: '' }
  })
  await history.refresh()
  fail = true
  await assert.rejects(history.refresh(), /offline/)
  assert.equal(history.messages.length, 1)
})
