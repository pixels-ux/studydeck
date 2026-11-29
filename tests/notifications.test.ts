import { expect, test } from 'bun:test'
import type { WorkspaceData } from '../src/shared/types'
import { alertPlan, waitingOn } from '../src/client/notifications'

/** Only the two counts the alert reads matter here. */
const workspace = (patch: Partial<WorkspaceData>): WorkspaceData =>
  ({
    tasks: [],
    review: { due: 0, fresh: 0, total: 0 },
    ...patch,
  }) as unknown as WorkspaceData

const task = (patch: { done?: boolean; dueDate?: string }) => ({
  id: `t-${Math.random()}`,
  subjectId: null,
  title: 'Work',
  dueDate: patch.dueDate ?? '',
  done: patch.done ?? false,
  priority: 'normal' as const,
  details: '',
  createdAt: 0,
})

test('an alert says what is waiting, and nothing when nothing is', () => {
  expect(alertPlan({ reviews: 0, overdue: 0, today: '2026-11-29' })).toBeNull()
  expect(alertPlan({ reviews: 4, overdue: 0, today: '2026-11-29' })).toEqual({
    title: 'Studydeck is waiting',
    body: '4 review cards due. Open the tab when you are ready.',
    tag: 'studydeck-2026-11-29',
  })
  expect(alertPlan({ reviews: 1, overdue: 2, today: '2026-11-29' })?.body).toBe(
    '1 review card due and 2 overdue tasks. Open the tab when you are ready.',
  )
  expect(alertPlan({ reviews: 0, overdue: 1, today: '2026-11-29' })?.body).toBe(
    '1 overdue task. Open the tab when you are ready.',
  )
})

test('only work that is still open and past its date counts as overdue', () => {
  const waiting = waitingOn(
    workspace({
      review: { due: 3, fresh: 2, total: 20 } as WorkspaceData['review'],
      tasks: [
        task({ dueDate: '2026-11-28' }),
        task({ dueDate: '2026-11-28', done: true }),
        task({ dueDate: '2026-11-29' }),
        task({ dueDate: '' }),
        task({ dueDate: '2026-12-03' }),
      ],
    }),
    '2026-11-29',
  )
  // Due today is not late yet, and a finished task never is.
  expect(waiting).toEqual({ reviews: 5, overdue: 1 })
})
