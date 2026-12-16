import { useMemo, useState } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { FittedProfile } from '../model/pacing'
import { predictForFit } from '../model/wprime'
import { WORKOUT_CATEGORIES, workoutCategory, type WorkoutCategory } from '../model/category'
import { WorkoutCard, type WorkoutCardProps } from './WorkoutCard'
import { buildWorkoutFromIntervals, type EditableInterval } from './WorkoutBuilder'
import { readWorkoutIntervals, type SavedWorkout } from '../lib/storage'

export function WorkoutList({
  fit,
  savedWorkouts,
  shareStatuses,
  onAddWorkout,
  onOpenSavedWorkout,
  onShareWorkout,
  onReorderWorkouts,
  onMoveWorkoutToEdge,
}: {
  fit: FittedProfile | null
  savedWorkouts: SavedWorkout[]
  shareStatuses: Record<string, 'copied' | 'error'>
  onAddWorkout: () => void
  onOpenSavedWorkout: (id: string) => void
  onShareWorkout: (id: string) => void
  onReorderWorkouts: (activeId: string, overId: string) => void
  onMoveWorkoutToEdge: (id: string, edge: 'top' | 'bottom') => void
}) {
  const savedPredictions = useMemo(() => {
    const map = new Map()
    for (const sw of savedWorkouts) {
      if (!fit) { map.set(sw.id, null); continue }
      const intervals = readWorkoutIntervals(sw) as EditableInterval[]
      const w = buildWorkoutFromIntervals(sw.name, intervals, sw.maxRedline)
      map.set(sw.id, w ? predictForFit(w, fit) : null)
    }
    return map
  }, [savedWorkouts, fit])

  // Each workout is filed under one zone (or Test) for the filter chips.
  const categories = useMemo(() => {
    const map = new Map<string, WorkoutCategory>()
    if (!fit) return map
    for (const sw of savedWorkouts) {
      const p = savedPredictions.get(sw.id)
      if (!p) continue
      const w = buildWorkoutFromIntervals(sw.name, readWorkoutIntervals(sw) as EditableInterval[], sw.maxRedline)
      if (w) map.set(sw.id, workoutCategory(w, p.perIntervalSplitsSeconds, fit))
    }
    return map
  }, [savedWorkouts, savedPredictions, fit])
  const present = WORKOUT_CATEGORIES.filter((c) => [...categories.values()].includes(c))
  const [filter, setFilter] = useState<WorkoutCategory | null>(null)
  // A filter whose last workout was deleted or re-filed falls back to All.
  const active = filter && present.includes(filter) ? filter : null
  const shown = active ? savedWorkouts.filter((sw) => categories.get(sw.id) === active) : savedWorkouts

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && active.id !== over.id) {
      onReorderWorkouts(String(active.id), String(over.id))
    }
  }

  return (
    <div className="workout-list">
      <div className="workout-list-actions">
        <button type="button" className="add-workout-btn" onClick={onAddWorkout}>
          + Add workout
        </button>
      </div>
      {present.length > 1 && (
        <div className="zone-filter" role="group" aria-label="Show workouts by zone">
          <button
            type="button"
            className={`band-pill${active === null ? ' is-active' : ''}`}
            aria-pressed={active === null}
            onClick={() => setFilter(null)}
          >
            All
          </button>
          {present.map((c) => (
            <button
              key={c}
              type="button"
              className={`band-pill${c === 'Test' ? '' : ` zone-pill-${c.toLowerCase()}`}${active === c ? ' is-active' : ''}`}
              aria-pressed={active === c}
              onClick={() => setFilter(active === c ? null : c)}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      {savedWorkouts.length === 0 && (
        <p className="hint">No workouts yet. Tap + Add workout to build one.</p>
      )}
      {shown.length > 0 && (
        <section className="preset-group">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={shown.map((sw) => sw.id)} strategy={verticalListSortingStrategy}>
              <div className="card-grid">
                {shown.map((sw) => {
                  const idx = savedWorkouts.indexOf(sw)
                  const intervals = readWorkoutIntervals(sw) as EditableInterval[]
                  const w = buildWorkoutFromIntervals(sw.name, intervals, sw.maxRedline)
                  return (
                    <SortableWorkoutCard
                      key={sw.id}
                      id={sw.id}
                      workout={w ?? { id: sw.id, name: sw.name, intervals: [] }}
                      prediction={savedPredictions.get(sw.id) ?? null}
                      fit={fit}
                      shareStatus={shareStatuses[sw.id]}
                      isOwned
                      onOpen={() => onOpenSavedWorkout(sw.id)}
                      onShare={() => onShareWorkout(sw.id)}
                      onMoveTop={idx > 0 ? () => onMoveWorkoutToEdge(sw.id, 'top') : undefined}
                      onMoveBottom={idx < savedWorkouts.length - 1 ? () => onMoveWorkoutToEdge(sw.id, 'bottom') : undefined}
                    />
                  )
                })}
              </div>
            </SortableContext>
          </DndContext>
        </section>
      )}

    </div>
  )
}

function SortableWorkoutCard({ id, ...rest }: { id: string } & Omit<WorkoutCardProps, 'dragHandleProps' | 'style' | 'isDragging'>) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 10 : undefined,
  }
  return (
    <WorkoutCard
      ref={setNodeRef}
      style={style}
      isDragging={isDragging}
      dragHandleProps={{ ...attributes, ...listeners }}
      {...rest}
    />
  )
}
