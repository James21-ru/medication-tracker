import type { SVGProps } from 'react';

type IconName = 'case' | 'calendar' | 'chart' | 'person' | 'plus' | 'chevron' | 'close' | 'check' | 'pill' | 'barcode' | 'bell' | 'bell-off'
  | 'document' | 'camera' | 'photo' | 'rotate' | 'lock';

export function Icon({ name, ...props }: { name: IconName } & SVGProps<SVGSVGElement>) {
  const common = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, strokeWidth: 1.8 };
  return <svg viewBox="0 0 24 24" aria-hidden="true" {...props} {...common}>
    {name === 'document' && <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm0 0v6h6M8 12h8m-8 4h5"/>}
    {name === 'camera' && <><path d="M4 6h3l2-3h6l2 3h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><circle cx="12" cy="13" r="4"/></>}
    {name === 'photo' && <><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m3 17 4-4 3 3 6-6 5 5"/></>}
    {name === 'rotate' && <path d="M20 5v5h-5m5 0a8.5 8.5 0 1 0 .1 5"/>}
    {name === 'lock' && <><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v1"/></>}
    {name === 'case' ? <><path d="M4 8.5h16v10H4z"/><path d="M8 8.5V6h8v2.5M4 13h16M10 13v2h4v-2"/></> : null}
    {name === 'calendar' ? <><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16M8 14h.01M12 14h.01M16 14h.01"/></> : null}
    {name === 'chart' ? <><path d="M4 20V4M4 20h17M8 16v-4M12 16V8M16 16v-7"/></> : null}
    {name === 'person' ? <><circle cx="12" cy="8" r="3"/><path d="M5 21c.6-4 3-6 7-6s6.4 2 7 6"/></> : null}
    {name === 'plus' ? <path d="M12 5v14M5 12h14"/> : null}
    {name === 'bell' && <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1c0-1 2-2 2-7Zm4 11a2.5 2.5 0 0 0 4 0M12 2v1"/>}
    {name === 'bell-off' && <path d="m3 3 18 18M6.1 6.8 6 9c0 5-2 6-2 7a1 1 0 0 0 1 1h12M9.5 3.5A6 6 0 0 1 18 9c0 2.5.5 4.1 1 5.2M10 20a2.5 2.5 0 0 0 4 0M12 2v1"/>}
    {name === 'chevron' ? <path d="m9 18 6-6-6-6"/> : null}
    {name === 'close' ? <path d="m6 6 12 12M18 6 6 18"/> : null}
    {name === 'check' ? <path d="m5 12.5 4.3 4.3L19 7"/> : null}
    {name === 'pill' ? <><path d="m7.2 16.8-1.5-1.5a4 4 0 0 1 0-5.6l4-4a4 4 0 0 1 5.6 0l1.5 1.5a4 4 0 0 1 0 5.6l-4 4a4 4 0 0 1-5.6 0Z"/><path d="m8.5 8.5 7 7"/></> : null}
    {name === 'barcode' ? <><path d="M4 5v14M7 5v14M10 5v14M14 5v14M17 5v14M20 5v14"/><path d="M12 5v14" strokeWidth="3"/></> : null}
  </svg>;
}
