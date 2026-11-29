import type { McpServer } from '@modelcontextprotocol/server'
import { memorySkillFiles, SkillsExtension } from '@modelcontextprotocol/server/ext/skills'
import type { SkillCatalog } from '@modelcontextprotocol/server/ext/skills'
import skillText from '../../public/skills/qweather/SKILL.md?raw'

const files = memorySkillFiles({ 'qweather/SKILL.md': skillText })
const catalogs = new Map<number, Promise<SkillCatalog>>()

export async function registerQWeatherSkill(server: McpServer, modern: boolean, resourceTtlMs: number) {
  const ttlMs = modern ? resourceTtlMs : 0
  let catalog = catalogs.get(ttlMs)
  if (!catalog) {
    catalog = SkillsExtension.load(files, { strict: true, cacheHint: { ttlMs } })
    catalogs.set(ttlMs, catalog)
  }
  const skills = await catalog
  if (modern) {
    skills.attach(server)
    return
  }

  const [skill] = skills.entries
  if (!skill) throw new Error('The QWeather skill is missing from the catalog.')
  const { uri, frontmatter: { name, description } } = skill
  const mimeType = 'text/markdown'
  server.registerResource(name, uri, { title: 'QWeather workflow', description, mimeType }, () => ({
    contents: [{ uri, mimeType, text: skillText }],
  }))
}
