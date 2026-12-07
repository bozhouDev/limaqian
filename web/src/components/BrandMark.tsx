import React from 'react';

interface BrandMarkProps {
  size?: 'sm' | 'md';
  showTagline?: boolean;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ size = 'sm', showTagline = false }) => {
  const boxClass = size === 'md' ? 'w-9 h-9 rounded-lg' : 'w-7 h-7 rounded-md';
  const titleClass = size === 'md' ? 'text-lg' : 'text-base';

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div
        className={`${boxClass} bg-accent text-paper-50 flex items-center justify-center shadow-sm shrink-0`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" className="w-[62%] h-[62%]" fill="none">
          <path
            d="M4.5 16.8c2.6-1 5.6-6.2 7.8-9.6.9 2-.5 6.4 1.2 7.2 1.3.6 3.1-1.1 4.6-2.7"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line
            x1="4.5"
            y1="19.5"
            x2="19.5"
            y2="19.5"
            stroke="#C7D2FE"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div className="flex flex-col leading-none">
        <span className={`${titleClass} font-semibold tracking-tight text-ink-900 font-serif`}>
          QuickSign
        </span>
        {showTagline && (
          <span className="text-[11px] text-ink-500 mt-0.5 tracking-wide">
            跨端手写合同签名
          </span>
        )}
      </div>
    </div>
  );
};
