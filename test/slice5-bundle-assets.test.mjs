import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = process.cwd();
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('unused zod and @phosphor-icons/react dependencies are removed from package.json and nav components', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies?.zod, undefined, 'zod should be removed from dependencies');
  assert.equal(
    pkg.dependencies?.['@phosphor-icons/react'],
    undefined,
    '@phosphor-icons/react should be removed from dependencies',
  );

  for (const rel of [
    'src/components/TopHeader.tsx',
    'src/components/BottomNav.tsx',
    'src/components/SideMenu.tsx',
    'src/components/FloatingActionButton.tsx',
  ]) {
    const src = read(rel);
    assert.doesNotMatch(src, /@phosphor-icons\/react/, `${rel} must not import @phosphor-icons/react`);
    assert.match(src, /from 'lucide-react'/, `${rel} should import icons from lucide-react`);
  }

  // Phosphor's List is a hamburger menu, while Lucide's List is a bulleted list;
  // TopHeader must use Lucide's Menu icon for the drawer toggle.
  const topHeader = read('src/components/TopHeader.tsx');
  assert.match(topHeader, /\bMenu\b/, 'TopHeader must use Lucide Menu for the drawer button');
  assert.doesNotMatch(topHeader, /<List\b/, 'TopHeader must not render Lucide List as the hamburger icon');

  // WCAG 1.4.1: BottomNav active state must change non-color visual cues
  // (stroke weight and active indicator bar in addition to the sliding tile).
  const bottomNav = read('src/components/BottomNav.tsx');
  assert.match(bottomNav, /strokeWidth=\{active \?/, 'BottomNav should vary strokeWidth for active tab');
});

test('unused scaffold leftovers are deleted', () => {
  for (const rel of [
    'agent.py',
    'src/assets/hero.png',
    'src/assets/react.svg',
    'src/assets/vite.svg',
  ]) {
    assert.equal(existsSync(join(root, rel)), false, `${rel} should be deleted`);
  }
});

test('public PNG assets stay optimized while preserving exact PNG dimensions', () => {
  const readPngDims = (rel) => {
    const buf = readFileSync(join(root, rel));
    // PNG magic header + IHDR chunk starts at byte 16 (width uint32 BE, height uint32 BE)
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${rel} must be a valid PNG`);
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
      bytes: statSync(join(root, rel)).size,
    };
  };

  const og = readPngDims('public/og-image.png');
  assert.equal(og.width, 1200, 'og-image.png must keep 1200px OG width');
  assert.equal(og.height, 630, 'og-image.png must keep 630px OG height');
  assert.ok(og.bytes < 150_000, `og-image.png should stay under 150 KB (got ${og.bytes} bytes)`);

  const logo = readPngDims('public/toclogo.png');
  assert.equal(logo.width, 1344, 'toclogo.png must keep original 1344px width');
  assert.equal(logo.height, 768, 'toclogo.png must keep original 768px height');
  assert.ok(logo.bytes < 80_000, `toclogo.png should stay under 80 KB (got ${logo.bytes} bytes)`);
});

test('vite.config.ts configures Rolldown vendor code splitting chunks', () => {
  const viteCfg = read('vite.config.ts');
  assert.match(viteCfg, /rolldownOptions/);
  assert.match(viteCfg, /codeSplitting/);
  for (const chunk of ['vendor-react', 'vendor-supabase', 'vendor-motion', 'vendor-query', 'vendor-sentry']) {
    assert.match(viteCfg, new RegExp(`'${chunk}'`), `vite.config.ts should define ${chunk} chunk`);
  }
});
