import type { WorkspaceData } from '../shared/types'

const ENABLED_KEY = 'studydeck.alerts'
const SENT_KEY = 'studydeck.alerts.sent'

export type AlertPlan = { title: string; body: string; tag: string }

const canNotify = () =>
  typeof window !== 'undefined' && 'Notification' in window

export const notificationPermission = ():
  | NotificationPermission
  | 'unsupported' => (canNotify() ? Notification.permission : 'unsupported')

/** Denied for good, or a browser with no notifications at all. */
export const permissionBlocked = (
  permission: NotificationPermission | 'unsupported',
) => permission === 'denied' || permission === 'unsupported'

/** The rail's switch survives a reload, like the theme does. */
export function alertsEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1'
  } catch {
    return false
  }
}

export function rememberAlerts(on: boolean) {
  try {
    localStorage.setItem(ENABLED_KEY, on ? '1' : '0')
  } catch {
    // A browser with no storage simply forgets the choice.
  }
}

/** Asks for permission; call it from a click the student made. */
export async function askAlerts(): Promise<boolean> {
  if (!canNotify()) return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false
  return (await Notification.requestPermission()) === 'granted'
}

/** What is waiting, counted the way the tab counts it. */
export function waitingOn(data: WorkspaceData, today: string) {
  const overdue = data.tasks.filter(
    (task) => !task.done && !!task.dueDate && task.dueDate < today,
  ).length
  return { reviews: data.review.due + data.review.fresh, overdue }
}

/** The alert to raise, or null when nothing is waiting. */
export function alertPlan({
  reviews,
  overdue,
  today,
}: {
  reviews: number
  overdue: number
  today: string
}): AlertPlan | null {
  const parts: string[] = []
  if (reviews > 0)
    parts.push(`${reviews} review card${reviews === 1 ? '' : 's'} due`)
  if (overdue > 0)
    parts.push(`${overdue} overdue task${overdue === 1 ? '' : 's'}`)
  if (parts.length === 0) return null
  return {
    title: 'Studydeck is waiting',
    body: `${parts.join(' and ')}. Open the tab when you are ready.`,
    tag: `studydeck-${today}`,
  }
}

/**
 * One alert a day, only from a background tab, only with permission, and only
 * when something is waiting. Kept apart from the browser so it can be tested.
 */
export function shouldAlert({
  plan,
  today,
  lastSent,
  hidden,
  permission,
}: {
  plan: AlertPlan | null
  today: string
  lastSent: string | null
  hidden: boolean
  permission: NotificationPermission | 'unsupported'
}): boolean {
  return Boolean(plan) && hidden && permission === 'granted' && lastSent !== today
}

function readSent(): string | null {
  try {
    return localStorage.getItem(SENT_KEY)
  } catch {
    return null
  }
}

function markSent(today: string) {
  try {
    localStorage.setItem(SENT_KEY, today)
  } catch {
    // Without storage the notification's own tag still dedupes it today.
  }
}

/** Raises today's alert if it is due; true when one was shown. */
export function sendDailyAlert(plan: AlertPlan | null, today: string): boolean {
  if (!plan) return false
  const ready = shouldAlert({
    plan,
    today,
    lastSent: readSent(),
    hidden: typeof document === 'undefined' ? true : document.hidden,
    permission: notificationPermission(),
  })
  if (!ready) return false
  try {
    new Notification(plan.title, { body: plan.body, tag: plan.tag })
  } catch {
    // A browser that cannot show it should not spend the day's alert.
    return false
  }
  // Marked only once the alert is away, so a failure can still fire later.
  markSent(today)
  return true
}
