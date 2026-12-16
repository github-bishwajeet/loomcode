import type { ProviderId } from "@rigcode/contracts";

/** The agent's own logo (see public/providers/NOTICE.md). Decorative: pair it with the name or a title. */
export function ProviderIcon({
  id,
  size = 14,
  title,
  className = "",
}: {
  id: ProviderId;
  size?: number;
  title?: string;
  className?: string;
}) {
  return (
    <img
      src={`${import.meta.env.BASE_URL}providers/${id}.svg`}
      alt=""
      title={title}
      width={size}
      height={size}
      draggable={false}
      className={`shrink-0 select-none ${className}`}
    />
  );
}
