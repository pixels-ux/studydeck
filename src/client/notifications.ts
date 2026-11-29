import type { WorkspaceData } from '../shared/types'

const ENABLED_KEY = 'studydeck.alerts'
const SENT_KEY = 'studydeck.alerts.sent'

export type AlertPlan = { title: string; body: string; tag: string }

/** Whether this browser can raise a desktop notification at all. */
export const canNotify = () =>
  typeof window !== 'undefined' && 'Notification' in window

export const notificationPermission = ():
  | NotificationPermission
  | 'unsupported' => (canNotify() ? Notification.permission : 'unsupported')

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
 * One desktop alert a day, and only while the tab is in the background, so a
 * student working elsewhere still hears about it without being nagged.
 */
export function sendDailyAlert(plan: AlertPlan | null, today: string): boolean {
  if (!plan || !canNotify() || Notification.permission !== 'granted')
    return false
  if (typeof document !== 'undefined' && !document.hidden) return false
  try {
    if (localStorage.getItem(SENT_KEY) === today) return false
    localStorage.setItem(SENT_KEY, today)
  } catch {
    // Without storage the notification's own tag still dedupes it today.
  }
  new Notification(plan.title, { body: plan.body, tag: plan.tag })
  return true
}
