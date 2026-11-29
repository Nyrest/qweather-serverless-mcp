import { createFileRoute } from '@tanstack/react-router'
import { endpoint } from '../server/gateway'
import { handleOAuth } from '../server/oauth'

export const Route = createFileRoute('/oauth/$')({ server: { handlers: { ANY: endpoint(handleOAuth) } } })
