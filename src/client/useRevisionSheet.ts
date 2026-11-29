import { useEffect, useState } from 'react'
import { PACE_WINDOW_DAYS } from '../shared/status'
import { api } from './api'
import type {
  RevisionSheetPace,
  RevisionSheetResponse,
  RevisionSheetRow,
} from './revisionSheet.types'

/**
 * The revision sheet for the open notebook, counted from the date on screen so
 * the server and the page never disagree about which day it is. It also asks
 * again whenever the workspace's revision version moves, so ticking a chapter
 * or closing a task updates the sheet without a reload. A failed request
 * leaves it empty.
 */
export function useRevisionSheet(
  notebookId: string,
  today: string,
  revisionVersion: number,
): { rows: RevisionSheetRow[]; pace: RevisionSheetPace } {
  const [rows, setRows] = useState<RevisionSheetRow[]>([])
  const [pace, setPace] = useState<RevisionSheetPace>({
    windowDays: PACE_WINDOW_DAYS,
    days: PACE_WINDOW_DAYS,
    ticked: 0,
    perWeek: 0,
  })
  useEffect(() => {
    let active = true
    api<RevisionSheetResponse>(
      `/api/revision-sheet?today=${encodeURIComponent(today)}`,
    )
      .then((sheet) => {
        if (!active) return
        setRows(sheet.rows)
        setPace(sheet.pace)
      })
      .catch(() => {
        // Leave the sheet empty when the endpoint is unavailable.
      })
    return () => {
      active = false
    }
  }, [notebookId, today, revisionVersion])
  return { rows, pace }
}
