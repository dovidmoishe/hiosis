const covers = ["stage", "trophy", "lan"] as const;

export function EventCover({ id }: { id: string }) {
  const index = parseInt(id.slice(-2), 16) % covers.length;
  return <div aria-hidden="true" className={`event-cover cover-${covers[index]}`} />;
}
