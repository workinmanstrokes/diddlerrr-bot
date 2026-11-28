import { useId } from 'react';

export function Logo({ size = 32 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-ember`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffb020" />
          <stop offset="0.55" stopColor="#ff6a2c" />
          <stop offset="1" stopColor="#ef4316" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="#12141c" />
      <rect x="1.5" y="1.5" width="61" height="61" rx="14.5" fill="none" stroke={`url(#${id}-ember)`} strokeWidth="2.5" />
      <path fill={`url(#${id}-ember)`} d="M16 14.5h16.4c12.2 0 19.6 7.4 19.6 17.6S44.6 49.8 32.4 49.8H16V14.5z" />
      <path fill="#12141c" d="M24.2 23h7.4c5.4 0 8.7 3.1 8.7 9.1s-3.3 9.1-8.7 9.1h-7.4V23z" />
      <circle cx="47" cy="16.5" r="3.1" fill="#ffb020" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark">
      Diddl<span>errr</span>
    </span>
  );
}

export function Icon({ name }: { name: 'chat' | 'memory' | 'routines' | 'settings' | 'plus' | 'menu' | 'send' | 'stop' | 'close' }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  if (name === 'chat') {
    return (
      <svg {...common}>
        <path d="M6 17.5 3.8 20.2c-.4.5.1 1.3.8 1.1L8 20.2A8.5 8.5 0 1 0 6 17.5Z" />
      </svg>
    );
  }
  if (name === 'memory') {
    return (
      <svg {...common}>
        <path d="M12 4.5v15" />
        <path d="M7 7.5c2.2-1.6 7.8-1.6 10 0 0 3.2-2.2 4.2-5 4.2S7 10.7 7 7.5Z" />
        <path d="M7 12.2c2.2 1.4 7.8 1.4 10 0" />
      </svg>
    );
  }
  if (name === 'routines') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="7.5" />
        <path d="M12 8.5V12l2.5 2" />
      </svg>
    );
  }
  if (name === 'settings') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3.8v2.1M12 18.1v2.1M3.8 12h2.1M18.1 12h2.1M6.2 6.2l1.5 1.5M16.3 16.3l1.5 1.5M17.8 6.2l-1.5 1.5M7.7 16.3l-1.5 1.5" />
      </svg>
    );
  }
  if (name === 'plus') {
    return (
      <svg {...common}>
        <path d="M12 5v14M5 12h14" />
      </svg>
    );
  }
  if (name === 'menu') {
    return (
      <svg {...common}>
        <path d="M4 7h16M4 12h16M4 17h12" />
      </svg>
    );
  }
  if (name === 'send') {
    return (
      <svg {...common}>
        <path d="M4.5 12 19 5.5 14.2 19l-2.3-5.3L4.5 12Z" />
      </svg>
    );
  }
  if (name === 'stop') {
    return (
      <svg {...common}>
        <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}
