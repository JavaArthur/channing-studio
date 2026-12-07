import '@/styles/admin.css'
import '@/styles/learning.css'

// Keep private workspace styles out of public entry points, including the homepage.
// Route-specific prose/operations/KaTeX CSS is loaded only by /admin/learning, /admin/library, /admin/operations, and /editor.
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children
}
