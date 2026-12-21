import ReportButton from '@/components/ReportButton';
import { cn } from '@/lib/utils';
import { MessageCircle, Share2, ThumbsUp } from 'lucide-react';

type Props = {
  liked: boolean;
  likesCount: number;
  commentCount: number;
  onLike?: () => void;
  onComment?: () => void;
  onShare?: () => void;
  canLike?: boolean;
  postId?: string;
  postTitle?: string;
  /** Extra classes on the action row (e.g. mt-auto to pin to card bottom). */
  className?: string;
  /** High-contrast pills for dark overlays (e.g. fullscreen video dock). */
  tone?: 'default' | 'darkVideo';
};

export default function PostActionsBar({
  liked,
  likesCount,
  commentCount,
  onLike,
  onComment,
  onShare,
  canLike = true,
  postId,
  postTitle,
  className = '',
  tone = 'default',
}: Props) {
  const onDark = tone === 'darkVideo';

  const baseButton =
    'inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition touch-manipulation';

  const likeClasses = onDark
    ? liked
      ? 'border border-sky-200/80 bg-sky-500 text-white shadow-sm hover:bg-sky-400'
      : 'border border-white/55 bg-white/20 text-white shadow-sm hover:bg-white/30'
    : liked
      ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/55 dark:text-blue-200'
      : 'text-slate-600 hover:bg-slate-100 dark:text-gray-300 dark:hover:bg-gray-700';

  const commentShareClasses = onDark
    ? 'border border-white/55 bg-white/20 text-white shadow-sm hover:bg-white/30'
    : 'text-slate-600 hover:bg-slate-100 dark:text-gray-300 dark:hover:bg-gray-700';

  return (
    <div className={cn('mt-3 -ml-3 flex items-center gap-1', onDark && 'ml-0 flex-wrap gap-2', className)}>
      <button
        type="button"
        onClick={onLike}
        disabled={!canLike || !onLike}
        aria-label={liked ? 'Unlike' : 'Like'}
        aria-pressed={liked}
        className={cn(baseButton, likeClasses, !canLike || !onLike ? 'cursor-not-allowed opacity-60' : '')}
      >
        <ThumbsUp
          className={cn('pointer-events-none h-4 w-4 shrink-0', liked && !onDark && 'fill-current')}
          strokeWidth={2}
          aria-hidden
        />
        <span className="pointer-events-none tabular-nums">{likesCount}</span>
      </button>
      <button
        type="button"
        onClick={onComment}
        disabled={!onComment}
        aria-label="Comments"
        className={cn(baseButton, commentShareClasses, !onComment ? 'cursor-not-allowed opacity-60' : '')}
      >
        <MessageCircle className="pointer-events-none h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
        <span className="pointer-events-none tabular-nums">{commentCount}</span>
      </button>
      <button
        type="button"
        onClick={onShare}
        disabled={!onShare}
        aria-label="Share"
        className={cn(baseButton, commentShareClasses, !onShare ? 'cursor-not-allowed opacity-60' : '')}
      >
        <Share2 className="pointer-events-none h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
        <span className="pointer-events-none hidden sm:inline">Share</span>
      </button>
      {postId &&
        (onDark ? (
          <ReportButton
            entityType="post"
            entityId={postId}
            entityTitle={postTitle}
            variant="pill"
            className="!border-white/55 !bg-white/20 !text-white shadow-sm hover:!bg-rose-500/35 hover:!text-white"
          />
        ) : (
          <ReportButton
            entityType="post"
            entityId={postId}
            entityTitle={postTitle}
            variant="icon"
            className="ml-auto p-2"
          />
        ))}
    </div>
  );
}
