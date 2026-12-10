import { createTheme, Text } from '@mantine/core';

const AppTheme = createTheme({
  cursorType: 'pointer',
  autoContrast: true,
  primaryColor: 'gardenInk',
  primaryShade: { light: 9, dark: 3 },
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
    Text: Text.extend({ defaultProps: { inherit: true } }),
  },
});

export default AppTheme;
