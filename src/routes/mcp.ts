import { createFileRoute } from '@tanstack/react-router'
import { endpoint, mcp } from '../server/gateway'

export const Route = createFileRoute('/mcp')({ server: { handlers: { ANY: endpoint(mcp) } } })
