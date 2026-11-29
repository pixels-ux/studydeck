import { useEffect, useState } from 'react'
import { api } from './api'
import type {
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
): RevisionSheetRow[] {
  const [rows, setRows] = useState<RevisionSheetRow[]>([])
  useEffect(() => {
    let active = true
    api<RevisionSheetResponse>(
      `/api/revision-sheet?today=${encodeURIComponent(today)}`,
    )
      .then((sheet) => {
        if (active) setRows(sheet.rows)
      })
      .catch(() => {
        // Leave the sheet empty when the endpoint is unavailable.
      })
    return () => {
      active = false
    }
  }, [notebookId, today, revisionVersion])
  return rows
}
