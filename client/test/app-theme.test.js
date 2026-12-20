import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_THEME, luminance, mergeMantineTheme } from '@mantine/core';
import AppTheme, { cssVariablesResolver } from '../src/AppTheme.js';

const theme = mergeMantineTheme(DEFAULT_THEME, AppTheme);
const { variables, light, dark } = cssVariablesResolver(theme);

test('garden defaults use the resolved palette before a color scheme is set', () => {
  const gardenInk = [...theme.colors.gardenInk];
  const leaf = [...theme.colors.leaf];
  gardenInk[9] = '#123';
  leaf[7] = '#abcdef';
  const { variables } = cssVariablesResolver({ ...theme, colors: { ...theme.colors, gardenInk, leaf } });
  assert.equal(variables['--garden-ink'], gardenInk[9]);
  assert.equal(variables['--garden-shadow'].match(/rgba\(17, 34, 51, /g)?.length, 2);
  assert.equal(variables['--garden-accent'], leaf[7]);
  assert.equal(variables['--garden-stage-active'], leaf[7]);
  assert.equal(variables['--garden-surface'], theme.white);
  assert.match(variables['--garden-display-font'], /Fraunces Variable/);
  assert.equal(variables['--garden-tap'], '48px');
  assert.equal(variables['--garden-tap-compact'], '44px');
});

test('filled primary controls follow the current scheme unless contrast is disabled', () => {
  const input = { theme, color: theme.primaryColor, variant: 'filled' };
  assert.equal(theme.variantColorResolver(input).color, 'var(--mantine-primary-color-contrast)');
  assert.equal(theme.variantColorResolver({ ...input, autoContrast: false }).color, 'var(--mantine-color-white)');
  assert.equal(theme.variantColorResolver({ ...input, variant: 'light' }).color, `var(--mantine-color-${theme.primaryColor}-light-color)`);
  assert.equal(theme.variantColorResolver({ ...input, color: 'leaf' }).color, 'var(--mantine-color-white)');
});

test('anchors and dimmed text follow garden tokens before and after scheme selection', () => {
  for (const section of [variables, light, dark]) {
    assert.equal(section['--mantine-color-anchor'], 'var(--garden-accent)');
    assert.equal(section['--mantine-color-dimmed'], 'var(--garden-muted)');
  }
  assert.equal(dark['--garden-accent'], '#a7c9af');
});

for (const [scheme, tokens] of Object.entries({ light: variables, dark })) {
  test(`stage palette has readable contrast in ${scheme} mode`, () => {
    for (const [foreground, background] of [
      ['stage-potential-color', 'stage-potential-bg'],
      ['stage-preparing-color', 'stage-preparing-bg'],
      ['accent-deep', 'accent-soft'],
      ['muted', 'tint'],
    ]) {
      const text = luminance(tokens[`--garden-${foreground}`]);
      const surface = luminance(tokens[`--garden-${background}`]);
      const [lighter, darker] = scheme === 'dark' ? [text, surface] : [surface, text];
      const contrast = (lighter + 0.05) / (darker + 0.05);
      assert.ok(contrast >= 4.5, `${foreground} on ${background} has contrast ${contrast}`);
    }
  });
}
