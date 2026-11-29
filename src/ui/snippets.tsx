import { useState } from 'react'
import { CodeBlock, OutsideLink, Segmented } from './components'
import type { Copy } from './i18n'

type Client = 'claude' | 'codex' | 'vscode' | 'hermes' | 'http'

const docs: Record<Client, string> = {
  claude: 'https://code.claude.com/docs/en/mcp',
  codex: 'https://learn.chatgpt.com/docs/extend/mcp?surface=cli',
  vscode: 'https://code.visualstudio.com/docs/agents/reference/mcp-configuration',
  hermes: 'https://hermes-agent.nousresearch.com/docs/reference/mcp-config-reference',
  http: 'https://dev.qweather.com/docs/api/',
}

function snippet(client: Client, origin: string, token?: string) {
  const url = `${origin || 'https://mcp.example.com'}/mcp`
  const secret = token ?? '${QWEATHER_MCP_TOKEN}'
  switch (client) {
    case 'claude': return {
      language: 'bash',
      code: token
        ? `claude mcp add --transport http qweather ${url} \\\n  --header "X-API-Key: ${token}"`
        : `claude mcp add --transport http qweather ${url}\nclaude mcp login qweather`,
    }
    case 'codex': return {
      language: 'toml · ~/.codex/config.toml',
      code: `${token ? `# export QWEATHER_MCP_TOKEN=${token}\n` : ''}[mcp_servers.qweather]\nurl = "${url}"\nbearer_token_env_var = "QWEATHER_MCP_TOKEN"`,
    }
    case 'vscode': return {
      language: 'json · mcp-config.json',
      code: JSON.stringify({ mcpServers: { qweather: { type: 'http', url, headers: { 'X-API-Key': secret } } } }, null, 2),
    }
    case 'hermes': return {
      language: 'yaml · ~/.hermes/config.yaml',
      code: `mcp_servers:\n  qweather:\n    url: "${url}"\n    protocol: stateless\n    headers:\n      X-API-Key: "${secret}"`,
    }
    case 'http': return {
      language: 'bash · API proxy',
      code: `curl -H "X-API-Key: ${token ?? 'YOUR_ACCESS_TOKEN'}" \\\n  "${origin || 'https://mcp.example.com'}/api/v7/weather/now?location=101010100"`,
    }
  }
}

export function ClientSnippets({ t, origin, token, includeHttp = true }: { t: Copy; origin: string; token?: string; includeHttp?: boolean }) {
  const [client, setClient] = useState<Client>('claude')
  const options: { value: Client; label: string }[] = [
    { value: 'claude', label: 'Claude Code' },
    { value: 'codex', label: 'Codex' },
    { value: 'vscode', label: 'VS Code' },
    { value: 'hermes', label: 'Hermes' },
    ...(includeHttp ? [{ value: 'http' as const, label: 'HTTP' }] : []),
  ]
  const { language, code } = snippet(client, origin, token)
  const hint = client === 'claude' && !token ? t.snippetOAuthHint
    : client === 'http' ? t.snippetHttpHint
    : token ? t.snippetTokenHint : t.snippetEnvHint
  return <div className="snippets">
    <div className="snippets-tabs"><Segmented label={t.clientSetup} size="sm" options={options} value={client} onChange={setClient} /></div>
    <div className="snippet-swap" key={client}>
      <CodeBlock t={t} language={language} value={code} />
      <div className="snippet-foot">
        <p className="field-hint">{hint}</p>
        <OutsideLink href={docs[client]}>{t.documentation}</OutsideLink>
      </div>
    </div>
  </div>
}
