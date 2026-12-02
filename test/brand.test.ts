import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_NAME, APP_SHORT_NAME } from '../src/brand';

describe('special-edition branding', () => {
  it('uses the official name and short name in the manifest', () => {
    const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
    expect(APP_NAME).toBe("Daddy's Amazing Chess App");
    expect(APP_SHORT_NAME).toBe("Daddy's Chess");
    expect(manifest.name).toBe(APP_NAME);
    expect(manifest.short_name).toBe(APP_SHORT_NAME);
  });

  it('uses the official name in the page title and the short name under the iOS icon', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html).toMatch(/<title>Daddy's Amazing Chess App<\/title>/);
    expect(html).toMatch(/apple-mobile-web-app-title" content="Daddy's Chess"/);
  });
});
