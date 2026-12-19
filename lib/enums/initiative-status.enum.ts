// Generated from api-dotnet/Enums/InitiativeStatus.cs — do not edit manually
// Run: pnpm generate:enums

export const InitiativeStatus = {
  PLANNING: 'Planning',
  ACTIVE: 'Active',
  DONE: 'Done',
  CANCELLED: 'Cancelled',
} as const;

export type InitiativeStatusType = (typeof InitiativeStatus)[keyof typeof InitiativeStatus];

export const InitiativeStatusLabel: Record<InitiativeStatusType, string> = {
  [InitiativeStatus.PLANNING]: 'Planning',
  [InitiativeStatus.ACTIVE]: 'Active',
  [InitiativeStatus.DONE]: 'Done',
  [InitiativeStatus.CANCELLED]: 'Cancelled',
};

export const InitiativeStatusOptions = Object.values(InitiativeStatus).map(value => ({
  value,
  label: InitiativeStatusLabel[value],
}));
