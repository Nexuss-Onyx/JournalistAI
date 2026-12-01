import React from 'react';

export function BrandMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Kinetic stadium arc + editorial quill silhouette */}
      <path
        d="M4.5 20.5C7.2 12.2 14.4 6.2 23.5 4.5C21.8 11.4 17.6 17.6 11.4 21.8L8.2 23.5L9.4 19.6C13.6 16.5 16.7 12.3 18.2 7.8C13.6 9.5 9.8 13.4 7.8 18.4L4.5 20.5Z"
        fill="currentColor"
      />
      {/* Abstract ball / press-dispatch focal sphere */}
      <circle cx="9.2" cy="9.2" r="2.7" fill="currentColor" fillOpacity="0.9" />
      {/* Finish-line / headline underline stroke */}
      <path
        d="M14.5 22.8H22.5"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeOpacity="0.55"
      />
    </svg>
  );
}

export function ChannelAvatar({
  name,
  handle,
  className = 'w-10 h-10',
}: {
  name: string;
  handle: string;
  className?: string;
}) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  // Deterministic monochrome shade index from handle
  let hash = 0;
  for (let i = 0; i < handle.length; i += 1) {
    hash = (hash * 31 + handle.charCodeAt(i)) % 3;
  }

  const surfaceClasses = [
    'bg-neutral-900 text-neutral-50 dark:bg-neutral-100 dark:text-neutral-950',
    'bg-neutral-800 text-neutral-100 dark:bg-neutral-800 dark:text-neutral-100',
    'bg-neutral-200 text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100',
  ];

  return (
    <div
      className={`${className} rounded-full shrink-0 flex items-center justify-center border border-neutral-200 dark:border-neutral-800 font-semibold text-xs tracking-tight select-none ${surfaceClasses[hash]}`}
      aria-hidden="true"
    >
      {initials || 'JA'}
    </div>
  );
}

export function ProfileAvatar({
  name,
  username,
  avatarUrl,
  className = 'w-10 h-10',
  textSizeClass = 'text-xs',
}: {
  name: string;
  username: string;
  avatarUrl?: string | null;
  className?: string;
  textSizeClass?: string;
}) {
  const [imgFailed, setImgFailed] = React.useState(false);

  React.useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  let hash = 0;
  for (let i = 0; i < username.length; i += 1) {
    hash = (hash * 31 + username.charCodeAt(i)) % 3;
  }

  const surfaceClasses = [
    'bg-neutral-950 text-white dark:bg-white dark:text-black',
    'bg-neutral-800 text-neutral-100 dark:bg-neutral-800 dark:text-neutral-100',
    'bg-neutral-200 text-neutral-950 dark:bg-neutral-900 dark:text-neutral-100',
  ];

  if (avatarUrl && !imgFailed) {
    return (
      <img
        src={avatarUrl}
        alt={`${name} Telegram avatar`}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${className} rounded-full shrink-0 object-cover border border-neutral-200 dark:border-neutral-800 grayscale contrast-110 bg-neutral-100 dark:bg-neutral-900`}
      />
    );
  }

  return (
    <div
      className={`${className} rounded-full shrink-0 flex items-center justify-center border border-neutral-200 dark:border-neutral-800 font-semibold ${textSizeClass} tracking-tight select-none ${surfaceClasses[hash]}`}
      aria-hidden="true"
    >
      {initials || 'TG'}
    </div>
  );
}

