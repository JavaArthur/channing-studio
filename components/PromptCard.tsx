import type { Prompt } from '@/lib/repositories/prompts'
import { PromptCopyButton } from '@/components/PromptCopyButton'
import { ArrowUpRight } from 'lucide-react'
import { StudioLink } from '@/components/StudioSection'

export function PromptCard({ prompt }: { prompt: Prompt }) {
  return (
    <article id={`prompt-${prompt.id}`} className="public-prompt-card">
      <div className="public-prompt-specbar">
        <div className="public-prompt-specmeta">
          {prompt.category && (
            <span className="public-prompt-category">{prompt.category}</span>
          )}
          {prompt.tags.length > 0 && (
            <ul className="public-prompt-tags" aria-label="标签">
              {prompt.tags.map((tag) => (
                <li key={tag}>#{tag}</li>
              ))}
            </ul>
          )}
        </div>
        <PromptCopyButton prompt={prompt.prompt} />
      </div>

      <h2 className="public-prompt-title">{prompt.title}</h2>

      {prompt.description && (
        <p className="studio-card-description">{prompt.description}</p>
      )}

      <details className="public-prompt-disclosure">
        <summary className="public-prompt-summary">
          <span>查看提示词正文</span>
          <span className="public-prompt-summary-toggle" aria-hidden="true" />
        </summary>
        <pre
          className="public-prompt-body"
          tabIndex={0}
          aria-label={`${prompt.title}：提示词正文`}
        >
          {prompt.prompt}
        </pre>
      </details>

      {prompt.source_url && (
        <div className="public-prompt-source">
          <StudioLink href={prompt.source_url} className="public-text-link">
            查看来源
            <ArrowUpRight aria-hidden="true" size={14} />
          </StudioLink>
        </div>
      )}
    </article>
  )
}
