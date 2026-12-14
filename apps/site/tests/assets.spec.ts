import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assetFile } from '../src/lib/assets';

const repoRoot = resolve(import.meta.dirname, '../../..');

describe('the assets of the dev server', () => {
  it('serves the logo and the images, below any base', () => {
    expect(assetFile(repoRoot, '/logo.svg?v=1')).toBe(
      resolve(repoRoot, 'apps/web/public/favicon.svg'),
    );
    expect(assetFile(repoRoot, '/ariadne/images/guide/hero-light.png')).toBe(
      resolve(repoRoot, 'docs/images/guide/hero-light.png'),
    );
  });

  it('serves nothing else: not a folder, a missing file or a file outside the assets', () => {
    expect(assetFile(repoRoot, '/guide/viewer')).toBeNull();
    expect(assetFile(repoRoot, '/images/guide')).toBeNull();
    expect(assetFile(repoRoot, '/images/nowhere.png')).toBeNull();
    expect(assetFile(repoRoot, '/images/..%2F..%2Fpackage.json')).toBeNull();
  });
});
