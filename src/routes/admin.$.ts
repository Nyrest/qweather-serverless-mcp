import { createFileRoute } from '@tanstack/react-router'
import { handleAdmin } from '../server/admin'
import { endpoint } from '../server/gateway'

export const Route = createFileRoute('/admin/$')({ server: { handlers: { ANY: endpoint(handleAdmin) } } })
