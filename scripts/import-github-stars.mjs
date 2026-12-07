#!/usr/bin/env node
/**
 * GitHub Stars 精选入库与增量同步脚本（Channing Studio）
 *
 * 默认以 --dry-run 只读预览运行，写入完全幂等。
 * 对远程 D1 执行 --target remote --apply 时，强制先通过 `wrangler d1 export`
 * 导出备份到本地未追踪临时目录，备份失败则立即中止。
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
export const REPO_ROOT = path.resolve(__dirname, '..')
export const DEFAULT_DATA_PATH = path.join(REPO_ROOT, 'data', 'github-stars-curated.json')
export const DEFAULT_MAIN_WORKTREE_CONFIG =
  '/Volumes/Storage/ai/30-projects/channing-studio/wrangler.local.toml'
export const DEFAULT_BACKUP_DIR = path.join(REPO_ROOT, '.wrangler', 'backups')

export const VALID_SCOPES = new Set(['all', 'tools', 'library'])
export const VALID_TARGETS = new Set(['local', 'remote'])
export const VALID_PUBLISH_TIERS = new Set(['top', 'all', 'draft'])
export const VALID_TOOL_TYPES = new Set(['url', 'repo', 'mac-app', 'other'])

export const MAINSTREAM_BLACKLIST_REPOS = new Set([
  'n8n-io/n8n',
  'zie619/n8n-workflows',
  'czlonkowski/n8n-mcp',
  'langgenius/dify',
  'coze-dev/coze-studio',
  '1panel-dev/maxkb',
  'langchain-ai/langchain',
  'stackblitz-labs/bolt.diy',
  'automatic1111/stable-diffusion-webui',
  'lllyasviel/fooocus',
  'patrickjs/awesome-cursorrules',
  'hangwin/mcp-chrome',
  'richards199999/thinking-claude',
  'dair-ai/prompt-engineering-guide',
  'hexojs/hexo',
  '2dust/v2rayn',
  'clash-verge-rev/clash-verge-rev',
  'chatanywhere/gpt_api_free',
  'decolua/9router',
  'wei-shaw/sub2api',
  'anduin2017/howtocook',
  'microsoft/powertoys',
  'joeseesun/qiaomu-blog-opensource',
])

export const MAINSTREAM_BLACKLIST_PATTERNS = [
  { id: 'n8n', pattern: /(^|[-_/])n8n($|[-_/])/i, reason: 'blacklisted_non_mainstream:n8n' },
  { id: 'dify', pattern: /(^|[-_/])dify($|[-_/])/i, reason: 'blacklisted_non_mainstream:dify' },
  {
    id: 'coze-studio',
    pattern: /(^|[-_/])coze-studio($|[-_/])/i,
    reason: 'blacklisted_non_mainstream:coze-studio',
  },
  { id: 'maxkb', pattern: /(^|[-_/])maxkb($|[-_/])/i, reason: 'blacklisted_non_mainstream:maxkb' },
  {
    id: 'langchain',
    pattern: /(^|[-_/])langchain($|[-_/])/i,
    reason: 'blacklisted_non_mainstream:langchain',
  },
  { id: 'v2ray', pattern: /(^|[-_/])v2ray/i, reason: 'blacklisted_proxy:v2ray' },
  {
    id: 'clash-verge',
    pattern: /(^|[-_/])clash-verge/i,
    reason: 'blacklisted_proxy:clash-verge',
  },
]

export const OFFICIAL_ORG_ALLOWLIST = new Set([
  'cloudflare',
  'anthropics',
  'google-gemini',
  'github',
  'obsidianmd',
  'spring-projects',
  'deepseek-ai',
  'vercel-labs',
  'chromedevtools',
  'larksuite',
])

export const PROXY_HIDE_PATTERNS = [
  /github\.com\/2dust\/v2rayn(\/|$)/i,
  /(^|[-_/.])v2rayn?($|[-_/.])/i,
]

export function isStrictHttpsUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false
  try {
    const u = new URL(value.trim())
    return u.protocol === 'https:' && !u.username && !u.password && Boolean(u.hostname)
  } catch {
    return false
  }
}

export function isHttpOrHttpsUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false
  try {
    const u = new URL(value.trim())
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && Boolean(u.hostname)
  } catch {
    return false
  }
}

export function canonicalizeSourceUrl(value) {
  if (!value) return null
  if (!isHttpOrHttpsUrl(value)) return null
  const u = new URL(value.trim())
  u.hash = ''
  for (const key of [...u.searchParams.keys()]) {
    if (/^utm_|^(fbclid|gclid)$/i.test(key)) u.searchParams.delete(key)
  }
  u.searchParams.sort()
  return u.toString()
}

export function normalizeUrlForDedupe(value) {
  if (!value || !isHttpOrHttpsUrl(value)) return null
  const u = new URL(value.trim())
  u.hash = ''
  for (const key of [...u.searchParams.keys()]) {
    if (/^utm_|^(fbclid|gclid)$/i.test(key)) u.searchParams.delete(key)
  }
  u.searchParams.sort()
  const host = u.hostname.toLowerCase().replace(/^www\./, '')
  let pathname = u.pathname.replace(/\/+$/, '')

  if (host === 'github.com') {
    const parts = pathname.split('/').filter(Boolean)
    if (parts.length >= 2) {
      const owner = parts[0].toLowerCase()
      const repo = parts[1].replace(/\.git$/i, '').toLowerCase()
      // Normalize repo root and default branch tree links (e.g. /owner/repo/tree/main)
      if (
        parts.length === 2 ||
        (parts.length === 4 && parts[2].toLowerCase() === 'tree' && /^(main|master)$/i.test(parts[3]))
      ) {
        pathname = `/${owner}/${repo}`
      } else {
        pathname = `/${[owner, repo, ...parts.slice(2)].join('/')}`
      }
    }
  }

  const query = u.searchParams.toString()
  return `${u.protocol}//${host}${pathname}${query ? `?${query}` : ''}`
}

export function deterministicNoteId(fullName) {
  const hash = createHash('sha256')
    .update(`github-star-library:${String(fullName).trim().toLowerCase()}`)
    .digest('hex')
    .slice(0, 16)
  return `gh-star-${hash}`
}

export function evaluateGitHubRepo(repo, options = {}) {
  const {
    now = new Date(),
    maxAgeDays = 180,
    minStars = 1000,
    officialOrgMinStars = 500,
  } = options

  const reasons = []
  const fullName = String(repo?.full_name || '').trim()
  const lowerFullName = fullName.toLowerCase()
  const primaryUrl = repo?.html_url || repo?.url || repo?.source_url || ''

  if (!fullName || !fullName.includes('/')) {
    reasons.push('invalid_full_name')
  }

  if (!isStrictHttpsUrl(primaryUrl)) {
    reasons.push('invalid_url')
  }

  if (repo?.archived === true) {
    reasons.push('archived')
  }

  if (repo?.disabled === true) {
    reasons.push('disabled')
  }

  if (repo?.fork === true) {
    reasons.push('fork')
  }

  if (repo?.private === true) {
    reasons.push('private')
  }

  if (MAINSTREAM_BLACKLIST_REPOS.has(lowerFullName)) {
    reasons.push(`blacklisted_repo:${lowerFullName}`)
  } else {
    for (const rule of MAINSTREAM_BLACKLIST_PATTERNS) {
      if (rule.pattern.test(fullName) || rule.pattern.test(primaryUrl)) {
        reasons.push(rule.reason)
        break
      }
    }
  }

  const pushedAtMs = repo?.pushed_at ? Date.parse(repo.pushed_at) : Number.NaN
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(String(now))
  if (!Number.isFinite(pushedAtMs)) {
    reasons.push('missing_pushed_at')
  } else if (Number.isFinite(nowMs)) {
    const ageDays = (nowMs - pushedAtMs) / (1000 * 60 * 60 * 24)
    if (ageDays > maxAgeDays) {
      reasons.push(`stale_over_${maxAgeDays}_days`)
    }
  }

  const stars = Number(repo?.stargazers_count ?? 0)
  const owner = lowerFullName.split('/')[0] || ''
  const starThreshold = OFFICIAL_ORG_ALLOWLIST.has(owner) ? officialOrgMinStars : minStars
  if (!Number.isFinite(stars) || stars < starThreshold) {
    reasons.push(`below_min_stars:${starThreshold}`)
  }

  return {
    accepted: reasons.length === 0,
    reasons,
  }
}

export function validateCuratedDataset(dataset, options = {}) {
  const { activityCutoff = '2026-10-18', now = new Date('2026-12-07T23:59:59Z') } = options
  const errors = []
  const cutoffMs = Date.parse(`${activityCutoff}T00:00:00Z`)

  const tools = Array.isArray(dataset?.tools_curated) ? dataset.tools_curated : []
  const library = Array.isArray(dataset?.library_and_labs_curated)
    ? dataset.library_and_labs_curated
    : []

  const seenToolUrls = new Set()
  const seenLibUrls = new Set()
  const seenFullNames = new Set()

  for (const tool of tools) {
    const label = `tool:${tool.full_name || tool.name || 'unknown'}`
    if (!isStrictHttpsUrl(tool.url)) errors.push(`${label}: invalid url (${tool.url})`)
    if (!isStrictHttpsUrl(tool.repo_url)) errors.push(`${label}: invalid repo_url (${tool.repo_url})`)
    if (tool.homepage && !isStrictHttpsUrl(tool.homepage)) {
      errors.push(`${label}: invalid homepage (${tool.homepage})`)
    }
    if (!VALID_TOOL_TYPES.has(tool.type)) {
      errors.push(`${label}: invalid type (${tool.type})`)
    }
    if (!Array.isArray(tool.tags) || tool.tags.length === 0 || tool.tags.length > 10) {
      errors.push(`${label}: tags must have 1..10 items`)
    }
    const pushedMs = Date.parse(tool.pushed_at || '')
    if (!Number.isFinite(pushedMs) || pushedMs < cutoffMs) {
      errors.push(`${label}: pushed_at before cutoff (${tool.pushed_at})`)
    }
    const evalResult = evaluateGitHubRepo(
      {
        full_name: tool.full_name,
        html_url: tool.repo_url,
        stargazers_count: tool.stargazers_count,
        pushed_at: tool.pushed_at,
        archived: tool.archived ?? false,
        fork: tool.fork ?? false,
      },
      { now, maxAgeDays: 180 },
    )
    if (!evalResult.accepted) {
      errors.push(`${label}: failed repo policy (${evalResult.reasons.join(', ')})`)
    }
    const normUrl = normalizeUrlForDedupe(tool.url)
    if (!normUrl) {
      errors.push(`${label}: could not normalize url`)
    } else if (seenToolUrls.has(normUrl)) {
      errors.push(`${label}: duplicate tool url (${normUrl})`)
    } else {
      seenToolUrls.add(normUrl)
    }
    const key = String(tool.full_name || '').toLowerCase()
    if (seenFullNames.has(key)) {
      errors.push(`${label}: duplicate full_name across dataset`)
    }
    seenFullNames.add(key)
  }

  for (const item of library) {
    const label = `library:${item.full_name || item.title || 'unknown'}`
    if (!isStrictHttpsUrl(item.source_url)) {
      errors.push(`${label}: invalid source_url (${item.source_url})`)
    }
    if (item.homepage && !isStrictHttpsUrl(item.homepage)) {
      errors.push(`${label}: invalid homepage (${item.homepage})`)
    }
    if (!Array.isArray(item.topics) || item.topics.length === 0 || item.topics.length > 12) {
      errors.push(`${label}: topics must have 1..12 items`)
    }
    const pushedMs = Date.parse(item.pushed_at || '')
    if (!Number.isFinite(pushedMs) || pushedMs < cutoffMs) {
      errors.push(`${label}: pushed_at before cutoff (${item.pushed_at})`)
    }
    const evalResult = evaluateGitHubRepo(
      {
        full_name: item.full_name,
        html_url: item.source_url,
        stargazers_count: item.stargazers_count,
        pushed_at: item.pushed_at,
        archived: item.archived ?? false,
        fork: item.fork ?? false,
      },
      { now, maxAgeDays: 180 },
    )
    if (!evalResult.accepted) {
      errors.push(`${label}: failed repo policy (${evalResult.reasons.join(', ')})`)
    }
    const normUrl = normalizeUrlForDedupe(item.source_url)
    if (!normUrl) {
      errors.push(`${label}: could not normalize source_url`)
    } else if (seenLibUrls.has(normUrl)) {
      errors.push(`${label}: duplicate library url (${normUrl})`)
    } else {
      seenLibUrls.add(normUrl)
    }
    const key = String(item.full_name || '').toLowerCase()
    if (seenFullNames.has(key)) {
      errors.push(`${label}: duplicate full_name across dataset`)
    }
    seenFullNames.add(key)
  }

  return {
    valid: errors.length === 0,
    errors,
    counts: {
      tools: tools.length,
      library: library.length,
      total: tools.length + library.length,
    },
  }
}

export function resolveWranglerConfig(explicitConfig, cwd = REPO_ROOT) {
  if (explicitConfig) {
    const resolved = path.resolve(cwd, explicitConfig)
    if (!fs.existsSync(resolved)) {
      throw new Error(`指定的 wrangler 配置文件不存在: ${resolved}`)
    }
    return resolved
  }

  const candidates = [
    process.env.CF_CONFIG_PATH ? path.resolve(cwd, process.env.CF_CONFIG_PATH) : null,
    path.join(cwd, 'wrangler.local.toml'),
    DEFAULT_MAIN_WORKTREE_CONFIG,
    path.join(cwd, 'wrangler.toml'),
  ].filter(Boolean)

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }

  throw new Error(
    `未找到 wrangler 配置文件，请通过 --config 指定（已探测: ${candidates.join(', ')}）`,
  )
}

export function extractD1DatabaseName(configPath) {
  const content = fs.readFileSync(configPath, 'utf8')
  const blocks = content.split(/\[\[d1_databases\]\]/)
  let fallbackName = null
  for (let i = 1; i < blocks.length; i += 1) {
    const block = blocks[i].split(/\n\s*\[/)[0]
    const bindingMatch = block.match(/^\s*binding\s*=\s*"([^"]+)"/m)
    const dbNameMatch = block.match(/^\s*database_name\s*=\s*"([^"]+)"/m)
    if (dbNameMatch) {
      if (bindingMatch && bindingMatch[1] === 'DB') {
        return dbNameMatch[1]
      }
      if (!fallbackName) fallbackName = dbNameMatch[1]
    }
  }
  return fallbackName || 'DB'
}

export function buildToolPublishedPayload(tool) {
  const tagsJson =
    typeof tool.tags === 'string'
      ? tool.tags
      : JSON.stringify(Array.isArray(tool.tags) ? tool.tags : [])
  return JSON.stringify({
    name: tool.name,
    url: tool.url ?? null,
    type: tool.type ?? 'repo',
    description: tool.description ?? null,
    tags: tagsJson,
    icon: tool.icon ?? null,
    is_pinned: Number(tool.is_pinned ?? 0),
    sort_order: Number(tool.sort_order ?? 0),
  })
}

function buildLibraryNoteContent(item) {
  const lines = [
    item.summary || '',
    '',
    `- **仓库**：[${item.full_name}](${item.source_url})`,
    `- **分类**：${item.category || '未分类'}`,
    `- **热度与维护**：${Number(item.stargazers_count || 0).toLocaleString('en-US')} Stars · 最近更新 ${(item.pushed_at || '').slice(0, 10)}${item.language ? ` · ${item.language}` : ''}${item.license ? ` · ${item.license}` : ''}`,
  ]
  if (item.homepage && isStrictHttpsUrl(item.homepage)) {
    lines.push(`- **官网**：${item.homepage}`)
  }
  if (item.saved_reason) {
    lines.push('', '## 收录理由', '', item.saved_reason)
  }
  if (item.labs_reference_idea) {
    lines.push('', '## /labs 实验启发', '', item.labs_reference_idea)
  }
  return lines.join('\n').trim()
}

function collectCandidateUrls(item) {
  const rawUrls = [
    item.url,
    item.repo_url,
    item.source_url,
    item.homepage,
    item.existing_studio_ref?.existing_url,
  ].filter(Boolean)
  const normalized = new Set()
  for (const u of rawUrls) {
    const n = normalizeUrlForDedupe(u)
    if (n) normalized.add(n)
  }
  return normalized
}

export function readSqliteState(db) {
  const tools = db
    .prepare(
      'SELECT id, name, url, type, description, tags, icon, is_pinned, sort_order, is_hidden, published_payload FROM tools ORDER BY id ASC',
    )
    .all()
  const projects = db
    .prepare("SELECT id, title, description, status FROM projects WHERE status != 'archived' ORDER BY id ASC")
    .all()
  const notes = db
    .prepare(
      `SELECT n.id, n.title, n.content, n.source_url, n.archived,
              m.content_type, m.display_title, m.summary, m.saved_reason, m.topics_json,
              m.submitted_by, m.source_status, m.canonical_source
       FROM notes n
       LEFT JOIN library_metadata m ON m.kind = 'note' AND m.item_id = n.id
       WHERE n.archived = 0`,
    )
    .all()
  const projectLinks = db
    .prepare("SELECT project_id, kind, target_id FROM project_links WHERE kind = 'note'")
    .all()

  return {
    tools: tools.map((r) => ({ ...r })),
    projects: projects.map((r) => ({ ...r })),
    notes: notes.map((r) => ({ ...r })),
    projectLinks: projectLinks.map((r) => ({ ...r })),
  }
}

export function planImport(state, dataset, options = {}) {
  const {
    scope = 'all',
    publishTier = 'top',
    hideProxy = false,
  } = options

  const includeTools = scope === 'all' || scope === 'tools'
  const includeLibrary = scope === 'all' || scope === 'library'

  const toolInserts = []
  const toolUpdates = []
  const toolUnchanged = []
  const proxyHides = []

  // Index existing tools by normalized URL
  const existingToolsByUrl = new Map()
  for (const row of state.tools || []) {
    const norm = normalizeUrlForDedupe(row.url)
    if (norm && !existingToolsByUrl.has(norm)) {
      existingToolsByUrl.set(norm, row)
    }
  }

  if (includeTools) {
    const curatedTools = Array.isArray(dataset?.tools_curated) ? dataset.tools_curated : []
    for (const item of curatedTools) {
      const payload = item.studio_tool_payload || {}
      const desiredName = String(payload.name || item.name).trim()
      const desiredUrl = String(payload.url || item.url).trim()
      const desiredType = VALID_TOOL_TYPES.has(payload.type || item.type)
        ? payload.type || item.type
        : 'repo'
      const desiredDescription = String(payload.description || item.description || '').trim()
      const desiredTagsArr = Array.isArray(payload.tags)
        ? payload.tags.slice(0, 10)
        : Array.isArray(item.tags)
          ? item.tags.slice(0, 10)
          : []
      const desiredTagsJson = JSON.stringify(desiredTagsArr)
      const desiredIcon = payload.icon ?? null
      const desiredPinned = Number(payload.is_pinned ?? item.is_pinned_recommended ?? 0)
      const desiredSortOrder = Number(payload.sort_order ?? item.sort_order ?? 0)

      // Match existing tool via any of its normalized URLs (url / repo_url / homepage / existing_url)
      let existing = null
      for (const candidateUrl of collectCandidateUrls(item)) {
        if (existingToolsByUrl.has(candidateUrl)) {
          existing = existingToolsByUrl.get(candidateUrl)
          break
        }
      }

      const tier = item.publish_tier === 'top' ? 'top' : 'draft'
      let shouldPublish = false
      if (publishTier === 'all') {
        shouldPublish = true
      } else if (publishTier === 'top') {
        shouldPublish = tier === 'top'
      } else {
        // draft mode: keep already-public items public, new/draft items remain hidden
        shouldPublish = Boolean(existing && Number(existing.is_hidden) === 0 && existing.published_payload)
      }

      const desiredHidden = shouldPublish ? 0 : 1
      const desiredPublishedPayload = shouldPublish
        ? buildToolPublishedPayload({
            name: desiredName,
            url: desiredUrl,
            type: desiredType,
            description: desiredDescription,
            tags: desiredTagsJson,
            icon: desiredIcon,
            is_pinned: desiredPinned,
            sort_order: desiredSortOrder,
          })
        : existing?.published_payload ?? null

      if (!existing) {
        toolInserts.push({
          full_name: item.full_name,
          publish_tier: tier,
          name: desiredName,
          url: desiredUrl,
          type: desiredType,
          description: desiredDescription,
          tags: desiredTagsJson,
          icon: desiredIcon,
          is_pinned: desiredPinned,
          sort_order: desiredSortOrder,
          is_hidden: desiredHidden,
          published_payload: desiredPublishedPayload,
        })
      } else {
        const same =
          existing.name === desiredName &&
          existing.url === desiredUrl &&
          existing.type === desiredType &&
          (existing.description ?? '') === desiredDescription &&
          (existing.tags ?? null) === desiredTagsJson &&
          (existing.icon ?? null) === desiredIcon &&
          Number(existing.is_pinned ?? 0) === desiredPinned &&
          Number(existing.sort_order ?? 0) === desiredSortOrder &&
          Number(existing.is_hidden ?? 1) === desiredHidden &&
          (existing.published_payload ?? null) === desiredPublishedPayload

        if (same) {
          toolUnchanged.push({ id: existing.id, full_name: item.full_name, name: desiredName })
        } else {
          const upgradedFromDraft = Number(existing.is_hidden ?? 1) === 1 && desiredHidden === 0
          toolUpdates.push({
            id: existing.id,
            full_name: item.full_name,
            publish_tier: tier,
            upgraded_from_draft: upgradedFromDraft,
            name: desiredName,
            url: desiredUrl,
            type: desiredType,
            description: desiredDescription,
            tags: desiredTagsJson,
            icon: desiredIcon,
            is_pinned: desiredPinned,
            sort_order: desiredSortOrder,
            is_hidden: desiredHidden,
            published_payload: desiredPublishedPayload,
          })
        }
      }
    }
  }

  if (hideProxy) {
    for (const row of state.tools || []) {
      const hay = `${row.name || ''} ${row.url || ''}`
      const isProxy = PROXY_HIDE_PATTERNS.some((re) => re.test(hay))
      if (isProxy && Number(row.is_hidden ?? 0) === 0) {
        proxyHides.push({ id: row.id, name: row.name, url: row.url })
      }
    }
  }

  // Library collections & notes
  const collectionInserts = []
  const collectionReused = []
  const noteInserts = []
  const noteUpdates = []
  const noteUnchanged = []
  const linkInserts = []

  if (includeLibrary) {
    const existingProjectsByTitle = new Map()
    const existingProjectsById = new Map()
    for (const p of state.projects || []) {
      existingProjectsByTitle.set(String(p.title || '').trim().toLowerCase(), p)
      existingProjectsById.set(p.id, p)
    }

    const declaredCollections = Array.isArray(dataset?.library_collections)
      ? [...dataset.library_collections]
      : []

    // Ensure every suggested_collection referenced by library items is declared
    const declaredTitles = new Set(
      declaredCollections.map((c) => String(c.title || '').trim().toLowerCase()),
    )
    for (const item of dataset?.library_and_labs_curated || []) {
      const title = String(item.suggested_collection || '').trim()
      if (title && !declaredTitles.has(title.toLowerCase())) {
        declaredTitles.add(title.toLowerCase())
        const slug = createHash('sha256').update(title.toLowerCase()).digest('hex').slice(0, 12)
        declaredCollections.push({
          id: `col-gh-${slug}`,
          title,
          description: `GitHub Stars 精选主题资料集：${title}`,
          status: 'active',
        })
      }
    }

    const resolvedCollectionIdByTitle = new Map()
    for (const col of declaredCollections) {
      const normTitle = String(col.title || '').trim().toLowerCase()
      const existing = existingProjectsByTitle.get(normTitle) || existingProjectsById.get(col.id)
      if (existing) {
        resolvedCollectionIdByTitle.set(normTitle, existing.id)
        collectionReused.push({ id: existing.id, title: existing.title })
      } else {
        resolvedCollectionIdByTitle.set(normTitle, col.id)
        collectionInserts.push({
          id: col.id,
          title: col.title,
          description: col.description || '',
          next_action: '',
          status: 'active',
        })
      }
    }

    const existingNotesByUrl = new Map()
    const existingNotesByTitle = new Map()
    const existingNotesById = new Map()
    for (const n of state.notes || []) {
      existingNotesById.set(n.id, n)
      const normTitle = String(n.title || '').trim().toLowerCase()
      if (normTitle && !existingNotesByTitle.has(normTitle)) {
        existingNotesByTitle.set(normTitle, n)
      }
      for (const u of [n.source_url, n.canonical_source]) {
        const norm = normalizeUrlForDedupe(u)
        if (norm && !existingNotesByUrl.has(norm)) {
          existingNotesByUrl.set(norm, n)
        }
      }
    }

    const existingLinkSet = new Set(
      (state.projectLinks || []).map((l) => `${l.project_id}::${l.kind}::${l.target_id}`),
    )

    for (const item of dataset?.library_and_labs_curated || []) {
      const payload = item.library_capture_payload || {}
      const desiredTitle = String(payload.title || item.title).trim().slice(0, 200)
      const desiredSourceUrl = String(payload.source_url || item.source_url).trim()
      const desiredCanonical = canonicalizeSourceUrl(desiredSourceUrl)
      const desiredSummary = String(payload.summary || item.summary || '').trim().slice(0, 1000)
      const desiredReason = String(payload.saved_reason || item.saved_reason || '')
        .trim()
        .slice(0, 2000)
      const desiredTopicsArr = Array.isArray(payload.topics)
        ? payload.topics.slice(0, 12)
        : Array.isArray(item.topics)
          ? item.topics.slice(0, 12)
          : []
      const desiredTopicsJson = JSON.stringify(desiredTopicsArr)
      const desiredContent = buildLibraryNoteContent(item)
      const desiredId = deterministicNoteId(item.full_name || desiredSourceUrl)

      let existing = existingNotesById.get(desiredId) || null
      if (!existing) {
        for (const u of collectCandidateUrls(item)) {
          if (existingNotesByUrl.has(u)) {
            existing = existingNotesByUrl.get(u)
            break
          }
        }
      }
      if (!existing) {
        existing = existingNotesByTitle.get(desiredTitle.toLowerCase()) || null
      }

      const noteId = existing ? existing.id : desiredId

      if (!existing) {
        noteInserts.push({
          id: noteId,
          full_name: item.full_name,
          title: desiredTitle,
          content: desiredContent,
          source_url: desiredSourceUrl,
          content_type: 'article',
          summary: desiredSummary,
          saved_reason: desiredReason,
          topics_json: desiredTopicsJson,
          submitted_by: 'agent',
          source_status: 'available',
          canonical_source: desiredCanonical,
        })
      } else {
        const same =
          existing.title === desiredTitle &&
          existing.content === desiredContent &&
          (existing.source_url ?? null) === desiredSourceUrl &&
          (existing.content_type || '') === 'article' &&
          (existing.summary || '') === desiredSummary &&
          (existing.saved_reason || '') === desiredReason &&
          (existing.topics_json || '[]') === desiredTopicsJson &&
          (existing.submitted_by || 'unknown') === 'agent' &&
          (existing.source_status || 'unknown') === 'available' &&
          (existing.canonical_source ?? null) === desiredCanonical

        if (same) {
          noteUnchanged.push({ id: noteId, full_name: item.full_name, title: desiredTitle })
        } else {
          noteUpdates.push({
            id: noteId,
            full_name: item.full_name,
            title: desiredTitle,
            content: desiredContent,
            source_url: desiredSourceUrl,
            content_type: 'article',
            summary: desiredSummary,
            saved_reason: desiredReason,
            topics_json: desiredTopicsJson,
            submitted_by: 'agent',
            source_status: 'available',
            canonical_source: desiredCanonical,
          })
        }
      }

      const colTitleKey = String(item.suggested_collection || '').trim().toLowerCase()
      const collectionId = resolvedCollectionIdByTitle.get(colTitleKey)
      if (collectionId) {
        const linkKey = `${collectionId}::note::${noteId}`
        if (!existingLinkSet.has(linkKey)) {
          existingLinkSet.add(linkKey)
          linkInserts.push({
            project_id: collectionId,
            kind: 'note',
            target_id: noteId,
            collection_title: item.suggested_collection,
            full_name: item.full_name,
          })
        }
      }
    }
  }

  return {
    options: { scope, publishTier, hideProxy },
    toolInserts,
    toolUpdates,
    toolUnchanged,
    proxyHides,
    collectionInserts,
    collectionReused,
    noteInserts,
    noteUpdates,
    noteUnchanged,
    linkInserts,
    summary: {
      tools_to_insert: toolInserts.length,
      tools_to_update: toolUpdates.length,
      tools_unchanged: toolUnchanged.length,
      tools_upgraded_from_draft: toolUpdates.filter((t) => t.upgraded_from_draft).length,
      proxy_tools_to_hide: proxyHides.length,
      collections_to_create: collectionInserts.length,
      collections_reused: collectionReused.length,
      notes_to_insert: noteInserts.length,
      notes_to_update: noteUpdates.length,
      notes_unchanged: noteUnchanged.length,
      collection_links_to_insert: linkInserts.length,
    },
  }
}

export function sqlQuote(value) {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'NULL'
    return String(value)
  }
  return `'${String(value).replace(/'/g, "''")}'`
}

export function buildSqlStatements(plan) {
  const statements = []

  for (const t of plan.toolInserts) {
    statements.push(
      `INSERT INTO tools (name, url, type, description, tags, icon, is_pinned, sort_order, is_hidden, published_payload) VALUES (${sqlQuote(t.name)}, ${sqlQuote(t.url)}, ${sqlQuote(t.type)}, ${sqlQuote(t.description)}, ${sqlQuote(t.tags)}, ${sqlQuote(t.icon)}, ${sqlQuote(t.is_pinned)}, ${sqlQuote(t.sort_order)}, ${sqlQuote(t.is_hidden)}, ${sqlQuote(t.published_payload)});`,
    )
  }

  for (const t of plan.toolUpdates) {
    statements.push(
      `UPDATE tools SET name = ${sqlQuote(t.name)}, url = ${sqlQuote(t.url)}, type = ${sqlQuote(t.type)}, description = ${sqlQuote(t.description)}, tags = ${sqlQuote(t.tags)}, icon = ${sqlQuote(t.icon)}, is_pinned = ${sqlQuote(t.is_pinned)}, sort_order = ${sqlQuote(t.sort_order)}, is_hidden = ${sqlQuote(t.is_hidden)}, published_payload = ${sqlQuote(t.published_payload)}, updated_at = strftime('%s', 'now') WHERE id = ${sqlQuote(t.id)};`,
    )
  }

  for (const p of plan.proxyHides) {
    statements.push(
      `UPDATE tools SET is_hidden = 1, updated_at = strftime('%s', 'now') WHERE id = ${sqlQuote(p.id)};`,
    )
  }

  for (const c of plan.collectionInserts) {
    statements.push(
      `INSERT OR IGNORE INTO projects (id, title, description, next_action, status) VALUES (${sqlQuote(c.id)}, ${sqlQuote(c.title)}, ${sqlQuote(c.description)}, ${sqlQuote(c.next_action)}, ${sqlQuote(c.status)});`,
    )
  }

  for (const n of plan.noteInserts) {
    statements.push(
      `INSERT OR IGNORE INTO notes (id, title, content, source_url, archived) VALUES (${sqlQuote(n.id)}, ${sqlQuote(n.title)}, ${sqlQuote(n.content)}, ${sqlQuote(n.source_url)}, 0);`,
    )
    statements.push(
      `INSERT INTO library_metadata (kind, item_id, content_type, display_title, summary, saved_reason, topics_json, submitted_by, source_status, canonical_source) VALUES ('note', ${sqlQuote(n.id)}, ${sqlQuote(n.content_type)}, '', ${sqlQuote(n.summary)}, ${sqlQuote(n.saved_reason)}, ${sqlQuote(n.topics_json)}, ${sqlQuote(n.submitted_by)}, ${sqlQuote(n.source_status)}, ${sqlQuote(n.canonical_source)}) ON CONFLICT(kind, item_id) DO UPDATE SET content_type = excluded.content_type, display_title = excluded.display_title, summary = excluded.summary, saved_reason = excluded.saved_reason, topics_json = excluded.topics_json, submitted_by = excluded.submitted_by, source_status = excluded.source_status, canonical_source = excluded.canonical_source;`,
    )
  }

  for (const n of plan.noteUpdates) {
    statements.push(
      `UPDATE notes SET title = ${sqlQuote(n.title)}, content = ${sqlQuote(n.content)}, source_url = ${sqlQuote(n.source_url)}, updated_at = strftime('%s', 'now') WHERE id = ${sqlQuote(n.id)};`,
    )
    statements.push(
      `INSERT INTO library_metadata (kind, item_id, content_type, display_title, summary, saved_reason, topics_json, submitted_by, source_status, canonical_source) VALUES ('note', ${sqlQuote(n.id)}, ${sqlQuote(n.content_type)}, '', ${sqlQuote(n.summary)}, ${sqlQuote(n.saved_reason)}, ${sqlQuote(n.topics_json)}, ${sqlQuote(n.submitted_by)}, ${sqlQuote(n.source_status)}, ${sqlQuote(n.canonical_source)}) ON CONFLICT(kind, item_id) DO UPDATE SET content_type = excluded.content_type, display_title = excluded.display_title, summary = excluded.summary, saved_reason = excluded.saved_reason, topics_json = excluded.topics_json, submitted_by = excluded.submitted_by, source_status = excluded.source_status, canonical_source = excluded.canonical_source;`,
    )
  }

  for (const l of plan.linkInserts) {
    statements.push(
      `INSERT OR IGNORE INTO project_links (project_id, kind, target_id) VALUES (${sqlQuote(l.project_id)}, ${sqlQuote(l.kind)}, ${sqlQuote(l.target_id)});`,
    )
  }

  return statements
}

export function applyPlanToSqlite(db, plan) {
  const statements = buildSqlStatements(plan)
  if (statements.length === 0) {
    return { executed_statements: 0 }
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    for (const sql of statements) {
      db.exec(sql)
    }
    db.exec('COMMIT')
    return { executed_statements: statements.length }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function importCuratedToSqlite(db, dataset, options = {}) {
  const validation = validateCuratedDataset(dataset, {
    activityCutoff: options.activityCutoff || '2026-10-18',
    now: options.now || new Date('2026-12-07T23:59:59Z'),
  })
  if (!validation.valid) {
    throw new Error(`精选数据集校验失败:\n- ${validation.errors.join('\n- ')}`)
  }
  const state = readSqliteState(db)
  const plan = planImport(state, dataset, options)
  if (options.dryRun) {
    return { plan, applied: false, executed_statements: 0 }
  }
  const result = applyPlanToSqlite(db, plan)
  return { plan, applied: true, executed_statements: result.executed_statements }
}

function defaultExec(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    ...opts,
  })
}

export function runRemoteBackup({
  dbName,
  configPath,
  backupDir = DEFAULT_BACKUP_DIR,
  execFn = defaultExec,
}) {
  fs.mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const safeName = String(dbName || 'DB').replace(/[^A-Za-z0-9_-]/g, '_')
  const backupPath = path.join(backupDir, `backup-${safeName}-${stamp}.sql`)

  try {
    execFn('npx', [
      'wrangler',
      'd1',
      'export',
      dbName,
      '--remote',
      '--config',
      configPath,
      '--output',
      backupPath,
    ])
  } catch (error) {
    throw new Error(
      `远程 D1 强制备份失败，已中止写入（遵循 AGENTS.md 安全边界）: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  if (!fs.existsSync(backupPath)) {
    throw new Error(`远程 D1 备份文件未生成，已中止写入: ${backupPath}`)
  }
  const stats = fs.statSync(backupPath)
  if (stats.size <= 0) {
    throw new Error(`远程 D1 备份文件为空，已中止写入: ${backupPath}`)
  }

  return { backupPath, bytes: stats.size }
}

function queryWranglerD1Json({ dbName, configPath, target, sql, execFn = defaultExec }) {
  const targetFlag = target === 'remote' ? '--remote' : '--local'
  const stdout = execFn('npx', [
    'wrangler',
    'd1',
    'execute',
    dbName,
    targetFlag,
    '--config',
    configPath,
    '--json',
    '--command',
    sql,
  ])
  const parsed = JSON.parse(stdout)
  const first = Array.isArray(parsed) ? parsed[0] : parsed
  return Array.isArray(first?.results) ? first.results : []
}

function readWranglerD1State({ dbName, configPath, target, execFn = defaultExec }) {
  const tools = queryWranglerD1Json({
    dbName,
    configPath,
    target,
    sql: 'SELECT id, name, url, type, description, tags, icon, is_pinned, sort_order, is_hidden, published_payload FROM tools ORDER BY id ASC;',
    execFn,
  })
  const projects = queryWranglerD1Json({
    dbName,
    configPath,
    target,
    sql: "SELECT id, title, description, status FROM projects WHERE status != 'archived' ORDER BY id ASC;",
    execFn,
  })
  const notes = queryWranglerD1Json({
    dbName,
    configPath,
    target,
    sql: "SELECT n.id, n.title, n.content, n.source_url, n.archived, m.content_type, m.display_title, m.summary, m.saved_reason, m.topics_json, m.submitted_by, m.source_status, m.canonical_source FROM notes n LEFT JOIN library_metadata m ON m.kind = 'note' AND m.item_id = n.id WHERE n.archived = 0;",
    execFn,
  })
  const projectLinks = queryWranglerD1Json({
    dbName,
    configPath,
    target,
    sql: "SELECT project_id, kind, target_id FROM project_links WHERE kind = 'note';",
    execFn,
  })
  return { tools, projects, notes, projectLinks }
}

function executeWranglerSqlFile({ dbName, configPath, target, statements, execFn = defaultExec }) {
  if (statements.length === 0) return { executed_statements: 0 }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'channing-stars-import-'))
  const sqlFile = path.join(tmpDir, 'import-github-stars.sql')
  try {
    fs.writeFileSync(sqlFile, `${statements.join('\n')}\n`, 'utf8')
    const targetFlag = target === 'remote' ? '--remote' : '--local'
    execFn('npx', [
      'wrangler',
      'd1',
      'execute',
      dbName,
      targetFlag,
      '--config',
      configPath,
      '--file',
      sqlFile,
    ])
    return { executed_statements: statements.length }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

export function fetchLiveGitHubStars({
  githubUser = 'JavaArthur',
  execFn = defaultExec,
  now = new Date(),
  maxAgeDays = 180,
  minStars = 1000,
  officialOrgMinStars = 500,
}) {
  const rawOutput = execFn('gh', [
    'api',
    '--paginate',
    '--slurp',
    `users/${githubUser}/starred?per_page=100`,
  ])
  const pages = JSON.parse(rawOutput)
  const repos = Array.isArray(pages) ? pages.flat() : []

  const accepted = []
  const rejected = []

  for (const repo of repos) {
    const check = evaluateGitHubRepo(repo, { now, maxAgeDays, minStars, officialOrgMinStars })
    if (check.accepted) {
      accepted.push(repo)
    } else {
      rejected.push({ full_name: repo?.full_name || 'unknown', reasons: check.reasons })
    }
  }

  return { total: repos.length, accepted, rejected }
}

export function mergeLiveStarsIntoDataset(dataset, liveAcceptedRepos) {
  const existingFullNames = new Set([
    ...(dataset.tools_curated || []).map((t) => String(t.full_name || '').toLowerCase()),
    ...(dataset.library_and_labs_curated || []).map((l) => String(l.full_name || '').toLowerCase()),
  ])
  const existingUrls = new Set([
    ...(dataset.tools_curated || []).map((t) => normalizeUrlForDedupe(t.url)),
    ...(dataset.library_and_labs_curated || []).map((l) => normalizeUrlForDedupe(l.source_url)),
  ])

  const addedTools = []
  let nextSort = 2000

  for (const repo of liveAcceptedRepos) {
    const fullName = String(repo.full_name || '').trim()
    const normUrl = normalizeUrlForDedupe(repo.html_url)
    if (
      !fullName ||
      !normUrl ||
      existingFullNames.has(fullName.toLowerCase()) ||
      existingUrls.has(normUrl)
    ) {
      continue
    }
    existingFullNames.add(fullName.toLowerCase())
    existingUrls.add(normUrl)

    const topics = Array.isArray(repo.topics)
      ? repo.topics.filter((t) => typeof t === 'string' && t.trim()).slice(0, 4)
      : []
    const tags = topics.length > 0 ? topics : ['GitHub Stars', repo.language || 'Open Source']
    const desc = String(repo.description || `${fullName} 开源项目`).trim().slice(0, 240)
    const homepage = isStrictHttpsUrl(repo.homepage) ? repo.homepage.trim() : null
    nextSort += 10

    addedTools.push({
      full_name: fullName,
      name: `${repo.name || fullName.split('/')[1]} · 开源工具`,
      type: 'repo',
      category: 'GitHub Stars 增量候选',
      description: desc,
      recommendation_reason: `增量同步自动筛选（${Number(repo.stargazers_count || 0).toLocaleString('en-US')} Stars，最近更新 ${(repo.pushed_at || '').slice(0, 10)}），默认以草稿入库待审校。`,
      tags,
      url: repo.html_url,
      repo_url: repo.html_url,
      homepage,
      stargazers_count: Number(repo.stargazers_count || 0),
      forks_count: Number(repo.forks_count || 0),
      language: repo.language || null,
      license: repo.license?.spdx_id || null,
      pushed_at: repo.pushed_at,
      archived: false,
      fork: false,
      is_pinned_recommended: 0,
      publish_tier: 'draft',
      sort_order: nextSort,
      studio_status: 'new',
      existing_studio_ref: null,
      studio_tool_payload: {
        name: `${repo.name || fullName.split('/')[1]} · 开源工具`,
        url: repo.html_url,
        type: 'repo',
        description: desc,
        tags,
        icon: null,
        is_pinned: 0,
        sort_order: nextSort,
      },
    })
  }

  return {
    dataset: {
      ...dataset,
      tools_curated: [...(dataset.tools_curated || []), ...addedTools],
    },
    addedTools,
  }
}

export function parseCliArgs(argv) {
  const opts = {
    dryRun: true,
    apply: false,
    target: 'local',
    config: null,
    database: null,
    data: DEFAULT_DATA_PATH,
    scope: 'all',
    publishTier: 'top',
    hideProxy: false,
    syncLive: false,
    githubUser: 'JavaArthur',
    backupDir: DEFAULT_BACKUP_DIR,
    sqlite: null,
    help: false,
  }

  let explicitDryRun = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    switch (arg) {
      case '--dry-run':
        explicitDryRun = true
        opts.dryRun = true
        opts.apply = false
        break
      case '--apply':
        if (!explicitDryRun) {
          opts.apply = true
          opts.dryRun = false
        }
        break
      case '--target':
        opts.target = argv[++i]
        break
      case '--config':
        opts.config = argv[++i]
        break
      case '--database':
        opts.database = argv[++i]
        break
      case '--data':
        opts.data = argv[++i]
        break
      case '--scope':
        opts.scope = argv[++i]
        break
      case '--publish-tier':
        opts.publishTier = argv[++i]
        break
      case '--hide-proxy':
        opts.hideProxy = true
        break
      case '--sync-live':
        opts.syncLive = true
        break
      case '--github-user':
        opts.githubUser = argv[++i]
        break
      case '--backup-dir':
        opts.backupDir = argv[++i]
        break
      case '--sqlite':
        opts.sqlite = argv[++i]
        break
      case '--help':
      case '-h':
        opts.help = true
        break
      default:
        throw new Error(`未知参数: ${arg}（使用 --help 查看用法）`)
    }
  }

  if (!VALID_TARGETS.has(opts.target)) {
    throw new Error(`--target 仅支持 local|remote，当前值: ${opts.target}`)
  }
  if (!VALID_SCOPES.has(opts.scope)) {
    throw new Error(`--scope 仅支持 all|tools|library，当前值: ${opts.scope}`)
  }
  if (!VALID_PUBLISH_TIERS.has(opts.publishTier)) {
    throw new Error(`--publish-tier 仅支持 top|all|draft，当前值: ${opts.publishTier}`)
  }

  return opts
}

function printHelp() {
  console.log(`用法: node scripts/import-github-stars.mjs [选项]

选项:
  --dry-run                  仅预览变更计划，不写入数据库（默认）
  --apply                    实际执行写入
  --target local|remote      目标 D1 环境（默认: local；remote --apply 强制先自动备份）
  --config <path>            指定 wrangler 配置文件（默认自动探测当前目录或主 worktree）
  --database <name>          覆盖 D1 database_name
  --data <path>              指定精选 JSON 路径（默认: data/github-stars-curated.json）
  --scope all|tools|library  导入范围（默认: all）
  --publish-tier top|all|draft
                             发布层级（默认: top；公开 Top 20 含 superpowers/Unlimited-OCR 升级）
  --hide-proxy               将 tools 表中的 v2rayN 等代理工具设为 is_hidden=1
  --sync-live                调用 gh api 拉取最新 stars 并按近 6 个月活跃 + 主流黑名单增量筛选
  --github-user <user>       --sync-live 拉取的 GitHub 用户名（默认: JavaArthur）
  --backup-dir <path>        远程备份 SQL 输出目录（默认: .wrangler/backups）
  --sqlite <path>            直接针对本地 SQLite 文件执行（便于离线演练）
  -h, --help                 显示帮助信息`)
}

export function runCli(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv)
  if (opts.help) {
    printHelp()
    return { exitCode: 0 }
  }

  const dataPath = path.resolve(process.cwd(), opts.data)
  let dataset = JSON.parse(fs.readFileSync(dataPath, 'utf8'))

  const validation = validateCuratedDataset(dataset)
  if (!validation.valid) {
    throw new Error(`精选数据集未通过合规校验:\n- ${validation.errors.join('\n- ')}`)
  }

  let liveSyncReport = null
  if (opts.syncLive) {
    const live = fetchLiveGitHubStars({ githubUser: opts.githubUser })
    const merged = mergeLiveStarsIntoDataset(dataset, live.accepted)
    dataset = merged.dataset
    liveSyncReport = {
      github_user: opts.githubUser,
      total_fetched: live.total,
      accepted_live: live.accepted.length,
      rejected_live: live.rejected.length,
      new_candidates_merged: merged.addedTools.length,
    }
  }

  // SQLite direct mode (local rehearsal)
  if (opts.sqlite) {
    const dbPath = path.resolve(process.cwd(), opts.sqlite)
    const db = new DatabaseSync(dbPath)
    try {
      const state = readSqliteState(db)
      const plan = planImport(state, dataset, {
        scope: opts.scope,
        publishTier: opts.publishTier,
        hideProxy: opts.hideProxy,
      })
      const appliedResult = opts.apply ? applyPlanToSqlite(db, plan) : { executed_statements: 0 }
      const output = {
        mode: opts.apply ? 'apply' : 'dry-run',
        engine: 'sqlite',
        sqlite_path: dbPath,
        options: plan.options,
        live_sync: liveSyncReport,
        summary: plan.summary,
        executed_statements: appliedResult.executed_statements,
      }
      console.log(JSON.stringify(output, null, 2))
      return { exitCode: 0, output }
    } finally {
      db.close()
    }
  }

  // Wrangler D1 mode
  const configPath = resolveWranglerConfig(opts.config)
  const dbName = opts.database || extractD1DatabaseName(configPath)

  const state = readWranglerD1State({ dbName, configPath, target: opts.target })
  const plan = planImport(state, dataset, {
    scope: opts.scope,
    publishTier: opts.publishTier,
    hideProxy: opts.hideProxy,
  })

  let backup = null
  let executedStatements = 0

  if (opts.apply) {
    if (opts.target === 'remote') {
      backup = runRemoteBackup({
        dbName,
        configPath,
        backupDir: path.resolve(process.cwd(), opts.backupDir),
      })
    }
    const statements = buildSqlStatements(plan)
    const execResult = executeWranglerSqlFile({
      dbName,
      configPath,
      target: opts.target,
      statements,
    })
    executedStatements = execResult.executed_statements
  }

  const output = {
    mode: opts.apply ? 'apply' : 'dry-run',
    engine: 'wrangler-d1',
    target: opts.target,
    config_path: configPath,
    database_name: dbName,
    backup,
    options: plan.options,
    live_sync: liveSyncReport,
    summary: plan.summary,
    executed_statements: executedStatements,
  }
  console.log(JSON.stringify(output, null, 2))
  return { exitCode: 0, output }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename
if (isMain) {
  try {
    runCli()
  } catch (error) {
    console.error('[import-github-stars] Error:', error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
