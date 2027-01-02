export function initialsFrom(name?: string | null) {
  return (
    name
      ?.trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => Array.from(part)[0])
      .join("")
      .toLocaleUpperCase("id-ID") || "U"
  );
}
export default function ProfileInitials({
  name,
  large = false,
}: {
  name?: string | null;
  large?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={large ? "user-initials user-initials-large" : "user-initials"}
    >
      {initialsFrom(name)}
    </span>
  );
}
