import guide from './planGuide.md?raw'

// How to write a training plan the app can import, for a reader that cannot
// use the app: an AI assistant asked to write a plan. One text, kept in
// planGuide.md, is given out three ways:
//
//   /llms.txt        the address AI tools look for a site's own description at
//   index.html       written into the page, where a fetch of the site finds it
//   planPrompt()     copied from the Import dialog, to paste into a chatbot
//
// The first two are done by the build (see vite.config.ts). Every example in
// the guide is read by the app's own parser in planGuide.test.ts, so the guide
// cannot describe a format the app does not read.

export const PLAN_GUIDE: string = guide.trim()

/** Where the guide is served. */
export const PLAN_GUIDE_PATH = '/llms.txt'

/**
 * What a rower pastes into a chatbot to have it write a plan: the request,
 * the guide, and a last line to finish with what they want.
 */
export function planPrompt(): string {
  return [
    'Write me a training plan for the rowing machine that I can import into the Ergometry app.',
    'The guide below describes the app and the format it reads. Keep to that format exactly, and reply with the plan as one CSV code block.',
    'What I want is at the end of this message, after the guide.',
    '',
    '---',
    '',
    PLAN_GUIDE,
    '',
    '---',
    '',
    'The plan I want (the dates, the days I can row, and what I am training for):',
    '',
  ].join('\n')
}
