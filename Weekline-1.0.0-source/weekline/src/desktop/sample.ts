import type { Kind, NodeFields, Slot } from '../shared/model'
import { addDays } from '../shared/time'
import type { Context } from './projections'

interface ExampleWriter {
  create(kind: Kind, fields: NodeFields, parentId?: string): string
  markMission(id: string, done: boolean): void
  schedule(missionId: string, slot: Slot, completeIfElapsed: boolean): void
}

/** Optional first-run example. All the usual scheduling constraints apply. */
export function loadExample(editor: ExampleWriter, ctx: Context) {
  function activity(title: string, description: string, color: string, target: number) {
    return editor.create('activity', { title, description, color, target })
  }
  function stage(parent: string, title: string, description: string) {
    return editor.create('stage', { title, description }, parent)
  }
  function mission(
    parent: string,
    title: string,
    description: string,
    estimate: number,
    done = false,
    priority: NodeFields['priority'] = null,
  ) {
    const id = editor.create('mission', { title, description, estimate, priority }, parent)
    if (done) editor.markMission(id, true)
    return id
  }
  const design = activity('Product design', 'Build a case study for the portfolio.', '#7254df', 5)
  const research = stage(design, 'Discovery', 'Find the biggest friction points for new readers.')
  const interview = mission(
    research,
    'User interviews',
    'Talk to two first-time readers about their experience.',
    90,
    true,
    'high',
  )
  const findings = mission(research, 'Map insights', 'Group interview notes into themes.', 60, true)
  const prototype = stage(design, 'Prototype', 'Make a short, testable onboarding flow.')
  const wireframes = mission(
    prototype,
    'Wireframes',
    'Sketch three ways to choose a reading goal.',
    90,
    false,
    'high',
  )
  const testing = mission(
    prototype,
    'Usability test',
    'Watch a reader use the new flow without prompting.',
    60,
  )
  const fitness = activity('Fitness', 'Build up to a comfortable 10 km run.', '#138776', 4)
  const training = stage(fitness, 'Training plan', 'Alternate strength sessions and easy runs.')
  const run = mission(training, 'Easy run', 'Run the river loop at a conversational pace.', 60, true)
  const strength = mission(training, 'Strength', 'Three rounds of squats, step-ups and calf raises.', 60)
  const distance = mission(training, 'Long run', 'Try a steady 8 km and walk to cool down.', 90)
  const spanish = activity('Spanish', 'Speak with confidence while traveling.', '#d47a31', 3)
  const conversation = stage(spanish, 'Conversation', 'Practice phrases and short dialogues.')
  const listening = mission(
    conversation,
    'Listening',
    'Listen to one episode, then summarize the story.',
    60,
  )
  const speaking = mission(
    conversation,
    'Speaking',
    'Practice ordering lunch with a language partner.',
    60,
    false,
    'medium',
  )
  const photo = activity('Photography', 'Create a collection of local street photography.', '#347dc5', 3)
  const project = stage(photo, 'Street series', 'Look for reflected light and candid details.')
  const photos = mission(project, 'Photo walk', 'Explore the market and the old town.', 90)
  const select = mission(
    project,
    'Edit photos',
    'Select five frames and adjust exposure.',
    60,
    false,
    'low',
  )

  function book(day: number, start: number, end: number, id: string, done = true) {
    const date = addDays(ctx.current.start, day)
    if (date < ctx.current.end) editor.schedule(id, { date, start: start * 60, end: end * 60 }, done)
  }
  book(0, 8, 9, run)
  book(0, 10, 11.5, interview)
  book(0, 13, 14, listening)
  book(1, 9, 10, findings)
  book(1, 11, 12.5, photos)
  book(1, 15, 16, strength, false)
  book(2, 8, 9, speaking)
  book(2, 10, 11.5, wireframes)
  book(2, 13.5, 14.5, select, false)
  book(3, 9, 10, run)
  book(3, 11.5, 12.5, listening)
  book(4, 8.5, 10, wireframes)
  book(4, 12, 13, strength)
  book(4, 14.5, 15.5, testing, false)
  book(5, 9.5, 11, photos)
  book(5, 13, 14, speaking, false)
  book(6, 8, 9.5, distance)
  book(6, 11, 12, select)
}
