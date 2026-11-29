/**
 * The one calendar date the app agrees on. Reading it from local getters is
 * what keeps the server and the student's own screen on the same day: a UTC
 * slice lags behind by one until the offset rolls over.
 */
export function localToday(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}
