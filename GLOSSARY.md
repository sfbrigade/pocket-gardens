# Pocket Gardens

Pocket Gardens records individual growing areas and the plants and people connected to them.

## Language

**Plot**:
An individually identifiable growing area, such as one tree well, bed, or continuous strip. Several plots can share an address.
_Avoid_: Property or address as a synonym for plot.

**Garden**:
The user-facing name for a plot, rather than a separate entity or collection of plots.
_Avoid_: Garden as a separate level above plot.

**Garden Display ID**:
A permanent, human-readable public code assigned to each plot (for example, `PG-0001`), backed by a sequential database integer and shown across the app and printed signs. It works as a case-insensitive lookup alias while the plot's Postgres UUID remains its internal primary key and canonical URL identifier.
_Avoid_: Treating the Display ID as a mutable label or replacing internal UUID keys with it.

**Garden stage**:
The lifecycle condition of a plot, such as potential, preparing, or active. It describes the garden's actual condition independently of whether permission has been confirmed.
_Avoid_: Permission, review status, or an imported source status as a synonym for garden stage.

**Permission status**:
What is known about permission to garden at a particular plot. An active garden can have unknown or unconfirmed permission.
_Avoid_: Garden stage as a synonym for permission status.

**Plant library**:
The catalogue of named plants available to select when recording what is planned or growing in a plot.
_Avoid_: A plot's planting inventory or planting history as a synonym for the plant library.

**Plot planting**:
A plant selected from the plant library and recorded once as planned or currently growing in a particular plot, with an optional quantity and notes.
_Avoid_: An unlinked typed plant name as a completed plot planting.

**Planting history**:
The record of individual planting events at a plot. It is distinct from the list of plants currently growing there or planned for it.
_Avoid_: Current planting inventory as a synonym for planting history.

**Carer**:
A platform user assigned by staff to look after a plot. A plot can have multiple carers. Steward means the same relationship.
_Avoid_: A submitter or an unverified typed name as a synonym for an assigned carer.

**Care offer**:
A community member's expression of willingness to look after a plot. An offer is distinct from an administrator's carer assignment.
_Avoid_: Confirmed assignment as a synonym for care offer.

**Volunteer record**:
An existing record of a person in the gardening community, which can include care assignments and activity history even when that person has no platform account.
_Avoid_: Platform user as a synonym for an unlinked volunteer record.

**Platform user**:
A person with an account used to sign in to Pocket Gardens. A user can be linked to their existing volunteer record.
_Avoid_: An imported contact detail as a synonym for a platform account.

**Maintenance record**:
An account of what happened or was observed at one garden, containing one or more activities, observations, photos, or a note. “Update” is the user-facing name for the same record; a photo update is not a separate kind of record.
_Avoid_: Separate records for each activity or photo from the same update.

**Visitor report**:
An observation about one garden submitted without signing in and held privately for staff review until handled. It is distinct from a maintenance record and does not appear in public garden history or change garden inventory on its own.
_Avoid_: Treating an unreviewed visitor report as a maintenance record or public update.

**Activity**:
Something someone did at a garden, such as watering, weeding, or planting.
_Avoid_: Observation as a synonym for work performed.

**Observation**:
Something someone noticed at a garden. “Nothing stood out” is an explicit observation, distinct from not recording any observations.
_Avoid_: Activity or confirmed diagnosis as a synonym for observation.

**Occurrence date**:
The calendar date when the events described in a maintenance record happened, which can be earlier than the day they were written down.
_Avoid_: Recorded time as a synonym for occurrence date.

**Recorded time**:
When a maintenance record was first entered into Pocket Gardens, independently of when its events happened.
_Avoid_: Occurrence date or most recent correction time as a synonym for recorded time.

**Deleted maintenance record**:
A maintenance record withdrawn from the visible garden history, with its data and attached photos retained internally. Deletion does not mean permanent erasure.
_Avoid_: Erased record as a synonym for deleted maintenance record.

**Removed maintenance photo**:
A photo explicitly withdrawn through a saved correction to a maintenance record, with permanent erasure rather than internal retention. This differs from a still-attached photo retained when the whole record is deleted.
_Avoid_: Retained photo as a synonym for removed maintenance photo.
