import handler from '@tanstack/react-start/server-entry'
import type { Env } from './server/http'

export { EventScheduler } from './server/scheduler'

export default {
  fetch(request) {
    return handler.fetch(request)
  },
} satisfies ExportedHandler<Env>
