export type QualityDecision = 'allow' | 'quarantine' | 'reject'

export type QualityReasonCode =
  | 'EMPTY_OR_SYMBOL_ONLY'
  | 'TOO_SHORT_LOW_SIGNAL'
  | 'TEST_OR_PLACEHOLDER'
  | 'BOT_ROUTINE_LOG'
  | 'SCRAPE_FAILURE_OR_PAYWALL'
  | 'ERROR_OR_STATUS_FRAGMENT'
  | 'SOCIAL_NOISE_OR_CHECKIN'
  | 'INVALID_OR_UNSAFE_URL'
  | 'BARE_LINK_WITHOUT_CONTEXT'
  | 'DUPLICATE_SOURCE_URL'
  | 'DUPLICATE_TITLE_OR_FINGERPRINT'
  | 'EPHEMERAL_TODO_IN_LIBRARY'
  | 'LOW_METADATA_AGENT_DUMP'

export type QualityProtectionCode =
  | 'WHITELISTED_EXPLICIT'
  | 'MANUAL_BYPASS'
  | 'HAS_CODE_OR_COMMAND'
  | 'HAS_PRIMARY_SOURCE_URL'
  | 'HAS_STRUCTURED_TAKEAWAY'
  | 'JOURNAL_OR_DEVLOG'

export type QualityReasonSeverity = 'reject' | 'quarantine' | 'warn'

export interface QualityReason {
  code: QualityReasonCode
  severity: QualityReasonSeverity
  message: string
  evidence?: string
}

export interface QualityDuplicateMatch {
  kind: string
  id: string
  title: string
  href: string
  match_type: 'source_url' | 'fingerprint' | 'title'
}

export interface QualityDuplicateCandidate {
  kind: string
  id: string
  title: string
  content?: string | null
  summary?: string | null
  source_url?: string | null
  canonical_source?: string | null
  content_fingerprint?: string | null
  favorite?: boolean
  in_collection?: boolean
  submitted_by?: string
  created_at?: number
  topics?: string[]
}

export interface QualityGateConfig {
  enabled: boolean
  agentMode: 'strict' | 'quarantine_only'
  manualMode: 'warn' | 'strict'
  minChars: {
    note: number
    article: number
    prompt: number
    tool: number
    inbox: number
    artifact: number
    inspiration: number
  }
  blockBotRoutineLogs: boolean
  quarantineAggregatorDumps: boolean
  quarantineEphemeralTodos: boolean
  dedupeAllKinds: boolean
  blockPlaceholderDomains: boolean
  allowlistTopics: string[]
  allowlistTitlePrefixes: string[]
  allowlistDomains: string[]
  blockTitlePatterns: string[]
  whitelistedItems: string[]
}

export type QualityContentType =
  | 'note'
  | 'article'
  | 'tool'
  | 'prompt'
  | 'inbox'
  | 'artifact'
  | 'inspiration'
  | 'post'

export interface QualityEvaluationInput {
  type: QualityContentType
  kind?: string
  id?: string
  title: string
  content?: string | null
  summary?: string | null
  savedReason?: string | null
  sourceUrl?: string | null
  sourceStatus?: 'unknown' | 'available' | 'unavailable'
  topics?: string[]
  decisionQuestion?: string | null
  submittedBy?: 'agent' | 'manual' | 'unknown'
  bypassQualityGate?: boolean
  whitelisted?: boolean
  duplicateMatch?: QualityDuplicateMatch | null
}

export interface QualityEvaluation {
  decision: QualityDecision
  score: number
  reasons: QualityReason[]
  protections: QualityProtectionCode[]
  content_fingerprint: string
  canonical_source: string | null
  normalized_title: string
  duplicate_of?: QualityDuplicateMatch
}

export type QualityAssessment = QualityEvaluation

export const DEFAULT_QUALITY_GATE_CONFIG: QualityGateConfig = {
  enabled: true,
  agentMode: 'strict',
  manualMode: 'warn',
  minChars: {
    note: 30,
    article: 60,
    prompt: 20,
    tool: 4,
    inbox: 15,
    artifact: 20,
    inspiration: 10,
  },
  blockBotRoutineLogs: true,
  quarantineAggregatorDumps: true,
  quarantineEphemeralTodos: true,
  dedupeAllKinds: true,
  blockPlaceholderDomains: false,
  allowlistTopics: ['学习记录', '日复盘', 'devlog'],
  allowlistTitlePrefixes: ['[DevLog]'],
  allowlistDomains: [],
  blockTitlePatterns: [],
  whitelistedItems: [],
}

export const QUALITY_REASON_META: Record<
  QualityReasonCode,
  { label: string; description: string; confidence: 'high' | 'medium' | 'low' }
> = {
  BOT_ROUTINE_LOG: {
    label: 'Bot 巡检/空跑日志',
    description: '自动化每日巡检、空跑或弱证据汇报日志，不应混入长期知识库',
    confidence: 'high',
  },
  DUPLICATE_SOURCE_URL: {
    label: '重复来源链接',
    description: '同一规范化 URL 在活跃资料库中已存在，建议复用原条目',
    confidence: 'high',
  },
  DUPLICATE_TITLE_OR_FINGERPRINT: {
    label: '重复标题或正文副本',
    description: '跨通道双写或内容指纹与活跃条目完全一致',
    confidence: 'high',
  },
  TEST_OR_PLACEHOLDER: {
    label: '测试/冒烟/占位数据',
    description: '自动化验收残余或无实质内容的测试占位项',
    confidence: 'high',
  },
  SCRAPE_FAILURE_OR_PAYWALL: {
    label: '抓取失败/反爬/登录墙',
    description: '仅包含 403/404/验证码/登录墙或原文不可达且无有效摘录',
    confidence: 'high',
  },
  ERROR_OR_STATUS_FRAGMENT: {
    label: '裸报错/心跳状态片段',
    description: '纯报错堆栈或运行状态心跳，缺少复盘与分析结论',
    confidence: 'high',
  },
  EMPTY_OR_SYMBOL_ONLY: {
    label: '空壳或纯符号内容',
    description: '标题或正文缺少有效文字信息，仅有空白、符号或重复字符',
    confidence: 'high',
  },
  INVALID_OR_UNSAFE_URL: {
    label: '非法或危险链接',
    description: '非 HTTP(S)、包含凭据或指向本地/内网地址',
    confidence: 'high',
  },
  SOCIAL_NOISE_OR_CHECKIN: {
    label: '打卡/口水碎片',
    description: '仅含「打卡」「马住」「收藏」等无实质信息短语',
    confidence: 'high',
  },
  EPHEMERAL_TODO_IN_LIBRARY: {
    label: '过期/一次性临时待办',
    description: '日常待办或临时任务误入长期资料库',
    confidence: 'high',
  },
  LOW_METADATA_AGENT_DUMP: {
    label: '聚合池/无元数据裸灌',
    description: 'Agent 批量写入的无摘要、无标签选题池或二级聚合页碎片',
    confidence: 'medium',
  },
  BARE_LINK_WITHOUT_CONTEXT: {
    label: '无上下文裸链接',
    description: '非工具类型仅含链接且缺少标题语义与保存理由',
    confidence: 'medium',
  },
  TOO_SHORT_LOW_SIGNAL: {
    label: '有效信息过短',
    description: '有效字符数低于该内容类型阈值，且未命中代码/一手链接/复盘保护',
    confidence: 'low',
  },
}

const TRACKING_PARAM_RE =
  /^(utm_[a-z0-9_]+|fbclid|gclid|dclid|msclkid|yclid|spm|from|isappinstalled|s|t|ref_src|ref_url|igshid|si|feature)$/i

const PLACEHOLDER_HOSTS = new Set([
  'example.com',
  'www.example.com',
  'example.org',
  'www.example.org',
  'example.net',
  'www.example.net',
  'test.com',
  'www.test.com',
])

const AGGREGATOR_URL_PATTERNS = [
  /(^|\.)aihot\.news$/i,
  /(^|\.)tophub\.today$/i,
  /(^|\.)buzzing\.cc$/i,
]

const TITLE_PREFIX_STRIP_RE =
  /^(?:晨启\s*AI\s*成稿母本|跨平台成稿归档|成稿母本|长文池|选题池|资料池)\s*[｜|：:\-—]\s*/i

const GENERIC_TITLE_RE =
  /^(?:未命名|无标题|分享链接|网页链接|链接|文章|笔记|收藏|untitled|link|webpage|page|url)$/i

const EXPLICIT_SMOKE_RE =
  /(?:^MCP\s*(?:接入)?验收\b|Synthetic\s+MCP\s+workflow|\bsmoke[\s_-]*test\b)/i

const EXACT_PLACEHOLDER_TITLE_RE =
  /^(?:test|testing|demo|tmp|temp|foo|bar|baz|asdf|qwer|zxcv|123+|测试|测试一下|测试用|占位|草稿|无标题|untitled)$/i

const BOT_ROUTINE_TITLE_RE =
  /^(?:Bot\s*每日\s*X\s*学习|\d{4}-\d{2}-\d{2}\s*每日复盘\s*[·•\-\s]*X\s*持续学习|每日\s*Bot\s*复盘)/i

const BOT_EMPTY_RUN_PATTERNS = [
  /各域今日无/i,
  /未收藏新帖/i,
  /今日无新(?:帖|增|内容|发现)/i,
  /无新发现/i,
  /未命中高价值新帖/i,
  /0\s*条新增/i,
  /无可用新帖/i,
]

const BOT_PATROL_FINGERPRINTS = [
  /search_posts_all/i,
  /各域今日无/i,
  /未收藏新帖/i,
  /多为低曝光单帖/i,
  /弱证据/i,
  /熔断中/i,
  /HANDOFF\.md/i,
  /checkpoints\.sh/i,
  /每日\s*Bot\s*复盘/i,
  /(?:策|铸|翼|墨|映|衡)\s*[\/｜|、]\s*(?:策|铸|翼|墨|映|衡)/,
]

const SCRAPE_FAILURE_PATTERNS = [
  /\b403\s+Forbidden\b/i,
  /\b404\s+Not\s+Found\b/i,
  /\b502\s+Bad\s+Gateway\b/i,
  /\b503\s+Service\s+Unavailable\b/i,
  /\bAccess\s+Denied\b/i,
  /Just\s+a\s+moment\.{2,3}/i,
  /Enable\s+JavaScript\s+and\s+cookies/i,
  /Verify\s+you\s+are\s+human/i,
  /Cloudflare\s+Ray\s+ID/i,
  /人机验证/,
  /请输入验证码/,
  /请先登录后查看/,
  /登录后查看全文/,
  /页面不存在/,
  /该内容已被删除/,
  /当前环境异常/,
  /此内容因违规无法查看/,
  /\bcaptcha\b/i,
]

const RAW_ERROR_PATTERNS = [
  /\bError:\s*ECONNREFUSED\b/i,
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError):\s/i,
  /Traceback\s*\(most\s+recent\s+call\s+last\)/i,
  /\bUnhandledPromiseRejection/i,
  /^\s*at\s+\S+\s+\([^)]+:\d+:\d+\)\s*$/m,
  /\bHTTP\s+50[0234]\b/i,
  /^(?:cron\s+ok|heartbeat|healthcheck\s+ok|sync\s+succeeded|ping\s+ok|ok\s*200)$/i,
]

const ERROR_ANALYSIS_RE =
  /(?:原因|根因|解法|修复|排查|踩坑|结论|方案|复盘|解决|定位|说明|because|root\s+cause|fixed\s+by|workaround|solution|summary)/i

const SOCIAL_NOISE_TOKENS = new Set([
  '打卡',
  '已读',
  '已看',
  '马住',
  '先马',
  'mark',
  'mk',
  '收藏',
  '收藏一下',
  '转发',
  '转',
  '围观',
  '顶',
  '赞',
  '牛',
  '牛逼',
  '厉害',
  '学到了',
  '不错',
  '可以',
  '收到',
  '好的',
  '好',
  'good',
  'nice',
  'great',
  'cool',
  'ok',
  'okay',
  'thanks',
  'thx',
  '1',
  '+1',
  '666',
  'dd',
])

const EPHEMERAL_TODO_TITLE_RE =
  /^(?:今日待办|明日待办|本周待办|待办\s*[:：\s]|任务\s*[:：\s]|TODO\s*[:：\s]|临时待办)/i

const CODE_COMMAND_RE =
  /(?:^|\n)\s*(?:\$\s*)?(?:git|npx|npm|pnpm|yarn|bun|curl|wget|docker|kubectl|wrangler|ssh|scp|brew|python3?|uv|node|sqlite3|psql|mysql|rg|jq|sed|awk|chmod|export|SELECT|INSERT|UPDATE|CREATE|ALTER)\s+\S/i

const STRUCTURED_TAKEAWAY_RE =
  /(?:结论|痛点|解法|踩坑|核心判断|核心结论|下一步|要点|方案|复盘|行动项|建议)\s*[:：]|→|=>/

const URL_EXTRACT_RE = /https?:\/\/[^\s<>"'`)\]]+/gi

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function sha256HexSync(input: string): string {
  const bytes = new TextEncoder().encode(input)
  const bitLen = bytes.length * 8
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64
  const buf = new Uint8Array(paddedLen)
  buf.set(bytes)
  buf[bytes.length] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new Uint32Array(64)
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false)
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3)
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((n) => n.toString(16).padStart(8, '0')).join('')
}

export function mergeQualityGateConfig(
  partial?: Partial<QualityGateConfig> | null,
): QualityGateConfig {
  if (!partial) {
    return {
      ...DEFAULT_QUALITY_GATE_CONFIG,
      minChars: { ...DEFAULT_QUALITY_GATE_CONFIG.minChars },
      allowlistTopics: [...DEFAULT_QUALITY_GATE_CONFIG.allowlistTopics],
      allowlistTitlePrefixes: [...DEFAULT_QUALITY_GATE_CONFIG.allowlistTitlePrefixes],
      allowlistDomains: [...DEFAULT_QUALITY_GATE_CONFIG.allowlistDomains],
      blockTitlePatterns: [...DEFAULT_QUALITY_GATE_CONFIG.blockTitlePatterns],
      whitelistedItems: [...DEFAULT_QUALITY_GATE_CONFIG.whitelistedItems],
    }
  }
  return {
    ...DEFAULT_QUALITY_GATE_CONFIG,
    ...partial,
    minChars: {
      ...DEFAULT_QUALITY_GATE_CONFIG.minChars,
      ...(partial.minChars || {}),
    },
    allowlistTopics: Array.isArray(partial.allowlistTopics)
      ? partial.allowlistTopics
      : [...DEFAULT_QUALITY_GATE_CONFIG.allowlistTopics],
    allowlistTitlePrefixes: Array.isArray(partial.allowlistTitlePrefixes)
      ? partial.allowlistTitlePrefixes
      : [...DEFAULT_QUALITY_GATE_CONFIG.allowlistTitlePrefixes],
    allowlistDomains: Array.isArray(partial.allowlistDomains)
      ? partial.allowlistDomains
      : [...DEFAULT_QUALITY_GATE_CONFIG.allowlistDomains],
    blockTitlePatterns: Array.isArray(partial.blockTitlePatterns)
      ? partial.blockTitlePatterns
      : [...DEFAULT_QUALITY_GATE_CONFIG.blockTitlePatterns],
    whitelistedItems: Array.isArray(partial.whitelistedItems)
      ? partial.whitelistedItems
      : [...DEFAULT_QUALITY_GATE_CONFIG.whitelistedItems],
  }
}

export function isPlaceholderHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return PLACEHOLDER_HOSTS.has(host) || host.endsWith('.example') || host.endsWith('.invalid')
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    if (a === 10 || a === 127 || a === 0) return true
    if (a === 192 && b === 168) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 169 && b === 254) return true
  }
  return false
}

export function isUnsafeOrLocalUrl(value: string): {
  unsafe: boolean
  reason?: string
  placeholder?: boolean
  host?: string
} {
  let u: URL
  try {
    u = new URL(value.trim())
  } catch {
    return { unsafe: true, reason: '来源链接格式非法' }
  }
  if (!['http:', 'https:'].includes(u.protocol)) {
    return { unsafe: true, reason: `禁止非 HTTP(S) 协议: ${u.protocol}` }
  }
  if (u.username || u.password) {
    return { unsafe: true, reason: '来源链接不能包含凭据' }
  }
  if (isPrivateOrLocalHost(u.hostname)) {
    return { unsafe: true, reason: `禁止本地或内网地址: ${u.hostname}`, host: u.hostname }
  }
  const placeholder = isPlaceholderHost(u.hostname)
  return { unsafe: false, placeholder, host: u.hostname.toLowerCase() }
}

export function isAggregatorUrl(value?: string | null): boolean {
  if (!value) return false
  try {
    const u = new URL(value.trim())
    return AGGREGATOR_URL_PATTERNS.some((re) => re.test(u.hostname))
  } catch {
    return false
  }
}

export function canonicalizeSourceUrl(value?: string | null): string | null {
  if (!value || !value.trim()) return null
  try {
    const u = new URL(value.trim())
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null
    u.hash = ''
    u.hostname = u.hostname.toLowerCase()
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAM_RE.test(key)) u.searchParams.delete(key)
    }
    u.searchParams.sort()
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.replace(/\/+$/, '') || '/'
    }
    return u.toString()
  } catch {
    return null
  }
}

export function stripFormatting(text: string): string {
  if (!text) return ''
  return text
    .replace(URL_EXTRACT_RE, ' ')
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*\n?|```/g, ' '))
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~|[\]()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function countEffectiveChars(text: string): number {
  if (!text) return 0
  const cleaned = text.replace(/[^\p{L}\p{N}]+/gu, '')
  return Array.from(cleaned).length
}

function isSymbolOrRepeatOnly(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true
  const meaningful = trimmed.replace(/[^\p{L}\p{N}]+/gu, '')
  const chars = Array.from(meaningful)
  if (chars.length === 0) return true
  if (chars.length >= 4) {
    const unique = new Set(chars.map((c) => c.toLowerCase()))
    if (unique.size === 1) return true
  }
  return false
}

export function normalizeTitleForDedupe(title: string): string {
  if (!title) return ''
  let normalized = title.trim()
  let prev = ''
  while (normalized !== prev) {
    prev = normalized
    normalized = normalized.replace(TITLE_PREFIX_STRIP_RE, '').trim()
  }
  return normalized
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

function normalizeTextForFingerprint(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(URL_EXTRACT_RE, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

export function computeContentFingerprint(
  title: string,
  content?: string | null,
  summary?: string | null,
): string {
  const normTitle = normalizeTitleForDedupe(title)
  const normBody = normalizeTextForFingerprint([content || '', summary || ''].filter(Boolean).join('\n'))
  const seed = `${normTitle}\n${normBody}`.slice(0, 600)
  return sha256HexSync(seed).slice(0, 32)
}

function hasCodeOrCommand(text: string): boolean {
  if (!text) return false
  if (/```[\s\S]+?```/.test(text)) return true
  const inline = text.match(/`([^`\n]{4,})`/g)
  if (inline && inline.length > 0) return true
  return CODE_COMMAND_RE.test(text)
}

function hasNonAggregatorUrl(text: string): boolean {
  const matches = text.match(URL_EXTRACT_RE)
  if (!matches) return false
  return matches.some((url) => {
    const check = isUnsafeOrLocalUrl(url)
    return !check.unsafe && !check.placeholder && !isAggregatorUrl(url)
  })
}

function isBareUrlString(text: string): boolean {
  const trimmed = text.trim()
  return /^https?:\/\/\S+$/i.test(trimmed)
}

function isSocialNoiseText(title: string, body: string): boolean {
  const combined = `${title} ${body}`.trim()
  if (!combined) return false
  const stripped = stripFormatting(combined)
  if (countEffectiveChars(stripped) >= 30) return false
  const tokens = stripped
    .toLowerCase()
    .split(/[\s,，。！!？?、；;·.~～—\-]+/)
    .filter(Boolean)
  if (tokens.length === 0) return false
  return tokens.every((t) => SOCIAL_NOISE_TOKENS.has(t))
}

function matchesDomainAllowlist(url: string | null, domains: string[]): boolean {
  if (!url || !domains.length) return false
  try {
    const host = new URL(url).hostname.toLowerCase()
    return domains.some((d) => {
      const clean = d.trim().toLowerCase().replace(/^\*\./, '')
      return clean.length > 0 && (host === clean || host.endsWith(`.${clean}`))
    })
  } catch {
    return false
  }
}

export function evaluateLibraryQuality(
  input: QualityEvaluationInput,
  partialConfig?: Partial<QualityGateConfig> | null,
): QualityEvaluation {
  const config = mergeQualityGateConfig(partialConfig)
  const submittedBy = input.submittedBy || 'agent'
  const title = (input.title || '').trim()
  const content = input.content || ''
  const summary = input.summary || ''
  const savedReason = input.savedReason || ''
  const decisionQuestion = input.decisionQuestion || ''
  const sourceUrl = input.sourceUrl?.trim() || null
  const topics = (input.topics || []).map((t) => t.trim()).filter(Boolean)
  const contentType = input.type

  const canonical = canonicalizeSourceUrl(sourceUrl)
  const normalizedTitle = normalizeTitleForDedupe(title)
  const fingerprint = computeContentFingerprint(title, content, summary)

  const reasons: QualityReason[] = []
  const protections: QualityProtectionCode[] = []
  let hasHardRedline = false

  // 1. Check URL safety (Hard Redline)
  let validPrimaryUrl = false
  if (sourceUrl) {
    const urlCheck = isUnsafeOrLocalUrl(sourceUrl)
    if (urlCheck.unsafe) {
      hasHardRedline = true
      reasons.push({
        code: 'INVALID_OR_UNSAFE_URL',
        severity: 'reject',
        message: urlCheck.reason || '来源链接非法或不安全',
        evidence: sourceUrl.slice(0, 120),
      })
    } else if (urlCheck.placeholder && config.blockPlaceholderDomains) {
      hasHardRedline = true
      reasons.push({
        code: 'INVALID_OR_UNSAFE_URL',
        severity: 'reject',
        message: `禁止占位域名作为来源链接: ${urlCheck.host}`,
        evidence: sourceUrl.slice(0, 120),
      })
    } else if (!urlCheck.placeholder && !isAggregatorUrl(sourceUrl)) {
      validPrimaryUrl = true
    }
  }

  // 2. Check Title empty / symbol-only (Hard Redline)
  const titleStripped = stripFormatting(title)
  const titleEffective = countEffectiveChars(titleStripped)
  const titleIsBareUrl = isBareUrlString(title)

  if (!titleIsBareUrl && (titleEffective < 2 || isSymbolOrRepeatOnly(title))) {
    hasHardRedline = true
    reasons.push({
      code: 'EMPTY_OR_SYMBOL_ONLY',
      severity: 'reject',
      message: '标题为空、纯符号或无有效文字',
      evidence: title.slice(0, 60),
    })
  }

  // 3. Detect 6 anti-false-positive protections
  const itemKey = input.kind && input.id ? `${input.kind}:${input.id}` : null
  const lowerTopics = topics.map((t) => t.toLowerCase())
  const lowerTitle = title.toLowerCase()

  const hitJournalOrDevlog =
    config.allowlistTopics.some((t) => lowerTopics.includes(t.trim().toLowerCase())) ||
    config.allowlistTitlePrefixes.some(
      (p) => p.trim().length > 0 && lowerTitle.startsWith(p.trim().toLowerCase()),
    )
  if (hitJournalOrDevlog) protections.push('JOURNAL_OR_DEVLOG')

  const hitExplicitWhitelist =
    input.whitelisted === true ||
    (itemKey !== null && config.whitelistedItems.includes(itemKey)) ||
    matchesDomainAllowlist(sourceUrl, config.allowlistDomains)
  if (hitExplicitWhitelist) protections.push('WHITELISTED_EXPLICIT')

  if (input.bypassQualityGate) protections.push('MANUAL_BYPASS')

  const combinedBodyRaw = [content, summary].filter((s) => s.trim().length > 0).join('\n')
  if (hasCodeOrCommand(combinedBodyRaw) || hasCodeOrCommand(title)) {
    protections.push('HAS_CODE_OR_COMMAND')
  }

  if (
    validPrimaryUrl &&
    !titleIsBareUrl &&
    !GENERIC_TITLE_RE.test(title) &&
    titleEffective >= 4
  ) {
    protections.push('HAS_PRIMARY_SOURCE_URL')
  }

  const hasStructuredTakeaway =
    countEffectiveChars(decisionQuestion) >= 6 ||
    countEffectiveChars(savedReason) >= 10 ||
    STRUCTURED_TAKEAWAY_RE.test(combinedBodyRaw)
  if (hasStructuredTakeaway) protections.push('HAS_STRUCTURED_TAKEAWAY')

  const isBypassed = hitExplicitWhitelist || Boolean(input.bypassQualityGate)
  const hasHighValueProtection = protections.length > 0

  // Short-circuit if quality gate disabled (hard redlines still enforced)
  if (!config.enabled) {
    return finalizeEvaluation({
      reasons,
      protections,
      fingerprint,
      canonical,
      normalizedTitle,
      submittedBy,
      config,
      hasHardRedline,
      isBypassed: false,
      duplicateOf: input.duplicateMatch || undefined,
    })
  }

  // Combine body without double-counting identical content/summary
  const dedupedBody =
    summary.trim() && content.trim() && content.trim() === summary.trim()
      ? content
      : [content, summary].filter((s) => s.trim().length > 0).join('\n')
  const bodyStripped = stripFormatting(dedupedBody)
  const bodyEffective = countEffectiveChars(bodyStripped)
  const contextStripped = stripFormatting([dedupedBody, savedReason, decisionQuestion].join('\n'))
  const contextEffective = countEffectiveChars(contextStripped)

  const sev = (agentSev: 'reject' | 'quarantine'): QualityReasonSeverity => {
    if (submittedBy === 'manual') {
      if (config.manualMode === 'strict') return agentSev
      return 'warn'
    }
    if (config.agentMode === 'quarantine_only' && agentSev === 'reject') {
      return 'quarantine'
    }
    return agentSev
  }

  // 4. Empty or symbol-only body
  if (!hasHardRedline) {
    if (dedupedBody.trim().length > 0 && isSymbolOrRepeatOnly(dedupedBody) && !hasCodeOrCommand(dedupedBody)) {
      reasons.push({
        code: 'EMPTY_OR_SYMBOL_ONLY',
        severity: submittedBy === 'manual' && config.manualMode === 'warn' ? 'warn' : 'reject',
        message: '正文仅包含符号、表情或无意义重复字符',
        evidence: dedupedBody.trim().slice(0, 60),
      })
    } else if (
      dedupedBody.trim().length === 0 &&
      contentType !== 'tool' &&
      !sourceUrl &&
      !hasHighValueProtection
    ) {
      reasons.push({
        code: 'EMPTY_OR_SYMBOL_ONLY',
        severity: titleEffective < 4 ? sev('reject') : sev('quarantine'),
        message: '缺少正文与摘要，仅保存了空壳标题',
        evidence: title.slice(0, 60),
      })
    }
  }

  // 5. Duplicate URL / Title / Fingerprint
  if (config.dedupeAllKinds && input.duplicateMatch) {
    const dup = input.duplicateMatch
    if (dup.match_type === 'source_url') {
      reasons.push({
        code: 'DUPLICATE_SOURCE_URL',
        severity: submittedBy === 'manual' ? 'warn' : 'reject',
        message: `来源链接与已有条目「${dup.title}」重复 (${dup.kind}/${dup.id})`,
        evidence: dup.href,
      })
    } else if (!(dup.match_type === 'title' && hitJournalOrDevlog)) {
      reasons.push({
        code: 'DUPLICATE_TITLE_OR_FINGERPRINT',
        severity: submittedBy === 'manual' ? 'warn' : 'reject',
        message: `内容与已有条目「${dup.title}」高度重复 (${dup.kind}/${dup.id})`,
        evidence: dup.href,
      })
    }
  }

  // 6. Test or placeholder
  const combinedRawAll = `${title}\n${dedupedBody}`
  if (EXPLICIT_SMOKE_RE.test(combinedRawAll)) {
    reasons.push({
      code: 'TEST_OR_PLACEHOLDER',
      severity: sev('reject'),
      message: '命中自动化验收/冒烟测试占位特征',
      evidence: title.slice(0, 80),
    })
  } else if (EXACT_PLACEHOLDER_TITLE_RE.test(title) && bodyEffective < 80 && !hasHighValueProtection) {
    reasons.push({
      code: 'TEST_OR_PLACEHOLDER',
      severity: sev('reject'),
      message: '标题为无意义测试/占位词且正文信息不足',
      evidence: title.slice(0, 60),
    })
  } else if (/\blorem\s+ipsum\b/i.test(dedupedBody) && bodyEffective < 200) {
    reasons.push({
      code: 'TEST_OR_PLACEHOLDER',
      severity: sev('reject'),
      message: '正文包含 Lorem Ipsum 占位文本',
    })
  }

  // 7. Bot routine patrol / empty-run logs
  if (config.blockBotRoutineLogs && !hitJournalOrDevlog) {
    const patrolHits = BOT_PATROL_FINGERPRINTS.filter((re) => re.test(combinedRawAll))
    const isBotTitle = BOT_ROUTINE_TITLE_RE.test(title)
    if (isBotTitle || patrolHits.length >= 2) {
      const isEmptyRun = BOT_EMPTY_RUN_PATTERNS.some((re) => re.test(combinedRawAll))
      reasons.push({
        code: 'BOT_ROUTINE_LOG',
        severity: isEmptyRun ? sev('reject') : sev('quarantine'),
        message: isEmptyRun
          ? '自动化巡检空跑日志（今日无新发现），无需写入知识库'
          : '自动化定时巡检日志，建议拆分出真正有价值的单条内容再收录',
        evidence: title.slice(0, 80),
      })
    }
  }

  // 8. Scrape failure / paywall / anti-bot error page
  const summaryEffective = countEffectiveChars(stripFormatting(summary))
  const savedReasonEffective = countEffectiveChars(stripFormatting(savedReason))
  if (
    input.sourceStatus === 'unavailable' &&
    bodyEffective < 40 &&
    summaryEffective < 15 &&
    savedReasonEffective < 10
  ) {
    reasons.push({
      code: 'SCRAPE_FAILURE_OR_PAYWALL',
      severity: sev('reject'),
      message: '原文不可读且未提供有效摘要或保存理由',
    })
  } else {
    const scrapeHits = SCRAPE_FAILURE_PATTERNS.filter((re) => re.test(combinedRawAll))
    if (scrapeHits.length > 0) {
      // Remove lines containing error/captcha boilerplate and measure remaining substantive content
      const lines = dedupedBody.split(/\r?\n/)
      const substantiveLines = lines.filter(
        (line) => !SCRAPE_FAILURE_PATTERNS.some((re) => re.test(line)),
      )
      const remainingEffective = countEffectiveChars(stripFormatting(substantiveLines.join('\n')))
      const ratio = bodyEffective > 0 ? remainingEffective / bodyEffective : 0
      if (remainingEffective < 40 || ratio < 0.4) {
        reasons.push({
          code: 'SCRAPE_FAILURE_OR_PAYWALL',
          severity: sev('reject'),
          message: '疑似抓取失败、反爬验证码或登录墙垃圾页面',
          evidence: scrapeHits[0].source.slice(0, 60),
        })
      }
    }
  }

  // 9. Raw error stack or heartbeat status fragment
  const errorHits = RAW_ERROR_PATTERNS.filter((re) => re.test(combinedRawAll))
  if (errorHits.length > 0 && !ERROR_ANALYSIS_RE.test(combinedRawAll) && !hitJournalOrDevlog) {
    const lines = combinedRawAll.split(/\r?\n/)
    const nonErrorLines = lines.filter(
      (line) =>
        !/^\s*at\s+\S+/.test(line) &&
        !RAW_ERROR_PATTERNS.some((re) => re.test(line)) &&
        !/^\s*(?:Error|TypeError|ReferenceError|SyntaxError|File\s+"[^"]+",\s*line\s+\d+)/i.test(
          line,
        ),
    )
    const explanatoryChars = countEffectiveChars(stripFormatting(nonErrorLines.join('\n')))
    if (explanatoryChars < 20) {
      reasons.push({
        code: 'ERROR_OR_STATUS_FRAGMENT',
        severity: sev('reject'),
        message: '裸报错堆栈或运行心跳日志，缺少排查原因与结论说明',
      })
    }
  }

  // 10. Social noise or check-in
  if (!hasHighValueProtection && isSocialNoiseText(title, dedupedBody)) {
    reasons.push({
      code: 'SOCIAL_NOISE_OR_CHECKIN',
      severity: sev('reject'),
      message: '无实质信息的打卡、收藏或口水短语',
      evidence: title.slice(0, 40),
    })
  }

  // 11. Bare link without context
  const hasAnyUrl = Boolean(sourceUrl) || URL_EXTRACT_RE.test(combinedRawAll)
  URL_EXTRACT_RE.lastIndex = 0
  if (
    contentType !== 'tool' &&
    hasAnyUrl &&
    (titleIsBareUrl || GENERIC_TITLE_RE.test(title)) &&
    contextEffective < 10
  ) {
    reasons.push({
      code: 'BARE_LINK_WITHOUT_CONTEXT',
      severity: sev('quarantine'),
      message: '非工具条目仅有裸链接，缺少有语义的标题、摘录或保存理由',
      evidence: (sourceUrl || title).slice(0, 100),
    })
  }

  // 12. Ephemeral daily todo in long-term library
  if (
    config.quarantineEphemeralTodos &&
    submittedBy !== 'manual' &&
    EPHEMERAL_TODO_TITLE_RE.test(title) &&
    bodyEffective < 200 &&
    !hitJournalOrDevlog
  ) {
    reasons.push({
      code: 'EPHEMERAL_TODO_IN_LIBRARY',
      severity: sev('quarantine'),
      message: '一次性日常待办不适合沉淀在长期资料库中',
      evidence: title.slice(0, 60),
    })
  }

  // 13. Low-metadata agent aggregator dump (e.g. 长文池｜ + aihot.news)
  if (
    config.quarantineAggregatorDumps &&
    submittedBy === 'agent' &&
    !summary.trim() &&
    topics.length === 0 &&
    (/^长文池\s*[｜|]/.test(title) ||
      (isAggregatorUrl(sourceUrl) && !hasNonAggregatorUrl(content)))
  ) {
    reasons.push({
      code: 'LOW_METADATA_AGENT_DUMP',
      severity: sev('quarantine'),
      message: 'Agent 批量写入的无摘要、无标签选题池/二级聚合页碎片',
      evidence: title.slice(0, 80),
    })
  }

  // 14. Custom blockTitlePatterns
  if (config.blockTitlePatterns.length > 0) {
    for (const pattern of config.blockTitlePatterns) {
      if (!pattern.trim()) continue
      try {
        if (new RegExp(pattern, 'i').test(title)) {
          reasons.push({
            code: 'BOT_ROUTINE_LOG',
            severity: sev('quarantine'),
            message: `命中自定义标题屏蔽规则: ${pattern}`,
            evidence: title.slice(0, 80),
          })
          break
        }
      } catch {
        // Ignore invalid user regex safely
      }
    }
  }

  // 15. Too short / low signal (only when NOT protected by any of the 6 protections)
  const hasEmptyOrBareOrNoise = reasons.some((r) =>
    [
      'EMPTY_OR_SYMBOL_ONLY',
      'SOCIAL_NOISE_OR_CHECKIN',
      'BARE_LINK_WITHOUT_CONTEXT',
      'BOT_ROUTINE_LOG',
      'TEST_OR_PLACEHOLDER',
      'SCRAPE_FAILURE_OR_PAYWALL',
      'ERROR_OR_STATUS_FRAGMENT',
    ].includes(r.code),
  )

  if (!hasHighValueProtection && !hasEmptyOrBareOrNoise) {
    const threshold =
      config.minChars[contentType as keyof QualityGateConfig['minChars']] ?? config.minChars.note
    if (bodyEffective < threshold) {
      const tooTiny = bodyEffective > 0 && bodyEffective < 8 && contentType !== 'tool'
      reasons.push({
        code: 'TOO_SHORT_LOW_SIGNAL',
        severity: tooTiny ? sev('reject') : sev('quarantine'),
        message: `有效内容仅 ${bodyEffective} 字，低于「${contentType}」最小阈值 ${threshold} 字`,
      })
    }
  }

  return finalizeEvaluation({
    reasons,
    protections,
    fingerprint,
    canonical,
    normalizedTitle,
    submittedBy,
    config,
    hasHardRedline,
    isBypassed,
    duplicateOf: input.duplicateMatch || undefined,
  })
}

function finalizeEvaluation(params: {
  reasons: QualityReason[]
  protections: QualityProtectionCode[]
  fingerprint: string
  canonical: string | null
  normalizedTitle: string
  submittedBy: 'agent' | 'manual' | 'unknown'
  config: QualityGateConfig
  hasHardRedline: boolean
  isBypassed: boolean
  duplicateOf?: QualityDuplicateMatch
}): QualityEvaluation {
  const {
    reasons,
    protections,
    fingerprint,
    canonical,
    normalizedTitle,
    hasHardRedline,
    isBypassed,
    duplicateOf,
  } = params

  let score = 100
  for (const reason of reasons) {
    if (reason.severity === 'reject') score -= 50
    else if (reason.severity === 'quarantine') score -= 30
    else score -= 12
  }
  if (protections.length > 0 && !hasHardRedline) {
    score += Math.min(20, protections.length * 8)
  }
  score = Math.max(0, Math.min(100, score))

  let decision: QualityDecision = 'allow'
  if (hasHardRedline) {
    decision = 'reject'
  } else if (isBypassed) {
    decision = 'allow'
  } else if (reasons.some((r) => r.severity === 'reject')) {
    decision = 'reject'
  } else if (reasons.some((r) => r.severity === 'quarantine')) {
    decision = 'quarantine'
  }

  return {
    decision,
    score,
    reasons,
    protections,
    content_fingerprint: fingerprint,
    canonical_source: canonical,
    normalized_title: normalizedTitle,
    ...(duplicateOf ? { duplicate_of: duplicateOf } : {}),
  }
}

/**
 * Compute retention priority when choosing which duplicate copy to keep as canonical.
 * Higher score = keep this item; lower score = flag as redundant duplicate.
 */
export function duplicateKeepPriority(item: QualityDuplicateCandidate): number {
  let score = 0
  if (item.favorite) score += 1000
  if (item.in_collection) score += 500
  if (item.kind === 'tool' || item.kind === 'prompt') score += 150
  if (item.id.startsWith('lib-')) score += 120
  if (item.submitted_by === 'manual') score += 80
  if ((item.summary || '').trim().length > 0) score += 60
  if (Array.isArray(item.topics) && item.topics.length > 0) score += 40
  score += Math.min(100, Math.floor(countEffectiveChars(item.content || '') / 50))
  // Slightly favor older record on tie
  if (item.created_at) score -= Math.floor(item.created_at / 1e9)
  return score
}

/**
 * Given a list of active items, detect cross-channel duplicates (canonical URL,
 * content fingerprint, and normalized distinctive title >= 8 chars).
 * Returns a map from redundant item key (`kind:id`) -> canonical `QualityDuplicateMatch`.
 */
export function detectDuplicatesInItems(
  items: QualityDuplicateCandidate[],
): Map<string, QualityDuplicateMatch> {
  const sorted = [...items].sort((a, b) => duplicateKeepPriority(b) - duplicateKeepPriority(a))
  const byUrl = new Map<string, QualityDuplicateCandidate>()
  const byFingerprint = new Map<string, QualityDuplicateCandidate>()
  const byTitle = new Map<string, QualityDuplicateCandidate>()
  const duplicates = new Map<string, QualityDuplicateMatch>()

  const hrefFor = (item: QualityDuplicateCandidate) =>
    item.kind === 'inspiration'
      ? `/admin/operations?item=${encodeURIComponent(item.id)}`
      : `/admin/library/${item.kind}/${encodeURIComponent(item.id)}`

  for (const item of sorted) {
    const key = `${item.kind}:${item.id}`
    const canonical = item.canonical_source || canonicalizeSourceUrl(item.source_url)
    const canonicalUsable =
      canonical && !isUnsafeOrLocalUrl(canonical).placeholder && !isAggregatorUrl(canonical)
        ? canonical
        : null
    const fp =
      item.content_fingerprint || computeContentFingerprint(item.title, item.content, item.summary)
    const normTitle = normalizeTitleForDedupe(item.title)

    let match: { target: QualityDuplicateCandidate; type: 'source_url' | 'fingerprint' | 'title' } | null =
      null

    if (canonicalUsable && byUrl.has(canonicalUsable)) {
      match = { target: byUrl.get(canonicalUsable)!, type: 'source_url' }
    } else if (byFingerprint.has(fp)) {
      match = { target: byFingerprint.get(fp)!, type: 'fingerprint' }
    } else if (normTitle.length >= 8 && byTitle.has(normTitle)) {
      match = { target: byTitle.get(normTitle)!, type: 'title' }
    }

    if (match) {
      duplicates.set(key, {
        kind: match.target.kind,
        id: match.target.id,
        title: match.target.title,
        href: hrefFor(match.target),
        match_type: match.type,
      })
    } else {
      if (canonicalUsable) byUrl.set(canonicalUsable, item)
      byFingerprint.set(fp, item)
      if (normTitle.length >= 8) byTitle.set(normTitle, item)
    }
  }

  return duplicates
}
