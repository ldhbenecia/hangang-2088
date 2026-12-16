import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  SITE_DESCRIPTION,
  SITE_TITLE,
  headTags,
  jsonLd,
  robotsTxt,
  siteUrl,
  sitemapXml,
} from '../scripts/seo-head';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const head = html.slice(0, html.indexOf('</head>'));

function metaContent(key: string): string | undefined {
  const re = new RegExp(`<meta\\s+(?:name|property)="${key}"\\s+content="([^"]*)"`);
  return re.exec(head)?.[1];
}

describe('index.html head', () => {
  it('제목과 설명이 플러그인 상수와 같다', () => {
    expect(/<title>([^<]*)<\/title>/.exec(head)?.[1]).toBe(SITE_TITLE);
    expect(metaContent('description')).toBe(SITE_DESCRIPTION);
  });

  it('공유 메타가 모두 있다', () => {
    expect(metaContent('og:title')).toBe(SITE_TITLE);
    expect(metaContent('og:description')).toBe(SITE_DESCRIPTION);
    expect(metaContent('og:type')).toBe('website');
    expect(metaContent('og:locale')).toBe('ko_KR');
    expect(metaContent('twitter:card')).toBe('summary_large_image');
    expect(metaContent('og:image:width')).toBe('1200');
    expect(metaContent('og:image:height')).toBe('630');
    expect(head).toMatch(/rel="apple-touch-icon" href="\/apple-touch-icon.png"/);
    expect(head).toMatch(/rel="manifest" href="\/manifest.webmanifest"/);
    expect(metaContent('twitter:title')).toBe(SITE_TITLE);
  });

  it('주소를 박아 두지 않는다', () => {
    expect(html).not.toMatch(/github\.io/);
    expect(head).not.toMatch(/rel="canonical"/);
  });

  it('보이지 않는 소개와 noscript 안내가 본문에 있다', () => {
    expect(html).toMatch(/<section class="sr-only"[^>]*>\s*<h1/);
    expect(html).toMatch(/<noscript>[\s\S]*WebGL[\s\S]*<\/noscript>/);
    const intro = /<section class="sr-only"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(intro).not.toMatch(/<(a|button|input)\b/); // 탭 순서가 HUD보다 앞에 끼지 않게
  });
});

describe('siteUrl', () => {
  it('배포 base와 저장소 주인으로 주소를 만든다', () => {
    expect(siteUrl('/hangang-2088/', { GITHUB_REPOSITORY_OWNER: 'Someone' })).toBe(
      'https://someone.github.io/hangang-2088/',
    );
  });

  it('SITE_ORIGIN이 주인보다 앞선다', () => {
    expect(
      siteUrl('/x', { SITE_ORIGIN: 'https://example.com', GITHUB_REPOSITORY_OWNER: 'a' }),
    ).toBe('https://example.com/x/');
  });

  it('상대 base나 origin이 없으면 만들지 않는다', () => {
    expect(siteUrl('./', { GITHUB_REPOSITORY_OWNER: 'a' })).toBeNull();
    expect(siteUrl('/x/', {})).toBeNull();
    expect(siteUrl('/x/', { SITE_ORIGIN: 'https://example.com/path' })).toBeNull();
  });
});

describe('headTags', () => {
  it('canonical과 og:url이 base를 따른다', () => {
    const url = 'https://a.github.io/repo/';
    const tags = headTags(url, 'a');
    expect(tags).toContainEqual(
      expect.objectContaining({ tag: 'link', attrs: { rel: 'canonical', href: url } }),
    );
    expect(tags).toContainEqual(
      expect.objectContaining({ attrs: { property: 'og:url', content: url } }),
    );
    expect(tags).toContainEqual(
      expect.objectContaining({ attrs: { property: 'og:image', content: `${url}og-image.jpg` } }),
    );
    expect(tags).toContainEqual(
      expect.objectContaining({ attrs: { name: 'twitter:image', content: `${url}og-image.jpg` } }),
    );
  });

  it('주소를 모르면 절대 주소 태그 없이 JSON-LD만 낸다', () => {
    const tags = headTags(null, undefined);
    expect(tags).toHaveLength(1);
    expect(tags[0]?.attrs).toEqual({ type: 'application/ld+json' });
  });

  it('JSON-LD는 이름, 설명, 언어, 주소, 만든 이를 담고 </script>로 끊기지 않는다', () => {
    const ld = jsonLd('https://a.github.io/repo/', 'a');
    expect(ld).toMatchObject({
      '@type': 'WebApplication',
      name: '한강 HANGANG',
      description: SITE_DESCRIPTION,
      inLanguage: ['ko', 'en'],
      url: 'https://a.github.io/repo/',
      author: { name: 'a' },
    });
    const children = headTags(null, undefined)[0]?.children;
    expect(typeof children === 'string' && !children.includes('<')).toBe(true);
  });
});

describe('public 정적 파일', () => {
  const pub = (f: string): URL => new URL(`../public/${f}`, import.meta.url);

  it('공유 이미지가 있고 200 KB 이하다', () => {
    expect(statSync(pub('og-image.jpg')).size).toBeLessThanOrEqual(200 * 1024);
  });

  it('manifest의 아이콘이 모두 있고 경로가 base를 따르는 상대 경로다', () => {
    const m = JSON.parse(readFileSync(pub('manifest.webmanifest'), 'utf8')) as {
      start_url: string;
      icons: { src: string }[];
    };
    expect(m.start_url).toBe('./');
    for (const icon of m.icons) {
      expect(icon.src).not.toMatch(/^\//);
      expect(statSync(pub(icon.src)).isFile()).toBe(true);
    }
    expect(statSync(pub('apple-touch-icon.png')).isFile()).toBe(true);
  });
});

describe('robots, sitemap', () => {
  it('sitemap은 사이트 주소 하나를 담고 robots가 가리킨다', () => {
    const url = 'https://a.github.io/repo/';
    expect(sitemapXml(url)).toContain(`<loc>${url}</loc>`);
    expect(robotsTxt(url)).toContain(`Sitemap: ${url}sitemap.xml`);
    expect(robotsTxt(null)).not.toContain('Sitemap');
    expect(robotsTxt(null)).toMatch(/^User-agent: \*\nAllow: \//);
  });
});
