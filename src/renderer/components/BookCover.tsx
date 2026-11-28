interface Props {
  src: string | null;
  title: string;
  author: string;
  placeholder?: boolean;
  className?: string;
}

/** Cover thumbnail with title/author typography overlaid, so Arabic and English both render crisply. */
export function BookCover({ src, title, author, placeholder, className }: Props) {
  return (
    <div className={`relative overflow-hidden rounded-xl bg-ink-3 ${className ?? ''}`}>
      {src ? (
        <img src={src} alt={title} className="h-full w-full object-cover" draggable={false} />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-lav/40 to-ink text-4xl">
          📖
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-[#140B24]/75 via-transparent to-[#140B24]/90" />
      <div className="absolute inset-x-0 top-0 p-3 text-center">
        <p className="story-text line-clamp-3 text-sm font-bold leading-snug text-cream drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
          {title}
        </p>
      </div>
      <div className="absolute inset-x-0 bottom-0 p-2 text-center">
        <p className="text-[11px] font-semibold text-gold drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">{author}</p>
      </div>
      {placeholder ? (
        <span className="absolute left-1.5 top-1.5 rounded-full bg-ink/85 px-2 py-0.5 text-[9px] font-bold text-gold">
          placeholder
        </span>
      ) : null}
    </div>
  );
}