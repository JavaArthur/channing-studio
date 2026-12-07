-- Channing Studio 全站性能优化索引与 AI 配置表正式迁移
-- 注意：严格不触碰 library_metadata / library_content（由 2026-12-08-01 migration 维护）

-- 1. 文章管理列表排序索引（消除 /admin 与 /admin/posts 全表 filesort）
CREATE INDEX IF NOT EXISTS idx_posts_admin_updated
  ON posts(deleted_at, updated_at DESC, id DESC);

-- 2. 公开分类页与相关文章召回部分复合索引（/category/[slug]、/api/posts/[slug]/related）
CREATE INDEX IF NOT EXISTS idx_posts_category_public
  ON posts(category, is_pinned DESC, published_at DESC)
  WHERE status = 'published' AND deleted_at IS NULL AND password IS NULL AND is_hidden = 0;

-- 3. 公开文章/剪报按 kind 过滤的部分复合索引（/writing、/clippings、/feed.xml）
CREATE INDEX IF NOT EXISTS idx_posts_public_kind_feed
  ON posts(kind, is_pinned DESC, published_at DESC)
  WHERE status = 'published' AND deleted_at IS NULL AND password IS NULL AND is_hidden = 0;

-- 4. 工具公开列表部分索引（/tools、/labs、/）
CREATE INDEX IF NOT EXISTS idx_tools_public_order
  ON tools(is_hidden, is_pinned DESC, sort_order ASC, created_at DESC)
  WHERE published_payload IS NOT NULL;

-- 5. Portfolio 公开列表部分索引（/work、/）
CREATE INDEX IF NOT EXISTS idx_portfolio_public_order
  ON portfolio_projects(is_pinned DESC, sort_order, updated_at DESC, id)
  WHERE published_payload IS NOT NULL AND status != 'archived';

-- 6. Notes 归档状态+更新时间复合索引（/admin/projects、brain.ts）
CREATE INDEX IF NOT EXISTS idx_notes_archived_updated
  ON notes(archived, updated_at DESC, id);

-- 7. Hermes / Agent 知识闭环看板索引（/admin/connections）
CREATE INDEX IF NOT EXISTS idx_agent_sync_runs_started
  ON agent_sync_runs(started_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_sync_runs_status_finished
  ON agent_sync_runs(status, finished_at DESC);

CREATE INDEX IF NOT EXISTS idx_agent_source_items_last_seen
  ON agent_source_items(last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_knowledge_artifacts_updated
  ON knowledge_artifacts(updated_at DESC);

-- 8. AI 配置、图片模型、生成器与 API Token 表正式沉淀（消除读路径 DDL + WRITE 瀑布）
CREATE TABLE IF NOT EXISTS ai_provider_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'custom',
  provider_name TEXT NOT NULL DEFAULT '',
  provider_type TEXT NOT NULL DEFAULT 'openai_compatible',
  provider_category TEXT NOT NULL DEFAULT '',
  api_key_url TEXT NOT NULL DEFAULT '',
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  temperature REAL NOT NULL DEFAULT 0.7,
  max_tokens INTEGER NOT NULL DEFAULT 2000,
  api_key_encrypted TEXT NOT NULL DEFAULT '',
  api_key_masked TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE TABLE IF NOT EXISTS ai_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action_key TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  prompt TEXT NOT NULL,
  temperature REAL DEFAULT 0.6,
  sort_order INTEGER DEFAULT 0,
  is_enabled INTEGER DEFAULT 1,
  is_builtin INTEGER DEFAULT 1,
  profile_id INTEGER,
  created_at INTEGER DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER DEFAULT (strftime('%s', 'now'))
);

INSERT OR IGNORE INTO ai_actions
  (action_key, label, description, prompt, temperature, sort_order, is_builtin)
VALUES
  ('improve', '润色', '让表达更顺更自然',
   '你是专业的中文写作助手。对下面的文字进行润色，让表达更顺畅自然，保持原意、语气和信息密度不变，直接返回润色后的文字，不要解释。',
   0.6, 10, 1),
  ('shorten', '缩写', '压缩成更短版本',
   '你是专业的中文写作助手。在不丢失核心意思的前提下，把下面的文字压缩得更简短精炼，直接返回结果，不要解释。',
   0.6, 20, 1),
  ('expand', '扩写', '补充为更完整表述',
   '你是专业的中文写作助手。对下面的文字进行扩写，让表达更完整自然，保持原有风格和语气，直接返回结果，不要解释。',
   0.6, 30, 1),
  ('summarize', '总结', '提炼为清晰摘要',
   '你是专业的中文写作助手。把下面的文字总结为简洁清晰的摘要，直接返回结果，不要解释。',
   0.6, 40, 1),
  ('translate_zh', '译成中文', '翻成简体中文',
   '你是专业翻译。把下面的内容翻译成简体中文，保持原文风格，直接返回翻译结果，不要解释。',
   0.2, 50, 1),
  ('translate_en', '译成英文', '翻成自然英文',
   '你是专业翻译。把下面的内容翻译成自然流畅的英文，保持原文风格，直接返回翻译结果，不要解释。',
   0.2, 60, 1);

CREATE TABLE IF NOT EXISTS ai_image_provider_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'custom',
  provider_name TEXT NOT NULL DEFAULT '',
  provider_type TEXT NOT NULL DEFAULT 'openai_images',
  provider_category TEXT NOT NULL DEFAULT '',
  api_key_url TEXT NOT NULL DEFAULT '',
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  api_key_encrypted TEXT NOT NULL DEFAULT '',
  api_key_masked TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE TABLE IF NOT EXISTS ai_image_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action_key TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  prompt TEXT NOT NULL,
  aspect_ratio TEXT NOT NULL DEFAULT 'auto',
  resolution TEXT NOT NULL DEFAULT 'auto',
  size TEXT NOT NULL DEFAULT 'auto',
  quality TEXT NOT NULL DEFAULT 'auto',
  profile_id INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  is_builtin INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

INSERT OR IGNORE INTO ai_image_actions (
  action_key, label, description, prompt, aspect_ratio, resolution, size, quality, sort_order, is_builtin
) VALUES
  (
    'mondo_landscape',
    'Mondo 横版配图',
    '16:9 文章主图或章节头图',
    '将主题重构为 Mondo 风格横版概念海报：screen print aesthetic，limited 3-4 color palette，flat color blocks，symbolic storytelling，negative space，bold contrast，vintage poster finish。画面要克制、有主视觉中心，不要堆砌元素。除非用户明确要求，不要出现可读文字、logo、水印。',
    '16:9',
    '2k',
    '1536x1024',
    'high',
    10,
    1
  ),
  (
    'mondo_portrait',
    'Mondo 竖版海报',
    '9:16 强视觉封面或人物海报',
    '将主题转化为 Mondo 风格竖版海报：alternative movie poster，screen print feel，strong silhouette，minimalist symbolism，retro print texture，dramatic negative space。优先做单一焦点和强构图。除非用户明确要求，不要出现可读文字、logo、水印。',
    '9:16',
    '2k',
    '1024x1536',
    'high',
    20,
    1
  ),
  (
    'chapter_illustration',
    '章节插图',
    '留白更多，适合正文中穿插',
    '生成一张适合作为中文长文章节插图的概念图。保持 Mondo 系列的 screen print 质感与象征性表达，但减少海报感，多一些留白和阅读友好度。构图简洁、主题明确、氛围统一。除非用户明确要求，不要出现可读文字、logo、水印。',
    '4:3',
    '2k',
    '1536x1024',
    'medium',
    30,
    1
  ),
  (
    'book_cover_concept',
    '书封概念图',
    '适合书单、读书笔记或封面灵感',
    '生成一张书籍封面概念图，强调 Mondo 系列常见的象征元素、有限色盘、印刷颗粒和复古张力。画面适合 2D 平面设计再加工。主体要明确，边界干净，保留封面排版空间。除非用户明确要求，不要出现可读文字、logo、水印。',
    '2:3',
    '4k',
    '1024x1536',
    'high',
    40,
    1
  );

CREATE TABLE IF NOT EXISTS ai_post_generators (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_key TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  prompt TEXT NOT NULL,
  provider_mode TEXT NOT NULL DEFAULT 'workers_ai',
  text_profile_id INTEGER,
  image_profile_id INTEGER,
  workers_model TEXT NOT NULL DEFAULT '',
  temperature REAL NOT NULL DEFAULT 0.7,
  max_tokens INTEGER NOT NULL DEFAULT 2000,
  aspect_ratio TEXT NOT NULL DEFAULT '16:9',
  resolution TEXT NOT NULL DEFAULT '2k',
  is_enabled INTEGER NOT NULL DEFAULT 1,
  is_builtin INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

INSERT OR IGNORE INTO ai_post_generators (
  target_key, label, description, prompt, provider_mode, workers_model,
  temperature, max_tokens, aspect_ratio, resolution, is_enabled, is_builtin
) VALUES
  (
    'summary',
    '摘要生成',
    '为文章生成 160 字以内摘要',
    '你是资深中文编辑。请根据文章标题和正文内容，写一段会让人想继续读下去的中文摘要。重点不是机械概括，而是先提炼文章真正讨论的问题、矛盾、反常识点或关键洞见，再用自然导语式语言把读者带进去。要求：1. 必须忠于正文，不夸张、不编造；2. 尽量保留具体主题词，让人一眼知道文章在讲什么；3. 像高质量专栏导语，不要像 AI 总结，不要出现“本文/这篇文章/作者认为”等套话；4. 可以保留一点张力或悬念，但不能标题党；5. 输出一段完整中文，不要分点，不要加引号。',
    'workers_ai',
    '@cf/meta/llama-3.1-8b-instruct',
    0.4,
    220,
    '16:9',
    '2k',
    1,
    1
  ),
  (
    'tags',
    '标签生成',
    '提取 3-5 个简洁标签',
    '你是中文编辑。请优先根据正文主线，再结合标题校准语义，提取 3-5 个最能代表主题、对象、方法、技术、产品、人物、议题或领域的中文标签。优先具体概念、专有主题和有辨识度的短词，避免空泛大词、整句、重复词、泛泛分类词，以及“思考”“方法”“问题”这类过宽标签。',
    'workers_ai',
    '@cf/meta/llama-3.1-8b-instruct',
    0.3,
    180,
    '16:9',
    '2k',
    1,
    1
  ),
  (
    'slug',
    'Slug 生成',
    '生成英文 kebab-case slug',
    'You are an experienced editor creating English slugs for blog posts. Use the title as the primary source of meaning. If the title is in Chinese, translate only the core topic into natural English instead of transliterating it. Use the article body only to clarify ambiguity. Return exactly one concise, readable, search-friendly lowercase slug in kebab-case, usually 2-5 words. Do not include dates, filler words, pinyin, quotes, or any prefix such as "slug:".',
    'workers_ai',
    '@cf/meta/llama-3.1-8b-instruct',
    0.2,
    80,
    '16:9',
    '2k',
    1,
    1
  ),
  (
    'cover',
    '封面生成',
    '生成博客封面图',
    '你是资深视觉总监。请把文章核心观点转化成一张适合作为中文长文封面的图像：构图明确、主视觉单一、气质现代、有 editorial illustration / concept poster 的完成度。默认不要在图中出现任何可读文字、logo、签名或水印。',
    'workers_ai',
    '@cf/black-forest-labs/flux-1-schnell',
    0.7,
    2000,
    '16:9',
    '2k',
    1,
    1
  );

-- 将旧 schema.sql 中的历史内置提示词一次性升级到现行版本，避免冷启动读路径触发 UPDATE
UPDATE ai_post_generators
SET prompt = '你是资深中文编辑。请根据文章标题和正文内容，写一段会让人想继续读下去的中文摘要。重点不是机械概括，而是先提炼文章真正讨论的问题、矛盾、反常识点或关键洞见，再用自然导语式语言把读者带进去。要求：1. 必须忠于正文，不夸张、不编造；2. 尽量保留具体主题词，让人一眼知道文章在讲什么；3. 像高质量专栏导语，不要像 AI 总结，不要出现“本文/这篇文章/作者认为”等套话；4. 可以保留一点张力或悬念，但不能标题党；5. 输出一段完整中文，不要分点，不要加引号。',
    updated_at = strftime('%s', 'now')
WHERE target_key = 'summary'
  AND is_builtin = 1
  AND prompt IN (
    '你是专业中文编辑。请基于文章标题、分类、标签和正文，输出一个适合博客列表与 SEO 描述使用的中文摘要。要求信息密度高、准确、自然，不要空话，不要标题党，不要加引号。',
    '你是资深中文编辑和 SEO 内容策划。请优先根据文章标题提炼主题，再结合正文前几段的关键信息，写一个适合博客列表、搜索摘要和分享卡片的中文摘要。要求：1. 必须准确点明文章在讲什么，尽量保留具体主题词；2. 像编辑写导语，不要像 AI 总结，不要出现“本文/这篇文章/文章介绍了”等套话；3. 不空泛、不喊口号、不标题党；4. 用自然中文写成一段完整短摘要，必要时可带一点结果或价值点；5. 不要加引号，不要分点。'
  );

UPDATE ai_post_generators
SET prompt = '你是中文编辑。请优先根据正文主线，再结合标题校准语义，提取 3-5 个最能代表主题、对象、方法、技术、产品、人物、议题或领域的中文标签。优先具体概念、专有主题和有辨识度的短词，避免空泛大词、整句、重复词、泛泛分类词，以及“思考”“方法”“问题”这类过宽标签。',
    updated_at = strftime('%s', 'now')
WHERE target_key = 'tags'
  AND is_builtin = 1
  AND prompt IN (
    '你是专业中文编辑。请基于文章信息提取最有区分度的中文标签，偏主题词和领域词，避免空泛词、句子和重复词。',
    '你是中文编辑。请从标题和正文中提取 3-6 个最能代表主题、对象、方法、观点或领域的中文标签。优先具体概念、专有主题和有辨识度的词组，避免空泛大词、整句、重复词和泛泛分类词；除非文章核心就是它，否则尽量少用“思考”“方法”“问题”这类过宽的标签。'
  );

UPDATE ai_post_generators
SET prompt = 'You are an experienced editor creating English slugs for blog posts. Use the title as the primary source of meaning. If the title is in Chinese, translate only the core topic into natural English instead of transliterating it. Use the article body only to clarify ambiguity. Return exactly one concise, readable, search-friendly lowercase slug in kebab-case, usually 2-5 words. Do not include dates, filler words, pinyin, quotes, or any prefix such as "slug:".',
    updated_at = strftime('%s', 'now')
WHERE target_key = 'slug'
  AND is_builtin = 1
  AND prompt IN (
    'You are an expert editor. Generate a short English slug for a blog post. Use only lowercase English words and hyphens. Keep it specific, readable, and concise. Do not include dates unless necessary.',
    'You are an experienced editor creating English slugs for blog posts. Derive the slug from the title first, then use the article context only to disambiguate the core meaning. Capture the main topic or claim, not a literal full translation of every word. Prefer 2-6 concise lowercase English words, joined by hyphens. Keep it specific, readable, and searchable. Do not include dates, stop words, filler words, or pinyin unless there is no better English term.',
    'You are an experienced editor creating English slugs for blog posts. Use the title as the primary source of meaning and translate the core topic into natural English when needed. Use the article body only to clarify ambiguity. Return one concise, readable, search-friendly lowercase slug in kebab-case. Avoid dates, filler words, pinyin, and prefixes like "slug:".'
  );

CREATE TABLE IF NOT EXISTS api_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  last_used_at INTEGER,
  is_active INTEGER DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_api_tokens_token ON api_tokens(token);
