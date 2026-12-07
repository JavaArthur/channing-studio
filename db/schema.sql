-- 文章表
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  html TEXT NOT NULL,
  description TEXT,
  category TEXT DEFAULT '未分类',
  tags TEXT, -- JSON 数组字符串
  status TEXT DEFAULT 'published' CHECK(status IN ('draft', 'published', 'deleted')),
  password TEXT, -- 文章密码，NULL 表示公开
  is_pinned INTEGER DEFAULT 0, -- 是否置顶
  is_hidden INTEGER DEFAULT 0, -- 是否隐藏（unlisted）
  cover_image TEXT, -- 封面图 URL
  kind TEXT DEFAULT 'post', -- 内容类型：post（原创，进首页）/ clipping（剪报，进剪报区）
  source_url TEXT, -- 剪报原文出处，原创为 NULL
  deleted_at INTEGER, -- 软删除时间戳，NULL 表示未删除
  published_at INTEGER DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER DEFAULT (strftime('%s', 'now')),
  revision INTEGER NOT NULL DEFAULT 0,
  view_count INTEGER DEFAULT 0
);

-- 索引
CREATE INDEX IF NOT EXISTS idx_posts_slug ON posts(slug);
CREATE INDEX IF NOT EXISTS idx_posts_category ON posts(category);
CREATE INDEX IF NOT EXISTS idx_posts_published ON posts(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_public_feed ON posts(is_pinned DESC, published_at DESC) WHERE status = 'published' AND deleted_at IS NULL AND password IS NULL AND is_hidden = 0;
CREATE INDEX IF NOT EXISTS idx_posts_admin_updated ON posts(deleted_at, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_category_public ON posts(category, is_pinned DESC, published_at DESC) WHERE status = 'published' AND deleted_at IS NULL AND password IS NULL AND is_hidden = 0;
CREATE INDEX IF NOT EXISTS idx_posts_public_kind_feed ON posts(kind, is_pinned DESC, published_at DESC) WHERE status = 'published' AND deleted_at IS NULL AND password IS NULL AND is_hidden = 0;

-- 全文搜索：FTS5 在 Cloudflare D1 上目前有 shadow table 损坏问题
-- (SQLITE_CORRUPT_VTAB, see emdash-cms/emdash#252). 源码层使用
-- lib/repositories/search.ts 中的 LIKE 回退已经足够覆盖正常使用，
-- 待 D1 对 FTS5 支持稳定后，可通过 db/migrations/enable-fts.sql 重新开启。
-- CREATE VIRTUAL TABLE posts_fts USING fts5(
--   title,
--   content,
--   content=posts,
--   content_rowid=id,
--   tokenize='unicode61'
-- );
--
-- CREATE TRIGGER posts_ai AFTER INSERT ON posts BEGIN
--   INSERT INTO posts_fts(rowid, title, content)
--   VALUES (new.id, new.title, new.content);
-- END;
--
-- CREATE TRIGGER posts_au AFTER UPDATE ON posts BEGIN
--   UPDATE posts_fts SET title = new.title, content = new.content
--   WHERE rowid = new.id;
-- END;
--
-- CREATE TRIGGER posts_ad AFTER DELETE ON posts BEGIN
--   DELETE FROM posts_fts WHERE rowid = old.id;
-- END;

-- 工具墙：收藏的小工具/仓库/Mac 软件/任意好东西
CREATE TABLE IF NOT EXISTS tools (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT,                          -- 可空：other 类型未必有链接
  type TEXT NOT NULL DEFAULT 'url',  -- url / repo / mac-app / other
  description TEXT,                  -- 一句话：我为什么收它
  tags TEXT,                         -- JSON 数组字符串
  icon TEXT,                         -- favicon / 截图 URL
  is_pinned INTEGER DEFAULT 0,
  sort_order INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER DEFAULT (strftime('%s', 'now')),
  is_hidden INTEGER NOT NULL DEFAULT 1,
  published_payload TEXT
);

CREATE INDEX IF NOT EXISTS idx_tools_type ON tools(type);
CREATE INDEX IF NOT EXISTS idx_tools_pinned ON tools(is_pinned DESC, sort_order ASC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tools_public_order ON tools(is_hidden, is_pinned DESC, sort_order ASC, created_at DESC) WHERE published_payload IS NOT NULL;

-- 分类统计表
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  post_count INTEGER DEFAULT 0
);

-- 站点设置表
CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- AI 操作表：编辑器 Ask AI 面板的预设操作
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

-- AI Provider 配置表（API Key 使用加密存储）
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

-- AI 图片模型 Provider 配置表（API Key 使用加密存储）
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

-- AI 生图操作预设表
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

-- 文章元数据生成器配置（摘要 / 标签 / slug / 封面）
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

-- API Token 表（外部工具认证）
CREATE TABLE IF NOT EXISTS api_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  last_used_at INTEGER,
  is_active INTEGER DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_api_tokens_token ON api_tokens(token);

-- 登录限速表
CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT NOT NULL,
  attempted_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_time ON login_attempts(ip, attempted_at);

-- 提示词收藏
CREATE TABLE IF NOT EXISTS prompts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  prompt TEXT NOT NULL,
  category TEXT,
  tags TEXT,
  source_url TEXT,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  is_hidden INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  published_payload TEXT
);

CREATE INDEX IF NOT EXISTS idx_prompts_public_order
  ON prompts (is_hidden, is_pinned DESC, sort_order, updated_at DESC);

-- Hermes / Flomo 知识闭环投影表。只保存来源标识、筛选结论和短摘要，禁止保存 Memo 原文。

CREATE TABLE IF NOT EXISTS agent_sync_runs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK(source = 'flomo'),
  mode TEXT NOT NULL CHECK(mode IN ('hourly', 'nightly', 'reconcile')),
  status TEXT NOT NULL CHECK(status IN ('running', 'succeeded', 'blocked', 'failed')),
  window_start TEXT NOT NULL,
  window_end TEXT NOT NULL,
  discovered_count INTEGER NOT NULL DEFAULT 0,
  selected_count INTEGER NOT NULL DEFAULT 0,
  artifact_count INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT CHECK(error_message IS NULL OR length(error_message) <= 500),
  snapshot_json TEXT,
  started_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  finished_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_agent_sync_runs_status_time
  ON agent_sync_runs(status, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_sync_runs_started
  ON agent_sync_runs(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_sync_runs_status_finished
  ON agent_sync_runs(status, finished_at DESC);

CREATE TABLE IF NOT EXISTS agent_source_items (
  source_id TEXT PRIMARY KEY,
  source_updated_at TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  decision TEXT NOT NULL CHECK(decision IN ('ignored', 'candidate', 'processed', 'blocked')),
  domain TEXT NOT NULL CHECK(domain IN ('work', 'investing', 'knowledge', 'content')),
  decision_reason TEXT NOT NULL CHECK(length(decision_reason) <= 300),
  first_seen_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  last_seen_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  processed_at INTEGER,
  last_run_id TEXT NOT NULL,
  FOREIGN KEY(last_run_id) REFERENCES agent_sync_runs(id)
);

CREATE INDEX IF NOT EXISTS idx_agent_source_items_updated
  ON agent_source_items(source_updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_source_items_decision
  ON agent_source_items(decision, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_source_items_last_seen
  ON agent_source_items(last_seen_at DESC);

CREATE TABLE IF NOT EXISTS knowledge_artifacts (
  artifact_key TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK(type IN ('knowledge', 'topic', 'draft', 'published')),
  domain TEXT NOT NULL CHECK(domain IN ('work', 'investing', 'knowledge', 'content')),
  stage TEXT NOT NULL,
  title TEXT NOT NULL CHECK(length(title) <= 200),
  summary TEXT NOT NULL CHECK(length(summary) <= 500),
  source_ids_json TEXT NOT NULL,
  target_path TEXT,
  public_url TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'archived', 'blocked')),
  first_seen_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  last_run_id TEXT NOT NULL,
  FOREIGN KEY(last_run_id) REFERENCES agent_sync_runs(id)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_artifacts_type_status
  ON knowledge_artifacts(type, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_knowledge_artifacts_domain
  ON knowledge_artifacts(domain, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_knowledge_artifacts_last_run
  ON knowledge_artifacts(last_run_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_artifacts_updated
  ON knowledge_artifacts(updated_at DESC);

-- 插入默认分类
INSERT OR IGNORE INTO categories (name, slug) VALUES
  ('未分类', 'uncategorized'),
  ('AI工具', 'ai-tools'),
  ('AI', 'ai');

CREATE TABLE IF NOT EXISTS post_working_copies (
  post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  payload TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  base_revision INTEGER NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

CREATE TABLE IF NOT EXISTS inbox_items (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  source_url TEXT,
  status TEXT NOT NULL DEFAULT 'inbox' CHECK(status IN ('inbox','organized','archived')),
  target_type TEXT,
  target_id TEXT,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  source_url TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  next_action TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','done','archived')),
  public_url TEXT,
  published_payload TEXT,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS project_links (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('note','post','tool','prompt')),
  target_id TEXT NOT NULL,
  PRIMARY KEY(project_id,kind,target_id)
);
CREATE INDEX IF NOT EXISTS idx_inbox_status_updated ON inbox_items(status,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_archived_updated ON notes(archived, updated_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_projects_status_updated ON projects(status,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_links_target ON project_links(kind, target_id, project_id);

-- Existing admin writes also invalidate the Agent's version, including same-second edits.
CREATE TRIGGER inbox_items_revision AFTER UPDATE ON inbox_items
WHEN NEW.revision = OLD.revision
BEGIN
  UPDATE inbox_items SET revision=OLD.revision+1 WHERE id=NEW.id;
END;
CREATE TRIGGER notes_revision AFTER UPDATE ON notes
WHEN NEW.revision = OLD.revision
BEGIN
  UPDATE notes SET revision=OLD.revision+1 WHERE id=NEW.id;
END;
CREATE TRIGGER projects_revision AFTER UPDATE ON projects
WHEN NEW.revision = OLD.revision
BEGIN
  UPDATE projects SET revision=OLD.revision+1 WHERE id=NEW.id;
END;
CREATE TRIGGER project_links_revision_insert AFTER INSERT ON project_links
BEGIN
  UPDATE projects SET updated_at=strftime('%s','now') WHERE id=NEW.project_id;
END;
CREATE TRIGGER project_links_revision_delete AFTER DELETE ON project_links
BEGIN
  UPDATE projects SET updated_at=strftime('%s','now') WHERE id=OLD.project_id;
END;

-- Persist creation receipts; never store the authentication token or source content here.
CREATE TABLE agent_brain_creates (
  key_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('inbox','notes','projects')),
  request_hash TEXT NOT NULL,
  item_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
-- Apply once after a production backup and recovery rehearsal.
-- No content or credentials: receipts bind one logical workflow to its input versions.
CREATE TABLE agent_brain_workflows (
  key_hash TEXT PRIMARY KEY,
  request_hash TEXT NOT NULL,
  execution_id TEXT NOT NULL,
  inbox_id TEXT NOT NULL,
  note_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  created_note INTEGER NOT NULL CHECK(created_note IN (0,1)),
  added_link INTEGER NOT NULL CHECK(added_link IN (0,1)),
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
-- X post drafts and content-free creation receipts.
CREATE TABLE IF NOT EXISTS x_drafts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL DEFAULT 'ai' CHECK(account_id IN ('ai','bg')),
  edited_content TEXT,
  content TEXT NOT NULL,
  source_url TEXT,
  source_type TEXT NOT NULL DEFAULT 'other',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','posted','discarded')),
  posted_url TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE INDEX IF NOT EXISTS idx_x_drafts_account_status_created ON x_drafts(account_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_x_drafts_status_created ON x_drafts(status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_x_drafts_created ON x_drafts(created_at DESC);
CREATE TRIGGER IF NOT EXISTS x_drafts_revision AFTER UPDATE ON x_drafts
WHEN NEW.revision = OLD.revision
BEGIN
  UPDATE x_drafts SET revision=OLD.revision+1 WHERE id=NEW.id;
END;
CREATE TABLE IF NOT EXISTS x_draft_creates (
  key_hash TEXT PRIMARY KEY,
  request_hash TEXT NOT NULL,
  draft_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);

-- Studio library (2026-10-24)
-- Apply once, after backing up and rehearsing against the existing database.
-- Source content stays in its original tables; this adds private library metadata.
CREATE TABLE library_metadata (
  kind TEXT NOT NULL CHECK(kind IN ('note','inbox','tool','prompt','inspiration','artifact','post')),
  item_id TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT '',
  display_title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  saved_reason TEXT NOT NULL DEFAULT '',
  topics_json TEXT NOT NULL DEFAULT '[]',
  submitted_by TEXT NOT NULL DEFAULT 'unknown' CHECK(submitted_by IN ('unknown','agent','manual')),
  source_status TEXT NOT NULL DEFAULT 'unknown' CHECK(source_status IN ('unknown','available','unavailable')),
  decision_question TEXT NOT NULL DEFAULT '',
  favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
  canonical_source TEXT,
  mutation_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  source_title TEXT NOT NULL DEFAULT '',
  content_preview TEXT NOT NULL DEFAULT '',
  source_url TEXT,
  source_created_at INTEGER NOT NULL DEFAULT 0,
  source_updated_at INTEGER NOT NULL DEFAULT 0,
  source_archived INTEGER NOT NULL DEFAULT 0,
  effective_archived INTEGER GENERATED ALWAYS AS (CASE WHEN source_archived != 0 OR archived != 0 THEN 1 ELSE 0 END) VIRTUAL,
  has_decision INTEGER GENERATED ALWAYS AS (CASE WHEN length(trim(decision_question)) > 0 THEN 1 ELSE 0 END) VIRTUAL,
  quality_status TEXT NOT NULL DEFAULT 'allow',
  quality_score INTEGER NOT NULL DEFAULT 100,
  quality_reasons_json TEXT NOT NULL DEFAULT '[]',
  content_fingerprint TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(kind,item_id)
);
CREATE INDEX library_source_lookup ON library_metadata(kind,canonical_source);
CREATE INDEX IF NOT EXISTS idx_library_meta_filter ON library_metadata(archived, favorite, kind, item_id);
CREATE INDEX IF NOT EXISTS idx_lib_meta_default_newest
  ON library_metadata(effective_archived, source_created_at DESC, kind, item_id)
  WHERE effective_archived = 0 AND kind != 'inspiration' AND kind != 'post';
CREATE INDEX IF NOT EXISTS idx_lib_meta_default_updated
  ON library_metadata(effective_archived, source_updated_at DESC, kind, item_id)
  WHERE effective_archived = 0 AND kind != 'inspiration' AND kind != 'post';
CREATE INDEX IF NOT EXISTS idx_lib_meta_decisions
  ON library_metadata(has_decision, effective_archived, source_updated_at DESC, kind, item_id)
  WHERE effective_archived = 0 AND kind != 'inspiration' AND kind != 'post' AND has_decision = 1;
CREATE INDEX IF NOT EXISTS idx_lib_meta_kind_created
  ON library_metadata(effective_archived, kind, source_created_at DESC, item_id);
CREATE INDEX IF NOT EXISTS idx_lib_meta_content_type_created
  ON library_metadata(effective_archived, content_type, source_created_at DESC, kind, item_id);
CREATE INDEX IF NOT EXISTS idx_lib_meta_favorite_created
  ON library_metadata(favorite, effective_archived, source_created_at DESC, kind, item_id)
  WHERE effective_archived = 0 AND favorite = 1 AND kind != 'inspiration';
CREATE INDEX IF NOT EXISTS idx_library_meta_quality
  ON library_metadata(effective_archived, quality_status, kind, item_id);
CREATE INDEX IF NOT EXISTS idx_library_meta_fingerprint
  ON library_metadata(content_fingerprint)
  WHERE content_fingerprint != '';
CREATE TABLE library_captures (
  key_hash TEXT PRIMARY KEY,
  request_hash TEXT NOT NULL,
  execution_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  item_id TEXT NOT NULL,
  created INTEGER NOT NULL CHECK(created IN (0,1)),
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE TABLE library_collection_links (
  collection_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('inbox','inspiration','artifact')),
  item_id TEXT NOT NULL,
  PRIMARY KEY(collection_id,kind,item_id)
);
CREATE INDEX IF NOT EXISTS idx_lib_col_links_item
  ON library_collection_links(kind, item_id, collection_id);
CREATE TRIGGER library_metadata_revision AFTER UPDATE ON library_metadata
WHEN NEW.revision=OLD.revision BEGIN
  UPDATE library_metadata SET revision=OLD.revision+1 WHERE kind=NEW.kind AND item_id=NEW.item_id;
END;

INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
SELECT 'note',CAST(id AS TEXT),title,substr(content,1,240),source_url,COALESCE(created_at,0),COALESCE(updated_at,0),COALESCE(archived,0) FROM notes;
CREATE TRIGGER library_note_insert AFTER INSERT ON notes BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('note',CAST(NEW.id AS TEXT),NEW.title,substr(NEW.content,1,240),NEW.source_url,COALESCE(NEW.created_at,0),COALESCE(NEW.updated_at,0),COALESCE(NEW.archived,0))
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived;
END;
CREATE TRIGGER library_note_update AFTER UPDATE ON notes BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('note',CAST(NEW.id AS TEXT),NEW.title,substr(NEW.content,1,240),NEW.source_url,COALESCE(NEW.created_at,0),COALESCE(NEW.updated_at,0),COALESCE(NEW.archived,0))
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived,revision=revision+1;
END;
CREATE TRIGGER library_note_delete AFTER DELETE ON notes BEGIN
  DELETE FROM library_metadata WHERE kind='note' AND item_id=CAST(OLD.id AS TEXT);
END;

INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
SELECT 'inbox',CAST(id AS TEXT),title,substr(content,1,240),source_url,COALESCE(created_at,0),COALESCE(updated_at,0),(status!='inbox') FROM inbox_items;
CREATE TRIGGER library_inbox_insert AFTER INSERT ON inbox_items BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('inbox',CAST(NEW.id AS TEXT),NEW.title,substr(NEW.content,1,240),NEW.source_url,COALESCE(NEW.created_at,0),COALESCE(NEW.updated_at,0),(NEW.status!='inbox'))
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived;
END;
CREATE TRIGGER library_inbox_update AFTER UPDATE ON inbox_items BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('inbox',CAST(NEW.id AS TEXT),NEW.title,substr(NEW.content,1,240),NEW.source_url,COALESCE(NEW.created_at,0),COALESCE(NEW.updated_at,0),(NEW.status!='inbox'))
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived,revision=revision+1;
END;
CREATE TRIGGER library_inbox_delete AFTER DELETE ON inbox_items BEGIN
  DELETE FROM library_metadata WHERE kind='inbox' AND item_id=CAST(OLD.id AS TEXT);
END;

INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
SELECT 'tool',CAST(id AS TEXT),name,substr(COALESCE(description,''),1,240),url,COALESCE(created_at,0),COALESCE(updated_at,0),0 FROM tools;
CREATE TRIGGER library_tool_insert AFTER INSERT ON tools BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('tool',CAST(NEW.id AS TEXT),NEW.name,substr(COALESCE(NEW.description,''),1,240),NEW.url,COALESCE(NEW.created_at,0),COALESCE(NEW.updated_at,0),0)
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived;
END;
CREATE TRIGGER library_tool_update AFTER UPDATE ON tools BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('tool',CAST(NEW.id AS TEXT),NEW.name,substr(COALESCE(NEW.description,''),1,240),NEW.url,COALESCE(NEW.created_at,0),COALESCE(NEW.updated_at,0),0)
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived,revision=revision+1;
END;
CREATE TRIGGER library_tool_delete AFTER DELETE ON tools BEGIN
  DELETE FROM library_metadata WHERE kind='tool' AND item_id=CAST(OLD.id AS TEXT);
END;

INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
SELECT 'prompt',CAST(id AS TEXT),title,substr(prompt,1,240),source_url,COALESCE(created_at,0),COALESCE(updated_at,0),0 FROM prompts;
CREATE TRIGGER library_prompt_insert AFTER INSERT ON prompts BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('prompt',CAST(NEW.id AS TEXT),NEW.title,substr(NEW.prompt,1,240),NEW.source_url,COALESCE(NEW.created_at,0),COALESCE(NEW.updated_at,0),0)
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived;
END;
CREATE TRIGGER library_prompt_update AFTER UPDATE ON prompts BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('prompt',CAST(NEW.id AS TEXT),NEW.title,substr(NEW.prompt,1,240),NEW.source_url,COALESCE(NEW.created_at,0),COALESCE(NEW.updated_at,0),0)
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived,revision=revision+1;
END;
CREATE TRIGGER library_prompt_delete AFTER DELETE ON prompts BEGIN
  DELETE FROM library_metadata WHERE kind='prompt' AND item_id=CAST(OLD.id AS TEXT);
END;

INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
SELECT 'inspiration',CAST(id AS TEXT),substr(content,1,80),substr(content,1,240),source_url,COALESCE(created_at,0),COALESCE(updated_at,0),(status='discarded') FROM x_drafts;
CREATE TRIGGER library_inspiration_insert AFTER INSERT ON x_drafts BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('inspiration',CAST(NEW.id AS TEXT),substr(NEW.content,1,80),substr(NEW.content,1,240),NEW.source_url,COALESCE(NEW.created_at,0),COALESCE(NEW.updated_at,0),(NEW.status='discarded'))
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived;
END;
CREATE TRIGGER library_inspiration_update AFTER UPDATE ON x_drafts BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('inspiration',CAST(NEW.id AS TEXT),substr(NEW.content,1,80),substr(NEW.content,1,240),NEW.source_url,COALESCE(NEW.created_at,0),COALESCE(NEW.updated_at,0),(NEW.status='discarded'))
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived,revision=revision+1;
END;
CREATE TRIGGER library_inspiration_delete AFTER DELETE ON x_drafts BEGIN
  DELETE FROM library_metadata WHERE kind='inspiration' AND item_id=CAST(OLD.id AS TEXT);
END;

INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
SELECT 'artifact',CAST(artifact_key AS TEXT),title,substr(summary,1,240),public_url,COALESCE(first_seen_at,0),COALESCE(updated_at,0),(status!='active') FROM knowledge_artifacts;
CREATE TRIGGER library_artifact_insert AFTER INSERT ON knowledge_artifacts BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('artifact',CAST(NEW.artifact_key AS TEXT),NEW.title,substr(NEW.summary,1,240),NEW.public_url,COALESCE(NEW.first_seen_at,0),COALESCE(NEW.updated_at,0),(NEW.status!='active'))
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived;
END;
CREATE TRIGGER library_artifact_update AFTER UPDATE ON knowledge_artifacts BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('artifact',CAST(NEW.artifact_key AS TEXT),NEW.title,substr(NEW.summary,1,240),NEW.public_url,COALESCE(NEW.first_seen_at,0),COALESCE(NEW.updated_at,0),(NEW.status!='active'))
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived,revision=revision+1;
END;
CREATE TRIGGER library_artifact_delete AFTER DELETE ON knowledge_artifacts BEGIN
  DELETE FROM library_metadata WHERE kind='artifact' AND item_id=CAST(OLD.artifact_key AS TEXT);
END;

INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
SELECT 'post',CAST(slug AS TEXT),title,substr(content,1,240),source_url,COALESCE(published_at,0),COALESCE(updated_at,0),(deleted_at IS NOT NULL) FROM posts;
CREATE TRIGGER library_post_insert AFTER INSERT ON posts BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('post',CAST(NEW.slug AS TEXT),NEW.title,substr(NEW.content,1,240),NEW.source_url,COALESCE(NEW.published_at,0),COALESCE(NEW.updated_at,0),(NEW.deleted_at IS NOT NULL))
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived;
END;
CREATE TRIGGER library_post_update AFTER UPDATE OF slug, title, content, description, category, tags, status, source_url, is_hidden, deleted_at ON posts BEGIN
  INSERT INTO library_metadata(kind,item_id,source_title,content_preview,source_url,source_created_at,source_updated_at,source_archived)
  VALUES ('post',CAST(NEW.slug AS TEXT),NEW.title,substr(NEW.content,1,240),NEW.source_url,COALESCE(NEW.published_at,0),COALESCE(NEW.updated_at,0),(NEW.deleted_at IS NOT NULL))
  ON CONFLICT(kind,item_id) DO UPDATE SET
    source_title=excluded.source_title,content_preview=excluded.content_preview,source_url=excluded.source_url,
    source_created_at=excluded.source_created_at,source_updated_at=excluded.source_updated_at,source_archived=excluded.source_archived,revision=revision+1;
END;
CREATE TRIGGER library_post_delete AFTER DELETE ON posts BEGIN
  DELETE FROM library_metadata WHERE kind='post' AND item_id=CAST(OLD.slug AS TEXT);
END;

-- D1 limits each compound SELECT to five terms. LIMIT prevents flattening.
CREATE VIEW library_private_content AS
SELECT 'note' AS kind,id,title,content,source_url,created_at,updated_at,archived FROM notes
UNION ALL SELECT 'inbox',id,title,content,source_url,created_at,updated_at,status!='inbox' FROM inbox_items
UNION ALL SELECT 'tool',CAST(id AS TEXT),name,COALESCE(description,''),url,created_at,updated_at,0 FROM tools
UNION ALL SELECT 'prompt',CAST(id AS TEXT),title,prompt,source_url,created_at,updated_at,0 FROM prompts
UNION ALL SELECT 'inspiration',id,substr(content,1,80),content,source_url,created_at,updated_at,status='discarded' FROM x_drafts
;
CREATE VIEW library_content AS
SELECT * FROM (SELECT * FROM library_private_content LIMIT -1)
UNION ALL SELECT 'artifact',artifact_key,title,summary,public_url,first_seen_at,updated_at,status!='active' FROM knowledge_artifacts
UNION ALL SELECT 'post',slug,title,content,source_url,published_at,updated_at,deleted_at IS NOT NULL FROM posts;
CREATE VIEW library_members AS
SELECT project_id AS collection_id,kind,
 CASE WHEN kind='post' THEN COALESCE((SELECT slug FROM posts WHERE id = CAST(target_id AS INTEGER) AND CAST(id AS TEXT) = target_id),target_id) ELSE target_id END AS item_id
FROM project_links
UNION ALL SELECT collection_id,kind,item_id FROM library_collection_links;
CREATE TRIGGER library_collection_insert AFTER INSERT ON library_collection_links BEGIN
  UPDATE projects SET updated_at=strftime('%s','now') WHERE id=NEW.collection_id;
END;
CREATE TRIGGER library_collection_delete AFTER DELETE ON library_collection_links BEGIN
  UPDATE projects SET updated_at=strftime('%s','now') WHERE id=OLD.collection_id;
END;
-- Private, single-admin usage state. Never changes content revisions or public snapshots.
CREATE TABLE admin_recent_items (
  kind TEXT NOT NULL, item_id TEXT NOT NULL, viewed_at INTEGER NOT NULL,
  PRIMARY KEY(kind,item_id)
);
CREATE INDEX admin_recent_items_order ON admin_recent_items(viewed_at DESC);
CREATE TABLE admin_recent_searches (
  query_key TEXT PRIMARY KEY, query_json TEXT NOT NULL, used_at INTEGER NOT NULL
);
CREATE TABLE admin_collection_preferences (
  collection_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  pinned INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE library_member_preferences (
  collection_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, item_id TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(collection_id,kind,item_id)
);
-- Portfolio projects: public /work source and private project hub (separate from library collections).
CREATE TABLE IF NOT EXISTS portfolio_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','maintained','paused','archived')),
  tags TEXT,
  site_url TEXT,
  repo_url TEXT,
  repo_public INTEGER NOT NULL DEFAULT 0,
  -- Private quick links (staging, consoles, docs) and the local checkout path never enter the public payload.
  links TEXT,
  local_path TEXT,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  published_payload TEXT,
  published_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
);
CREATE INDEX IF NOT EXISTS idx_portfolio_projects_order ON portfolio_projects(is_pinned DESC, sort_order, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_portfolio_public_order ON portfolio_projects(is_pinned DESC, sort_order, updated_at DESC, id) WHERE published_payload IS NOT NULL AND status != 'archived';
