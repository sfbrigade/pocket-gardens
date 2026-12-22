import { formatVisitDate } from '../visit-date.js';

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
  const references = [...new Set(plot.Photos?.filter(Boolean))];
  return [
    ...references.map((url, index) => ({ key: `ref:${url}`, url, kind: 'reference', number: index + 1 })),
    ...visits.flatMap(visit => visit.photos.map((photo, index) => visitPhoto(visit, photo, index)).filter(photo => photo.url)),
  ];
}

export function gardenPhotoBadgeLabel (count) {
  if (!count) return '';
  return count === 1 ? 'View photo (1)' : `View photos (${count})`;
}

export function gardenPhotoCaption (photo) {
  if (photo.kind === 'reference') return `Garden reference photo ${photo.number}`;
  return [formatVisitDate(photo.date), photo.credit].filter(Boolean).join(' · ');
}
