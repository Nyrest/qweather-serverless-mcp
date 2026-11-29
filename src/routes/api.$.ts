import { createFileRoute } from '@tanstack/react-router'
import { endpoint, proxy } from '../server/gateway'

export const Route = createFileRoute('/api/$')({ server: { handlers: { ANY: endpoint(proxy) } } })
