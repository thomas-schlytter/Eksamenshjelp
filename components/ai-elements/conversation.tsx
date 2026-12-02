"use client";

import { Button } from "@/components/ui/button";
import { innerScrollerTakes } from "@/components/dock-height";
import { cn } from "@/lib/utils";
import type { LhViewMessage, LhViewPart } from "@/src/core";
import { ArrowDownIcon, DownloadIcon } from "lucide-react";
import type { ComponentProps, ReactNode, RefObject } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  StickToBottom,
  useStickToBottomContext,
  type StickToBottomContext,
} from "use-stick-to-bottom";

const useIsoLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

// ── Follow the bottom only while the learner is there (02.12.2026) ──
// use-stick-to-bottom chases every content growth for as long as it thinks
// the learner is "locked" to the bottom, and it only lets go when IT sees a
// scroll up: its own wheel listener on the scroller, or a scroll event it
// does not skip. Three holes kept the lock on while the learner had
// scrolled up to read old answers, so a new question or task dragged him
// down again: a wheel over the dock overlay (a sibling, forwarded by
// forwardDockWheel), scrollbar dragging and keyboard scrolling during a
// live turn (its scroll handler ignores events while the content resizes),
// and its re-lock when the content shrinks near the bottom. This layer
// keeps its own record, "the learner left the bottom", set only by the
// learner's own upward scrolling and cleared only by his scrolling back
// down to the bottom or an explicit "take me down" (the scroll button, a
// click on the folded bar). While it is set, the library's lock is
// released whenever it re-engages, so nothing automatic moves the view.

/** use-stick-to-bottom's STICK_TO_BOTTOM_OFFSET_PX: within this many pixels
 *  of the bottom the library calls the learner "at the bottom". Scrolling
 *  back down into this band is the learner returning. */
export const FOLLOW_DIST = 70;
/** How long a scroll-up key press or touch drag counts as the learner's own
 *  intent for the scroll events it produces (smooth keyboard scrolling
 *  spreads one press over several frames). */
const UP_INTENT_MS = 600;

/** The follow state after one scroll event on the transcript. Pure for tests.
 *  Moving up only counts with the learner's intent behind it (a scroll-up
 *  key, a touch drag, the scrollbar held): the browser also moves the view
 *  up on its own, e.g. when the content shrinks under it, and that is not
 *  the learner leaving. Moving DOWN into the bottom band always returns. */
export function followAfterScroll(
  left: boolean,
  s: { prevTop: number; top: number; distance: number; upIntent: boolean },
): boolean {
  if (s.top < s.prevTop - 0.5) return s.upIntent ? true : left;
  if (s.top > s.prevTop + 0.5 && s.distance <= FOLLOW_DIST) return false;
  return left;
}

/** Is the learner following the conversation at the bottom? The library's
 *  view (`atBottom`: locked or within its band) AND not scrolled away on
 *  his own. Arrivals open and the view auto-scrolls only then. Pure. */
export function isFollowing(atBottom: boolean, left: boolean): boolean {
  return atBottom && !left;
}

/** A key that scrolls the page up when no text field has focus. Pure. */
export function isScrollUpKey(e: {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): boolean {
  if (e.key === "PageUp" || e.key === "Home") return true;
  if (e.key === "ArrowUp") return !e.shiftKey && !e.altKey && !e.ctrlKey;
  if (e.key === " ") return e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
  return false;
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable
  );
}

export interface FollowBottom {
  /** Live (event handlers): the learner scrolled away from the bottom. */
  leftRef: RefObject<boolean>;
  /** The same, as render state: consumers re-render when it flips. */
  left: boolean;
  /** The learner scrolled up himself (e.g. the wheel forwarded over the
   *  dock): stop following and release the library's lock. */
  leave: () => void;
  /** An explicit "take me to the bottom": follow again and scroll there. */
  follow: StickToBottomContext["scrollToBottom"];
}

const FollowBottomContext = createContext<FollowBottom | null>(null);

export function useFollowBottom(): FollowBottom {
  const context = useContext(FollowBottomContext);
  if (!context) throw new Error("useFollowBottom must be used inside <Conversation>");
  return context;
}

function FollowBottomLayer({ children }: { children: ReactNode }) {
  const stick = useStickToBottomContext();
  const stickRef = useRef(stick);
  stickRef.current = stick;
  const leftRef = useRef(false);
  const [left, setLeftState] = useState(false);
  const setLeft = useCallback((next: boolean) => {
    if (leftRef.current === next) return;
    leftRef.current = next;
    setLeftState(next);
  }, []);
  const leave = useCallback(() => {
    setLeft(true);
    const { state, stopScroll } = stickRef.current;
    if (state.isAtBottom || !state.escapedFromLock) stopScroll();
  }, [setLeft]);
  const follow = useCallback<FollowBottom["follow"]>(
    (options) => {
      setLeft(false);
      return stickRef.current.scrollToBottom(options);
    },
    [setLeft],
  );

  // Layout effect, so these listeners are registered before any passive
  // effect's (DockOverlay's fold machine reads `leftRef` in its own scroll
  // listener and must see this event's verdict).
  useIsoLayoutEffect(() => {
    const el = stickRef.current.scrollRef.current;
    const content = stickRef.current.contentRef.current;
    if (!el || !content) return;
    let prevTop = el.scrollTop;
    let upIntentAt = Number.NEGATIVE_INFINITY;
    let scrollbarHeld = false;
    let touchY: number | null = null;
    const stampUp = () => {
      upIntentAt = performance.now();
    };
    const returnToBottom = () => {
      setLeft(false);
      // Re-engage the lock, so growth is followed again (the library's own
      // re-lock is skipped while the content resizes).
      if (!stickRef.current.state.isAtBottom) void stickRef.current.scrollToBottom();
    };
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0 || innerScrollerTakes(e, el)) return;
      if (e.deltaY > 0) {
        // Wheeling down while already at the very bottom moves nothing, so
        // no scroll event says he is back (the view can land there when
        // the content shrinks under it). The wheel itself says it.
        if (leftRef.current && el.scrollHeight - el.clientHeight - el.scrollTop <= 1) returnToBottom();
        return;
      }
      if (el.scrollHeight - el.clientHeight < 2) return;
      leave();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTypingTarget(e.target) && isScrollUpKey(e)) stampUp();
    };
    // A press on the scroller itself (not its content) is the scrollbar.
    const onPointerDown = (e: PointerEvent) => {
      if (e.target === el) scrollbarHeld = true;
    };
    const onPointerUp = () => {
      scrollbarHeld = false;
    };
    const onTouchStart = (e: TouchEvent) => {
      touchY = e.touches[0]?.clientY ?? null;
    };
    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY ?? null;
      // Finger moving down drags the content down: the view scrolls up.
      if (y !== null && touchY !== null && y > touchY) stampUp();
      touchY = y;
    };
    const onScroll = () => {
      const top = el.scrollTop;
      const wasLeft = leftRef.current;
      const next = followAfterScroll(wasLeft, {
        prevTop,
        top,
        distance: el.scrollHeight - 1 - el.clientHeight - top,
        upIntent: scrollbarHeld || performance.now() - upIntentAt < UP_INTENT_MS,
      });
      prevTop = top;
      if (next === wasLeft) return;
      if (next) leave();
      else returnToBottom();
    };
    // Created after the library's observer on the same element (its ref
    // callback runs at commit, before this effect), so in each resize pass
    // its growth catch-up is queued first. That catch-up starts on the
    // next animation frame and checks `state.isAtBottom` before it moves:
    // releasing the lock here stops it before a single pixel. The same
    // pass undoes the library's re-lock when the content shrinks.
    const observer = new ResizeObserver(() => {
      const { state, stopScroll } = stickRef.current;
      if (leftRef.current && state.isAtBottom) stopScroll();
    });
    observer.observe(content);
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [leave, setLeft]);

  const value = useMemo(
    () => ({ leftRef, left, leave, follow }),
    [left, leave, follow],
  );
  return (
    <FollowBottomContext.Provider value={value}>
      {children}
    </FollowBottomContext.Provider>
  );
}

export type ConversationProps = ComponentProps<typeof StickToBottom>;

export const Conversation = ({
  className,
  children,
  ...props
}: ConversationProps) => (
  <StickToBottom
    className={cn("relative flex-1 overflow-y-hidden", className)}
    initial="smooth"
    resize="smooth"
    role="log"
    {...props}
  >
    {(context) => (
      <FollowBottomLayer>
        {typeof children === "function" ? children(context) : children}
      </FollowBottomLayer>
    )}
  </StickToBottom>
);

export type ConversationContentProps = ComponentProps<
  typeof StickToBottom.Content
>;

export const ConversationContent = ({
  className,
  ...props
}: ConversationContentProps) => (
  <StickToBottom.Content
    className={cn("flex flex-col gap-8 p-4", className)}
    {...props}
  />
);

export type ConversationEmptyStateProps = ComponentProps<"div"> & {
  title?: string;
  description?: string;
  icon?: React.ReactNode;
};

export const ConversationEmptyState = ({
  className,
  title = "Ingen meldinger ennå",
  description = "Start en samtale for å se meldinger her",
  icon,
  children,
  ...props
}: ConversationEmptyStateProps) => (
  <div
    className={cn(
      "flex size-full flex-col items-center justify-center gap-3 p-8 text-center",
      className
    )}
    {...props}
  >
    {children ?? (
      <>
        {icon && <div className="text-muted-foreground">{icon}</div>}
        <div className="space-y-1">
          <h3 className="font-medium text-sm">{title}</h3>
          {description && (
            <p className="text-muted-foreground text-sm">{description}</p>
          )}
        </div>
      </>
    )}
  </div>
);

export type ConversationScrollButtonProps = ComponentProps<typeof Button>;

export const ConversationScrollButton = ({
  className,
  ...props
}: ConversationScrollButtonProps) => {
  const { isAtBottom } = useStickToBottomContext();
  // An explicit "take me down": following resumes (useFollowBottom).
  const { follow } = useFollowBottom();

  const handleScrollToBottom = useCallback(() => {
    follow();
  }, [follow]);

  return (
    !isAtBottom && (
      <Button
        className={cn(
          "absolute bottom-4 left-[50%] translate-x-[-50%] dark:bg-background dark:hover:bg-muted",
          className
        )}
        onClick={handleScrollToBottom}
        size="icon"
        type="button"
        variant="outline"
        {...props}
      >
        <ArrowDownIcon className="size-4" />
      </Button>
    )
  );
};

const getMessageText = (message: LhViewMessage): string =>
  message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");

export type ConversationDownloadProps = Omit<
  ComponentProps<typeof Button>,
  "onClick"
> & {
  messages: LhViewMessage[];
  filename?: string;
  formatMessage?: (message: LhViewMessage, index: number) => string;
};

const defaultFormatMessage = (message: LhViewMessage): string => {
  const roleLabel =
    message.role.charAt(0).toUpperCase() + message.role.slice(1);
  return `**${roleLabel}:** ${getMessageText(message)}`;
};

export const messagesToMarkdown = (
  messages: LhViewMessage[],
  formatMessage: (
    message: LhViewMessage,
    index: number
  ) => string = defaultFormatMessage
): string => messages.map((msg, i) => formatMessage(msg, i)).join("\n\n");

export const ConversationDownload = ({
  messages,
  filename = "conversation.md",
  formatMessage = defaultFormatMessage,
  className,
  children,
  ...props
}: ConversationDownloadProps) => {
  const handleDownload = useCallback(() => {
    const markdown = messagesToMarkdown(messages, formatMessage);
    const blob = new Blob([markdown], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, [messages, filename, formatMessage]);

  return (
    <Button
      className={cn(
        "absolute top-4 right-4 dark:bg-background dark:hover:bg-muted",
        className
      )}
      onClick={handleDownload}
      size="icon"
      type="button"
      variant="outline"
      {...props}
    >
      {children ?? <DownloadIcon className="size-4" />}
    </Button>
  );
};
