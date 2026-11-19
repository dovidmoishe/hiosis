export function HiosisMark({ className = '' }: { className?: string }) {
  return <svg className={`hiosis-mark ${className}`} viewBox="0 0 64 78" fill="none" aria-hidden="true" focusable="false">
    <path d="m30 2 10 10v54L30 77 20 66V12Z" fill="#17171b"/>
    <path d="m30 2 10 10-10 7-10-7Z" fill="#efbec2"/>
    <path d="M30 19 40 12v54L30 77Z" fill="#3d3d43"/>
    <path d="M30 2v75L20 66V12Z" fill="#111114"/>
    <path d="m13 18 5 7v34l-7 9-9-10V31Z" fill="#202025"/>
    <path d="m13 18 5 7-7 8-9-2Z" fill="#e8b6bc"/>
    <path d="M11 33v35l7-9V25Z" fill="#7e343e"/>
    <path d="m48 18 13 13v27L49 68l-6-9V25Z" fill="#26262a"/>
    <path d="m48 18 13 13-11 3-7-9Z" fill="#e8b6bc"/>
    <path d="M50 34v33l11-9V31Z" fill="#111114"/>
    <path d="M30 3v73M13 20l-2 46M48 20l2 46" stroke="#c92b3b" strokeWidth=".8"/>
  </svg>;
}

export function HiosisBrand() {
  return <><HiosisMark/><span className="brand-wordmark">HIOSIS<small>BY IMMORTALZ GAMING</small></span></>;
}

export function SolanaBadge() {
  return <span className="solana-badge"><svg viewBox="0 0 40 32" fill="none" aria-hidden="true"><path d="m8 2 31 0-7 7H1Z" fill="#32d4bb"/><path d="M1 12h31l7 7H8Z" fill="#7980ed"/><path d="M8 22h31l-7 7H1Z" fill="#a15bfc"/></svg><span>SOLANA</span></span>;
}
