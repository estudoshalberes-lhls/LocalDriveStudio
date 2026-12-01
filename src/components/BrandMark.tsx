interface BrandMarkProps {
  className?: string;
  title?: string;
}

/** LocalDrive mark: a folder with a path slash, on the petrol brand tile. */
export function BrandMark({ className = 'w-8 h-8', title }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 512 512"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${className} shrink-0`}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <rect width="512" height="512" rx="112" fill="#1b6c7b" />
      <path
        d="M112 170c0-15.5 12.5-28 28-28h86c7.4 0 14.5 2.9 19.8 8.2L268 172h104c15.5 0 28 12.5 28 28v148c0 15.5-12.5 28-28 28H140c-15.5 0-28-12.5-28-28V170z"
        fill="#ffffff"
      />
      <path d="M226 340 L286 214" stroke="#1b6c7b" strokeWidth="30" strokeLinecap="round" />
    </svg>
  );
}
