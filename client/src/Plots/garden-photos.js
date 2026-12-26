export function visitPhotos (visit) {
  if (visit.kind === 'stageChange' || visit.publicSummary) return [];
  return visit.photos.map((photo, index) => ({
    key: `visit:${photo.id}`,
    url: photo.url,
    kind: 'visit',
    number: index + 1,
    date: visit.date,
    credit: visit.credit,
  }));
}

export function buildGardenPhotos (plot, visits = [], records = []) {
  // History can receive a redaction while the gallery still has an older response.
  const hidden = new Set(records.filter(record => record.kind === 'visit' && record.publicSummary).map(record => record.id));
  return [
    ...(plot.Photos ?? []).map((url, index) => ({ key: `ref:${url}`, url, kind: 'reference', number: index + 1 })),
    ...visits.filter(visit => !hidden.has(visit.id)).flatMap(visitPhotos),
  ];
}
