/**
 * Every keyboard shortcut for the current task on one sheet, opened with "?".
 * The list is the single source the toolbar tooltips are written against, so
 * the two never disagree.
 */

import { useEffect, useRef } from 'react'

import type { TaskType } from '../types'
import { Icon } from './Icon'

interface Shortcut {
  keys: string[]
  action: string
}

interface Group {
  title: string
  items: Shortcut[]
}

export function shortcutGroups(task: TaskType): Group[] {
  const moving: Group = {
    title: 'Move through images',
    items: [
      { keys: ['N'], action: 'Next image (saves first)' },
      { keys: ['P'], action: 'Previous image' },
      { keys: ['Shift', 'N'], action: 'Next image that still needs labelling' },
      { keys: ['S'], action: 'Save now' },
    ],
  }
  const editing: Group = {
    title: 'Edit',
    items: [
      { keys: ['Ctrl', 'Z'], action: 'Undo' },
      { keys: ['Ctrl', 'Y'], action: 'Redo' },
      { keys: ['C'], action: task === 'classify' ? "Use the previous image's class" : "Copy the previous image's boxes" },
      { keys: ['L'], action: 'Auto-label with your trained model' },
    ],
  }

  if (task === 'classify') {
    return [
      {
        title: 'Label',
        items: [
          { keys: ['1–9'], action: 'Give the image that class' },
          { keys: ['Delete'], action: 'Clear the class' },
        ],
      },
      moving,
      editing,
      { title: 'Help', items: [{ keys: ['?'], action: 'Show or hide this sheet' }] },
    ]
  }

  return [
    {
      title: 'Label',
      items: [
        { keys: ['1–9'], action: 'Pick a class; with a box selected, change its class' },
        { keys: ['Drag'], action: 'Draw a box with the current class' },
        { keys: ['Delete'], action: 'Delete the selected box' },
        { keys: ['Esc'], action: 'Deselect' },
        { keys: ['0'], action: 'Mark the image as having nothing to label' },
      ],
    },
    moving,
    editing,
    {
      title: 'View',
      items: [
        { keys: ['A'], action: 'Switch between drawing and panning' },
        { keys: ['F'], action: 'Fit the image to the screen' },
        { keys: ['H'], action: 'Hide or show labels' },
        { keys: ['Wheel'], action: 'Zoom at the pointer' },
      ],
    },
    {
      title: 'Smart Select',
      items: [
        { keys: ['X'], action: 'Turn Smart Select on or off' },
        { keys: ['Click'], action: 'Add the object under the pointer' },
        { keys: ['Shift', 'Click'], action: 'Remove that area' },
        { keys: ['Enter'], action: 'Keep the selection as a label' },
        { keys: ['V', 'R', 'B', 'E'], action: 'Point, box, brush and eraser tools' },
      ],
    },
    { title: 'Help', items: [{ keys: ['?'], action: 'Show or hide this sheet' }] },
  ]
}

export function ShortcutSheet({
  task,
  open,
  onClose,
}: {
  task: TaskType
  open: boolean
  onClose: () => void
}) {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return undefined
    closeRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === '?') {
        event.preventDefault()
        event.stopImmediatePropagation()
        onClose()
      }
    }
    // Capture phase, so Escape closes the sheet before it deselects a box.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-sheet-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="sheet-header">
          <h2 id="shortcut-sheet-title">Keyboard shortcuts</h2>
          <button ref={closeRef} type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className="sheet-grid">
          {shortcutGroups(task).map((group) => (
            <section key={group.title}>
              <h3>{group.title}</h3>
              <dl className="shortcut-list">
                {group.items.map((item) => (
                  <div key={item.action} className="shortcut-row">
                    <dt>
                      {item.keys.map((key) => (
                        <kbd key={key}>{key}</kbd>
                      ))}
                    </dt>
                    <dd>{item.action}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
