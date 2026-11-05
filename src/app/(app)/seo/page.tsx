"use client";

import Link from "next/link";
import { useState } from "react";
import { useApi } from "@/lib/client";
import { Empty, ErrorBanner, Loading, PageHeader, Panel } from "@/components/ui";
import { ContentList, GenerateForm } from "@/components/generate-form";

const FORMATS = [
  { id: "blog_article", label: "Blog article" },
  { id: "landing_page", label: "SEO landing page" },
  { id: "guide", label: "Downloadable guide" },
  { id: "document", label: "Keyword plan, content brief, FAQ or metadata" },
];

export default function SeoStudioPage() {
  const blogs = useApi<any[]>("/api/content?type=blog_article");
  const pages = useApi<any[]>("/api/content?type=landing_page");
  const guides = useApi<any[]>("/api/content?type=guide");
  const [key, setKey] = useState(0);
  const items = [...(blogs.data ?? []), ...(pages.data ?? []), ...(guides.data ?? [])].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  const refresh = () => { blogs.reload(); pages.reload(); guides.reload(); setKey(key + 1); };
  const loading = blogs.loading && !blogs.data;

  return (
    <>
      <PageHeader title="SEO and Blog Studio" description="Write search-focused pages for people first. Keyword volumes are never invented, so estimates stay labeled as assumptions." />
      <div className="grid lg:grid-cols-[1.1fr_1fr] gap-4 items-start">
        <Panel title="New SEO content">
          <GenerateForm formats={FORMATS} showKeyword submitLabel="Generate SEO draft" briefPlaceholder="Topic, key points and the question this page should answer" onFinished={refresh} />
          <p className="text-[13px] text-ink-3 mt-3">For keyword research, a full article and social posts together, use the <Link className="text-ultra underline" href="/commander">SEO article package</Link> in the Commander.</p>
        </Panel>
        <Panel title="SEO library" flush>
          {loading ? <Loading /> : blogs.error ? <div className="p-4"><ErrorBanner error={blogs.error} onRetry={refresh} /></div> : items.length === 0 ? <Empty title="No SEO content yet">Your articles, landing pages and guides will appear here.</Empty> : <ContentList items={items} />}
        </Panel>
      </div>
    </>
  );
}
