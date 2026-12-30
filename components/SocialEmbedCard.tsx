'use client';

import { useState } from 'react';
import { Play } from 'lucide-react';
import { getEmbedProviderLabel, type SocialEmbedInfo } from '@/lib/socialEmbed';

interface SocialEmbedCardProps {
  embed: SocialEmbedInfo;
  className?: string;
}

/**
 * Renders an official, ToS-compliant embed player for YouTube, TikTok, or Instagram
 * with a clear creator/platform credit link.
 * For YouTube, uses click-to-load thumbnail preview so feeds scroll fast.
 */
export default function SocialEmbedCard({ embed, className = '' }: SocialEmbedCardProps) {
  const [activated, setActivated] = useState(embed.provider !== 'youtube');
  const providerLabel = getEmbedProviderLabel(embed.provider);

  const aspectClass =
    embed.aspect === 'vertical'
      ? 'mx-auto w-full max-w-[360px] aspect-[9/16] max-h-[620px]'
      : embed.aspect === 'square'
        ? 'mx-auto w-full max-w-[460px] aspect-[4/5] max-h-[580px]'
        : 'w-full aspect-video';

  return (
    <div className={`w-full overflow-hidden bg-slate-950 ${className}`}>
      <div className={`relative overflow-hidden bg-slate-950 ${aspectClass}`}>
        {embed.provider === 'youtube' && !activated ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setActivated(true);
            }}
            className="group relative flex h-full w-full items-center justify-center bg-slate-900 focus:outline-none"
            aria-label={`Play video on ${providerLabel}`}
          >
            {embed.thumbnailUrl ? (
              <img
                src={embed.thumbnailUrl}
                alt={`Video preview from ${providerLabel}`}
                loading="lazy"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.02] group-hover:opacity-90"
              />
            ) : null}
            <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-black/10 to-black/20" />
            <div className="relative z-10 flex h-14 w-20 items-center justify-center rounded-2xl bg-red-600/95 text-white shadow-xl transition group-hover:scale-105 group-hover:bg-red-600">
              <Play className="ml-0.5 h-7 w-7" fill="white" />
            </div>
          </button>
        ) : (
          <iframe
            src={embed.provider === 'youtube' ? `${embed.embedUrl}&autoplay=1` : embed.embedUrl}
            title={`${providerLabel} video`}
            className="h-full w-full border-0"
            loading="lazy"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        )}
      </div>
    </div>
  );
}
