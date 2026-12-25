import React from 'react';
import { PlayerBrand } from '../engine/types';

interface ProviderLogoProps {
  provider: PlayerBrand;
  size?: number;
  className?: string;
}

export const ProviderLogo: React.FC<ProviderLogoProps> = ({
  provider,
  size = 18,
  className = '',
}) => {
  if (provider === 'gemini') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={className}
        aria-label="Google Gemini"
      >
        <defs>
          <linearGradient id="gemGrad" x1="0" y1="0" x2="24" y2="24">
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="55%" stopColor="#6366f1" />
            <stop offset="100%" stopColor="#a855f7" />
          </linearGradient>
        </defs>
        <path
          d="M12 2C12 7.52285 16.4772 12 22 12C16.4772 12 12 16.4772 12 22C12 16.4772 7.52285 12 2 12C7.52285 12 12 7.52285 12 2Z"
          fill="url(#gemGrad)"
        />
      </svg>
    );
  }

  if (provider === 'anthropic') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={className}
        aria-label="Anthropic Claude"
      >
        <path
          d="M14.3 4H17.3L22 20H18.9L17.8 16.1H12.9L11.8 20H8.8L14.3 4ZM13.7 13.5H17L15.4 7.7L13.7 13.5Z"
          fill="#fb923c"
        />
        <path d="M7.2 4H10.1L5.4 20H2.4L7.2 4Z" fill="#fdba74" />
      </svg>
    );
  }

  if (provider === 'other') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" stroke="#94a3b8" strokeWidth="1.8" />
        <circle cx="12" cy="12" r="3" fill="#cbd5e1" />
      </svg>
    );
  }

  // OpenAI hexagonal bloom emblem
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-label="OpenAI"
    >
      <circle cx="12" cy="12" r="9.2" stroke="#34d399" strokeWidth="1.7" strokeDasharray="4 2" />
      <polygon
        points="12,5 18,8.5 18,15.5 12,19 6,15.5 6,8.5"
        stroke="#10b981"
        strokeWidth="1.8"
        fill="rgba(16, 185, 129, 0.22)"
      />
      <circle cx="12" cy="12" r="2.4" fill="#6ee7b7" />
    </svg>
  );
};
