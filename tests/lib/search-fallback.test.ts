import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalD1 } from '../helpers/local-d1'
import { resetSearchFtsAvailabilityCache, searchPosts } from '@/lib/repositories/search'
import { getPostBySlug } from '@/lib/repositories/posts'
import { getRelatedPosts } from '@/lib/related-content'
import type { Database } from '@/lib/repositories/schema'

let sqlite: DatabaseSync
let nativeLike: DatabaseSync
let db: Database
beforeEach(() => {
  sqlite = new DatabaseSync(':memory:')
  nativeLike = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync('db/schema.sql', 'utf8'))
  // Node SQLite permits 50,000 bytes; D1 permits only 50. Model the actual database boundary.
  sqlite.function('like', (pattern, value) => {
    if (new TextEncoder().encode(String(pattern)).length > 50) {
      throw new Error('LIKE or GLOB pattern too complex')
    }
    const row = nativeLike.prepare('SELECT ? LIKE ? AS matched').get(value, pattern) as { matched: number }
    return row.matched
  })
  db = new LocalD1(sqlite) as unknown as Database
})
afterEach(() => {
  sqlite.close()
  nativeLike.close()
})

function insertPost(slug: string, title: string, content = '') {
  sqlite.prepare(`INSERT INTO posts (slug,title,content,html,status,category,tags)
    VALUES (?, ?, ?, '', 'published', '工程', '["Agent","工程"]')`)
    .run(slug, title, content)
}

describe('D1 search fallback without FTS', () => {
  it('reproduces the D1 limit for a 59-byte related pattern', () => {
    const pattern = '%让 Agent 在可靠的边界内工作 工程 Agent 工程%'
    expect(new TextEncoder().encode(pattern)).toHaveLength(59)
    expect(() => sqlite.prepare('SELECT ? LIKE ?').get('content', pattern))
      .toThrow('LIKE or GLOB pattern too complex')
  })

  it.each(['边界'.repeat(9), 'x'.repeat(49), '🙂'.repeat(13)])('matches complete long text without truncating: %s', async query => {
    insertPost('title-hit', `Before ${query} after`)
    insertPost('body-hit', 'Other title', `Before ${query} after`)
    insertPost('prefix-only', query.slice(0, -2))
    expect((await searchPosts(db, query)).map(post => post.slug).sort()).toEqual(['body-hit', 'title-hit'])
  })

  it('preserves short LIKE matching and ASCII case-insensitive long matching', async () => {
    insertPost('short', 'Agent engineering')
    const query = 'Long Agent title with enough text to exceed the D1 pattern limit'
    insertPost('long', query.toUpperCase())
    expect((await searchPosts(db, 'agent eng')).map(post => post.slug)).toEqual(['short'])
    expect((await searchPosts(db, query)).map(post => post.slug)).toEqual(['long'])
    insertPost('boundary', 'a'.repeat(48))
    expect((await searchPosts(db, 'a'.repeat(48))).map(post => post.slug)).toEqual(['boundary'])
  })

  it('retains public visibility filters and limits for long matches', async () => {
    const title = '长标题'.repeat(8)
    for (const slug of ['public', 'second', 'draft', 'hidden', 'encrypted', 'deleted']) insertPost(slug, title)
    sqlite.exec("UPDATE posts SET status='draft' WHERE slug='draft'")
    sqlite.exec("UPDATE posts SET is_hidden=1 WHERE slug='hidden'")
    sqlite.exec("UPDATE posts SET password='locked' WHERE slug='encrypted'")
    sqlite.exec("UPDATE posts SET deleted_at=1 WHERE slug='deleted'")
    expect((await searchPosts(db, title)).map(post => post.slug).sort()).toEqual(['public', 'second'])
    expect(await searchPosts(db, title, 1)).toHaveLength(1)
  })

  it('allows related scoring to run when the metadata query exceeds the D1 LIKE limit', async () => {
    insertPost('qa-agent-boundaries', '让 Agent 在可靠的边界内工作', '普通正文')
    insertPost('related', 'Agent 工程实践')
    const post = await getPostBySlug(db, 'qa-agent-boundaries')
    expect(post).not.toBeNull()
    const result = await getRelatedPosts(db, null, post!)
    expect(result.source).toBe('rules')
    expect(result.results.map(item => item.slug)).toEqual(['related'])
  })

  it('omits content/html columns, skips posts_fts by default, and caches missing posts_fts when explicitly enabled', async () => {
    resetSearchFtsAvailabilityCache()
    insertPost('lightweight-1', 'Agent 缓存优化', '超长正文内容'.repeat(200))
    insertPost('lightweight-2', 'Agent 检索优化', '超长正文内容'.repeat(200))

    const prepare = vi.spyOn(db, 'prepare')
    const first = await searchPosts(db, 'Agent')
    expect(first).toHaveLength(2)
    expect(first[0].content).toBe('')
    expect(first[0].html).toBe('')
    // By default posts_fts is skipped so cold start makes only 1 D1 query
    expect(prepare).toHaveBeenCalledTimes(1)
    for (const [sql] of prepare.mock.calls) {
      expect(sql).not.toMatch(/SELECT\s+\*/i)
      expect(sql).not.toContain('posts.*')
    }

    // When ENABLE_FTS_SEARCH=true, probes posts_fts once then caches unavailability
    vi.stubEnv('ENABLE_FTS_SEARCH', 'true')
    try {
      resetSearchFtsAvailabilityCache()
      prepare.mockClear()
      const ftsFallback = await searchPosts(db, 'Agent')
      expect(ftsFallback).toHaveLength(2)
      expect(prepare).toHaveBeenCalledTimes(2)

      prepare.mockClear()
      const second = await searchPosts(db, '缓存')
      expect(second.map((post) => post.slug)).toEqual(['lightweight-1'])
      expect(prepare).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllEnvs()
      resetSearchFtsAvailabilityCache()
    }

    prepare.mockClear()
    const post = await getPostBySlug(db, 'lightweight-1')
    prepare.mockClear()
    await getRelatedPosts(db, null, post!)
    for (const [sql] of prepare.mock.calls) {
      expect(sql).not.toMatch(/SELECT\s+\*/i)
      expect(sql).not.toContain('posts.*')
    }
  })
})
