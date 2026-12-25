import { alpha, Badge, createTheme, defaultVariantColorsResolver, getAutoContrastValue, Text } from '@mantine/core';

const AppTheme = createTheme({
  cursorType: 'pointer',
  autoContrast: true,
  primaryColor: 'gardenInk',
  primaryShade: { light: 9, dark: 3 },
  variantColorResolver (input) {
    const colors = defaultVariantColorsResolver(input);
    // Mantine's JS auto-contrast uses the light shade even when the background switches.
    if (input.variant === 'filled' && input.color === input.theme.primaryColor && getAutoContrastValue(input.autoContrast, input.theme)) {
      return { ...colors, color: 'var(--mantine-primary-color-contrast)' };
    }
    return colors;
  },
  colors: {
    gardenInk: ['#f5f7f1', '#edefe9', '#d6dbcf', '#c3cbbf', '#a5b0a2', '#858f83', '#667268', '#505c53', '#2e3c33', '#16201a'],
    leaf: ['#f2f7f2', '#dce8dd', '#bdcfbf', '#9ab5a0', '#7b9e85', '#618d71', '#497a5e', '#2e6b4b', '#275a40', '#1f4c35'],
  },
  fontFamily: '"Public Sans Variable", system-ui, sans-serif',
  headings: { fontFamily: '"Public Sans Variable", system-ui, sans-serif', fontWeight: '700' },
  fontFamilyMonospace: '"IBM Plex Mono", ui-monospace, monospace',
  defaultRadius: 'md',
  radius: { xs: '4px', sm: '8px', md: '10px', lg: '14px', xl: '20px' },
  components: {
    Badge: Badge.extend({
      defaultProps: { tt: 'none', flex: '0 0 auto' },
      vars: (_theme, props) => (props.size ? {} : { root: { '--badge-height': '24px', '--badge-fz': '0.75rem', '--badge-padding-x': '8px' } }),
    }),
    Text: Text.extend({ defaultProps: { inherit: true } }),
  },
});

export function cssVariablesResolver (theme) {
  const { gardenInk, leaf } = theme.colors;
  // A root-only override loses to Mantine's scheme selectors after hydration.
  const shared = {
    '--mantine-color-anchor': 'var(--garden-accent)',
    '--mantine-color-dimmed': 'var(--garden-muted)',
  };
  return {
    // SSR has no color-scheme attribute until Mantine mounts.
    variables: {
      ...shared,
      '--garden-ground': gardenInk[1],
      '--garden-surface': theme.white,
      '--garden-tint': gardenInk[0],
      '--garden-ink': gardenInk[9],
      '--garden-muted': gardenInk[7],
      '--garden-line': gardenInk[2],
      '--garden-line-soft': '#e5e9df',
      '--garden-line-strong': gardenInk[5],
      '--garden-accent': leaf[7],
      '--garden-accent-deep': leaf[9],
      '--garden-accent-soft': leaf[1],
      '--garden-shadow': `0 1px 2px ${alpha(gardenInk[9], 18 / 255)}, 0 6px 18px ${alpha(gardenInk[9], 25 / 255)}`,
      '--garden-display-font': '"Fraunces Variable", Georgia, serif',
      '--garden-tap': '48px',
      '--garden-tap-compact': '44px',
      // Map markers stay on the same light basemap in both schemes.
      '--garden-stage-potential': '#7e6520',
      '--garden-stage-preparing': '#3b6a85',
      '--garden-stage-active': leaf[7],
      '--garden-location-unconfirmed': '#654a24',
      '--garden-stage-paused': '#697369',
      '--garden-stage-archived': '#a9b1a6',
      '--garden-stage-potential-color': '#654f19',
      '--garden-stage-potential-bg': '#f0e8ce',
      '--garden-stage-preparing-color': '#244e68',
      '--garden-stage-preparing-bg': '#dce8ee',
    },
    light: shared,
    dark: {
      ...shared,
      '--garden-ground': '#19211b',
      '--garden-surface': '#242d26',
      '--garden-tint': '#303a32',
      '--garden-ink': '#eef2e9',
      '--garden-muted': '#c0c9bf',
      '--garden-line': '#566258',
      '--garden-line-soft': '#414c43',
      '--garden-line-strong': '#929e93',
      '--garden-accent': '#a7c9af',
      '--garden-accent-deep': '#cbe0d0',
      '--garden-accent-soft': '#324d3a',
      '--garden-stage-potential-color': theme.colors.yellow[2],
      '--garden-stage-potential-bg': '#493c20',
      '--garden-stage-preparing-color': theme.colors.blue[2],
      '--garden-stage-preparing-bg': '#223e50',
    },
  };
}

export default AppTheme;
