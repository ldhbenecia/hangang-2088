import type { HtmlTagDescriptor, Plugin } from 'vite';

export const SITE_NAME = '한강 HANGANG';
export const SITE_TITLE = '한강 HANGANG · 2088년 서울의 밤을 날아다니는 3D 도시';
export const OG_IMAGE = 'og-image.jpg'; // public/, 1200×630
export const SITE_DESCRIPTION =
  '2088년 서울의 밤, 한강과 대교, 남산, 여의도, 강남의 네온 사이를 마우스와 키보드로 날아다니는 브라우저 3D 도시. Fly through a neon-lit 3D Seoul of 2088 in your browser.';

export interface SeoEnv {
  SITE_ORIGIN?: string;
  GITHUB_REPOSITORY_OWNER?: string; // Actions가 모든 단계에 넣어 준다
}

// 절대 주소는 origin을 알고 base가 절대 경로일 때(배포 빌드)만 만든다. 로컬과 e2e의 './'는 null.
export function siteUrl(base: string, env: SeoEnv): string | null {
  if (!base.startsWith('/')) return null;
  const owner = env.GITHUB_REPOSITORY_OWNER?.toLowerCase();
  const origin = env.SITE_ORIGIN ?? (owner ? `https://${owner}.github.io` : undefined);
  if (!origin || !/^https?:\/\/[^/]+$/.test(origin)) return null;
  return origin + (base.endsWith('/') ? base : `${base}/`);
}

export function jsonLd(url: string | null, owner: string | undefined): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: SITE_NAME,
    alternateName: 'HANGANG 2088',
    description: SITE_DESCRIPTION,
    applicationCategory: 'EntertainmentApplication',
    operatingSystem: 'Any (WebGL 2)',
    browserRequirements: 'Requires JavaScript and WebGL 2',
    inLanguage: ['ko', 'en'],
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW' },
    ...(url ? { url, image: url + OG_IMAGE } : {}),
    ...(owner
      ? { author: { '@type': 'Person', name: owner, url: `https://github.com/${owner}` } }
      : {}),
  };
}

export function headTags(url: string | null, owner: string | undefined): HtmlTagDescriptor[] {
  const meta = (attrs: Record<string, string>): HtmlTagDescriptor => ({
    tag: 'meta',
    attrs,
    injectTo: 'head',
  });
  const tags: HtmlTagDescriptor[] = [];
  if (url) {
    tags.push(
      { tag: 'link', attrs: { rel: 'canonical', href: url }, injectTo: 'head' },
      meta({ property: 'og:url', content: url }),
      meta({ property: 'og:image', content: url + OG_IMAGE }), // 공유 미리보기는 절대 주소만 읽는다
      meta({ name: 'twitter:image', content: url + OG_IMAGE }),
    );
  }
  tags.push({
    tag: 'script',
    attrs: { type: 'application/ld+json' },
    children: JSON.stringify(jsonLd(url, owner)).replace(/</g, '\\u003c'),
    injectTo: 'head',
  });
  return tags;
}

export function robotsTxt(url: string | null): string {
  return `User-agent: *\nAllow: /\n${url ? `\nSitemap: ${url}sitemap.xml\n` : ''}`;
}

export function sitemapXml(url: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `  <url><loc>${url}</loc></url>`,
    '</urlset>',
    '',
  ].join('\n');
}

export function seoHead(env: SeoEnv = process.env): Plugin {
  let url: string | null = null;
  const owner = env.GITHUB_REPOSITORY_OWNER;
  return {
    name: 'hangang-seo-head',
    apply: 'build',
    configResolved(config) {
      url = siteUrl(config.base, env);
    },
    transformIndexHtml: () => headTags(url, owner),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robotsTxt(url) });
      if (url) this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemapXml(url) });
    },
  };
}
