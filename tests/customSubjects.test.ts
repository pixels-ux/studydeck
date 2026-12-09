import { expect, test } from 'bun:test'
import type { WorkspaceData } from '../src/shared/types'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import { buildSetupPayload } from '../src/client/setupPayload'

// A name the student typed in survives a save, and one from the class list does
// not turn into a custom subject.
test('a custom subject is saved as custom and the class list is not', async () => {
  const app = createApp(openDatabase(':memory:'), {})
  const call = (path: string, method = 'GET', body?: unknown) =>
    app.request(`http://localhost${path}`, {
      method,
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  const payload = buildSetupPayload({
    classLevel: 8,
    subjectNames: ['Mathematics', 'Economics'],
    customSubjects: ['Economics'],
    days: [0],
    periods: [{ subjectName: 'Mathematics', startMin: 480, endMin: 525 }],
    coaching: null,
    studyHours: 3,
    tests: [],
    from: '2026-12-09',
  })

  const saved = await call('/api/setup', 'POST', payload)
  expect(saved.status).toBe(200)
  const data = (await (await call('/api/data')).json()) as WorkspaceData
  const economics = data.subjects.find((subject) => subject.name === 'Economics')!
  expect(economics.isCustom).toBe(true)
  expect(
    data.subjects.find((subject) => subject.name === 'Mathematics')?.isCustom,
  ).toBe(false)
})
