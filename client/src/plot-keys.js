export const explorePlotsKey = ['plots', 'explore'];
export const plotKey = id => ['plot', id];

export function isPlotDetailKey (key) {
  return key[0] === 'plot' && key.length === 2;
}

export function isViewportKey (key) {
  return key[0] === 'plots' && key.length === 2 && key[1] !== null && typeof key[1] === 'object';
}

export function isPublicPlotList (key) {
  return isViewportKey(key) || explorePlotsKey.every((part, index) => part === key[index]);
}
