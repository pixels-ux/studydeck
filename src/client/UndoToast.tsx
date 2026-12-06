import { useWorkspace } from './workspace'

/**
 * A delete can be taken back where it happened: the strip sits over whatever
 * screen made it, so a mistaken tap on Work, Notes, the Library or the planner
 * needs no trip to another tab.
 */
export default function UndoToast() {
  const { undo, dismissUndo } = useWorkspace()
  if (!undo) return null

  const takeBack = async () => {
    const restore = undo.restore
    dismissUndo()
    try {
      await restore()
    } catch {
      // The row could not be put back; the delete stands, as before.
    }
  }

  return (
    <div className="undo-toast" role="status">
      <span className="undo-toast-label">{undo.label}</span>
      <button
        type="button"
        className="btn primary small"
        onClick={() => void takeBack()}
      >
        Undo
      </button>
      <button
        type="button"
        className="btn ghost small"
        aria-label="Dismiss this undo"
        onClick={dismissUndo}
      >
        ×
      </button>
    </div>
  )
}
