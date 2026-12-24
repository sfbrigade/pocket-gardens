export function visitPhoto (visit, photo, index) {
  return {
    key: `visit:${photo.id}`,
    url: photo.url,
    kind: 'visit',
    number: index + 1,
    date: visit.date,
    credit: visit.credit,
  };
}

export function buildGardenPhotos (plot, visits = []) {
  return [
    ...(plot.Photos ?? []).map((url, index) => ({ key: `ref:${url}`, url, kind: 'reference', number: index + 1 })),
    ...visits.flatMap(visit => visit.photos.map((photo, index) => visitPhoto(visit, photo, index))),
  ];
}
