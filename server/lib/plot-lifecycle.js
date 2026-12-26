export const PLOT_STAGES = ['potential', 'preparing', 'active', 'paused', 'archived'];

const transitions = {
  potential: ['preparing', 'archived'],
  preparing: ['active', 'paused', 'archived'],
  active: ['paused', 'archived'],
  paused: ['active', 'preparing', 'archived'],
  archived: [],
};

export function allowedTransitions (stage) {
  return transitions[stage] ?? [];
}

export const archivedMessage = 'Archived gardens are read-only and cannot be edited.';

export function firstPlantedIssue (stage, firstPlanted) {
  if (firstPlanted && stage !== 'active') {
    return { code: 'custom', path: ['firstPlanted'], message: 'First planted is only recorded for active gardens' };
  }
}

export function canViewPlot (viewer, plot) {
  return Boolean(plot && (plot.stage !== 'archived' || viewer?.isActive));
}

export function visiblePlotWhere (viewer) {
  return viewer?.isActive ? {} : { OR: [{ stage: null }, { stage: { not: 'archived' } }] };
}

export function visibleMaintenancePlotWhere (viewer) {
  // Unlinked legacy visits still have their original visibility.
  return viewer?.isActive ? {} : { OR: [{ plotId: null }, { plot: { is: visiblePlotWhere(viewer) } }] };
}
