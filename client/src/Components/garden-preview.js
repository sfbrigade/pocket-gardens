export function gardenPreview ({ stage, permissionStatus }, canCreate, hasDraft) {
  const ready = ['confirmed', 'not_required'].includes(permissionStatus);
  const notices = {
    potential: ready
      ? 'Next: review site suitability and preparation plans.'
      : 'Site being considered. Suitability and permission need confirmation.',
    preparing: ready
      ? 'Next: finish site preparation and confirm planting plans.'
      : 'Next: confirm permission before planting.',
    paused: 'Garden work is on hold. Observations can still be recorded.',
    archived: 'Archived garden. View recorded information and history.',
  };
  let action;
  if (canCreate) {
    if (hasDraft) action = 'Resume update draft';
    else if (stage === 'paused') action = 'Record an observation';
    else if (stage === 'active' || stage === 'preparing') action = 'Add an update';
  }
  return { notice: notices[stage], action };
}
